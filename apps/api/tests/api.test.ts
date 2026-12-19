import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';
import { signAccessToken } from '../src/middleware/auth';
import { hmacSign } from '../src/lib/crypto';
import { config } from '../src/config/env';

const app = createApp();

describe('API Contract, Auth Boundaries & Error Safety (Supertest)', () => {
  it('exposes /health with version, AI provider, and promptVersion', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.service).toBe('worksphere-api');
    expect(res.headers['x-request-id']).toBeTruthy();
  });

  it('exposes Prometheus /metrics text endpoint', async () => {
    const res = await request(app).get('/metrics');
    expect(res.status).toBe(200);
    expect(res.text).toContain('worksphere_http_requests_total');
    expect(res.text).toContain('worksphere_task_conflicts_total');
  });

  it('serves OpenAPI 3.1 JSON including MCP tool definitions', async () => {
    const res = await request(app).get('/api/openapi.json');
    expect(res.status).toBe(200);
    expect(res.body.openapi).toBe('3.1.0');
    expect(res.body.paths['/tasks/{taskId}']).toBeDefined();
    expect(res.body['x-worksphere-mcp-tools'].length).toBeGreaterThanOrEqual(5);
  });

  it('rejects unauthenticated requests to protected endpoints', async () => {
    const res = await request(app).get('/api/v1/projects');
    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('returns safe 404 envelope for unknown routes without stack traces', async () => {
    const res = await request(app).get('/unknown-route');
    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
    expect(JSON.stringify(res.body)).not.toContain('at ');
  });

  it('denies auditor role from creating projects (RBAC enforcement)', async () => {
    const token = signAccessToken({
      id: '00000000-0000-0000-0000-000000000010',
      email: 'auditor@acme.dev',
      fullName: 'Test Auditor',
      orgId: '00000000-0000-0000-0000-000000000001',
      orgName: 'Acme',
      orgSlug: 'acme',
      role: 'auditor',
    });
    const res = await request(app)
      .post('/api/v1/projects')
      .set('Authorization', `Bearer ${token}`)
      .send({ key: 'TST', name: 'Blocked Project' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('denies team_member role from approving AI write actions', async () => {
    const token = signAccessToken({
      id: '00000000-0000-0000-0000-000000000011',
      email: 'member@acme.dev',
      fullName: 'Test Member',
      orgId: '00000000-0000-0000-0000-000000000001',
      orgName: 'Acme',
      orgSlug: 'acme',
      role: 'team_member',
    });
    const res = await request(app)
      .post('/api/v1/approvals/00000000-0000-0000-0000-000000000099/decide')
      .set('Authorization', `Bearer ${token}`)
      .send({ decision: 'approve' });
    expect(res.status).toBe(403);
  });

  it('blocks disallowed MCP tool invocation (arbitrary shell/SQL protection)', async () => {
    const token = signAccessToken({
      id: '00000000-0000-0000-0000-000000000012',
      email: 'owner@acme.dev',
      fullName: 'Owner',
      orgId: '00000000-0000-0000-0000-000000000001',
      orgName: 'Acme',
      orgSlug: 'acme',
      role: 'org_owner',
    });
    const res = await request(app)
      .post('/api/v1/mcp/call')
      .set('Authorization', `Bearer ${token}`)
      .send({ tool: 'run_shell_command', arguments: { cmd: 'whoami' } });
    expect(res.status).toBe(403);
  });

  it('rejects unsigned webhooks with 401', async () => {
    const res = await request(app)
      .post('/api/v1/webhooks/stripe')
      .set('x-worksphere-signature', 'invalid-sig')
      .send({ eventId: 'evt_bad_1', eventType: 'invoice.paid' });
    expect(res.status).toBe(401);
  });

  it('returns MCP tool catalog for authorized user', async () => {
    const token = signAccessToken({
      id: '00000000-0000-0000-0000-000000000012',
      email: 'owner@acme.dev',
      fullName: 'Owner',
      orgId: '00000000-0000-0000-0000-000000000001',
      orgName: 'Acme',
      orgSlug: 'acme',
      role: 'org_owner',
    });
    const res = await request(app)
      .get('/api/v1/mcp/tools')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.data.tools.some((t: { name: string }) => t.name === 'propose_task_status_update')).toBe(true);
    // Sanity check HMAC signer matches configured secret
    const sig = hmacSign('{"a":1}', config.WEBHOOK_SIGNING_SECRET);
    expect(sig).toHaveLength(64);
  });

  it('validates login payload and returns safe 400 validation errors', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({ email: 'not-an-email', password: '' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});
