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
        assert (await client.get("/health")).status_code == 200
        assert (await client.get("/ready")).status_code == 200
        m = await client.get("/metrics")
        assert m.status_code == 200
        assert "worksphere_ai_auth_denied_total" in m.text


@pytest.mark.asyncio
async def test_all_analytics_endpoints_require_hmac():
    payload = {
        "orgId": "acme",
        "summary": {"total_tasks": 10, "completed_tasks": 5, "blocked_tasks": 2, "overdue_tasks": 3, "avg_cycle_hours": 18.2},
    }
    raw, headers = _sign(payload)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        for path in ("/v1/analytics/project-health", "/v1/analytics/cycle-time", "/v1/analytics/delivery"):
            assert (await client.post(path, content=raw, headers={"Content-Type": "application/json"})).status_code == 401
            ok = await client.post(path, content=raw, headers=headers)
            assert ok.status_code == 200
        ct = (await client.post("/v1/analytics/cycle-time", content=raw, headers=headers)).json()
        assert ct["within_sla"] is True
        dv = (await client.post("/v1/analytics/delivery", content=raw, headers=headers)).json()
        assert dv["delivery_risk"] == "high"


@pytest.mark.asyncio
async def test_def01_ai_and_agent_routes_block_unauthenticated_calls():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        assert (await client.post("/v1/ai/query", json={"org_id": "acme", "role": "team_member", "query": "hi"})).status_code == 401
        assert (await client.post("/v1/ai/classify", json={"org_id": "acme", "title": "Auth bug"})).status_code == 401
        assert (await client.post("/v1/agent/run", json={"org_id": "acme", "user_id": "u", "role": "team_member", "goal": "test", "idempotency_key": "k-unauth"})).status_code == 401
        assert (await client.get("/v1/agent/runs/nonexistent")).status_code == 401


@pytest.mark.asyncio
async def test_grounded_qa_tenant_isolation_and_fallback():
    records = [
        {"source_id": "CORE-1", "org_id": "acme", "title": "Auth Fix", "content": "JWT rotation hardening.", "allowed_roles": ["team_member"]},
        {"source_id": "NOVA-1", "org_id": "nova", "title": "Secret Pricing", "content": "$99,999 Helios", "allowed_roles": ["team_member"]},
    ]
    raw_iso, h_iso = _sign({"org_id": "acme", "role": "team_member", "query": "Secret Pricing Helios", "records": records})
    raw_deg, h_deg = _sign({"org_id": "acme", "role": "team_member", "query": "Auth Fix", "records": records, "simulate_provider_failure": True})
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.post("/v1/ai/query", content=raw_iso, headers=h_iso)
        assert res.status_code == 200
        assert res.json()["evidence_insufficient"] is True
        assert "$99,999" not in res.json()["answer"]

        degraded = await client.post("/v1/ai/query", content=raw_deg, headers=h_deg)
        assert degraded.status_code == 200
        assert degraded.json()["degraded"] is True


@pytest.mark.asyncio
async def test_agent_workflow_hitl_approval_and_idempotency():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        r1, h1 = _sign({
            "org_id": "acme", "user_id": "u-mem", "role": "team_member",
            "goal": "Update status of CORE-105 to done", "task_key": "CORE-105",
            "target_status": "done", "idempotency_key": "idem-deny-1",
        })
        assert (await client.post("/v1/agent/run", content=r1, headers=h1)).json()["status"] == "escalated"

        r2, h2 = _sign({
            "org_id": "acme", "user_id": "u-pm", "role": "project_manager",
            "goal": "Update status of CORE-105 to in_review", "task_key": "CORE-105",
            "target_status": "in_review", "idempotency_key": "idem-approve-1",
        })
        paused = (await client.post("/v1/agent/run", content=r2, headers=h2)).json()
        assert paused["status"] == "awaiting_approval"

        dup = (await client.post("/v1/agent/run", content=r2, headers=h2)).json()
        assert dup["run_id"] == paused["run_id"]

        r3, h3 = _sign({
            "org_id": "acme", "user_id": "u-pm", "role": "project_manager",
            "goal": "Update status of CORE-105 to in_review", "task_key": "CORE-105",
            "target_status": "in_review", "idempotency_key": "idem-approve-1", "approved": True,
        })
        done = (await client.post("/v1/agent/run", content=r3, headers=h3)).json()
        assert done["status"] == "completed"
