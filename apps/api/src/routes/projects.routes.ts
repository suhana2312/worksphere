import { Router } from 'express';
import fs from 'fs';
import path from 'path';
import multer from 'multer';
import { z } from 'zod';
import { ALLOWED_TASK_TRANSITIONS, PROJECT_STATUSES, TASK_PRIORITIES, TASK_STATUSES, TaskStatus } from '@worksphere/shared';
import { config } from '../config/env';
import { query, withTransaction } from '../db/pool';
import { Errors } from '../lib/errors';
import { metrics } from '../lib/metrics';
import { sendPaginated, sendSuccess } from '../lib/response';
import { authenticate, requirePermission } from '../middleware/auth';
import { parsePagination, validateBody } from '../middleware/validate';
import { emitOrgEvent } from '../realtime/socket';
import { saveAttachmentLocal } from '../services/integrations';
import { evaluateWorkflowRules } from '../services/workflowEngine';
import { reindexTaskDocument } from '../services/rag.service';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

router.use(authenticate);

// --- Projects ---
const CreateProjectSchema = z.object({
  key: z.string().min(2).max(16).regex(/^[A-Za-z0-9]+$/),
  name: z.string().min(2).max(160),
  description: z.string().max(2000).default(''),
  status: z.enum(PROJECT_STATUSES).default('planning'),
  teamId: z.string().uuid().nullable().optional(),
  startDate: z.string().optional(),
  dueDate: z.string().optional(),
});

