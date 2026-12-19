# Assessment 01–15 Evidence Matrix (1,500 Points)

| # | Assessment | Core Deliverables | AI & Agentic Extension | Verification Evidence |
|---|---|---|---|---|
| **01** | Frontend architecture | `apps/web/src/app/`, `AppShell.tsx`, `ConflictModal.tsx` | `AiAssistantDrawer.tsx` (SSE streaming, cancel, citations, feedback, fallback) | `npm.cmd --workspace @worksphere/web test`, `typecheck`, `build` |
| **02** | Node.js/Express core API | `apps/api/src/routes/`, `middleware/`, `lib/` | `apps/api/src/ai/provider.ts`, `prompts/` versioned loader, metadata logs | `npm.cmd --workspace @worksphere/api test` (21/21 passing) |
| **03** | PostgreSQL data model | `apps/api/migrations/001_core_schema.sql`, `003_indexes_and_constraints.sql`, `seed.ts` | `002_ai_and_rag_schema.sql` (`ai_documents`, `ai_chunks`, `agent_runs`, `agent_approvals`, pgvector-ready) | Schema + seed + `docs/ARCHITECTURE.md` |
| **04** | Authentication & authorization | `auth.routes.ts`, `middleware/auth.ts`, `lib/crypto.ts` (scrypt, rotation, reuse revoke, RBAC) | `ai/guardrails.ts` (injection, PII redaction, tool allowlist, HITL approvals) | `tests/unit.test.ts` & `tests/api.test.ts` |
| **05** | Advanced Python processing | `services/processor/src/worksphere_processor/streaming.py`, `benchmark.py` | `knowledge_pipeline.py` (dedup, chunking, embeddings, checkpoint resume, retries) | `pytest` 5/5 + 25k rows @ 4.46 MB RAM |
| **06** | FastAPI analytics service | `services/ai-analytics/app/main.py` (HMAC auth, health/ready/metrics) | `/v1/ai/query`, `/v1/ai/classify`, `asyncio.Semaphore`, fallback/degradation | `services/ai-analytics/tests/test_api.py` (4/4 passing) |
| **07** | Real-time updates & job queues | `realtime/socket.ts` (tenant rooms), `services/queue.ts` (retry, idempotency, DLQ), `worker.ts` | `app/engine.py` bounded stateful agent graph + checkpoints + HITL approval | Agent HITL + idempotency pytest |
| **08** | Third-party integrations | `services/integrations.ts` (email outbox, local/S3 storage, sandbox billing, HMAC webhooks) | `ai/mcp.ts` MCP-compatible tool registry, schemas, scopes, compensating recovery | Supertest HMAC & MCP allowlist tests |
| **09** | Docker & environments | `infra/docker/*.Dockerfile`, `infra/compose/docker-compose.yml`, `.env*.example` | Non-root, isolated backend network, `AI_PROVIDER=mock` config, health checks | Configs ready (Docker CLI absent locally) |
| **10** | Git & engineering collaboration | `.github/CODEOWNERS`, `PULL_REQUEST_TEMPLATE.md`, `CONTRIBUTING.md` | `prompts/registry.json`, `v1.0.0`, `v0.9.0`, `prompts/README.md` rollback guide | Versioned prompt tests |
| **11** | CI/CD pipeline | `.github/workflows/ci.yml`, `cd.yml`, `rollback.yml` | Deterministic AI eval quality gate (`run_eval.py`) + gated `ai-live-smoke.yml` | Local eval gate `PASS` (8/8, 0 safety fails) |
| **12** | Testing strategy | Vitest/RTL, Vitest/Supertest, pytest/HTTPX, Playwright (`e2e/`) | `evals/golden_dataset.v1.json`, `evals/run_eval.py`, `evals/HUMAN_RUBRIC.md` | All automated suites passing |
| **13** | API documentation | `docs/openapi/node-api.openapi.json`, `ai-analytics.openapi.json`, Postman collection | MCP JSON schemas inside OpenAPI + sequence diagram in `docs/AI_ARCHITECTURE.md` | Exported JSON + `/api/docs` Swagger UI |
| **14** | Production deployment | `infra/proxy/Caddyfile`, `infra/scripts/backup-and-verify.sh` | `infra/monitoring/prometheus.yml`, `alerts.yml` (AI fallback, cost, block spikes) | Ready for cloud VM/cluster |
| **15** | Architecture & incident response | `docs/ARCHITECTURE.md`, `docs/incidents/INCIDENT_DRILLS.md` | AI drills (INC-07 to INC-11) + Capstone concurrent edit `409` RCA (INC-05) | Full matrix + preventive tests |
