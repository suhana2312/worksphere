import { query, withTransaction } from '../db/pool';
import { logger } from '../lib/logger';
import { metrics } from '../lib/metrics';

export interface EnqueueJobInput {
  queueName: 'notifications' | 'reminders' | 'analytics' | 'workflows' | 'ai_indexing';
  jobType: string;
  orgId: string | null;
  payload: Record<string, unknown>;
  idempotencyKey?: string;
  maxAttempts?: number;
}

/**
 * Durable Background Job Queue (Assessment 07)
 *
 * Uses PostgreSQL job_queue/job_idempotency/failed_jobs tables in zero-Redis local mode
 * (`QUEUE_DRIVER=postgres`), providing:
 * - Atomic job leasing via FOR UPDATE SKIP LOCKED
 * - Idempotency ledger guaranteeing zero duplicate notifications on retries
 * - Exponential backoff retry scheduling
 * - Dead-letter queue (failed_jobs) with admin retry/recovery endpoints
 *
 * Production Redis/BullMQ override is documented in infra/compose & docs/ARCHITECTURE.md.
 */
export async function enqueueJob(input: EnqueueJobInput): Promise<{ id: string; deduplicated: boolean }> {
  if (input.idempotencyKey) {
    const alreadyDone = await query(
      `SELECT idempotency_key FROM job_idempotency WHERE idempotency_key = $1`,
      [input.idempotencyKey]
    );
    if (alreadyDone.rows.length > 0) {
      metrics.incJob(input.jobType, 'deduped');
      return { id: input.idempotencyKey, deduplicated: true };
    }
  }

  const res = await query<{ id: string }>(
    `INSERT INTO job_queue (queue_name, job_type, org_id, payload, idempotency_key, max_attempts)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6)
     ON CONFLICT (idempotency_key) DO NOTHING
     RETURNING id`,
    [
      input.queueName,
      input.jobType,
      input.orgId,
      JSON.stringify(input.payload),
      input.idempotencyKey ?? null,
      input.maxAttempts ?? 3,
    ]
  );

  if (res.rows.length === 0) {
    metrics.incJob(input.jobType, 'deduped');
    return { id: input.idempotencyKey ?? 'duplicate', deduplicated: true };
  }
  return { id: res.rows[0].id, deduplicated: false };
}

export async function processNextJob(workerId: string): Promise<boolean> {
  const claimed = await withTransaction(async (client) => {
    const res = await client.query<{
      id: string;
      queue_name: string;
      job_type: string;
      org_id: string | null;
      payload: Record<string, unknown>;
      idempotency_key: string | null;
      attempts: number;
      max_attempts: number;
    }>(
      `SELECT id, queue_name, job_type, org_id, payload, idempotency_key, attempts, max_attempts
       FROM job_queue
       WHERE status = 'pending' AND run_after <= NOW()
       ORDER BY created_at ASC
       LIMIT 1
       FOR UPDATE SKIP LOCKED`
    );
    if (res.rows.length === 0) return null;
    const job = res.rows[0];
    await client.query(
      `UPDATE job_queue SET status = 'active', attempts = attempts + 1, locked_at = NOW(), locked_by = $2 WHERE id = $1`,
      [job.id, workerId]
    );
    return { ...job, attempts: job.attempts + 1 };
  });

  if (!claimed) return false;

  try {
    await executeJobHandler(claimed.job_type, claimed.org_id, claimed.payload, claimed.idempotency_key);

    await withTransaction(async (client) => {
      if (claimed.idempotency_key) {
        await client.query(
          `INSERT INTO job_idempotency (idempotency_key, job_type, result_summary)
           VALUES ($1, $2, '{"ok":true}'::jsonb)
           ON CONFLICT (idempotency_key) DO NOTHING`,
          [claimed.idempotency_key, claimed.job_type]
        );
      }
      await client.query(
        `UPDATE job_queue SET status = 'completed', completed_at = NOW(), locked_at = NULL WHERE id = $1`,
        [claimed.id]
      );
    });
    metrics.incJob(claimed.job_type, 'completed');
    return true;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown worker error';
    if (claimed.attempts >= claimed.max_attempts) {
      await withTransaction(async (client) => {
        await client.query(
          `UPDATE job_queue SET status = 'failed', last_error = $2, locked_at = NULL WHERE id = $1`,
          [claimed.id, message]
        );
        await client.query(
          `INSERT INTO failed_jobs (original_job_id, queue_name, job_type, org_id, payload, idempotency_key, error_message, attempts)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8)`,
          [
            claimed.id,
            claimed.queue_name,
            claimed.job_type,
            claimed.org_id,
            JSON.stringify(claimed.payload),
            claimed.idempotency_key,
            message,
            claimed.attempts,
          ]
        );
      });
      metrics.incJob(claimed.job_type, 'dead');
      logger.error('job_moved_to_dlq', { jobId: claimed.id, jobType: claimed.job_type, error: message });
    } else {
      const backoffSec = Math.min(300, Math.pow(2, claimed.attempts) * 5);
      await query(
        `UPDATE job_queue SET status = 'pending', last_error = $2, locked_at = NULL, run_after = NOW() + ($3 || ' seconds')::interval WHERE id = $1`,
        [claimed.id, message, String(backoffSec)]
      );
      metrics.incJob(claimed.job_type, 'retried');
      logger.warn('job_scheduled_retry', { jobId: claimed.id, attempt: claimed.attempts, backoffSec, error: message });
    }
    return true;
  }
}

