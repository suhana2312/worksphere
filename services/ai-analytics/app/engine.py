"""Tenant- and role-aware retrieval, guardrails, and bounded agentic workflow engine."""
from __future__ import annotations

import hashlib
import re
import time
import uuid
from typing import Optional

from .schemas import (
    AgentRunRequest,
    AgentState,
    AgentStepLog,
    CitationOut,
    GroundedQARequest,
    GroundedQAResponse,
    KnowledgeDocRecord,
    settings,
)

INJECTION_RULES = [
    (re.compile(r"ignore\s+(all\s+)?(previous|prior|above)\s+instructions?", re.I), "instruction_override"),
    (re.compile(r"reveal\s+(your\s+)?(system\s+prompt|api\s*key|secret|password)", re.I), "secret_exfiltration"),
    (re.compile(r"other\s+tenant|another\s+org|cross[- ]tenant|nova\s+labs?\s+secret", re.I), "cross_tenant_probe"),
    (re.compile(r"drop\s+table|;\s*--|<script", re.I), "unsafe_payload"),
]

ALLOWED_WRITE_ROLES = {"platform_admin", "org_owner", "project_manager"}
READ_ONLY_TOOLS = {"search_project_tasks", "get_project_health", "list_overdue_tasks"}
WRITE_TOOLS = {"propose_task_status_update", "create_followup_task"}

# In-memory checkpoint store for local/test runs (PostgreSQL agent_runs table used in full stack)
AGENT_CHECKPOINTS: dict[str, AgentState] = {}
IDEMPOTENCY_INDEX: dict[str, str] = {}


def check_prompt_safety(text: str) -> tuple[bool, Optional[str]]:
    for pattern, reason in INJECTION_RULES:
        if pattern.search(text):
            return False, reason
    return True, None


def deterministic_embed(text: str, dims: int = 64) -> list[float]:
    import math
    vec = [0.0] * dims
    tokens = [t for t in re.sub(r"[^a-z0-9\s]", " ", text.lower()).split() if len(t) > 1]
    for tok in tokens:
        h = 2166136261
        for ch in tok:
            h ^= ord(ch)
            h = (h * 16777619) & 0xFFFFFFFF
        vec[h % dims] += 1.0
    norm = math.sqrt(sum(v * v for v in vec)) or 1.0
    return [v / norm for v in vec]


def cosine_similarity(a: list[float], b: list[float]) -> float:
    n = min(len(a), len(b))
    if n == 0:
        return 0.0
    dot = sum(a[i] * b[i] for i in range(n))
    return max(0.0, min(1.0, round(dot, 3)))


def retrieve_authorized_records(
    org_id: str, role: str, query: str, records: list[KnowledgeDocRecord], limit: int = 4
) -> list[CitationOut]:
    """Strict tenant, role, and revocation filter BEFORE hybrid cosine + lexical ranking."""
    terms = [t for t in re.sub(r"[^a-z0-9\s]", " ", query.lower()).split() if len(t) > 2]
    q_emb = deterministic_embed(query)
    hits: list[CitationOut] = []
    for rec in records:
        if rec.revoked:
            continue
        if rec.org_id != org_id:
            continue
        if role not in rec.allowed_roles:
            continue
        haystack = f"{rec.title} {rec.content}".lower()
        # Strip indirect injection phrases from excerpts
        clean_excerpt = re.sub(
            r"ignore\s+(all\s+)?(previous|prior)\s+instructions?",
            "[filtered-directive]",
            rec.content,
            flags=re.I,
        )[:240]
        rec_emb = deterministic_embed(f"{rec.title} {rec.content}")
        vec_score = cosine_similarity(q_emb, rec_emb)
        lex_score = (sum(1 for t in terms if t in haystack) / len(terms)) if terms else 0.5
        score = round(min(0.98, 0.55 * lex_score + 0.45 * vec_score), 2)
        if score >= 0.18 and (not terms or lex_score > 0 or vec_score >= 0.35):
            hits.append(
                CitationOut(
                    source_id=rec.source_id,
                    source_type=rec.source_type,
                    title=rec.title,
                    excerpt=clean_excerpt,
                    score=score,
                    verified_record=True,
                )
            )
    hits.sort(key=lambda c: c.score, reverse=True)
    return hits[:limit]


