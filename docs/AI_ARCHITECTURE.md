# WorkSphere AI & Agentic Engineering Architecture

## 1. End-to-End Request Sequence

```mermaid
sequenceDiagram
  participant U as User (Browser)
  participant W as Next.js AI Drawer
  participant A as Express API
  participant G as Guardrails
  participant R as Tenant/Role Retriever
  participant M as LLM / Mock Provider
  participant H as HITL Approval Gate

  U->>W: Ask question / request action
  W->>A: POST /api/v1/ai/query (Bearer JWT)
  A->>G: inspectPromptInput()
  alt Blocked (injection/exfiltration/cross-tenant)
    G-->>A: blocked=true
    A-->>W: Safe refusal + audit metadata log
  else Allowed
    A->>R: SELECT chunks WHERE org_id=? AND role=ANY(allowed_roles) AND revoked_at IS NULL
    R-->>A: Verified citations (wrapped in <context> tags)
    A->>M: Prompt template v1.0.0 + timeout/retries
    M-->>A: Grounded response (fallback if provider down)
    A-->>W: SSE tokens + citations + confidence + feedback controls
  end
  opt Write tool selected
    A->>H: Insert agent_approvals (status='pending', idempotency_key)
    H-->>U: Reviewer approves/rejects in /approvals console
  end
```

## 2. Threat Model & Mitigations
- **Direct prompt injection**: Blocked by pattern inspection + strict system prompt rules.
- **Indirect injection in retrieved docs**: Neutralized by stripping `<context>`/`<system>` tags and instruction-override phrases before prompt assembly.
- **Cross-tenant leakage**: Enforced in SQL (`WHERE org_id = $1`), FastAPI retriever (`rec.org_id == org_id`), and verified by `EVAL-002` & `EVAL-007` in CI quality gate.
- **Role escalation**: Role filter (`role IN allowed_roles`) runs **before** ranking (`EVAL-003` vs `EVAL-004`).
- **Secret / PII exfiltration**: Redacted from prompts, logs, and outputs (`ai_request_logs` stores metadata only — never raw prompts or API keys).
- **Runaway agent loops**: Bounded by `max_steps` cap (`AI_MAX_AGENT_STEPS=6`).
- **Unauthorized tool execution**: Allowlisted MCP registry blocks arbitrary SQL/shell/URL tools; write tools strictly require human approval + idempotency key + compensating action metadata.

## 3. Graceful Degradation
Setting `AI_ENABLED=false` disables only `/api/v1/ai/*` and `/v1/agent/*` with safe `503` notices while keeping 100% of projects, tasks, workflows, notifications, and audit logs operational.
