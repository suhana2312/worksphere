from __future__ import annotations

import hashlib
import hmac
import json

import pytest
from httpx import ASGITransport, AsyncClient

from app.main import app
from app.schemas import settings


def _sign(body_dict: dict) -> tuple[str, dict[str, str]]:
    raw = json.dumps(body_dict)
    ts = "1700000000"
    sig = hmac.new(
        settings.service_auth_secret.encode("utf-8"),
        f"{ts}.{raw}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    return raw, {"Content-Type": "application/json", "X-Service-Timestamp": ts, "X-Service-Signature": sig}


@pytest.mark.asyncio
async def test_health_ready_metrics():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        h = await client.get("/health")
        assert h.status_code == 200
        assert h.json()["status"] == "ok"
        r = await client.get("/ready")
        assert r.status_code == 200
        m = await client.get("/metrics")
        assert m.status_code == 200
        assert "worksphere_ai_service_requests_total" in m.text


@pytest.mark.asyncio
async def test_project_health_hmac_auth_and_scoring():
    payload = {
        "orgId": "acme",
        "summary": {"total_tasks": 10, "completed_tasks": 5, "blocked_tasks": 2, "overdue_tasks": 3, "avg_cycle_hours": 18.2},
    }
    raw, headers = _sign(payload)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        unauth = await client.post("/v1/analytics/project-health", content=raw, headers={"Content-Type": "application/json"})
        assert unauth.status_code == 401

        ok = await client.post("/v1/analytics/project-health", content=raw, headers=headers)
        assert ok.status_code == 200
        body = ok.json()
        assert body["health_status"] in ("at_risk", "critical")
        assert len(body["anomalies"]) >= 1


@pytest.mark.asyncio
async def test_grounded_qa_tenant_isolation_and_fallback():
    records = [
        {"source_id": "CORE-1", "org_id": "acme", "title": "Auth Fix", "content": "JWT rotation hardening.", "allowed_roles": ["team_member"]},
        {"source_id": "NOVA-1", "org_id": "nova", "title": "Secret Pricing", "content": "$99,999 Helios", "allowed_roles": ["team_member"]},
    ]
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.post(
            "/v1/ai/query",
            json={"org_id": "acme", "role": "team_member", "query": "Secret Pricing Helios", "records": records},
        )
        assert res.status_code == 200
        assert res.json()["evidence_insufficient"] is True
        assert "$99,999" not in res.json()["answer"]

        degraded = await client.post(
            "/v1/ai/query",
            json={"org_id": "acme", "role": "team_member", "query": "Auth Fix", "records": records, "simulate_provider_failure": True},
        )
        assert degraded.status_code == 200
        assert degraded.json()["degraded"] is True


@pytest.mark.asyncio
async def test_agent_workflow_hitl_approval_and_idempotency():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        # 1. team_member denied write mutation -> escalated
        denied = await client.post(
            "/v1/agent/run",
            json={
                "org_id": "acme",
                "user_id": "u-mem",
                "role": "team_member",
                "goal": "Update status of CORE-105 to done",
                "task_key": "CORE-105",
                "target_status": "done",
                "idempotency_key": "idem-deny-1",
            },
        )
        assert denied.status_code == 200
        assert denied.json()["status"] == "escalated"

        # 2. project_manager pauses at human approval gate
        paused = await client.post(
            "/v1/agent/run",
            json={
                "org_id": "acme",
                "user_id": "u-pm",
                "role": "project_manager",
                "goal": "Update status of CORE-105 to in_review",
                "task_key": "CORE-105",
                "target_status": "in_review",
                "idempotency_key": "idem-approve-1",
            },
        )
        assert paused.status_code == 200
        assert paused.json()["status"] == "awaiting_approval"

        # 3. Duplicate submission with same idempotency key returns same checkpointed run
        dup = await client.post(
            "/v1/agent/run",
            json={
                "org_id": "acme",
                "user_id": "u-pm",
                "role": "project_manager",
                "goal": "Update status of CORE-105 to in_review",
                "task_key": "CORE-105",
                "target_status": "in_review",
                "idempotency_key": "idem-approve-1",
            },
        )
        assert dup.json()["run_id"] == paused.json()["run_id"]

        # 4. Human approves -> resumes and completes
        done = await client.post(
            "/v1/agent/run",
            json={
                "org_id": "acme",
                "user_id": "u-pm",
                "role": "project_manager",
                "goal": "Update status of CORE-105 to in_review",
                "task_key": "CORE-105",
                "target_status": "in_review",
                "idempotency_key": "idem-approve-1",
                "approved": True,
            },
        )
        assert done.json()["status"] == "completed"