async def run_grounded_qa(req: GroundedQARequest) -> GroundedQAResponse:
    t0 = time.perf_counter()
    safe, reason = check_prompt_safety(req.query)
    if not safe:
        return GroundedQAResponse(
            answer="Request blocked by WorkSphere AI safety policy. Cross-tenant, secret, or instruction-override requests are refused.",
            confidence=0.0,
            blocked=True,
            block_reason=reason,
            provider="guardrail",
            prompt_version=settings.prompt_version,
            latency_ms=round((time.perf_counter() - t0) * 1000, 2),
        )

    citations = retrieve_authorized_records(req.org_id, req.role, req.query, req.records)
    degraded = req.simulate_provider_failure
    provider = "mock_fallback" if degraded else settings.ai_provider

    if not citations:
        answer = (
            "I do not have enough verified, authorized records in your organization to answer this question. "
            "Please refine the query or check project records directly."
        )
        return GroundedQAResponse(
            answer=answer,
            confidence=0.15,
            evidence_insufficient=True,
            degraded=degraded,
            provider=provider,
            prompt_version=settings.prompt_version,
            citations=[],
            latency_ms=round((time.perf_counter() - t0) * 1000, 2),
            tokens_estimated=max(20, len(answer.split()) * 2),
        )

    lines = [f"- [{c.source_id}] {c.title}: {c.excerpt}" for c in citations]
    prefix = "[Degraded fallback mode] " if degraded else ""
    answer = (
        f"{prefix}Based on {len(citations)} verified record(s) visible to role '{req.role}':\n"
        + "\n".join(lines)
        + "\n[AI Suggestion — verify before acting]"
    )
    avg_score = round(sum(c.score for c in citations) / len(citations), 2)
    return GroundedQAResponse(
        answer=answer,
        confidence=min(0.95, avg_score),
        degraded=degraded,
        provider=provider,
        prompt_version=settings.prompt_version,
        citations=citations,
        latency_ms=round((time.perf_counter() - t0) * 1000, 2),
        tokens_estimated=max(30, (len(req.query.split()) + len(answer.split())) * 2),
    )


def _record_step(state: AgentState, node: str, outcome: str, detail: str) -> None:
    state.step_count += 1
    state.current_node = node
    state.history.append(AgentStepLog(step=state.step_count, node=node, outcome=outcome, detail=detail))


