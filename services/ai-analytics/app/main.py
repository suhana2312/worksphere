"""WorkSphere FastAPI Analytics, RAG Model & Bounded Agent Service (Hardened v1.1).

Security fixes applied (Audit DEF-01):
- ALL /v1/analytics/*, /v1/ai/*, and /v1/agent/* endpoints require HMAC service-to-service auth.
- Added in-process per-client rate limiting middleware.
- Added /v1/analytics/delivery and /v1/analytics/cycle-time endpoints.
"""
from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import time
from collections import defaultdict
from typing import Optional

from fastapi import Depends, FastAPI, Header, HTTPException, Request, Response
from fastapi.responses import JSONResponse, PlainTextResponse

from .engine import AGENT_CHECKPOINTS, execute_agent_workflow, run_grounded_qa
from .schemas import (
    AgentRunRequest,
    AgentState,
    ClassifyTaskRequest,
    ClassifyTaskResponse,
    GroundedQARequest,
    GroundedQAResponse,
    ProjectHealthRequest,
    WorkloadRequest,
    settings,
)

app = FastAPI(
    title="WorkSphere Analytics & AI Service",
    version="1.1.0",
    description=(
        "Independently deployable FastAPI service providing HMAC-authenticated project health, workload, "
        "cycle-time, and delivery analytics; tenant/role-scoped RAG Q&A with cosine similarity; "
        "bounded stateful agent workflows; and Prometheus observability."
    ),
)

_semaphore = asyncio.Semaphore(settings.max_concurrency)
_rate_buckets: dict[str, list[float]] = defaultdict(list)
_RATE_LIMIT_PER_MIN = 120
_metrics = {"requests": 0, "ai_queries": 0, "ai_blocked": 0, "ai_degraded": 0, "agent_runs": 0, "auth_denied": 0}


