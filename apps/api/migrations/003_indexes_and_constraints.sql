-- WorkSphere Migration 003: Performance Indexes & Query-Pattern Optimization
-- Composite indexes always lead with org_id to accelerate tenant-isolated queries.

CREATE INDEX IF NOT EXISTS idx_memberships_org_role ON memberships(org_id, role);
CREATE INDEX IF NOT EXISTS idx_memberships_user ON memberships(user_id);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_family ON refresh_tokens(family_id);
CREATE INDEX IF NOT EXISTS idx_invitations_org_status ON invitations(org_id, status);
CREATE INDEX IF NOT EXISTS idx_projects_org_status ON projects(org_id, status) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_milestones_project ON milestones(org_id, project_id);

CREATE INDEX IF NOT EXISTS idx_tasks_org_project_status ON tasks(org_id, project_id, status) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_tasks_org_assignee ON tasks(org_id, assignee_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_tasks_org_due_open ON tasks(org_id, due_date) WHERE deleted_at IS NULL AND status <> 'done';
CREATE INDEX IF NOT EXISTS idx_tasks_parent ON tasks(parent_task_id) WHERE parent_task_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_comments_task ON comments(org_id, task_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_attachments_task ON attachments(org_id, task_id);
CREATE INDEX IF NOT EXISTS idx_activity_org_task_time ON activity_events(org_id, task_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_org_project_time ON activity_events(org_id, project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_user_unread ON notifications(org_id, user_id, created_at DESC) WHERE read_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_audit_org_time ON audit_events(org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_workflow_rules_org_trigger ON workflow_rules(org_id, trigger_event) WHERE is_active = TRUE;

CREATE INDEX IF NOT EXISTS idx_job_queue_pending ON job_queue(queue_name, status, run_after) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_failed_jobs_status ON failed_jobs(org_id, status, failed_at DESC);

CREATE INDEX IF NOT EXISTS idx_ai_docs_org_active ON ai_documents(org_id, source_type) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_ai_chunks_org_active ON ai_chunks(org_id, embedding_version) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_ai_chunks_fts ON ai_chunks USING GIN(search_vector);
CREATE INDEX IF NOT EXISTS idx_ai_chunks_roles ON ai_chunks USING GIN(allowed_roles);
CREATE INDEX IF NOT EXISTS idx_ai_request_logs_org_time ON ai_request_logs(org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_runs_org_status ON agent_runs(org_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_approvals_org_pending ON agent_approvals(org_id, status) WHERE status = 'pending';
