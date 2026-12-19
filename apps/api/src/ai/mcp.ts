import { z } from 'zod';
import { AuthUser, Permission, TASK_STATUSES, hasPermission } from '@worksphere/shared';
import { query, withTransaction } from '../db/pool';
import { Errors } from '../lib/errors';
import { ALLOWED_MCP_TOOLS, sanitizeOutputText } from './guardrails';

export interface McpToolDefinition {
  name: string;
  description: string;
  mode: 'read' | 'write';
  requiredPermission: Permission;
  requiresApproval: boolean;
  timeoutMs: number;
  inputSchema: Record<string, unknown>;
  errorContract: string[];
}

export const MCP_TOOLS: McpToolDefinition[] = [
  {
    name: 'search_project_tasks',
    description: 'Search tasks inside the caller organization matching text or status.',
    mode: 'read',
    requiredPermission: 'task:read',
    requiresApproval: false,
    timeoutMs: 3000,
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', maxLength: 120 },
        status: { type: 'string', enum: [...TASK_STATUSES] },
        limit: { type: 'integer', minimum: 1, maximum: 20, default: 5 },
      },
      additionalProperties: false,
    },
    errorContract: ['UNAUTHORIZED', 'FORBIDDEN', 'VALIDATION_ERROR'],
  },
  {
    name: 'get_project_health',
    description: 'Summarize task counts, overdue items, and blocked ratio for a tenant project.',
    mode: 'read',
    requiredPermission: 'analytics:read',
    requiresApproval: false,
    timeoutMs: 3000,
    inputSchema: {
      type: 'object',
      properties: {
        projectKey: { type: 'string', minLength: 1, maxLength: 20 },
      },
      required: ['projectKey'],
      additionalProperties: false,
    },
    errorContract: ['UNAUTHORIZED', 'FORBIDDEN', 'NOT_FOUND', 'VALIDATION_ERROR'],
  },
  {
    name: 'list_overdue_tasks',
    description: 'List overdue non-completed tasks visible to the caller organization.',
    mode: 'read',
    requiredPermission: 'task:read',
    requiresApproval: false,
    timeoutMs: 3000,
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'integer', minimum: 1, maximum: 25, default: 10 },
      },
      additionalProperties: false,
    },
    errorContract: ['UNAUTHORIZED', 'FORBIDDEN', 'VALIDATION_ERROR'],
  },
  {
    name: 'propose_task_status_update',
    description: 'Propose updating a task status. Creates a human-in-the-loop approval record instead of mutating directly.',
    mode: 'write',
    requiredPermission: 'task:update',
    requiresApproval: true,
    timeoutMs: 5000,
    inputSchema: {
      type: 'object',
      properties: {
        taskKey: { type: 'string', minLength: 1, maxLength: 32 },
        newStatus: { type: 'string', enum: [...TASK_STATUSES] },
        reason: { type: 'string', minLength: 5, maxLength: 400 },
        idempotencyKey: { type: 'string', minLength: 6, maxLength: 160 },
      },
      required: ['taskKey', 'newStatus', 'reason', 'idempotencyKey'],
      additionalProperties: false,
    },
    errorContract: ['UNAUTHORIZED', 'FORBIDDEN', 'NOT_FOUND', 'CONFLICT', 'VALIDATION_ERROR'],
  },
  {
    name: 'create_followup_task',
    description: 'Propose creating a follow-up task. Requires explicit human approval and an idempotency key.',
    mode: 'write',
    requiredPermission: 'task:create',
    requiresApproval: true,
    timeoutMs: 5000,
    inputSchema: {
      type: 'object',
      properties: {
        projectKey: { type: 'string', minLength: 1, maxLength: 20 },
        title: { type: 'string', minLength: 3, maxLength: 200 },
        priority: { type: 'string', enum: ['low', 'medium', 'high', 'critical'] },
        idempotencyKey: { type: 'string', minLength: 6, maxLength: 160 },
      },
      required: ['projectKey', 'title', 'priority', 'idempotencyKey'],
      additionalProperties: false,
    },
    errorContract: ['UNAUTHORIZED', 'FORBIDDEN', 'NOT_FOUND', 'CONFLICT', 'VALIDATION_ERROR'],
  },
];

const SearchArgsSchema = z.object({
  query: z.string().max(120).optional(),
  status: z.enum(TASK_STATUSES).optional(),
  limit: z.number().int().min(1).max(20).default(5),
}).strict();

const HealthArgsSchema = z.object({
  projectKey: z.string().min(1).max(20),
}).strict();

