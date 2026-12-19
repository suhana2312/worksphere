-- WorkSphere Migration 002: AI-Ready Data Model, Embeddings, RAG & Agentic Workflow State
-- Supports pgvector when installed; falls back cleanly to JSONB float arrays on standard PG installs.

-- Attempt optional pgvector extension safely without aborting migration on non-pgvector hosts
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'vector') THEN
    CREATE EXTENSION IF NOT EXISTS vector;
  END IF;
END $$;

-- 1. Grounded Knowledge Documents (Tenant- and role-aware with retention & revocation)
CREATE TABLE IF NOT EXISTS ai_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  source_type VARCHAR(48) NOT NULL CHECK (source_type IN ('project', 'task', 'comment', 'milestone', 'wiki', 'policy')),
  source_id VARCHAR(120) NOT NULL,
  title VARCHAR(255) NOT NULL,
  content TEXT NOT NULL,
  content_hash VARCHAR(64) NOT NULL,
  access_scope VARCHAR(32) NOT NULL DEFAULT 'team_member' CHECK (
    access_scope IN ('platform_admin', 'org_owner', 'project_manager', 'team_member', 'auditor')
  ),
  allowed_roles TEXT[] NOT NULL DEFAULT ARRAY['platform_admin', 'org_owner', 'project_manager', 'team_member', 'auditor'],
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  embedding_version VARCHAR(48) NOT NULL DEFAULT 'det-v1',
  retention_until TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  indexed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (org_id, source_type, source_id)
);

-- 2. Document Chunks & Embeddings (JSONB vector works universally; vector column added on pgvector hosts)
CREATE TABLE IF NOT EXISTS ai_chunks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  document_id UUID NOT NULL REFERENCES ai_documents(id) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL,
  content TEXT NOT NULL,
  token_count INTEGER NOT NULL DEFAULT 0,
  embedding_version VARCHAR(48) NOT NULL DEFAULT 'det-v1',
  embedding_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  allowed_roles TEXT[] NOT NULL DEFAULT ARRAY['platform_admin', 'org_owner', 'project_manager', 'team_member', 'auditor'],
  source_ref VARCHAR(255) NOT NULL,
  retention_until TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  search_vector tsvector GENERATED ALWAYS AS (to_tsvector('english', content)) STORED,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (document_id, chunk_index)
);

-- 3. AI Conversations & Messages
CREATE TABLE IF NOT EXISTS ai_conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title VARCHAR(200) NOT NULL DEFAULT 'New Conversation',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ai_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  role VARCHAR(16) NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  content TEXT NOT NULL,
  citations JSONB NOT NULL DEFAULT '[]'::jsonb,
  confidence NUMERIC(4,3),
  feedback_rating SMALLINT CHECK (feedback_rating IN (-1, 1)),
  feedback_note TEXT,
  correlation_id VARCHAR(100),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. AI Request Metadata Logs (NO secrets, NO raw sensitive prompts/user PII)
CREATE TABLE IF NOT EXISTS ai_request_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID REFERENCES organizations(id) ON DELETE SET NULL,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  correlation_id VARCHAR(100) NOT NULL,
  provider VARCHAR(48) NOT NULL,
  model VARCHAR(80) NOT NULL,
  prompt_version VARCHAR(32) NOT NULL,
  operation VARCHAR(64) NOT NULL,
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  estimated_cost_usd NUMERIC(10,6) NOT NULL DEFAULT 0,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  status VARCHAR(24) NOT NULL CHECK (status IN ('success', 'fallback', 'blocked', 'error')),
  error_code VARCHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Bounded Stateful Agent Runs & Checkpoints
CREATE TABLE IF NOT EXISTS agent_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workflow_name VARCHAR(80) NOT NULL,
  current_node VARCHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL CHECK (
    status IN ('running', 'awaiting_approval', 'completed', 'failed', 'escalated', 'rejected')
  ),
  step_count INTEGER NOT NULL DEFAULT 0,
  max_steps INTEGER NOT NULL DEFAULT 6,
  state_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key VARCHAR(200) UNIQUE,
  correlation_id VARCHAR(100),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Human-in-the-Loop Agent Approvals (Consequential / Write actions)
CREATE TABLE IF NOT EXISTS agent_approvals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  agent_run_id UUID NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
  tool_name VARCHAR(80) NOT NULL,
  proposed_args JSONB NOT NULL,
  risk_level VARCHAR(16) NOT NULL CHECK (risk_level IN ('medium', 'high', 'critical')),
  reason TEXT NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'executed', 'expired')),
  requested_by UUID NOT NULL REFERENCES users(id),
  decided_by UUID REFERENCES users(id),
  decision_note TEXT,
  idempotency_key VARCHAR(200) UNIQUE,
  compensating_action JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_at TIMESTAMPTZ,
  executed_at TIMESTAMPTZ
);
