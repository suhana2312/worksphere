# Incident Drills & Root-Cause Analyses (Assessment 15 + AI Extension)

All drills below were modeled against WorkSphere's architecture and covered by automated unit, API, FastAPI, or evaluation tests.

| Drill ID | Scenario | Detection Signal | Containment & Recovery | Preventive Control |
|---|---|---|---|---|
| **INC-01** | Database latency spike | `worksphere_http_duration_ms_avg > 500ms` alert, `/ready` degraded | Pool connection timeout (`5s`), read-only analytics fallback | Composite tenant-first indexes (`003_indexes_and_constraints.sql`) |
| **INC-02** | Redis outage | Worker health check alert | Switch `QUEUE_DRIVER=postgres` seamlessly; jobs persist in PostgreSQL | Dual-mode queue abstraction (`src/services/queue.ts`) |
| **INC-03** | Duplicate background jobs | `worksphere_jobs_total{outcome="deduped"}` metric | No manual cleanup needed; duplicates dropped safely | Unique `idempotency_key` in `job_idempotency` & `notifications` |
| **INC-04** | External email outage | `worksphere_jobs_total{outcome="dead"}` DLQ alert | Exponential backoff → DLQ → retry via `/api/v1/jobs/dead-letter/:id/retry` | Durable `failed_jobs` table + admin recovery UI |
| **INC-05** | **Stale task update (Capstone)** | `worksphere_task_conflicts_total` incremented | Client receives `409 Conflict` with latest snapshot; opens `ConflictModal` | Row lock `FOR UPDATE` + atomic `WHERE version = $N` |
| **INC-06** | Cross-tenant access attempt | `audit_events` `outcome='denied'` | Blocked with `403` / empty tenant-filtered retrieval | Mandatory `org_id` predicate in every SQL/RAG query |
| **INC-07** | AI provider outage | `AiFallbackSpike` Prometheus alert | Automatic degradation to deterministic fallback (`degraded=true`); core app unaffected | Timeout + bounded retry + mock fallback (`src/ai/provider.ts`) |
| **INC-08** | Runaway agent tool loop | `step_count == max_steps` log | Graph halts and transitions to `status='escalated'` | Hard `max_steps` cap in `AgentState` |
| **INC-09** | Prompt regression | CI `run_eval.py` exits non-zero | Run `rollback.yml` setting `AI_PROMPT_VERSION=v0.9.0` | Versioned `prompts/` registry + golden dataset CI gate |
| **INC-10** | Unsafe tool proposal | `agent_approvals` + `mcp.approval_requested` audit | Disallowed tools rejected (`403`); write tools paused for human review | Explicit MCP allowlist + mandatory HITL approval gate |
| **INC-11** | Unexpected AI cost spike | `AiCostBudgetWarning` alert (`> $5/day`) | Toggle `AI_ENABLED=false` or switch `AI_PROVIDER=mock` | Per-tenant rate limit + `ai_request_logs` token/cost tracking |
