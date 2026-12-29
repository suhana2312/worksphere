import { MCP_TOOLS } from '../ai/mcp';

const bearer = [{ bearerAuth: [] }];

export const openApiSpec = {
  openapi: '3.1.0',
  info: {
    title: 'WorkSphere Core API',
    version: '1.1.0',
    description:
      'Multi-tenant Project Management & Workflow Automation REST API with JWT refresh rotation, RBAC across 5 roles, optimistic concurrency (409), HMAC webhooks, durable job queue/DLQ, hybrid vector+FTS AI Q&A, MCP tool calling, and human-in-the-loop approvals.',
    contact: {
      name: 'Suhana Krishna',
      url: 'https://github.com/suhana2312',
    },
  },
  servers: [
    { url: 'http://localhost:8080/api/v1', description: 'Local Caddy Reverse Proxy (Recommended)' },
    { url: 'http://localhost:4000/api/v1', description: 'Direct Express API Server' },
  ],
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      webhookHmac: { type: 'apiKey', in: 'header', name: 'x-worksphere-signature' },
    },
    schemas: {
      ApiError: {
        type: 'object',
        properties: {
          success: { type: 'boolean', example: false },
          error: {
            type: 'object',
            properties: {
              code: { type: 'string', example: 'VALIDATION_ERROR' },
              message: { type: 'string', example: 'Invalid request input' },
              details: { type: 'array', items: { type: 'object' } },
            },
          },
          meta: { type: 'object', properties: { requestId: { type: 'string' } } },
        },
      },
      TaskUpdateRequest: {
        type: 'object',
        required: ['version'],
        properties: {
          version: { type: 'integer', example: 1, description: 'Optimistic concurrency version (409 on stale write).' },
          title: { type: 'string' },
          status: { type: 'string', enum: ['backlog', 'todo', 'in_progress', 'in_review', 'blocked', 'done'] },
          priority: { type: 'string', enum: ['low', 'medium', 'high', 'critical'] },
        },
      },
    },
  },
  paths: {
    // Auth
    '/auth/register': { post: { tags: ['Auth'], summary: 'Register new organization & owner', responses: { '201': { description: 'Created' }, '409': { description: 'Email exists' } } } },
    '/auth/login': { post: { tags: ['Auth'], summary: 'Login (rate limited: 20/min)', responses: { '200': { description: 'JWT + rotating refresh token' }, '401': { description: 'Invalid credentials' }, '429': { description: 'Rate limited' } } } },
    '/auth/refresh': { post: { tags: ['Auth'], summary: 'Rotate refresh token (revokes family on reuse)', responses: { '200': { description: 'Rotated pair' }, '401': { description: 'Revoked/reused token' } } } },
    '/auth/logout': { post: { tags: ['Auth'], security: bearer, summary: 'Revoke refresh token session', responses: { '200': { description: 'Logged out' } } } },
    '/auth/me': { get: { tags: ['Auth'], security: bearer, summary: 'Get authenticated caller identity', responses: { '200': { description: 'Current user' } } } },

    // Organizations, Members, Invitations & Teams
    '/orgs': { get: { tags: ['Organizations'], security: bearer, summary: 'List all tenants (platform_admin only)', responses: { '200': { description: 'Organizations' }, '403': { description: 'Forbidden' } } } },
    '/orgs/current': {
      get: { tags: ['Organizations'], security: bearer, summary: 'Get current organization settings', responses: { '200': { description: 'Organization' } } },
      patch: { tags: ['Organizations'], security: bearer, summary: 'Update org name or AI feature flag', responses: { '200': { description: 'Updated' } } },
    },
    '/orgs/members': { get: { tags: ['Organizations'], security: bearer, summary: 'List organization members', responses: { '200': { description: 'Members' } } } },
    '/orgs/invitations': {
      get: { tags: ['Invitations'], security: bearer, summary: 'List pending/past invitations', responses: { '200': { description: 'Invitations' } } },
      post: { tags: ['Invitations'], security: bearer, summary: 'Create & email invitation token', responses: { '201': { description: 'Invitation created' } } },
    },
    '/orgs/invitations/accept': { post: { tags: ['Invitations'], summary: 'Accept invitation token (public endpoint)', responses: { '200': { description: 'Accepted & joined org' }, '404': { description: 'Invalid/expired token' } } } },
    '/orgs/invitations/{id}': { delete: { tags: ['Invitations'], security: bearer, summary: 'Revoke pending invitation', responses: { '200': { description: 'Revoked' } } } },
    '/orgs/teams': {
      get: { tags: ['Teams'], security: bearer, summary: 'List tenant teams', responses: { '200': { description: 'Teams' } } },
      post: { tags: ['Teams'], security: bearer, summary: 'Create team', responses: { '201': { description: 'Created' } } },
    },

    // Projects, Milestones, Tasks, Comments, Attachments & Activity
    '/projects': {
      get: { tags: ['Projects'], security: bearer, summary: 'List projects (paginated, filter by status)', parameters: [{ name: 'page', in: 'query', schema: { type: 'integer' } }, { name: 'limit', in: 'query', schema: { type: 'integer' } }], responses: { '200': { description: 'Projects' } } },
      post: { tags: ['Projects'], security: bearer, summary: 'Create project', responses: { '201': { description: 'Created' } } },
    },
    '/projects/{projectId}': {
      get: { tags: ['Projects'], security: bearer, summary: 'Get project with milestones', responses: { '200': { description: 'Project details' }, '404': { description: 'Not found' } } },
      patch: { tags: ['Projects'], security: bearer, summary: 'Update project', responses: { '200': { description: 'Updated' } } },
      delete: { tags: ['Projects'], security: bearer, summary: 'Soft-delete project', responses: { '200': { description: 'Deleted' } } },
    },
    '/projects/{projectId}/milestones': { post: { tags: ['Milestones'], security: bearer, summary: 'Create project milestone', responses: { '201': { description: 'Created' } } } },
    '/tasks': {
      get: { tags: ['Tasks'], security: bearer, summary: 'List tasks (paginated, filter by projectId/status/priority/q)', responses: { '200': { description: 'Tasks' } } },
      post: { tags: ['Tasks'], security: bearer, summary: 'Create task or subtask (tenant FK checked + auto AI re-index)', responses: { '201': { description: 'Created' } } },
    },
    '/tasks/{taskId}': {
      get: { tags: ['Tasks'], security: bearer, summary: 'Get task with subtasks, comments, attachments & activity', responses: { '200': { description: 'Task detail' } } },
      patch: { tags: ['Tasks'], security: bearer, summary: 'Update task with optimistic concurrency (409 on stale version)', requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/TaskUpdateRequest' } } } }, responses: { '200': { description: 'Updated' }, '409': { description: 'Stale version conflict' } } },
      delete: { tags: ['Tasks'], security: bearer, summary: 'Soft-delete task & revoke AI chunks', responses: { '200': { description: 'Deleted' } } },
    },
    '/tasks/{taskId}/comments': { post: { tags: ['Comments'], security: bearer, summary: 'Post comment on task', responses: { '201': { description: 'Comment added' } } } },
    '/tasks/{taskId}/attachments': { post: { tags: ['Attachments'], security: bearer, summary: 'Upload attachment (<=5MB)', responses: { '201': { description: 'Uploaded' } } } },
    '/tasks/{taskId}/attachments/{attId}': { get: { tags: ['Attachments'], security: bearer, summary: 'Download tenant-scoped attachment safely', responses: { '200': { description: 'Binary download' } } } },
    '/activity': { get: { tags: ['Activity'], security: bearer, summary: 'List recent organization activity events', responses: { '200': { description: 'Activity timeline' } } } },

    // Workflows, Notifications, Audit, DLQ, Billing & Webhooks
    '/workflows': {
      get: { tags: ['Workflows'], security: bearer, summary: 'List automation rules', responses: { '200': { description: 'Rules' } } },
      post: { tags: ['Workflows'], security: bearer, summary: 'Create automation rule', responses: { '201': { description: 'Created' } } },
    },
    '/notifications': { get: { tags: ['Notifications'], security: bearer, summary: 'List caller notifications', responses: { '200': { description: 'Notifications' } } } },
    '/notifications/{id}/read': { post: { tags: ['Notifications'], security: bearer, summary: 'Mark notification read', responses: { '200': { description: 'Updated' } } } },
    '/audit-logs': { get: { tags: ['Audit'], security: bearer, summary: 'List compliance audit trail', responses: { '200': { description: 'Audit logs' } } } },
    '/jobs/dead-letter': { get: { tags: ['Jobs'], security: bearer, summary: 'List failed DLQ jobs', responses: { '200': { description: 'Failed jobs' } } } },
    '/jobs/dead-letter/{id}/retry': { post: { tags: ['Jobs'], security: bearer, summary: 'Re-queue DLQ job for retry', responses: { '200': { description: 'Retried' } } } },
    '/jobs/overdue-scan': { post: { tags: ['Jobs'], security: bearer, summary: 'Enqueue idempotent overdue reminder scan', responses: { '202': { description: 'Queued' } } } },
    '/billing': { get: { tags: ['Billing'], security: bearer, summary: 'Get sandbox subscription status', responses: { '200': { description: 'Subscription' } } } },
    '/billing/plan': { post: { tags: ['Billing'], security: bearer, summary: 'Switch sandbox billing plan', responses: { '200': { description: 'Updated' } } } },
    '/webhooks/{provider}': { post: { tags: ['Webhooks'], security: [{ webhookHmac: [] }], summary: 'HMAC-verified idempotent webhook ingress', responses: { '202': { description: 'Processed' }, '200': { description: 'Duplicate ignored' }, '401': { description: 'Bad HMAC' } } } },

    // Analytics, AI, Conversations, MCP & HITL Approvals
    '/analytics/overview': { get: { tags: ['Analytics'], security: bearer, summary: 'Aggregated health, workload, cycle-time & delivery analytics (FastAPI proxy with SQL fallback)', responses: { '200': { description: 'Overview' } } } },
    '/ai/status': { get: { tags: ['AI & Agentic'], security: bearer, summary: 'Get AI feature flag, provider & prompt version', responses: { '200': { description: 'Status' } } } },
    '/ai/query': { post: { tags: ['AI & Agentic'], security: bearer, summary: 'Hybrid vector+FTS grounded Q&A (SSE streaming supported, rate-limited, conversation ownership enforced)', responses: { '200': { description: 'Answer or safe refusal' }, '429': { description: 'Rate limited' }, '503': { description: 'AI disabled' } } } },
    '/ai/conversations': { get: { tags: ['AI & Agentic'], security: bearer, summary: 'List caller AI conversations', responses: { '200': { description: 'Conversations' } } } },
    '/ai/conversations/{id}/messages': { get: { tags: ['AI & Agentic'], security: bearer, summary: 'Get messages for owned conversation', responses: { '200': { description: 'Messages' } } } },
    '/ai/messages/{id}/feedback': { post: { tags: ['AI & Agentic'], security: bearer, summary: 'Submit thumbs rating & correction note', responses: { '200': { description: 'Recorded' } } } },
    '/ai/observability': { get: { tags: ['AI & Agentic'], security: bearer, summary: 'AI latency, tokens, cost, blocked & fallback metrics', responses: { '200': { description: 'Metrics' } } } },
    '/mcp/tools': { get: { tags: ['AI & Agentic'], security: bearer, summary: 'List allowlisted MCP tools & JSON schemas', responses: { '200': { description: 'Tools' } } } },
    '/mcp/call': { post: { tags: ['AI & Agentic'], security: bearer, summary: 'Invoke allowlisted MCP tool (write tools create approval)', responses: { '200': { description: 'Result' }, '403': { description: 'Blocked tool or missing scope' } } } },
    '/approvals': { get: { tags: ['AI & Agentic'], security: bearer, summary: 'List human-in-the-loop agent approvals', responses: { '200': { description: 'Approvals' } } } },
    '/approvals/{id}/decide': { post: { tags: ['AI & Agentic'], security: bearer, summary: 'Approve or reject agent action (optimistic version & transition checked)', responses: { '200': { description: 'Decided/Executed' }, '409': { description: 'Conflict/Already decided' } } } },
  },
  'x-worksphere-mcp-tools': MCP_TOOLS,
};