const OverdueArgsSchema = z.object({
  limit: z.number().int().min(1).max(25).default(10),
}).strict();

const ProposeStatusArgsSchema = z.object({
  taskKey: z.string().min(1).max(32),
  newStatus: z.enum(TASK_STATUSES),
  reason: z.string().min(5).max(400),
  idempotencyKey: z.string().min(6).max(160),
}).strict();

const CreateFollowupArgsSchema = z.object({
  projectKey: z.string().min(1).max(20),
  title: z.string().min(3).max(200),
  priority: z.enum(['low', 'medium', 'high', 'critical']),
  idempotencyKey: z.string().min(6).max(160),
}).strict();

export async function invokeMcpTool(
  user: AuthUser,
  toolName: string,
  rawArgs: unknown,
  requestId: string
): Promise<{ tool: string; mode: 'read' | 'write'; result: unknown }> {
  if (!ALLOWED_MCP_TOOLS.has(toolName)) {
    throw Errors.forbidden(`Tool "${toolName}" is not on the approved MCP allowlist`);
  }
  const def = MCP_TOOLS.find((t) => t.name === toolName);
  if (!def) throw Errors.notFound('MCP tool');
  if (!hasPermission(user.role, def.requiredPermission)) {
    throw Errors.forbidden(`Role ${user.role} lacks ${def.requiredPermission} for tool ${toolName}`);
  }

  if (toolName === 'search_project_tasks') {
    const args = SearchArgsSchema.parse(rawArgs ?? {});
    const params: unknown[] = [user.orgId];
    let sql = `SELECT id, task_key, title, status, priority, version, due_date FROM tasks WHERE org_id = $1 AND deleted_at IS NULL`;
    if (args.status) {
      params.push(args.status);
      sql += ` AND status = $${params.length}`;
    }
    if (args.query) {
      params.push(`%${args.query}%`);
      sql += ` AND (title ILIKE $${params.length} OR description ILIKE $${params.length})`;
    }
    params.push(args.limit);
    sql += ` ORDER BY updated_at DESC LIMIT $${params.length}`;
    const res = await query(sql, params);
    const sanitized = res.rows.map((r) => ({ ...r, title: sanitizeOutputText(String(r.title)) }));
    return { tool: toolName, mode: 'read', result: { count: sanitized.length, tasks: sanitized } };
  }

  if (toolName === 'get_project_health') {
    const args = HealthArgsSchema.parse(rawArgs ?? {});
    const res = await query(
      `SELECT p.key, p.name, p.status,
              COUNT(t.id)::int AS total_tasks,
              COUNT(t.id) FILTER (WHERE t.status = 'done')::int AS done_tasks,
              COUNT(t.id) FILTER (WHERE t.status = 'blocked')::int AS blocked_tasks,
              COUNT(t.id) FILTER (WHERE t.due_date < NOW() AND t.status <> 'done')::int AS overdue_tasks
       FROM projects p
       LEFT JOIN tasks t ON t.project_id = p.id AND t.deleted_at IS NULL
       WHERE p.org_id = $1 AND UPPER(p.key) = UPPER($2) AND p.deleted_at IS NULL
       GROUP BY p.id`,
      [user.orgId, args.projectKey]
    );
    if (res.rows.length === 0) throw Errors.notFound('Project');
    return { tool: toolName, mode: 'read', result: res.rows[0] };
  }

  if (toolName === 'list_overdue_tasks') {
    const args = OverdueArgsSchema.parse(rawArgs ?? {});
    const res = await query(
      `SELECT task_key, title, status, priority, due_date, version
       FROM tasks
       WHERE org_id = $1 AND deleted_at IS NULL AND status <> 'done' AND due_date < NOW()
       ORDER BY due_date ASC LIMIT $2`,
      [user.orgId, args.limit]
    );
    return { tool: toolName, mode: 'read', result: { count: res.rows.length, tasks: res.rows } };
  }

  // Write tools ALWAYS create a human-in-the-loop approval record (idempotent + audited)
  if (toolName === 'propose_task_status_update') {
    const args = ProposeStatusArgsSchema.parse(rawArgs ?? {});
    return withTransaction(async (client) => {
      const existing = await client.query(
        `SELECT id, status, tool_name FROM agent_approvals WHERE idempotency_key = $1 AND org_id = $2`,
        [args.idempotencyKey, user.orgId]
      );
      if (existing.rows.length > 0) {
        return { tool: toolName, mode: 'write', result: { approval: existing.rows[0], deduplicated: true } };
      }
      const taskRes = await client.query(
        `SELECT id, task_key, status, version FROM tasks WHERE org_id = $1 AND UPPER(task_key) = UPPER($2) AND deleted_at IS NULL`,
        [user.orgId, args.taskKey]
      );
      if (taskRes.rows.length === 0) throw Errors.notFound('Task');
      const task = taskRes.rows[0];

      const runRes = await client.query(
        `INSERT INTO agent_runs (org_id, user_id, workflow_name, current_node, status, step_count, max_steps, state_json, correlation_id)
         VALUES ($1, $2, 'mcp_status_update', 'human_approval_gate', 'awaiting_approval', 1, 4, $3::jsonb, $4)
         RETURNING id`,
        [user.orgId, user.id, JSON.stringify({ taskKey: task.task_key, targetStatus: args.newStatus }), requestId]
      );

      const approvalRes = await client.query(
        `INSERT INTO agent_approvals
           (org_id, agent_run_id, tool_name, proposed_args, risk_level, reason, status, requested_by, idempotency_key, compensating_action)
         VALUES ($1, $2, $3, $4::jsonb, 'medium', $5, 'pending', $6, $7, $8::jsonb)
         RETURNING id, status, tool_name, risk_level, created_at`,
        [
          user.orgId,
          runRes.rows[0].id,
          toolName,
          JSON.stringify({ taskId: task.id, taskKey: task.task_key, newStatus: args.newStatus, expectedVersion: task.version }),
          args.reason,
          user.id,
          args.idempotencyKey,
          JSON.stringify({ action: 'revert_task_status', taskId: task.id, previousStatus: task.status }),
        ]
      );

      await client.query(
        `INSERT INTO audit_events (org_id, actor_id, actor_role, action, resource_type, resource_id, outcome, request_id, details)
         VALUES ($1, $2, $3, 'mcp.approval_requested', 'agent_approval', $4, 'success', $5, $6::jsonb)`,
        [user.orgId, user.id, user.role, approvalRes.rows[0].id, requestId, JSON.stringify({ toolName, taskKey: task.task_key })]
      );

      return {
        tool: toolName,
        mode: 'write',
        result: { status: 'awaiting_human_approval', approval: approvalRes.rows[0] },
      };
    });
  }

  // create_followup_task
  const args = CreateFollowupArgsSchema.parse(rawArgs ?? {});
  return withTransaction(async (client) => {
    const existing = await client.query(
      `SELECT id, status, tool_name FROM agent_approvals WHERE idempotency_key = $1 AND org_id = $2`,
      [args.idempotencyKey, user.orgId]
    );
    if (existing.rows.length > 0) {
      return { tool: toolName, mode: 'write', result: { approval: existing.rows[0], deduplicated: true } };
    }
    const projRes = await client.query(
      `SELECT id, key FROM projects WHERE org_id = $1 AND UPPER(key) = UPPER($2) AND deleted_at IS NULL`,
      [user.orgId, args.projectKey]
    );
    if (projRes.rows.length === 0) throw Errors.notFound('Project');

    const runRes = await client.query(
      `INSERT INTO agent_runs (org_id, user_id, workflow_name, current_node, status, step_count, max_steps, state_json, correlation_id)
       VALUES ($1, $2, 'mcp_create_followup', 'human_approval_gate', 'awaiting_approval', 1, 4, $3::jsonb, $4)
       RETURNING id`,
      [user.orgId, user.id, JSON.stringify({ projectKey: projRes.rows[0].key, title: args.title }), requestId]
    );

    const approvalRes = await client.query(
      `INSERT INTO agent_approvals
         (org_id, agent_run_id, tool_name, proposed_args, risk_level, reason, status, requested_by, idempotency_key, compensating_action)
       VALUES ($1, $2, $3, $4::jsonb, 'medium', 'AI-proposed follow-up task requires human approval', 'pending', $5, $6, $7::jsonb)
       RETURNING id, status, tool_name, risk_level, created_at`,
      [
        user.orgId,
        runRes.rows[0].id,
        toolName,
        JSON.stringify({ projectId: projRes.rows[0].id, projectKey: projRes.rows[0].key, title: args.title, priority: args.priority }),
        user.id,
        args.idempotencyKey,
        JSON.stringify({ action: 'soft_delete_created_task' }),
      ]
    );

    return {
      tool: toolName,
      mode: 'write',
      result: { status: 'awaiting_human_approval', approval: approvalRes.rows[0] },
    };
  });
}