router.get('/projects', requirePermission('project:read'), async (req, res, next) => {
  try {
    const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>);
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const params: unknown[] = [req.user!.orgId];
    let where = `WHERE p.org_id = $1 AND p.deleted_at IS NULL`;
    if (status) {
      params.push(status);
      where += ` AND p.status = $${params.length}`;
    }

    const countRes = await query<{ total: string }>(`SELECT COUNT(*)::text AS total FROM projects p ${where}`, params);
    params.push(limit, offset);
    const itemsRes = await query(
      `SELECT p.*,
              COUNT(t.id)::int AS task_count,
              COUNT(t.id) FILTER (WHERE t.status = 'done')::int AS done_count,
              COUNT(t.id) FILTER (WHERE t.status = 'blocked')::int AS blocked_count
       FROM projects p
       LEFT JOIN tasks t ON t.project_id = p.id AND t.deleted_at IS NULL
       ${where}
       GROUP BY p.id
       ORDER BY p.created_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    return sendPaginated(res, itemsRes.rows, page, limit, Number(countRes.rows[0].total));
  } catch (err) {
    next(err);
  }
});

router.post('/projects', requirePermission('project:create'), validateBody(CreateProjectSchema), async (req, res, next) => {
  try {
    const b = req.body as z.infer<typeof CreateProjectSchema>;
    if (b.teamId) {
      const teamCheck = await query(`SELECT id FROM teams WHERE id = $1 AND org_id = $2`, [b.teamId, req.user!.orgId]);
      if (teamCheck.rows.length === 0) throw Errors.badRequest('Team does not belong to your organization');
    }
    const created = await query(
      `INSERT INTO projects (org_id, team_id, key, name, description, status, owner_id, start_date, due_date)
       VALUES ($1, $2, UPPER($3), $4, $5, $6, $7, $8, $9)
       RETURNING *`,
      [req.user!.orgId, b.teamId ?? null, b.key, b.name, b.description, b.status, req.user!.id, b.startDate ?? null, b.dueDate ?? null]
    );
    await query(
      `INSERT INTO activity_events (org_id, project_id, actor_id, event_type, summary, request_id)
       VALUES ($1, $2, $3, 'project.created', $4, $5)`,
      [req.user!.orgId, created.rows[0].id, req.user!.id, `Created project ${created.rows[0].key}`, res.locals.requestId]
    );
    emitOrgEvent(req.user!.orgId, 'project.created', created.rows[0]);
    return sendSuccess(res, created.rows[0], 201);
  } catch (err) {
    next(err);
  }
});

const UpdateProjectSchema = z.object({
  name: z.string().min(2).max(160).optional(),
  description: z.string().max(2000).optional(),
  status: z.enum(PROJECT_STATUSES).optional(),
  dueDate: z.string().nullable().optional(),
});

router.patch('/projects/:projectId', requirePermission('project:update'), validateBody(UpdateProjectSchema), async (req, res, next) => {
  try {
    const b = req.body as z.infer<typeof UpdateProjectSchema>;
    const updated = await query(
      `UPDATE projects
       SET name = COALESCE($3, name),
           description = COALESCE($4, description),
           status = COALESCE($5, status),
           due_date = CASE WHEN $6::boolean THEN $7::date ELSE due_date END,
           version = version + 1,
           updated_at = NOW()
       WHERE id = $1 AND org_id = $2 AND deleted_at IS NULL
       RETURNING *`,
      [String(req.params.projectId), req.user!.orgId, b.name ?? null, b.description ?? null, b.status ?? null, b.dueDate !== undefined, b.dueDate ?? null]
    );
    if (updated.rows.length === 0) throw Errors.notFound('Project');
    return sendSuccess(res, updated.rows[0]);
  } catch (err) {
    next(err);
  }
});

router.delete('/projects/:projectId', requirePermission('project:delete'), async (req, res, next) => {
  try {
    const deleted = await query(
      `UPDATE projects SET deleted_at = NOW(), updated_at = NOW() WHERE id = $1 AND org_id = $2 AND deleted_at IS NULL RETURNING id, key`,
      [String(req.params.projectId), req.user!.orgId]
    );
    if (deleted.rows.length === 0) throw Errors.notFound('Project');
    return sendSuccess(res, { deleted: true, id: deleted.rows[0].id });
  } catch (err) {
    next(err);
  }
});

router.get('/projects/:projectId', requirePermission('project:read'), async (req, res, next) => {
  try {
    const projRes = await query(
      `SELECT * FROM projects WHERE id = $1 AND org_id = $2 AND deleted_at IS NULL`,
      [req.params.projectId, req.user!.orgId]
    );
    if (projRes.rows.length === 0) throw Errors.notFound('Project');
    const milestonesRes = await query(
      `SELECT * FROM milestones WHERE project_id = $1 AND org_id = $2 ORDER BY due_date ASC NULLS LAST`,
      [req.params.projectId, req.user!.orgId]
    );
    return sendSuccess(res, { ...projRes.rows[0], milestones: milestonesRes.rows });
  } catch (err) {
    next(err);
  }
});

// --- Milestones ---
const CreateMilestoneSchema = z.object({
  title: z.string().min(2).max(160),
  description: z.string().max(1000).default(''),
  dueDate: z.string().optional(),
});

router.post('/projects/:projectId/milestones', requirePermission('project:update'), validateBody(CreateMilestoneSchema), async (req, res, next) => {
  try {
    const projRes = await query(`SELECT id FROM projects WHERE id = $1 AND org_id = $2 AND deleted_at IS NULL`, [
      req.params.projectId,
      req.user!.orgId,
    ]);
    if (projRes.rows.length === 0) throw Errors.notFound('Project');
    const b = req.body as z.infer<typeof CreateMilestoneSchema>;
    const created = await query(
      `INSERT INTO milestones (org_id, project_id, title, description, due_date)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [req.user!.orgId, req.params.projectId, b.title, b.description, b.dueDate ?? null]
    );
    return sendSuccess(res, created.rows[0], 201);
  } catch (err) {
    next(err);
  }
});

// --- Tasks & Subtasks ---
const CreateTaskSchema = z.object({
  projectId: z.string().uuid(),
  milestoneId: z.string().uuid().nullable().optional(),
  parentTaskId: z.string().uuid().nullable().optional(),
  title: z.string().min(2).max(240),
  description: z.string().max(5000).default(''),
  status: z.enum(TASK_STATUSES).default('todo'),
  priority: z.enum(TASK_PRIORITIES).default('medium'),
  assigneeId: z.string().uuid().nullable().optional(),
  estimateHours: z.number().min(0).max(1000).nullable().optional(),
  dueDate: z.string().nullable().optional(),
  labels: z.array(z.string().max(32)).max(10).default([]),
});

