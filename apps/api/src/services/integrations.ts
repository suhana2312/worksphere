import fs from 'fs';
import path from 'path';
import { config } from '../config/env';
import { hmacVerify, sha256 } from '../lib/crypto';
import { query } from '../db/pool';
import { enqueueJob } from './queue';

/** Email adapter (queues into safe local outbox by default; SMTP hook documented). */
export async function sendEmailSafe(params: {
  orgId: string | null;
  to: string;
  subject: string;
  body: string;
  idempotencyKey?: string;
}) {
  return enqueueJob({
    queueName: 'notifications',
    jobType: 'email.send',
    orgId: params.orgId,
    payload: { to: params.to, subject: params.subject, body: params.body },
    idempotencyKey: params.idempotencyKey,
  });
}

/** Object storage adapter (writes safely to LOCAL_STORAGE_DIR; S3-compatible contract). */
export function saveAttachmentLocal(orgId: string, filename: string, buffer: Buffer) {
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
  const dir = path.resolve(process.cwd(), config.LOCAL_STORAGE_DIR, orgId);
  fs.mkdirSync(dir, { recursive: true });
  const storageKey = `${orgId}/${Date.now()}_${safeName}`;
  const fullPath = path.resolve(process.cwd(), config.LOCAL_STORAGE_DIR, storageKey);
  fs.writeFileSync(fullPath, buffer);
  return {
    storageKey,
    checksumSha256: sha256(buffer.toString('base64')),
    sizeBytes: buffer.length,
  };
}

/** Verify HMAC-SHA256 webhook signature and prevent duplicate event processing. */
export async function processSignedWebhook(params: {
  provider: string;
  rawBody: string;
  signatureHeader: string;
  eventId: string;
  eventType: string;
  orgId: string | null;
  payload: Record<string, unknown>;
}): Promise<{ accepted: boolean; duplicate: boolean; status: string }> {
  if (!params.signatureHeader || !hmacVerify(params.rawBody, config.WEBHOOK_SIGNING_SECRET, params.signatureHeader)) {
    return { accepted: false, duplicate: false, status: 'invalid_signature' };
  }

  const inserted = await query(
    `INSERT INTO webhook_events (provider, event_id, event_type, org_id, payload, status)
     VALUES ($1, $2, $3, $4, $5::jsonb, 'processed')
     ON CONFLICT (provider, event_id) DO NOTHING
     RETURNING id`,
    [params.provider, params.eventId, params.eventType, params.orgId, JSON.stringify(params.payload)]
  );

  if (inserted.rows.length === 0) {
    return { accepted: true, duplicate: true, status: 'already_processed' };
  }

  return { accepted: true, duplicate: false, status: 'processed' };
}

/** Sandbox billing plan upgrade helper (never processes real payment cards). */
export async function updateSandboxSubscription(orgId: string, plan: 'free' | 'pro' | 'enterprise') {
  const res = await query(
    `INSERT INTO billing_subscriptions (org_id, provider, external_customer_id, plan, status, current_period_end)
     VALUES ($1, 'sandbox', $2, $3, 'active', NOW() + INTERVAL '30 days')
     ON CONFLICT (org_id) DO UPDATE SET plan = EXCLUDED.plan, status = 'active', updated_at = NOW()
     RETURNING *`,
    [orgId, `cus_sandbox_${orgId.slice(0, 8)}`, plan]
  );
  await query(`UPDATE organizations SET plan = $2, updated_at = NOW() WHERE id = $1`, [orgId, plan]);
  return res.rows[0];
}
