# WorkSphere Architecture, ER & Data-Flow Diagrams

## 1. System Architecture

```mermaid
flowchart TB
  User[Browser / Mobile Client] --> Proxy[Caddy Reverse Proxy + TLS]
  Proxy --> Web[Next.js App Router (apps/web)]
  Proxy --> API[Node.js/Express API (apps/api)]
  API --> PG[(PostgreSQL 18 System of Record)]
  API --> Queue[Durable Queue / DLQ (Postgres or Redis/BullMQ)]
  Worker[Background Worker] --> Queue
  Worker --> PG
  API --> WS[Socket.IO Tenant Rooms org:id]
  API -->|HMAC-SHA256| AI[FastAPI Analytics & AI (services/ai-analytics)]
  API --> MCP[Allowlisted MCP Tool Adapter]
  Batch[Python Streaming Processor (services/processor)] --> KB[Deduplicated Chunks & Reports]
```

## 2. Entity-Relationship Diagram (Core + AI/RAG)

```mermaid
erDiagram
  ORGANIZATIONS ||--o{ MEMBERSHIPS : has
  USERS ||--o{ MEMBERSHIPS : joins
  ORGANIZATIONS ||--o{ PROJECTS : owns
  PROJECTS ||--o{ MILESTONES : defines
  PROJECTS ||--o{ TASKS : contains
  TASKS ||--o{ TASKS : subtasks
  TASKS ||--o{ COMMENTS : receives
  TASKS ||--o{ ATTACHMENTS : stores
  TASKS ||--o{ ACTIVITY_EVENTS : records
  ORGANIZATIONS ||--o{ WORKFLOW_RULES : automates
  ORGANIZATIONS ||--o{ AUDIT_EVENTS : logs
  ORGANIZATIONS ||--o{ AI_DOCUMENTS : indexes
  AI_DOCUMENTS ||--o{ AI_CHUNKS : splits_into
  ORGANIZATIONS ||--o{ AGENT_RUNS : executes
  AGENT_RUNS ||--o{ AGENT_APPROVALS : gates
```

## 3. Data-Flow & Capstone Concurrency Control

Two users open `CORE-102` at `version = 1`:
1. User A submits `PATCH /api/v1/tasks/:id { version: 1, status: "in_review" }`.
2. PostgreSQL acquires row lock (`FOR UPDATE`), verifies `version === 1`, increments to `version = 2`, inserts immutable `activity_events` record, commits.
3. User B submits `PATCH /api/v1/tasks/:id { version: 1, status: "blocked" }`.
4. Server detects `current.version (2) !== submitted.version (1)` and immediately returns `409 Conflict` with latest server snapshot — **preventing silent overwrite**.
5. Background notification jobs triggered by workflow rules use `idempotency_key = wf:{ruleId}:task:{taskId}:v{version}:{userId}` enforced by a unique DB constraint — guaranteeing **zero duplicate notifications** on worker retry or restart.

## 4. Key Engineering Trade-offs
| Decision | Choice | Alternative | Rationale |
|---|---|---|---|
| Data access | Parameterized `pg` + versioned SQL migrations | Prisma / TypeORM | Explicit control over `FOR UPDATE`, partial unique indexes, optimistic concurrency SQL, and zero native Windows build friction. |
| Queue driver | PostgreSQL `FOR UPDATE SKIP LOCKED` default + Redis/BullMQ override | Redis-only | Local dev & tests run cleanly with zero Redis install while preserving retry/idempotency/DLQ semantics. |
| Vector storage | Optional `pgvector` + JSONB float fallback | External Pinecone/Qdrant | Keeps authoritative data in one ACID database without extra SaaS dependencies. |
| Password hashing | Node built-in `crypto.scrypt` + random salt | `bcrypt` / `argon2` native addons | Strong memory-hard hashing with zero native C++ build failures on Node 24/Windows. |