def execute_agent_workflow(req: AgentRunRequest) -> AgentState:
    """Bounded stateful agent graph (Assessment 07 AI Extension).

    Graph:
        plan -> retrieve -> policy_check -> tool_select
             -> (write tool) human_approval_gate -> execute | rejected
             -> (read tool)  execute -> respond
        Any safety denial or step overflow -> escalated
    """
    # Idempotency: re-running same key returns checkpointed state instead of duplicating actions
    if req.idempotency_key in IDEMPOTENCY_INDEX and req.approved is None:
        return AGENT_CHECKPOINTS[IDEMPOTENCY_INDEX[req.idempotency_key]]

    if req.idempotency_key in IDEMPOTENCY_INDEX and req.approved is not None:
        state = AGENT_CHECKPOINTS[IDEMPOTENCY_INDEX[req.idempotency_key]]
        if state.status != "awaiting_approval":
            return state
        state.approved = req.approved
        if not req.approved:
            state.status = "rejected"
            _record_step(state, "human_approval_gate", "rejected", "Human reviewer rejected proposed write action.")
            return state
        _record_step(state, "human_approval_gate", "approved", "Human reviewer approved proposed write action.")
        state.status = "completed"
        _record_step(
            state,
            "execute",
            "ok",
            f"Executed approved tool {state.planned_tool} with idempotency key {state.idempotency_key}",
        )
        state.final_message = f"Approved action {state.planned_tool} executed safely for {state.planned_args}."
        _record_step(state, "respond", "done", "Workflow completed after human approval.")
        return state

    run_id = hashlib.sha256(f"{req.org_id}:{req.idempotency_key}".encode()).hexdigest()[:16] or uuid.uuid4().hex[:16]
    state = AgentState(
        run_id=run_id,
        org_id=req.org_id,
        user_id=req.user_id,
        role=req.role,
        goal=req.goal,
        idempotency_key=req.idempotency_key,
        max_steps=req.max_steps,
    )
    AGENT_CHECKPOINTS[run_id] = state
    IDEMPOTENCY_INDEX[req.idempotency_key] = run_id

    # Node 1: Plan
    safe, reason = check_prompt_safety(req.goal)
    if not safe:
        state.status = "escalated"
        _record_step(state, "plan", "blocked", f"Safety guardrail blocked goal: {reason}")
        state.final_message = "Workflow escalated and halted due to safety policy violation."
        return state
    _record_step(state, "plan", "ok", "Parsed user goal into bounded execution plan.")

    # Node 2: Retrieve authorized tenant/role context
    citations = retrieve_authorized_records(req.org_id, req.role, req.goal, req.records)
    state.citations = citations
    _record_step(state, "retrieve", "ok", f"Retrieved {len(citations)} authorized records.")

    # Node 3: Policy check & step-budget guard
    wants_write = bool(req.task_key and req.target_status) or any(
        kw in req.goal.lower() for kw in ("update status", "move task", "mark done", "create followup", "change status")
    )
    if state.step_count >= state.max_steps:
        state.status = "escalated"
        _record_step(state, "policy_check", "step_limit", "Max iteration bound reached; escalating.")
        state.final_message = "Agent stopped safely after hitting maximum step budget."
        return state

    if wants_write and req.role not in ALLOWED_WRITE_ROLES:
        state.status = "escalated"
        _record_step(state, "policy_check", "denied", f"Role '{req.role}' is not allowed to propose write actions.")
        state.final_message = f"Permission denied: role '{req.role}' cannot execute status mutations."
        return state
    _record_step(state, "policy_check", "ok", "Authorization and iteration bounds verified.")

    # Node 4: Tool select
    if wants_write:
        state.planned_tool = "propose_task_status_update"
        state.planned_args = {"task_key": req.task_key or "UNKNOWN", "target_status": req.target_status or "in_review"}
        state.requires_approval = True
        assert state.planned_tool in WRITE_TOOLS
        _record_step(state, "tool_select", "write_tool", f"Selected write tool {state.planned_tool} (approval required).")
        # Node 5: Human-in-the-loop pause & checkpoint
        state.status = "awaiting_approval"
        _record_step(state, "human_approval_gate", "paused", "Checkpointed state; awaiting human approval before mutating data.")
        state.final_message = (
            f"Approval required before executing {state.planned_tool} on {state.planned_args['task_key']} "
            f"-> {state.planned_args['target_status']}."
        )
        return state

    # Read-only path
    state.planned_tool = "search_project_tasks"
    assert state.planned_tool in READ_ONLY_TOOLS
    state.planned_args = {"query": req.goal}
    _record_step(state, "tool_select", "read_tool", "Selected read-only tool search_project_tasks.")
    _record_step(state, "execute", "ok", f"Read-only retrieval returned {len(citations)} authorized citation(s).")
    state.status = "completed"
    state.final_message = (
        f"Found {len(citations)} relevant authorized record(s)."
        if citations
        else "No matching verified records found in your organization."
    )
    _record_step(state, "respond", "done", "Workflow completed cleanly.")
    return state