async def verify_service_signature(
    request: Request,
    x_service_timestamp: Optional[str] = Header(default=None),
    x_service_signature: Optional[str] = Header(default=None),
) -> None:
    """Authenticate service-to-service calls using HMAC-SHA256."""
    if not x_service_signature or not x_service_timestamp:
        _metrics["auth_denied"] += 1
        raise HTTPException(status_code=401, detail="Missing service authentication headers")
    body = (await request.body()).decode("utf-8")
    expected = hmac.new(
        settings.service_auth_secret.encode("utf-8"),
        f"{x_service_timestamp}.{body}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    if not hmac.compare_digest(expected, x_service_signature):
        _metrics["auth_denied"] += 1
        raise HTTPException(status_code=401, detail="Invalid service HMAC signature")


@app.middleware("http")
async def track_metrics_and_rate_limit(request: Request, call_next):
    _metrics["requests"] += 1
    if request.url.path not in ("/health", "/ready", "/metrics"):
        client_ip = request.client.host if request.client else "unknown"
        now = time.time()
        _rate_buckets[client_ip] = [t for t in _rate_buckets[client_ip] if now - t < 60]
        if len(_rate_buckets[client_ip]) >= _RATE_LIMIT_PER_MIN:
            return JSONResponse(status_code=429, content={"detail": "Rate limit exceeded"})
        _rate_buckets[client_ip].append(now)

    t0 = time.perf_counter()
    response: Response = await call_next(request)
    response.headers["X-Latency-Ms"] = str(round((time.perf_counter() - t0) * 1000, 2))
    response.headers["X-Prompt-Version"] = settings.prompt_version
    return response


@app.get("/")
async def root():
    return {
        "service": "WorkSphere Analytics & AI Service",
        "version": "1.1.0",
        "status": "ok",
        "docs": "/docs",
        "openapi": "/openapi.json",
        "health": "/health",
        "ready": "/ready",
        "metrics": "/metrics",
        "note": "Internal /v1/* endpoints require HMAC-SHA256 service-to-service authentication.",
    }


@app.get("/health")
async def health():
    return {
        "status": "ok",
        "service": "worksphere-ai-analytics",
        "version": "1.1.0",
        "ai_enabled": settings.ai_enabled,
        "provider": settings.ai_provider,
        "prompt_version": settings.prompt_version,
    }


@app.get("/ready")
async def ready():
    return {"status": "ready", "max_concurrency": settings.max_concurrency}


@app.get("/metrics", response_class=PlainTextResponse)
async def metrics():
    return "\n".join(
        [
            "# HELP worksphere_ai_service_requests_total Total FastAPI requests",
            "# TYPE worksphere_ai_service_requests_total counter",
            f"worksphere_ai_service_requests_total {_metrics['requests']}",
            f"worksphere_ai_queries_total {_metrics['ai_queries']}",
            f"worksphere_ai_blocked_total {_metrics['ai_blocked']}",
            f"worksphere_ai_degraded_total {_metrics['ai_degraded']}",
            f"worksphere_agent_runs_total {_metrics['agent_runs']}",
            f"worksphere_ai_auth_denied_total {_metrics['auth_denied']}",
            "",
        ]
    )


@app.post("/v1/analytics/project-health", dependencies=[Depends(verify_service_signature)])
async def project_health(req: ProjectHealthRequest):
    s = req.summary
    total = max(1, s.total_tasks)
    completion_rate = round((s.completed_tasks / total) * 100, 1)
    overdue_ratio = round(s.overdue_tasks / total, 3)
    blocked_ratio = round(s.blocked_tasks / total, 3)
    score = max(0, min(100, round(100 - overdue_ratio * 60 - blocked_ratio * 45)))
    status = "healthy" if score >= 80 else ("at_risk" if score >= 50 else "critical")
    anomalies = []
    if overdue_ratio >= 0.25:
        anomalies.append("High overdue task ratio (>=25%) threatening milestone commitments.")
    if blocked_ratio >= 0.20:
        anomalies.append("Elevated blocker concentration (>=20%) requiring triage.")
    return {
        "org_id": req.orgId,
        "health_score": score,
        "health_status": status,
        "completion_rate_pct": completion_rate,
        "overdue_ratio": overdue_ratio,
        "blocked_ratio": blocked_ratio,
        "avg_cycle_hours": s.avg_cycle_hours,
        "anomalies": anomalies,
    }


@app.post("/v1/analytics/workload", dependencies=[Depends(verify_service_signature)])
async def workload_balance(req: WorkloadRequest):
    overloaded = [
        {"assignee": item.assignee, "open_tasks": item.assigned_tasks - item.completed_tasks}
        for item in req.items
        if (item.assigned_tasks - item.completed_tasks) >= 5 or item.blocked_tasks >= 2
    ]
    return {"org_id": req.orgId, "team_size": len(req.items), "overloaded_members": overloaded}


@app.post("/v1/analytics/cycle-time", dependencies=[Depends(verify_service_signature)])
async def cycle_time_analytics(req: ProjectHealthRequest):
    s = req.summary
    sla_target_hours = 48.0
    avg = s.avg_cycle_hours
    band = "fast" if avg <= 24 else ("normal" if avg <= sla_target_hours else "slow")
    return {
        "org_id": req.orgId,
        "avg_cycle_hours": avg,
        "sla_target_hours": sla_target_hours,
        "within_sla": avg <= sla_target_hours,
        "performance_band": band,
    }


@app.post("/v1/analytics/delivery", dependencies=[Depends(verify_service_signature)])
async def delivery_analytics(req: ProjectHealthRequest):
    s = req.summary
    total = max(1, s.total_tasks)
    on_time_estimate = max(0, s.total_tasks - s.overdue_tasks)
    return {
        "org_id": req.orgId,
        "total_tasks": s.total_tasks,
        "completed_tasks": s.completed_tasks,
        "overdue_tasks": s.overdue_tasks,
        "on_time_ratio_pct": round((on_time_estimate / total) * 100, 1),
        "throughput_pct": round((s.completed_tasks / total) * 100, 1),
        "delivery_risk": "high" if s.overdue_tasks / total >= 0.25 else ("medium" if s.overdue_tasks > 0 else "low"),
    }


@app.post("/v1/ai/query", response_model=GroundedQAResponse, dependencies=[Depends(verify_service_signature)])
async def ai_query(req: GroundedQARequest):
    if not settings.ai_enabled:
        raise HTTPException(status_code=503, detail="AI service disabled via feature flag")
    _metrics["ai_queries"] += 1
    async with _semaphore:
        try:
            result = await asyncio.wait_for(run_grounded_qa(req), timeout=settings.timeout_seconds)
        except asyncio.TimeoutError:
            _metrics["ai_degraded"] += 1
            raise HTTPException(status_code=504, detail="AI inference timed out safely")
    if result.blocked:
        _metrics["ai_blocked"] += 1
    if result.degraded:
        _metrics["ai_degraded"] += 1
    return result


@app.post("/v1/ai/classify", response_model=ClassifyTaskResponse, dependencies=[Depends(verify_service_signature)])
async def classify_task(req: ClassifyTaskRequest):
    text = f"{req.title} {req.description}".lower()
    if any(k in text for k in ("outage", "security", "breach", "critical", "duplicate", "data loss", "auth")):
        priority, risk = "critical", "high"
    elif any(k in text for k in ("blocked", "deadline", "overdue", "concurrency", "migration")):
        priority, risk = "high", "medium"
    elif any(k in text for k in ("docs", "readme", "typo", "copy")):
        priority, risk = "low", "low"
    else:
        priority, risk = "medium", "low"

    labels = []
    for kw, label in [
        ("auth", "security"),
        ("jwt", "security"),
        ("webhook", "integrations"),
        ("backup", "reliability"),
        ("concurrency", "capstone"),
        ("api", "backend"),
    ]:
        if kw in text and label not in labels:
            labels.append(label)

    return ClassifyTaskResponse(
        suggested_priority=priority,
        risk_level=risk,
        recommended_labels=labels or ["general"],
        summary=f"Suggested {priority} priority ({risk} risk) for: {req.title[:80]}",
        confidence=0.78,
    )


@app.post("/v1/agent/run", response_model=AgentState, dependencies=[Depends(verify_service_signature)])
async def agent_run(req: AgentRunRequest):
    if not settings.ai_enabled:
        raise HTTPException(status_code=503, detail="Agent workflow disabled via feature flag")
    _metrics["agent_runs"] += 1
    return execute_agent_workflow(req)


@app.get("/v1/agent/runs/{run_id}", response_model=AgentState, dependencies=[Depends(verify_service_signature)])
async def get_agent_run(run_id: str):
    if run_id not in AGENT_CHECKPOINTS:
        raise HTTPException(status_code=404, detail="Agent run not found")
    return AGENT_CHECKPOINTS[run_id]


def export_openapi_schema(out_path: str) -> None:
    with open(out_path, "w", encoding="utf-8") as fh:
        json.dump(app.openapi(), fh, indent=2)
