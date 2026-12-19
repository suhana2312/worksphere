from __future__ import annotations

from datetime import datetime
from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator


class ActivityRecord(BaseModel):
    org_id: str = Field(min_length=1, max_length=80)
    task_key: str = Field(min_length=2, max_length=40)
    assignee: str = Field(min_length=1, max_length=120)
    status: Literal["backlog", "todo", "in_progress", "in_review", "blocked", "done"]
    priority: Literal["low", "medium", "high", "critical"] = "medium"
    event_time: datetime
    due_date: Optional[datetime] = None
    cycle_hours: Optional[float] = Field(default=None, ge=0)

    @field_validator("task_key")
    @classmethod
    def normalize_key(cls, v: str) -> str:
        return v.strip().upper()


class KnowledgeDocument(BaseModel):
    id: str = Field(min_length=1, max_length=120)
    org_id: str = Field(min_length=1, max_length=80)
    source_type: Literal["project", "task", "comment", "milestone", "wiki", "policy"] = "task"
    title: str = Field(min_length=1, max_length=255)
    content: str = Field(min_length=1)
    allowed_roles: list[str] = Field(
        default_factory=lambda: ["platform_admin", "org_owner", "project_manager", "team_member", "auditor"]
    )
    updated_at: Optional[str] = None


class KnowledgeChunk(BaseModel):
    chunk_id: str
    org_id: str
    source_id: str
    source_type: str
    chunk_index: int
    content: str
    content_hash: str
    token_count: int
    embedding_version: str
    embedding: list[float]
    allowed_roles: list[str]
