# Limitations, Assumptions & Live vs. Local-Adapter Matrix

In accordance with the WorkSphere assessment rubric, this document explicitly distinguishes **fully implemented production logic** from **mocked/sandboxed adapters** and **external runtimes not installed on the local build machine**.

| Component | Status | Notes |
|---|---|---|
| Next.js App Router UI, RBAC layouts, ConflictModal, AI Drawer | **Implemented & tested** | Verified via `tsc`, Vitest/RTL, and `next build`. |
| Express v1 API, JWT + refresh rotation, RBAC, optimistic concurrency `409`, webhooks | **Implemented & tested** | Verified via `tsc`, `build`, and 21/21 Vitest/Supertest tests. |
| PostgreSQL 3-file SQL migrations & multi-tenant seed | **Implemented** | Written for PostgreSQL 16/18 with optional `pgvector` and JSONB fallback. Local PG password differs from default `postgres`, so DB integration tests require setting `DATABASE_URL` in `.env`. |
| Durable Job Queue, retries, idempotency, DLQ | **Implemented (`postgres` driver)** | Uses `FOR UPDATE SKIP LOCKED` + `job_idempotency` + `failed_jobs`. Redis/BullMQ override ready in production config. |
| Python Streaming Processor + AI Knowledge Pipeline | **Implemented & benchmarked** | 5/5 pytest passed; benchmarked 25,000 rows in 3.82s at 4.46 MB peak RAM. |
| FastAPI Analytics, RAG, Bounded Agent Graph & Eval Harness | **Implemented & tested** | pytest + 8/8 golden dataset eval (`PASS`, 0 safety failures). |
| LLM Provider | **Mock default + OpenAI-compatible HTTP ready** | `AI_PROVIDER=mock` gives deterministic offline testing/CI gates; real calls activate when `OPENAI_API_KEY` is provided. |
| Email / Object Storage / Billing | **Safe local/sandbox adapters** | Local `email_outbox` table, `data/uploads` disk storage, and sandbox subscription table — zero real cards or PII. |
| Docker / Compose / Caddy TLS / GitHub Actions | **Config authored (runtime not executed locally)** | Docker CLI and Git CLI were not installed on the local Windows machine; configs are ready to run in Docker Desktop & GitHub. |
