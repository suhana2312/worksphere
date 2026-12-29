# WorkSphere — Multi-Tenant Project Management & Workflow Automation Platform

[![Live App (Vercel)](https://img.shields.io/badge/Live%20Demo-Vercel-black?style=for-the-badge&logo=vercel)](https://worksphere-drab.vercel.app)
[![Core API (Render)](https://img.shields.io/badge/Core%20API-Render-46E3B7?style=for-the-badge&logo=render&logoColor=black)](https://worksphere-api-tve6.onrender.com)
[![AI Analytics (Render)](https://img.shields.io/badge/AI%20%26%20Analytics-FastAPI-009688?style=for-the-badge&logo=fastapi)](https://worksphere-ai-tve6.onrender.com/docs)

A production-structured SaaS platform delivering **all 15 mandatory hands-on assessments** and **AI & Agentic Engineering Extensions** (Project 01).

## Live Deployment
| Service | URL |
| :--- | :--- |
| **Web App (Vercel)** | **https://worksphere-drab.vercel.app** |
| **Core API (Render)** | https://worksphere-api-tve6.onrender.com ([Swagger Docs](https://worksphere-api-tve6.onrender.com/api/docs/) · [Health](https://worksphere-api-tve6.onrender.com/health)) |
| **AI & Analytics Service (Render)** | https://worksphere-ai-tve6.onrender.com ([Swagger Docs](https://worksphere-ai-tve6.onrender.com/docs) · [Health](https://worksphere-ai-tve6.onrender.com/health)) |

> **Tip:** The free-tier Render API services sleep after 15 minutes of inactivity, so the very first request after an idle period may take ~30–50 seconds to wake up. Sign in using any of the [Demo Accounts](#demo-accounts-synthetic-seed-data) below.

## Repository Layout
- `apps/web/` — Next.js App Router + TypeScript + Tailwind + TanStack Query + Streaming AI Assistant Drawer
- `apps/api/` — Node.js/Express REST API v1, JWT rotation, RBAC, optimistic concurrency (`409`), Socket.IO, durable job queue/DLQ, MCP tool server, OpenAPI 3.1
- `packages/shared/` — Shared TypeScript types, RBAC permissions matrix, task status transition graph
- `services/processor/` — Streaming Python CSV/JSONL processor (`O(1)` memory) + resumable AI knowledge pipeline
- `services/ai-analytics/` — FastAPI analytics, tenant/role-scoped RAG, bounded stateful agent graph, golden evaluation harness
- `prompts/` — Versioned prompt registry (`v1.0.0` active, `v0.9.0` rollback target)
- `infra/` — Multi-stage non-root Dockerfiles, Docker Compose, Caddy TLS proxy, Prometheus alerts, backup/restore script
- `.github/` — `CODEOWNERS`, PR template, CI/CD + AI eval quality gate + rollback workflows
- `e2e/` — Playwright end-to-end test suite
- `docs/` — Architecture/ER diagrams, AI threat model, OpenAPI JSON specs, Postman collection, Incident RCAs, and Limitations matrix

## Quick Start (Local)
```powershell
# 1. Copy environment template & configure DATABASE_URL
Copy-Item .env.example .env

# 2. Install & build Node workspaces
npm.cmd install
npm.cmd --workspace @worksphere/shared run build

# 3. Migrate & seed PostgreSQL (requires valid DATABASE_URL)
npm.cmd run db:migrate
npm.cmd run db:seed

# 4. Run services (separate terminals)
npm.cmd run dev:api       # http://localhost:4000  (Swagger: /api/docs)
npm.cmd run dev:worker    # Background queue worker
npm.cmd run dev:web       # http://localhost:3000

# FastAPI AI & Analytics (port 8000)
cd services/ai-analytics
uvicorn app.main:app --reload --port 8000
```

## Verification & Quality Gates
```powershell
# Node API typecheck, build & Supertest tests
npm.cmd --workspace @worksphere/api run typecheck
npm.cmd --workspace @worksphere/api test

# Next.js frontend typecheck, Vitest/RTL tests & build
npm.cmd --workspace @worksphere/web run typecheck
npm.cmd --workspace @worksphere/web test

# Python streaming processor & benchmark
cd services/processor; $env:PYTHONPATH="src"; python -m pytest -v; python benchmark.py

# FastAPI service & deterministic AI eval gate
cd services/ai-analytics; $env:PYTHONPATH="."; python -m pytest -v; python -m evals.run_eval
```

## Demo Accounts (Synthetic Seed Data)
Password for all demo accounts: `WorkSphere!2026`
- `admin@worksphere.dev` (`platform_admin`)
- `owner@acme.dev` (`org_owner` — Acme Corp)
- `pm@acme.dev` (`project_manager` — Acme Corp)
- `member@acme.dev` (`team_member` — Acme Corp)
- `auditor@acme.dev` (`auditor` — Acme Corp)
- `owner@nova.dev` (`org_owner` — Nova Labs, tenant-isolated!)

## Key Documentation
- [Architecture, ER & Concurrency Diagrams](docs/ARCHITECTURE.md)
- [AI & Agentic Architecture & Threat Model](docs/AI_ARCHITECTURE.md)
- [Incident Drills & RCAs](docs/incidents/INCIDENT_DRILLS.md)
- [Limitations & Live vs. Mocked Matrix](docs/LIMITATIONS.md)
- [OpenAPI Specs](docs/openapi/) & [Postman Collection](docs/postman/worksphere.postman_collection.json)
- [Prompt Registry & Rollback Guide](prompts/README.md)

## Maintainer
- **Suhana Krishna** ([@suhana2312](https://github.com/suhana2312))