async function executeJobHandler(
  jobType: string,
  orgId: string | null,
  payload: Record<string, unknown>,
  idempotencyKey: string | null
) {
  if (jobType === 'simulate.failure') {
    throw new Error(String(payload.reason ?? 'Simulated external dependency outage'));
  }

  if (jobType === 'notification.send' && orgId) {
    const userId = String(payload.userId);
    const title = String(payload.title ?? 'WorkSphere Update');
    const body = String(payload.body ?? '');
    const channel = String(payload.channel ?? 'in_app');
    // Unique constraint on (org_id, user_id, idempotency_key) prevents duplicates even across crash/retry!
    await query(
      `INSERT INTO notifications (org_id, user_id, channel, title, body, metadata, idempotency_key)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
       ON CONFLICT (org_id, user_id, idempotency_key) DO NOTHING`,
      [orgId, userId, channel, title, body, JSON.stringify(payload.metadata ?? {}), idempotencyKey]
    );
    return;
  }

  if (jobType === 'email.send') {
    await query(
      `INSERT INTO email_outbox (org_id, recipient, subject, body_text, idempotency_key, status)
       VALUES ($1, $2, $3, $4, $5, 'sent_sandbox')
       ON CONFLICT (idempotency_key) DO NOTHING`,
      [orgId, String(payload.to), String(payload.subject), String(payload.body), idempotencyKey]
    );
    return;
  }

  if (jobType === 'reminder.overdue_scan' && orgId) {
    const overdue = await query<{ id: string; task_key: string; title: string; assignee_id: string | null }>(
      `SELECT id, task_key, title, assignee_id FROM tasks
       WHERE org_id = $1 AND deleted_at IS NULL AND status <> 'done' AND due_date < NOW() AND assignee_id IS NOT NULL`,
      [orgId]
    );
    const dayBucket = new Date().toISOString().slice(0, 10);
    for (const t of overdue.rows) {
      await query(
        `INSERT INTO notifications (org_id, user_id, channel, title, body, idempotency_key)
         VALUES ($1, $2, 'in_app', $3, $4, $5)
         ON CONFLICT (org_id, user_id, idempotency_key) DO NOTHING`,
        [orgId, t.assignee_id, `Overdue task: ${t.task_key}`, `${t.title} is past due.`, `overdue:${t.id}:${dayBucket}`]
      );
    }
    return;
  }

  logger.info('job_processed_noop', { jobType, orgId });
}

export async function retryDeadLetterJob(orgId: string, failedJobId: string): Promise<boolean> {
  return withTransaction(async (client) => {
    const res = await client.query(
      `SELECT * FROM failed_jobs WHERE id = $1 AND org_id = $2 AND status = 'dead' FOR UPDATE`,
      [failedJobId, orgId]
    );
    if (res.rows.length === 0) return false;
    const fj = res.rows[0];
    await client.query(
      `INSERT INTO job_queue (queue_name, job_type, org_id, payload, max_attempts)
       VALUES ($1, $2, $3, $4::jsonb, 3)`,
      [fj.queue_name, fj.job_type, fj.org_id, JSON.stringify(fj.payload)]
    );
    await client.query(`UPDATE failed_jobs SET status = 'retrying' WHERE id = $1`, [failedJobId]);
    return true;
  });
}
