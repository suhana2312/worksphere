import { Router } from 'express';
import { z } from 'zod';
import { ALLOWED_TASK_TRANSITIONS, TaskStatus } from '@worksphere/shared';
import { config } from '../config/env';
import { query, withTransaction } from '../db/pool';
import { hmacSign } from '../lib/crypto';
import { Errors } from '../lib/errors';
import { sendSuccess } from '../lib/response';
import { authenticate, createRateLimiter, requirePermission } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import { inspectPromptInput } from '../ai/guardrails';
import { generateGroundedAnswer } from '../ai/provider';
import { MCP_TOOLS, invokeMcpTool } from '../ai/mcp';
import { retrieveAuthorizedChunksHybrid } from '../services/rag.service';

const router = Router();
router.use(authenticate);

const aiRateLimiter = createRateLimiter(config.AI_RATE_LIMIT_PER_MIN, 'ai');

// Helper for HMAC-signed calls to FastAPI analytics/AI service
async function callFastApiSigned(path: string, body: Record<string, unknown>) {
  const payload = JSON.stringify(body);
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = hmacSign(`${ts}.${payload}`, config.SERVICE_AUTH_SECRET);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1800);
  try {
    const resp = await fetch(`${config.AI_SERVICE_URL}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Service-Timestamp': ts,
        'X-Service-Signature': sig,
      },
      body: payload,
      signal: controller.signal,
    });
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Analytics proxy (FastAPI service with HMAC auth + graceful local SQL fallback)
router.get('/analytics/overview', requirePermission('analytics:read'), async (req, res, next) => {
  try {
    const [taskStats, workload] = await Promise.all([
      query(
        `SELECT
           COUNT(*)::int AS total_tasks,
           COUNT(*) FILTER (WHERE status = 'done')::int AS completed_tasks,
           COUNT(*) FILTER (WHERE status = 'blocked')::int AS blocked_tasks,
           COUNT(*) FILTER (WHERE status <> 'done' AND due_date < NOW())::int AS overdue_tasks,
           COALESCE(AVG(EXTRACT(EPOCH FROM (completed_at - COALESCE(started_at, created_at))) / 3600)
             FILTER (WHERE status = 'done' AND completed_at IS NOT NULL), 0)::numeric(10,1) AS avg_cycle_hours
         FROM tasks WHERE org_id = $1 AND deleted_at IS NULL`,
        [req.user!.orgId]
      ),
      query(
        `SELECT u.full_name,
                COUNT(t.id)::int AS assigned_tasks,
                COUNT(t.id) FILTER (WHERE t.status = 'done')::int AS completed_tasks,
                COUNT(t.id) FILTER (WHERE t.status = 'blocked')::int AS blocked_tasks
         FROM tasks t
         JOIN users u ON u.id = t.assignee_id
         WHERE t.org_id = $1 AND t.deleted_at IS NULL
         GROUP BY u.id, u.full_name
         ORDER BY assigned_tasks DESC`,
        [req.user!.orgId]
      ),
    ]);

    const [healthData, workloadData, cycleData, deliveryData] = await Promise.all([
      callFastApiSigned('/v1/analytics/project-health', { orgId: req.user!.orgId, summary: taskStats.rows[0] }),
      callFastApiSigned('/v1/analytics/workload', {
        orgId: req.user!.orgId,
        items: workload.rows.map((w) => ({
          assignee: String(w.full_name),
          assigned_tasks: Number(w.assigned_tasks),
          completed_tasks: Number(w.completed_tasks),
          blocked_tasks: Number(w.blocked_tasks),
        })),
      }),
      callFastApiSigned('/v1/analytics/cycle-time', { orgId: req.user!.orgId, summary: taskStats.rows[0] }),
      callFastApiSigned('/v1/analytics/delivery', { orgId: req.user!.orgId, summary: taskStats.rows[0] }),
    ]);

    if (healthData) {
      return sendSuccess(res, {
        source: 'connected',
        summary: taskStats.rows[0],
        workload: workload.rows,
        fastapi: healthData,
        workloadAnalysis: workloadData,
        cycleTime: cycleData,
        delivery: deliveryData,
      });
    }

    const s = taskStats.rows[0];
    const total = Number(s.total_tasks) || 1;
    const healthScore = Math.max(0, Math.min(100, Math.round(100 - (s.overdue_tasks / total) * 60 - (s.blocked_tasks / total) * 45)));
    return sendSuccess(res, {
      source: 'fallback_local_sql',
      summary: { ...s, health_score: healthScore },
      workload: workload.rows,
    });
  } catch (err) {
    next(err);
  }
});

// AI Status / Feature Flag
router.get('/ai/status', requirePermission('org:read'), async (req, res, next) => {
  try {
    const orgRes = await query<{ ai_enabled: boolean }>(`SELECT ai_enabled FROM organizations WHERE id = $1`, [req.user!.orgId]);
    const enabled = config.AI_ENABLED && Boolean(orgRes.rows[0]?.ai_enabled ?? true);
    return sendSuccess(res, {
      enabled,
      provider: config.AI_PROVIDER,
      promptVersion: config.AI_PROMPT_VERSION,
      maxAgentSteps: config.AI_MAX_AGENT_STEPS,
      rateLimitPerMin: config.AI_RATE_LIMIT_PER_MIN,
    });
  } catch (err) {
    next(err);
  }
});

// Grounded AI Q&A (supports JSON or SSE progressive streaming!)
const AskAiSchema = z.object({
  query: z.string().min(2).max(2000),
  conversationId: z.string().uuid().optional(),
  stream: z.boolean().optional(),
});

router.post('/ai/query', requirePermission('ai:use'), aiRateLimiter, validateBody(AskAiSchema), async (req, res, next) => {
  try {
    const orgRes = await query<{ ai_enabled: boolean }>(`SELECT ai_enabled FROM organizations WHERE id = $1`, [req.user!.orgId]);
    if (!config.AI_ENABLED || orgRes.rows[0]?.ai_enabled === false) {
      throw Errors.serviceUnavailable('AI assistant is currently disabled. Core WorkSphere workflows remain fully available.');
    }

    const { query: userQuery, conversationId, stream } = req.body as z.infer<typeof AskAiSchema>;
    const correlationId = String(res.locals.requestId);

    // AI Ext 04: Guardrail inspection before retrieval or LLM call
    const security = inspectPromptInput(userQuery);
    if (!security.allowed) {
      await query(
        `INSERT INTO ai_request_logs (org_id, user_id, correlation_id, provider, model, prompt_version, operation, status, error_code)
         VALUES ($1, $2, $3, $4, 'guardrail', $5, 'grounded_qa', 'blocked', $6)`,
        [req.user!.orgId, req.user!.id, correlationId, config.AI_PROVIDER, config.AI_PROMPT_VERSION, security.reason]
      ).catch(() => undefined);
      return sendSuccess(res, {
        blocked: true,
        reason: security.reason,
        answer: 'Request blocked by WorkSphere AI safety policy. Please rephrase using only authorized project management queries.',
        citations: [],
        confidence: 0,
        isSuggestion: true,
        correlationId,
      });
    }

    const citations = await retrieveAuthorizedChunksHybrid(req.user!.orgId, req.user!.role, security.sanitizedText);
    const llmResult = await generateGroundedAnswer({
      orgId: req.user!.orgId,
      userId: req.user!.id,
      correlationId,
      operation: 'grounded_qa',
      userQuery: security.sanitizedText,
      citations,
    });

    // Persist conversation & messages (STRICT ownership verification — fixes DEF-03)
    let convId = conversationId;
    if (convId) {
      const ownRes = await query<{ id: string }>(
        `SELECT id FROM ai_conversations WHERE id = $1 AND org_id = $2 AND user_id = $3`,
        [convId, req.user!.orgId, req.user!.id]
      );
      if (ownRes.rows.length === 0) {
        throw Errors.notFound('Conversation');
      }
      await query(`UPDATE ai_conversations SET updated_at = NOW() WHERE id = $1`, [convId]);
    } else {
      const cRes = await query<{ id: string }>(
        `INSERT INTO ai_conversations (org_id, user_id, title) VALUES ($1, $2, $3) RETURNING id`,
        [req.user!.orgId, req.user!.id, security.sanitizedText.slice(0, 80)]
      );
      convId = cRes.rows[0].id;
    }
    await query(
      `INSERT INTO ai_messages (conversation_id, org_id, role, content, correlation_id) VALUES ($1, $2, 'user', $3, $4)`,
      [convId, req.user!.orgId, security.sanitizedText, correlationId]
    );
    const msgRes = await query<{ id: string }>(
      `INSERT INTO ai_messages (conversation_id, org_id, role, content, citations, confidence, correlation_id)
       VALUES ($1, $2, 'assistant', $3, $4::jsonb, $5, $6)
       RETURNING id`,
      [convId, req.user!.orgId, llmResult.answer.answer, JSON.stringify(llmResult.answer.citations), llmResult.answer.confidence, correlationId]
    );

    const payload = {
      conversationId: convId,
      messageId: msgRes.rows[0].id,
      ...llmResult.answer,
      provider: llmResult.provider,
      model: llmResult.model,
      promptVersion: llmResult.promptVersion,
      latencyMs: llmResult.latencyMs,
      degraded: llmResult.degraded,
      correlationId,
    };

    if (stream) {
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      const words = payload.answer.split(' ');
      for (let i = 0; i < words.length; i += 6) {
        const chunk = words.slice(i, i + 6).join(' ') + (i + 6 < words.length ? ' ' : '');
        res.write(`data: ${JSON.stringify({ type: 'token', content: chunk })}\n\n`);
      }
      res.write(`data: ${JSON.stringify({ type: 'done', meta: payload })}\n\n`);
      return res.end();
    }

    return sendSuccess(res, payload);
  } catch (err) {
    next(err);
  }
});

// Conversation history
router.get('/ai/conversations', requirePermission('ai:use'), async (req, res, next) => {
  try {
    const convs = await query(
      `SELECT id, title, created_at, updated_at FROM ai_conversations WHERE org_id = $1 AND user_id = $2 ORDER BY updated_at DESC LIMIT 20`,
      [req.user!.orgId, req.user!.id]
    );
    return sendSuccess(res, convs.rows);
  } catch (err) {
    next(err);
  }
});

router.get('/ai/conversations/:id/messages', requirePermission('ai:use'), async (req, res, next) => {
  try {
    const msgs = await query(
      `SELECT m.* FROM ai_messages m
       JOIN ai_conversations c ON c.id = m.conversation_id
       WHERE m.conversation_id = $1 AND m.org_id = $2 AND c.user_id = $3
       ORDER BY m.created_at ASC`,
      [req.params.id, req.user!.orgId, req.user!.id]
    );
    return sendSuccess(res, msgs.rows);
  } catch (err) {
    next(err);
  }
});

// User feedback & answer correction
const FeedbackSchema = z.object({
  rating: z.union([z.literal(-1), z.literal(1)]),
  note: z.string().max(1000).optional(),
});

router.post('/ai/messages/:id/feedback', requirePermission('ai:use'), validateBody(FeedbackSchema), async (req, res, next) => {
  try {
    const updated = await query(
      `UPDATE ai_messages SET feedback_rating = $1, feedback_note = $2 WHERE id = $3 AND org_id = $4 RETURNING id, feedback_rating, feedback_note`,
      [req.body.rating, req.body.note ?? null, req.params.id, req.user!.orgId]
    );
    if (updated.rows.length === 0) throw Errors.notFound('Message');
    return sendSuccess(res, updated.rows[0]);
  } catch (err) {
    next(err);
  }
});

// MCP Tool Registry & Controlled Invocation (AI Ext 08)
router.get('/mcp/tools', requirePermission('ai:use'), (_req, res) => {
  return sendSuccess(res, { protocol: 'mcp-compatible-v1', tools: MCP_TOOLS });
});

const McpCallSchema = z.object({
  tool: z.string().min(1).max(80),
  arguments: z.record(z.unknown()).default({}),
});

router.post('/mcp/call', requirePermission('ai:use'), aiRateLimiter, validateBody(McpCallSchema), async (req, res, next) => {
  try {
    const result = await invokeMcpTool(req.user!, req.body.tool, req.body.arguments, String(res.locals.requestId));
    return sendSuccess(res, result);
  } catch (err) {
    next(err);
  }
});

// Human-in-the-Loop Agent Approvals Console
router.get('/approvals', requirePermission('ai:use'), async (req, res, next) => {
  try {
    const result = await query(
      `SELECT a.*, u.full_name AS requested_by_name, d.full_name AS decided_by_name
       FROM agent_approvals a
       JOIN users u ON u.id = a.requested_by
       LEFT JOIN users d ON d.id = a.decided_by
       WHERE a.org_id = $1
       ORDER BY a.created_at DESC
       LIMIT 50`,
      [req.user!.orgId]
    );
    return sendSuccess(res, result.rows);
  } catch (err) {
    next(err);
  }
});

const DecideApprovalSchema = z.object({
  decision: z.enum(['approve', 'reject']),
  note: z.string().max(500).optional(),
});

router.post('/approvals/:id/decide', requirePermission('ai:approve_action'), validateBody(DecideApprovalSchema), async (req, res, next) => {
  try {
    const { decision, note } = req.body as z.infer<typeof DecideApprovalSchema>;
    const outcome = await withTransaction(async (client) => {
      const appRes = await client.query(
        `SELECT * FROM agent_approvals WHERE id = $1 AND org_id = $2 FOR UPDATE`,
        [req.params.id, req.user!.orgId]
      );
      if (appRes.rows.length === 0) throw Errors.notFound('Approval request');
      const approval = appRes.rows[0];
      if (approval.status !== 'pending') {
        throw Errors.conflict(`Approval already decided (${approval.status})`);
      }

      if (decision === 'reject') {
        await client.query(
          `UPDATE agent_approvals SET status = 'rejected', decided_by = $2, decision_note = $3, decided_at = NOW() WHERE id = $1`,
          [approval.id, req.user!.id, note ?? null]
        );
        await client.query(`UPDATE agent_runs SET status = 'rejected', updated_at = NOW() WHERE id = $1`, [approval.agent_run_id]);
        return { id: approval.id, status: 'rejected' };
      }

      // Execute approved write action safely & atomically inside tenant boundary
      const args = approval.proposed_args as Record<string, unknown>;
      if (approval.tool_name === 'propose_task_status_update') {
        const currentRes = await client.query(
          `SELECT id, task_key, status, version FROM tasks WHERE id = $1 AND org_id = $2 AND deleted_at IS NULL FOR UPDATE`,
          [args.taskId, req.user!.orgId]
        );
        if (currentRes.rows.length === 0) throw Errors.notFound('Target task');
        const current = currentRes.rows[0];
        if (typeof args.expectedVersion === 'number' && current.version !== args.expectedVersion) {
          throw Errors.conflict(
            `Task ${current.task_key} changed since approval was proposed (expected v${args.expectedVersion}, found v${current.version}).`
          );
        }
        const targetStatus = String(args.newStatus) as TaskStatus;
        if (targetStatus !== current.status) {
          const allowed = ALLOWED_TASK_TRANSITIONS[current.status as TaskStatus] ?? [];
          if (!allowed.includes(targetStatus)) {
            throw Errors.badRequest(`Invalid transition from "${current.status}" to "${targetStatus}"`);
          }
        }
        const upd = await client.query(
          `UPDATE tasks SET status = $3::varchar, version = version + 1, updated_at = NOW()
           WHERE id = $1 AND org_id = $2 AND deleted_at IS NULL
           RETURNING id, task_key, status, version`,
          [args.taskId, req.user!.orgId, targetStatus]
        );
        await client.query(
          `INSERT INTO activity_events (org_id, task_id, actor_id, event_type, summary, request_id)
           VALUES ($1, $2, $3, 'agent.approved_update', $4, $5)`,
          [req.user!.orgId, args.taskId, req.user!.id, `Human-approved AI update on ${upd.rows[0].task_key} → ${targetStatus}`, res.locals.requestId]
        );
      } else if (approval.tool_name === 'create_followup_task') {
        const seqRes = await client.query<{ next_num: number }>(
          `SELECT (COUNT(*) + 101)::int AS next_num FROM tasks WHERE org_id = $1 AND project_id = $2`,
          [req.user!.orgId, args.projectId]
        );
        const taskKey = `${String(args.projectKey)}-${seqRes.rows[0].next_num}`;
        await client.query(
          `INSERT INTO tasks (org_id, project_id, task_key, title, description, priority, reporter_id)
           VALUES ($1, $2, $3, $4, 'Created via human-approved AI workflow', $5, $6)`,
          [req.user!.orgId, args.projectId, taskKey, args.title, args.priority, req.user!.id]
        );
      }

      await client.query(
        `UPDATE agent_approvals SET status = 'executed', decided_by = $2, decision_note = $3, decided_at = NOW(), executed_at = NOW() WHERE id = $1`,
        [approval.id, req.user!.id, note ?? null]
      );
      await client.query(`UPDATE agent_runs SET status = 'completed', current_node = 'respond', updated_at = NOW() WHERE id = $1`, [
        approval.agent_run_id,
      ]);
      await client.query(
        `INSERT INTO audit_events (org_id, actor_id, actor_role, action, resource_type, resource_id, outcome, request_id, details)
         VALUES ($1, $2, $3, 'agent.action_approved_executed', 'agent_approval', $4, 'success', $5, $6::jsonb)`,
        [req.user!.orgId, req.user!.id, req.user!.role, approval.id, res.locals.requestId, JSON.stringify({ toolName: approval.tool_name })]
      );
      return { id: approval.id, status: 'executed' };
    });

    return sendSuccess(res, outcome);
  } catch (err) {
    next(err);
  }
});

// AI Observability summary
router.get('/ai/observability', requirePermission('analytics:read'), async (req, res, next) => {
  try {
    const stats = await query(
      `SELECT
         COUNT(*)::int AS total_requests,
         COUNT(*) FILTER (WHERE status = 'blocked')::int AS blocked_requests,
         COUNT(*) FILTER (WHERE status = 'fallback')::int AS fallback_requests,
         COALESCE(AVG(latency_ms), 0)::numeric(10,1) AS avg_latency_ms,
         COALESCE(SUM(prompt_tokens + completion_tokens), 0)::int AS total_tokens,
         COALESCE(SUM(estimated_cost_usd), 0)::numeric(10,6) AS total_cost_usd
       FROM ai_request_logs WHERE org_id = $1`,
      [req.user!.orgId]
    );
    return sendSuccess(res, stats.rows[0]);
  } catch (err) {
    next(err);
  }
});

export default router;
