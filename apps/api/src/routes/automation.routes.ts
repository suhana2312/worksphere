import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db/pool';
import { Errors } from '../lib/errors';
import { sendSuccess } from '../lib/response';
import { authenticate, requirePermission } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import { enqueueJob, retryDeadLetterJob } from '../services/queue';
import { processSignedWebhook, updateSandboxSubscription } from '../services/integrations';

export const publicWebhookRouter = Router();

// Public webhook ingress with HMAC signature verification + idempotent deduplication
publicWebhookRouter.post('/:provider', async (req, res, next) => {
  try {
    const rawBody = JSON.stringify(req.body ?? {});
    const signature = req.header('x-worksphere-signature') ?? '';
    const eventId = String(req.body?.eventId ?? req.header('x-event-id') ?? '');
    const eventType = String(req.body?.eventType ?? 'external.event');
    if (!eventId) throw Errors.badRequest('eventId is required');

    const result = await processSignedWebhook({
      provider: req.params.provider,
      rawBody,
      signatureHeader: signature,
      eventId,
      eventType,
      orgId: typeof req.body?.orgId === 'string' ? req.body.orgId : null,
      payload: req.body ?? {},
    });
    if (!result.accepted) {
      throw Errors.unauthorized('Invalid webhook HMAC signature');
    }
    return sendSuccess(res, result, result.duplicate ? 200 : 202);
  } catch (err) {
    next(err);
  }
});

// Authenticated automation, notification, audit, DLQ & billing routes
const router = Router();
router.use(authenticate);

// Workflow rules
const CreateRuleSchema = z.object({
  projectId: z.string().uuid().nullable().optional(),
  name: z.string().min(2).max(160),
  description: z.string().max(1000).default(''),
  triggerEvent: z.enum(['task.created', 'task.updated', 'comment.added']),
  conditions: z.record(z.unknown()).default({}),
  actionType: z.enum(['send_notification']),
  actionConfig: z.record(z.unknown()).default({ channel: 'in_app', targetRole: 'project_manager' }),
});

router.get('/workflows', requirePermission('workflow:read'), async (req, res, next) => {
  try {
    const result = await query(
      `SELECT * FROM workflow_rules WHERE org_id = $1 ORDER BY created_at DESC`,
      [req.user!.orgId]
    );
    return sendSuccess(res, result.rows);
  } catch (err) {
    next(err);
  }
});

router.post('/workflows', requirePermission('workflow:manage'), validateBody(CreateRuleSchema), async (req, res, next) => {
  try {
    const b = req.body as z.infer<typeof CreateRuleSchema>;
    const created = await query(
      `INSERT INTO workflow_rules (org_id, project_id, name, description, trigger_event, conditions, action_type, action_config, created_by)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8::jsonb, $9)
       RETURNING *`,
      [req.user!.orgId, b.projectId ?? null, b.name, b.description, b.triggerEvent, JSON.stringify(b.conditions), b.actionType, JSON.stringify(b.actionConfig), req.user!.id]
    );
    return sendSuccess(res, created.rows[0], 201);
  } catch (err) {
    next(err);
  }
});

// Notifications
router.get('/notifications', async (req, res, next) => {
  try {
    const result = await query(
      `SELECT * FROM notifications WHERE org_id = $1 AND user_id = $2 ORDER BY created_at DESC LIMIT 50`,
      [req.user!.orgId, req.user!.id]
    );
    return sendSuccess(res, result.rows);
  } catch (err) {
    next(err);
  }
});

router.post('/notifications/:id/read', async (req, res, next) => {
  try {
    const updated = await query(
      `UPDATE notifications SET read_at = NOW() WHERE id = $1 AND org_id = $2 AND user_id = $3 RETURNING *`,
      [req.params.id, req.user!.orgId, req.user!.id]
    );
    if (updated.rows.length === 0) throw Errors.notFound('Notification');
    return sendSuccess(res, updated.rows[0]);
  } catch (err) {
    next(err);
  }
});

// Audit logs
router.get('/audit-logs', requirePermission('audit:read'), async (req, res, next) => {
  try {
    const result = await query(
      `SELECT a.*, u.email AS actor_email
       FROM audit_events a
       LEFT JOIN users u ON u.id = a.actor_id
       WHERE a.org_id = $1
       ORDER BY a.created_at DESC
       LIMIT 100`,
      [req.user!.orgId]
    );
    return sendSuccess(res, result.rows);
  } catch (err) {
    next(err);
  }
});

// Jobs & Dead-Letter Queue (Admin/Owner recovery path)
router.get('/jobs/dead-letter', requirePermission('job:manage'), async (req, res, next) => {
  try {
    const result = await query(
      `SELECT * FROM failed_jobs WHERE org_id = $1 ORDER BY failed_at DESC LIMIT 50`,
      [req.user!.orgId]
    );
    return sendSuccess(res, result.rows);
  } catch (err) {
    next(err);
  }
});

router.post('/jobs/dead-letter/:id/retry', requirePermission('job:manage'), async (req, res, next) => {
  try {
    const ok = await retryDeadLetterJob(req.user!.orgId, String(req.params.id));
    if (!ok) throw Errors.notFound('Dead-letter job');
    return sendSuccess(res, { retried: true });
  } catch (err) {
    next(err);
  }
});

router.post('/jobs/overdue-scan', requirePermission('job:manage'), async (req, res, next) => {
  try {
    const job = await enqueueJob({
      queueName: 'reminders',
      jobType: 'reminder.overdue_scan',
      orgId: req.user!.orgId,
      payload: {},
      idempotencyKey: `overdue-scan:${req.user!.orgId}:${new Date().toISOString().slice(0, 13)}`,
    });
    return sendSuccess(res, job, 202);
  } catch (err) {
    next(err);
  }
});

// Sandbox billing
router.get('/billing', requirePermission('org:read'), async (req, res, next) => {
  try {
    const result = await query(`SELECT * FROM billing_subscriptions WHERE org_id = $1`, [req.user!.orgId]);
    return sendSuccess(res, result.rows[0] ?? null);
  } catch (err) {
    next(err);
  }
});

const BillingPlanSchema = z.object({ plan: z.enum(['free', 'pro', 'enterprise']) });
router.post('/billing/plan', requirePermission('billing:manage'), validateBody(BillingPlanSchema), async (req, res, next) => {
  try {
    const updated = await updateSandboxSubscription(req.user!.orgId, req.body.plan);
    return sendSuccess(res, updated);
  } catch (err) {
    next(err);
  }
});

export default router;
