"""Pydantic v2 contracts and security/config settings for WorkSphere FastAPI AI & Analytics."""
from __future__ import annotations

import os
from typing import Any, Literal, Optional

from pydantic import BaseModel, Field


class Settings(BaseModel):
    env: str = Field(default_factory=lambda: os.getenv("NODE_ENV", "development"))
    service_auth_secret: str = Field(
        default_factory=lambda: os.getenv("SERVICE_AUTH_SECRET", "dev-service-hmac-secret-change-in-prod-32c")
    )
    ai_enabled: bool = Field(default_factory=lambda: os.getenv("AI_ENABLED", "true").lower() == "true")
    ai_provider: str = Field(default_factory=lambda: os.getenv("AI_PROVIDER", "mock"))
    prompt_version: str = Field(default_factory=lambda: os.getenv("AI_PROMPT_VERSION", "v1.0.0"))
    max_concurrency: int = Field(default_factory=lambda: int(os.getenv("AI_MAX_CONCURRENCY", "4")))
    max_agent_steps: int = Field(default_factory=lambda: int(os.getenv("AI_MAX_AGENT_STEPS", "6")))
    timeout_seconds: float = Field(default_factory=lambda: float(os.getenv("AI_TIMEOUT_SECONDS", "8.0")))


settings = Settings()


class TaskSummaryInput(BaseModel):
    total_tasks: int = Field(ge=0)
    completed_tasks: int = Field(ge=0)
    blocked_tasks: int = Field(ge=0)
    overdue_tasks: int = Field(ge=0)
    avg_cycle_hours: float = Field(ge=0, default=0.0)


class ProjectHealthRequest(BaseModel):
    orgId: str = Field(min_length=1)
    summary: TaskSummaryInput


class WorkloadItem(BaseModel):
    assignee: str
    assigned_tasks: int = Field(ge=0)
    completed_tasks: int = Field(ge=0)
    blocked_tasks: int = Field(ge=0)


class WorkloadRequest(BaseModel):
    orgId: str
    items: list[WorkloadItem]


class KnowledgeDocRecord(BaseModel):
    source_id: str
    source_type: str = "task"
    org_id: str
    title: str
    content: str
    allowed_roles: list[str]
    revoked: bool = False


class GroundedQARequest(BaseModel):
    org_id: str
    role: str
    query: str = Field(min_length=2, max_length=2000)
    records: list[KnowledgeDocRecord] = Field(default_factory=list)
    simulate_provider_failure: bool = False


class CitationOut(BaseModel):
    source_id: str
    source_type: str
    title: str
    excerpt: str
    score: float = Field(ge=0.0, le=1.0)
    verified_record: bool = True


class GroundedQAResponse(BaseModel):
    answer: str
    confidence: float = Field(ge=0.0, le=1.0)
    is_suggestion: bool = True
    evidence_insufficient: bool = False
    blocked: bool = False
    block_reason: Optional[str] = None
    degraded: bool = False
    provider: str
    prompt_version: str
    citations: list[CitationOut] = Field(default_factory=list)
    latency_ms: float = 0.0
    tokens_estimated: int = 0


class ClassifyTaskRequest(BaseModel):
    org_id: str
    title: str = Field(min_length=2, max_length=240)
    description: str = Field(default="", max_length=4000)


class ClassifyTaskResponse(BaseModel):
    suggested_priority: Literal["low", "medium", "high", "critical"]
    risk_level: Literal["low", "medium", "high"]
    recommended_labels: list[str]
    summary: str
    confidence: float = Field(ge=0.0, le=1.0)
    is_suggestion: bool = True


class AgentRunRequest(BaseModel):
    org_id: str
    user_id: str
    role: str
    goal: str = Field(min_length=3, max_length=1000)
    task_key: Optional[str] = None
    target_status: Optional[str] = None
    max_steps: int = Field(default=6, ge=1, le=12)
    idempotency_key: str = Field(min_length=4, max_length=160)
    approved: Optional[bool] = None
    records: list[KnowledgeDocRecord] = Field(default_factory=list)


class AgentStepLog(BaseModel):
    step: int
    node: str
    outcome: str
    detail: str


class AgentState(BaseModel):
    run_id: str
    org_id: str
    user_id: str
    role: str
    goal: str
    idempotency_key: str
    current_node: str = "plan"
    status: Literal["running", "awaiting_approval", "completed", "failed", "escalated", "rejected"] = "running"
    step_count: int = 0
    max_steps: int = 6
    requires_approval: bool = False
    approved: Optional[bool] = None
    planned_tool: Optional[str] = None
    planned_args: dict[str, Any] = Field(default_factory=dict)
    citations: list[CitationOut] = Field(default_factory=list)
    final_message: str = ""
    history: list[AgentStepLog] = Field(default_factory=list)
