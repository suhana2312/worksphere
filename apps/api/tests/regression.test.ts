import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { hasPermission } from '@worksphere/shared';
import { createApp } from '../src/app';
import { cosineSimilarity, deterministicEmbed } from '../src/services/rag.service';

const app = createApp();

describe('Audit Regression Tests (DEF-02 through DEF-10)', () => {
  it('DEF-10: auditor role has ai:use to retrieve POL-SEC-01 without write access', () => {
    expect(hasPermission('auditor', 'ai:use')).toBe(true);
    expect(hasPermission('auditor', 'ai:approve_action')).toBe(false);
    expect(hasPermission('auditor', 'task:update')).toBe(false);
  });

  it('DEF-02: POST /api/v1/orgs/invitations/accept is publicly reachable (returns 400 validation, NOT 401)', async () => {
    const res = await request(app).post('/api/v1/orgs/invitations/accept').send({});
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('DEF-08: deterministic embeddings produce meaningful cosine similarity scores', () => {
    const q = deterministicEmbed('webhook duplicate delivery constraint');
    const match = deterministicEmbed('CORE-105 blocked on webhook duplicate delivery unique constraint');
    const unrelated = deterministicEmbed('cafeteria sandwich lunch menu budget');
    expect(cosineSimilarity(q, match)).toBeGreaterThan(cosineSimilarity(q, unrelated));
    expect(cosineSimilarity(q, match)).toBeGreaterThan(0.3);
  });

  it('Public webhook route bypasses JWT middleware and validates HMAC instead', async () => {
    const res = await request(app)
      .post('/api/v1/webhooks/calendar')
      .send({ eventId: 'evt_no_sig', eventType: 'sync' });
    expect(res.status).toBe(401);
    expect(res.body.error.message).toMatch(/HMAC/i);
  });
});