router.get('/tasks', requirePermission('task:read'), async (req, res, next) => {
  try {
    const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>);
    const params: unknown[] = [req.user!.orgId];
    let where = `WHERE t.org_id = $1 AND t.deleted_at IS NULL`;
    if (typeof req.query.projectId === 'string' && req.query.projectId) {
      params.push(req.query.projectId);
      where += ` AND t.project_id = $${params.length}`;
    }
    if (typeof req.query.status === 'string' && req.query.status) {
      params.push(req.query.status);
      where += ` AND t.status = $${params.length}`;
    }
    if (typeof req.query.priority === 'string' && req.query.priority) {
      params.push(req.query.priority);
      where += ` AND t.priority = $${params.length}`;
    }
    if (typeof req.query.q === 'string' && req.query.q.trim()) {
      params.push(`%${req.query.q.trim()}%`);
      where += ` AND (t.title ILIKE $${params.length} OR t.task_key ILIKE $${params.length})`;
    }

    const countRes = await query<{ total: string }>(`SELECT COUNT(*)::text AS total FROM tasks t ${where}`, params);
    params.push(limit, offset);
    const itemsRes = await query(
      `SELECT t.*, p.key AS project_key, p.name AS project_name, u.full_name AS assignee_name
       FROM tasks t
       JOIN projects p ON p.id = t.project_id
       LEFT JOIN users u ON u.id = t.assignee_id
       ${where}
       ORDER BY t.updated_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    return sendPaginated(res, itemsRes.rows, page, limit, Number(countRes.rows[0].total));
  } catch (err) {
    next(err);
  }
});

router.get('/tasks/:taskId', requirePermission('task:read'), async (req, res, next) => {
  try {
    const taskRes = await query(
      `SELECT t.*, p.key AS project_key, u.full_name AS assignee_name
       FROM tasks t
       JOIN projects p ON p.id = t.project_id
       LEFT JOIN users u ON u.id = t.assignee_id
       WHERE t.id = $1 AND t.org_id = $2 AND t.deleted_at IS NULL`,
      [req.params.taskId, req.user!.orgId]
    );
    if (taskRes.rows.length === 0) throw Errors.notFound('Task');

    const [subtasks, comments, attachments, activity] = await Promise.all([
      query(`SELECT * FROM tasks WHERE parent_task_id = $1 AND org_id = $2 AND deleted_at IS NULL ORDER BY created_at ASC`, [req.params.taskId, req.user!.orgId]),
      query(
        `SELECT c.*, u.full_name AS author_name FROM comments c JOIN users u ON u.id = c.author_id
         WHERE c.task_id = $1 AND c.org_id = $2 AND c.deleted_at IS NULL ORDER BY c.created_at ASC`,
        [req.params.taskId, req.user!.orgId]
      ),
      query(`SELECT id, filename, mime_type, size_bytes, checksum_sha256, created_at FROM attachments WHERE task_id = $1 AND org_id = $2`, [req.params.taskId, req.user!.orgId]),
      query(
        `SELECT a.*, u.full_name AS actor_name FROM activity_events a LEFT JOIN users u ON u.id = a.actor_id
         WHERE a.task_id = $1 AND a.org_id = $2 ORDER BY a.created_at DESC LIMIT 50`,
        [req.params.taskId, req.user!.orgId]
      ),
    ]);

    return sendSuccess(res, {
      ...taskRes.rows[0],
      subtasks: subtasks.rows,
      comments: comments.rows,
      attachments: attachments.rows,
      activity: activity.rows,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/tasks', requirePermission('task:create'), validateBody(CreateTaskSchema), async (req, res, next) => {
  try {
    const b = req.body as z.infer<typeof CreateTaskSchema>;
    const created = await withTransaction(async (client) => {
      const projRes = await client.query<{ id: string; key: string }>(
        `SELECT id, key FROM projects WHERE id = $1 AND org_id = $2 AND deleted_at IS NULL`,
        [b.projectId, req.user!.orgId]
      );
      if (projRes.rows.length === 0) throw Errors.notFound('Project');

      if (b.milestoneId) {
        const ms = await client.query(`SELECT id FROM milestones WHERE id = $1 AND org_id = $2`, [b.milestoneId, req.user!.orgId]);
        if (ms.rows.length === 0) throw Errors.badRequest('Milestone does not belong to your organization');
      }
      if (b.parentTaskId) {
        const pt = await client.query(`SELECT id FROM tasks WHERE id = $1 AND org_id = $2 AND deleted_at IS NULL`, [b.parentTaskId, req.user!.orgId]);
        if (pt.rows.length === 0) throw Errors.badRequest('Parent task does not belong to your organization');
      }
      if (b.assigneeId) {
        const mem = await client.query(`SELECT user_id FROM memberships WHERE org_id = $1 AND user_id = $2 AND status = 'active'`, [req.user!.orgId, b.assigneeId]);
        if (mem.rows.length === 0) throw Errors.badRequest('Assignee is not an active member of your organization');
      }

      const seqRes = await client.query<{ next_num: number }>(
        `SELECT (COUNT(*) + 101)::int AS next_num FROM tasks WHERE org_id = $1 AND project_id = $2`,
        [req.user!.orgId, b.projectId]
      );
      const taskKey = `${projRes.rows[0].key}-${seqRes.rows[0].next_num}`;

      const ins = await client.query(
        `INSERT INTO tasks (
           org_id, project_id, milestone_id, parent_task_id, task_key, title, description,
           status, priority, assignee_id, reporter_id, estimate_hours, due_date, labels
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb)
         RETURNING *`,
        [
          req.user!.orgId,
          b.projectId,
          b.milestoneId ?? null,
          b.parentTaskId ?? null,
          taskKey,
          b.title,
          b.description,
          b.status,
          b.priority,
          b.assigneeId ?? null,
          req.user!.id,
          b.estimateHours ?? null,
          b.dueDate ?? null,
          JSON.stringify(b.labels),
        ]
      );

      await client.query(
        `INSERT INTO activity_events (org_id, project_id, task_id, actor_id, event_type, summary, payload, request_id)
         VALUES ($1, $2, $3, $4, 'task.created', $5, $6::jsonb, $7)`,
        [
          req.user!.orgId,
          b.projectId,
          ins.rows[0].id,
          req.user!.id,
          `Created task ${taskKey}: ${b.title}`,
          JSON.stringify({ status: b.status, priority: b.priority }),
          res.locals.requestId,
        ]
      );
      return ins.rows[0];
    });

    void reindexTaskDocument(created).catch(() => undefined);
    emitOrgEvent(req.user!.orgId, 'task.created', created);
    return sendSuccess(res, created, 201);
  } catch (err) {
    next(err);
  }
});

// CAPSTONE CHALLENGE: Optimistic concurrency control preventing silent overwrites!
const UpdateTaskSchema = z.object({
  version: z.number().int().min(1),
  title: z.string().min(2).max(240).optional(),
  description: z.string().max(5000).optional(),
  status: z.enum(TASK_STATUSES).optional(),
  priority: z.enum(TASK_PRIORITIES).optional(),
  assigneeId: z.string().uuid().nullable().optional(),
  dueDate: z.string().nullable().optional(),
  estimateHours: z.number().min(0).max(1000).nullable().optional(),
});

router.patch('/tasks/:taskId', requirePermission('task:update'), validateBody(UpdateTaskSchema), async (req, res, next) => {
  try {
    const b = req.body as z.infer<typeof UpdateTaskSchema>;

    const result = await withTransaction(async (client) => {
      const currentRes = await client.query(
        `SELECT * FROM tasks WHERE id = $1 AND org_id = $2 AND deleted_at IS NULL FOR UPDATE`,
        [req.params.taskId, req.user!.orgId]
      );
      if (currentRes.rows.length === 0) throw Errors.notFound('Task');
      const current = currentRes.rows[0];

      if (current.version !== b.version) {
        metrics.incConflict();
        throw Errors.conflict(
          'Task was modified by another user. Refresh to merge your changes safely.',
          {
            currentVersion: current.version,
            submittedVersion: b.version,
            latestTask: {
              id: current.id,
              taskKey: current.task_key,
              title: current.title,
              status: current.status,
              priority: current.priority,
              updatedAt: current.updated_at,
              version: current.version,
            },
          }
        );
      }

      if (b.status && b.status !== current.status) {
        const allowed = ALLOWED_TASK_TRANSITIONS[current.status as TaskStatus] ?? [];
        if (!allowed.includes(b.status)) {
          throw Errors.badRequest(`Invalid status transition from "${current.status}" to "${b.status}"`);
        }
      }

      const nextStatus = b.status ?? current.status;
      const updated = await client.query(
        `UPDATE tasks
         SET title = COALESCE($3, title),
             description = COALESCE($4, description),
             status = $5::varchar,
             priority = COALESCE($6, priority),
             assignee_id = CASE WHEN $7::boolean THEN $8::uuid ELSE assignee_id END,
             due_date = CASE WHEN $9::boolean THEN $10::timestamptz ELSE due_date END,
             estimate_hours = COALESCE($11, estimate_hours),
             started_at = CASE WHEN $5::varchar = 'in_progress' AND started_at IS NULL THEN NOW() ELSE started_at END,
             completed_at = CASE WHEN $5::varchar = 'done' THEN NOW() ELSE completed_at END,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $1 AND org_id = $2 AND version = $12
         RETURNING *`,
        [
          req.params.taskId,
          req.user!.orgId,
          b.title ?? null,
          b.description ?? null,
          nextStatus,
          b.priority ?? null,
          b.assigneeId !== undefined,
          b.assigneeId ?? null,
          b.dueDate !== undefined,
          b.dueDate ?? null,
          b.estimateHours ?? null,
          b.version,
        ]
      );

      if (updated.rows.length === 0) {
        metrics.incConflict();
        throw Errors.conflict('Concurrent modification detected while saving task');
      }

      const row = updated.rows[0];
      await client.query(
        `INSERT INTO activity_events (org_id, project_id, task_id, actor_id, event_type, summary, payload, request_id)
         VALUES ($1, $2, $3, $4, 'task.updated', $5, $6::jsonb, $7)`,
        [
          req.user!.orgId,
          row.project_id,
          row.id,
          req.user!.id,
          `Updated ${row.task_key} (v${current.version} → v${row.version})`,
          JSON.stringify({ before: { status: current.status, priority: current.priority }, after: { status: row.status, priority: row.priority } }),
          res.locals.requestId,
        ]
      );
      return row;
    });

    // Dispatch idempotent workflow notifications keyed by task id + version!
    void reindexTaskDocument(result).catch(() => undefined);
    void evaluateWorkflowRules({
      orgId: req.user!.orgId,
      projectId: result.project_id,
      triggerEvent: 'task.updated',
      entity: result,
      eventVersionKey: `task:${result.id}:v${result.version}`,
    }).catch(() => undefined);

    emitOrgEvent(req.user!.orgId, 'task.updated', result);
    return sendSuccess(res, result);
  } catch (err) {
    next(err);
  }
});

// Comments
const CreateCommentSchema = z.object({ body: z.string().min(1).max(3000) });

router.post('/tasks/:taskId/comments', requirePermission('comment:create'), validateBody(CreateCommentSchema), async (req, res, next) => {
  try {
    const taskRes = await query(`SELECT id, project_id, task_key FROM tasks WHERE id = $1 AND org_id = $2 AND deleted_at IS NULL`, [
      req.params.taskId,
      req.user!.orgId,
    ]);
    if (taskRes.rows.length === 0) throw Errors.notFound('Task');
    const t = taskRes.rows[0];

    const created = await query(
      `INSERT INTO comments (org_id, task_id, author_id, body) VALUES ($1, $2, $3, $4) RETURNING *`,
      [req.user!.orgId, t.id, req.user!.id, req.body.body]
    );
    await query(
      `INSERT INTO activity_events (org_id, project_id, task_id, actor_id, event_type, summary, request_id)
       VALUES ($1, $2, $3, $4, 'comment.added', $5, $6)`,
      [req.user!.orgId, t.project_id, t.id, req.user!.id, `Commented on ${t.task_key}`, res.locals.requestId]
    );
    emitOrgEvent(req.user!.orgId, 'comment.added', { taskId: t.id, comment: created.rows[0] });
    return sendSuccess(res, created.rows[0], 201);
  } catch (err) {
    next(err);
  }
});

// Attachments
router.post('/tasks/:taskId/attachments', requirePermission('attachment:create'), upload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) throw Errors.badRequest('File upload is required (field name: file)');
    const taskRes = await query(`SELECT id, project_id, task_key FROM tasks WHERE id = $1 AND org_id = $2 AND deleted_at IS NULL`, [
      req.params.taskId,
      req.user!.orgId,
    ]);
    if (taskRes.rows.length === 0) throw Errors.notFound('Task');

    const stored = saveAttachmentLocal(req.user!.orgId, req.file.originalname, req.file.buffer);
    const created = await query(
      `INSERT INTO attachments (org_id, task_id, uploaded_by, filename, mime_type, size_bytes, storage_key, checksum_sha256)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, filename, mime_type, size_bytes, checksum_sha256, created_at`,
      [
        req.user!.orgId,
        req.params.taskId,
        req.user!.id,
        req.file.originalname,
        req.file.mimetype,
        stored.sizeBytes,
        stored.storageKey,
        stored.checksumSha256,
      ]
    );
    return sendSuccess(res, created.rows[0], 201);
  } catch (err) {
    next(err);
  }
});

// Safe tenant-scoped attachment download (prevents path traversal!)
router.get('/tasks/:taskId/attachments/:attId', requirePermission('task:read'), async (req, res, next) => {
  try {
    const attRes = await query<{ filename: string; mime_type: string; storage_key: string }>(
      `SELECT filename, mime_type, storage_key FROM attachments WHERE id = $1 AND task_id = $2 AND org_id = $3`,
      [String(req.params.attId), String(req.params.taskId), req.user!.orgId]
    );
    if (attRes.rows.length === 0) throw Errors.notFound('Attachment');
    const att = attRes.rows[0];
    const baseDir = path.resolve(process.cwd(), config.LOCAL_STORAGE_DIR);
    const fullPath = path.resolve(baseDir, att.storage_key);
    if (!fullPath.startsWith(baseDir) || !fs.existsSync(fullPath)) {
      throw Errors.notFound('Attachment file');
    }
    res.setHeader('Content-Type', att.mime_type);
    res.setHeader('Content-Disposition', `attachment; filename="${att.filename.replace(/"/g, '')}"`);
    return res.sendFile(fullPath);
  } catch (err) {
    next(err);
  }
});

// Soft-delete task and revoke its indexed AI document/chunks immediately
router.delete('/tasks/:taskId', requirePermission('task:delete'), async (req, res, next) => {
  try {
    const deleted = await query<{
      id: string;
      org_id: string;
      task_key: string;
      title: string;
      description: string;
      status: string;
      priority: string;
      deleted_at: string | null;
    }>(
      `UPDATE tasks SET deleted_at = NOW(), updated_at = NOW()
       WHERE id = $1 AND org_id = $2 AND deleted_at IS NULL
       RETURNING id, org_id, task_key, title, description, status, priority, deleted_at`,
      [String(req.params.taskId), req.user!.orgId]
    );
    if (deleted.rows.length === 0) throw Errors.notFound('Task');
    await reindexTaskDocument(deleted.rows[0]);
    emitOrgEvent(req.user!.orgId, 'task.deleted', { id: deleted.rows[0].id });
    return sendSuccess(res, { deleted: true, id: deleted.rows[0].id });
  } catch (err) {
    next(err);
  }
});

// Activity Timeline
router.get('/activity', requirePermission('task:read'), async (req, res, next) => {
  try {
    const result = await query(
      `SELECT a.*, u.full_name AS actor_name
       FROM activity_events a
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

export default router;
