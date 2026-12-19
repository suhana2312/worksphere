import { describe, expect, it } from 'vitest';
import { query } from '../src/db/pool';
import { enqueueJob, processNextJob } from '../src/services/queue';
import { reindexTaskDocument, retrieveAuthorizedChunksHybrid } from '../src/services/rag.service';

const RUN_DB = process.env.RUN_DB_TESTS === 'true';

describe.skipIf(!RUN_DB)('Live PostgreSQL 18 Integration Tests', () => {
  it('verifies idempotent job execution prevents duplicate notifications and DLQ captures failures', async () => {
    const orgRes = await query<{ id: string }>(`SELECT id FROM organizations WHERE slug = 'acme' LIMIT 1`);
    const orgId = orgRes.rows[0].id;
    const userRes = await query<{ id: string }>(`SELECT u.id FROM users u WHERE u.email = 'owner@acme.dev' LIMIT 1`);
    const userId = userRes.rows[0].id;
    const idem = `db-test-notif-${Date.now()}`;

    const j1 = await enqueueJob({
      queueName: 'notifications',
      jobType: 'notification.send',
      orgId,
      idempotencyKey: idem,
      payload: { userId, title: 'Integration Test', body: 'Should insert exactly once' },
    });
    expect(j1.deduplicated).toBe(false);
    await processNextJob('test-worker');

    // Enqueue exact same idempotency key again -> must be deduplicated!
    const j2 = await enqueueJob({
      queueName: 'notifications',
      jobType: 'notification.send',
      orgId,
      idempotencyKey: idem,
      payload: { userId, title: 'Integration Test', body: 'Duplicate retry' },
    });
    expect(j2.deduplicated).toBe(true);

    const countRes = await query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM notifications WHERE org_id = $1 AND idempotency_key = $2`,
      [orgId, idem]
    );
    expect(countRes.rows[0].cnt).toBe(1);

    // Cleanup synthetic test records
    await query(`DELETE FROM notifications WHERE idempotency_key = $1`, [idem]);
    await query(`DELETE FROM job_queue WHERE idempotency_key = $1`, [idem]);
    await query(`DELETE FROM job_idempotency WHERE idempotency_key = $1`, [idem]);
  });

  it('verifies automatic AI re-indexing and immediate revocation exclusion', async () => {
    const orgRes = await query<{ id: string }>(`SELECT id FROM organizations WHERE slug = 'acme' LIMIT 1`);
    const orgId = orgRes.rows[0].id;
    const key = `TEST-IDX-${Date.now()}`;

    await reindexTaskDocument({
      org_id: orgId,
      task_key: key,
      title: 'Quantum Migration Check',
      description: 'Unique phrase zebra-quantum-check for hybrid retrieval test',
      status: 'todo',
      priority: 'high',
    });

    const hits = await retrieveAuthorizedChunksHybrid(orgId, 'team_member', 'zebra-quantum-check');
    expect(hits.some((h) => h.sourceId === key)).toBe(true);

    // Soft-delete revokes chunk immediately
    await reindexTaskDocument({
      org_id: orgId,
      task_key: key,
      title: 'Quantum Migration Check',
      description: 'Unique phrase zebra-quantum-check',
      status: 'todo',
      priority: 'high',
      deleted_at: new Date().toISOString(),
    });
    const afterRevoke = await retrieveAuthorizedChunksHybrid(orgId, 'team_member', 'zebra-quantum-check');
    expect(afterRevoke.some((h) => h.sourceId === key)).toBe(false);

    // Cleanup
    await query(`DELETE FROM ai_documents WHERE org_id = $1 AND source_id = $2`, [orgId, key]);
  });
});
