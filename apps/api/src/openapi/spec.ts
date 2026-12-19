import { MCP_TOOLS } from '../ai/mcp';

export const openApiSpec = {
  openapi: '3.1.0',
  info: {
    title: 'WorkSphere Core API',
    version: '1.0.0',
    description:
      'Multi-tenant Project Management & Workflow Automation REST API with optimistic concurrency, HMAC webhooks, resilient job queues, grounded AI Q&A, MCP tool calling, and human-in-the-loop approvals.',
  },
  servers: [{ url: 'http://localhost:4000/api/v1', description: 'Local Development API' }],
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
          version: { type: 'integer', example: 1, description: 'Required for optimistic concurrency control (returns 409 on stale write).' },
          title: { type: 'string' },
          status: { type: 'string', enum: ['backlog', 'todo', 'in_progress', 'in_review', 'blocked', 'done'] },
          priority: { type: 'string', enum: ['low', 'medium', 'high', 'critical'] },
        },
      },
      AiQueryRequest: {
        type: 'object',
        required: ['query'],
        properties: {
          query: { type: 'string', example: 'Which tasks are currently blocked or overdue?' },
          stream: { type: 'boolean', default: false },
          conversationId: { type: 'string', format: 'uuid' },
        },
      },
    },
  },
  paths: {
    '/auth/login': {
      post: {
        summary: 'Authenticate and receive short-lived JWT + rotating refresh token',
        tags: ['Auth'],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['email', 'password'],
                properties: {
                  email: { type: 'string', example: 'owner@acme.dev' },
                  password: { type: 'string', example: 'WorkSphere!2026' },
                },
              },
            },
          },
        },
        responses: { '200': { description: 'Authenticated' }, '401': { description: 'Invalid credentials' } },
      },
    },
    '/auth/refresh': {
      post: {
        summary: 'Rotate refresh token (revokes entire token family on reuse)',
        tags: ['Auth'],
        responses: { '200': { description: 'Rotated token pair' }, '401': { description: 'Revoked or reused token' } },
      },
    },
    '/projects': {
      get: {
        summary: 'List tenant projects (paginated)',
        tags: ['Projects'],
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', default: 20 } },
          { name: 'status', in: 'query', schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'Paginated list of projects' } },
      },
    },
    '/tasks/{taskId}': {
      patch: {
        summary: 'Update task with optimistic concurrency version check',
        tags: ['Tasks'],
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'taskId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/TaskUpdateRequest' } } },
        },
        responses: {
          '200': { description: 'Updated task (version incremented)' },
          '409': { description: 'Stale version conflict — refresh and retry' },
        },
      },
    },
    '/webhooks/{provider}': {
      post: {
        summary: 'Receive HMAC-signed external webhook (idempotent deduplication)',
        tags: ['Integrations'],
        security: [{ webhookHmac: [] }],
        responses: {
          '202': { description: 'Webhook accepted and processed' },
          '200': { description: 'Duplicate event safely ignored' },
          '401': { description: 'Invalid HMAC signature' },
        },
      },
    },
    '/ai/query': {
      post: {
        summary: 'Grounded tenant- and role-scoped AI Q&A (supports SSE streaming, rate limited)',
        tags: ['AI & Agentic'],
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/AiQueryRequest' } } },
        },
        responses: {
          '200': { description: 'Grounded answer with citations or safe guardrail refusal' },
          '429': { description: 'Rate limit exceeded' },
          '503': { description: 'AI disabled or unavailable (core app unaffected)' },
        },
      },
    },
    '/mcp/tools': {
      get: {
        summary: 'List allowlisted MCP tools and machine-readable JSON schemas',
        tags: ['AI & Agentic'],
        security: [{ bearerAuth: [] }],
        responses: { '200': { description: 'Tool catalog' } },
      },
    },
    '/mcp/call': {
      post: {
        summary: 'Invoke allowlisted MCP tool (write tools require human approval)',
        tags: ['AI & Agentic'],
        security: [{ bearerAuth: [] }],
        responses: { '200': { description: 'Tool output or pending approval record' }, '403': { description: 'Tool blocked or unauthorized' } },
      },
    },
    '/approvals/{id}/decide': {
      post: {
        summary: 'Approve or reject a human-in-the-loop agent write action',
        tags: ['AI & Agentic'],
        security: [{ bearerAuth: [] }],
        responses: { '200': { description: 'Decision executed and audited' }, '409': { description: 'Already decided' } },
      },
    },
  },
  'x-worksphere-mcp-tools': MCP_TOOLS,
};
