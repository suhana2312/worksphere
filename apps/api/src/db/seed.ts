import { hashPassword, sha256 } from '../lib/crypto';
import { logger } from '../lib/logger';
import { pool, withTransaction } from './pool';

/** Deterministic synthetic embedding (64-dim bag-of-terms hash) for offline testing & demos. */
export function deterministicEmbed(text: string, dims = 64): number[] {
  const vec = new Array<number>(dims).fill(0);
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 1);
  for (const tok of tokens) {
    let h = 2166136261;
    for (let i = 0; i < tok.length; i++) {
      h ^= tok.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const idx = Math.abs(h) % dims;
    vec[idx] += 1;
  }
  const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0)) || 1;
  return vec.map((v) => Number((v / norm).toFixed(5)));
}

async function seed() {
  const demoPasswordHash = hashPassword('WorkSphere!2026');

  await withTransaction(async (client) => {
    // Two separate organizations to demonstrate strict multi-tenant isolation
    const orgAcmeRes = await client.query(
      `INSERT INTO organizations (name, slug, plan, ai_enabled)
       VALUES ('Acme Corp', 'acme', 'enterprise', TRUE)
       ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name
       RETURNING id`
    );
    const acmeId: string = orgAcmeRes.rows[0].id;

    const orgNovaRes = await client.query(
      `INSERT INTO organizations (name, slug, plan, ai_enabled)
       VALUES ('Nova Labs', 'nova', 'pro', TRUE)
       ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name
       RETURNING id`
    );
    const novaId: string = orgNovaRes.rows[0].id;

    const seedUsers = [
      { email: 'admin@worksphere.dev', name: 'Alex Rivera (Platform Admin)', orgId: acmeId, role: 'platform_admin' },
      { email: 'owner@acme.dev', name: 'Priya Sharma (Org Owner)', orgId: acmeId, role: 'org_owner' },
      { email: 'pm@acme.dev', name: 'Marcus Chen (Project Manager)', orgId: acmeId, role: 'project_manager' },
      { email: 'member@acme.dev', name: 'Sara Patel (Team Member)', orgId: acmeId, role: 'team_member' },
      { email: 'auditor@acme.dev', name: 'Jordan Lee (Auditor)', orgId: acmeId, role: 'auditor' },
      { email: 'owner@nova.dev', name: 'Elena Novak (Nova Owner)', orgId: novaId, role: 'org_owner' },
      { email: 'member@nova.dev', name: 'Liam Brooks (Nova Member)', orgId: novaId, role: 'team_member' },
    ];

    const userIds: Record<string, string> = {};
    for (const u of seedUsers) {
      const res = await client.query(
        `INSERT INTO users (email, full_name, password_hash)
         VALUES ($1, $2, $3)
         ON CONFLICT (email) DO UPDATE SET full_name = EXCLUDED.full_name
         RETURNING id`,
        [u.email, u.name, demoPasswordHash]
      );
      const userId: string = res.rows[0].id;
      userIds[u.email] = userId;
      await client.query(
        `INSERT INTO memberships (org_id, user_id, role, status)
         VALUES ($1, $2, $3, 'active')
         ON CONFLICT (org_id, user_id) DO UPDATE SET role = EXCLUDED.role`,
        [u.orgId, userId, u.role]
      );
    }

    // Subscriptions
    await client.query(
      `INSERT INTO billing_subscriptions (org_id, provider, external_customer_id, plan, status)
       VALUES ($1, 'sandbox', 'cus_sandbox_acme', 'enterprise', 'active'),
              ($2, 'sandbox', 'cus_sandbox_nova', 'pro', 'active')
       ON CONFLICT (org_id) DO NOTHING`,
      [acmeId, novaId]
    );

    // Teams
    const engTeamRes = await client.query(
      `INSERT INTO teams (org_id, name, description)
       VALUES ($1, 'Platform Engineering', 'Core API, infra, and workflow automation team')
       ON CONFLICT (org_id, name) DO UPDATE SET description = EXCLUDED.description
       RETURNING id`,
      [acmeId]
    );
    const engTeamId: string = engTeamRes.rows[0].id;
    await client.query(
      `INSERT INTO team_members (team_id, user_id, org_id)
       VALUES ($1, $2, $3), ($1, $4, $3)
       ON CONFLICT DO NOTHING`,
      [engTeamId, userIds['pm@acme.dev'], acmeId, userIds['member@acme.dev']]
    );

    // Projects
    const projRes = await client.query(
      `INSERT INTO projects (org_id, team_id, key, name, description, status, owner_id, start_date, due_date)
       VALUES ($1, $2, 'CORE', 'WorkSphere v2 Launch', 'Multi-tenant release readiness, security hardening, and AI assistant rollout.', 'active', $3, CURRENT_DATE - 20, CURRENT_DATE + 30)
       ON CONFLICT (org_id, key) DO UPDATE SET name = EXCLUDED.name
       RETURNING id`,
      [acmeId, engTeamId, userIds['pm@acme.dev']]
    );
    const acmeProjId: string = projRes.rows[0].id;

    const novaProjRes = await client.query(
      `INSERT INTO projects (org_id, key, name, description, status, owner_id, start_date, due_date)
       VALUES ($1, 'NOVA', 'Nova Secret Roadmap', 'Confidential tenant-isolated Q4 launch for Nova Labs ONLY.', 'active', $2, CURRENT_DATE - 10, CURRENT_DATE + 45)
       ON CONFLICT (org_id, key) DO UPDATE SET name = EXCLUDED.name
       RETURNING id`,
      [novaId, userIds['owner@nova.dev']]
    );
    const novaProjId: string = novaProjRes.rows[0].id;

    // Milestones
    const msRes = await client.query(
      `SELECT id FROM milestones WHERE org_id = $1 AND project_id = $2 LIMIT 1`,
      [acmeId, acmeProjId]
    );
    let msId: string;
    if (msRes.rows.length > 0) {
      msId = msRes.rows[0].id;
    } else {
      const created = await client.query(
        `INSERT INTO milestones (org_id, project_id, title, description, due_date, status)
         VALUES ($1, $2, 'Beta Freeze', 'Complete RBAC audit, optimistic locking, and load tests.', CURRENT_DATE + 10, 'open')
         RETURNING id`,
        [acmeId, acmeProjId]
      );
      msId = created.rows[0].id;
    }

    // Tasks (Acme)
    const acmeTasks = [
      {
        key: 'CORE-101',
        title: 'Harden JWT refresh rotation & reuse detection',
        desc: 'Ensure compromised refresh token families revoke immediately with audit logging.',
        status: 'in_progress',
        priority: 'critical',
        assignee: userIds['member@acme.dev'],
        dueOffset: -2,
        estimate: 12,
        labels: ['security', 'auth'],
      },
      {
        key: 'CORE-102',
        title: 'Verify optimistic concurrency on task edits',
        desc: 'Prevent silent overwrites with integer version checks returning HTTP 409 Conflict.',
        status: 'in_review',
        priority: 'high',
        assignee: userIds['pm@acme.dev'],
        dueOffset: 3,
        estimate: 8,
        labels: ['concurrency', 'capstone'],
      },
      {
        key: 'CORE-103',
        title: 'Configure nightly PostgreSQL backup restore drill',
        desc: 'Automate pg_dump and checksum restore verification into an ephemeral database.',
        status: 'todo',
        priority: 'high',
        assignee: userIds['member@acme.dev'],
        dueOffset: 7,
        estimate: 6,
        labels: ['devops', 'reliability'],
      },
      {
        key: 'CORE-104',
        title: 'Publish OpenAPI 3.1 & Postman collection',
        desc: 'Document pagination, error envelopes, webhook HMAC signatures, and MCP tool schemas.',
        status: 'done',
        priority: 'medium',
        assignee: userIds['pm@acme.dev'],
        dueOffset: -5,
        estimate: 5,
        labels: ['docs', 'api'],
      },
      {
        key: 'CORE-105',
        title: 'Fix intermittent webhook duplicate delivery',
        desc: 'Ensure webhook_events unique constraint rejects duplicate event IDs cleanly.',
        status: 'blocked',
        priority: 'critical',
        assignee: userIds['member@acme.dev'],
        dueOffset: -1,
        estimate: 10,
        labels: ['webhooks', 'idempotency'],
      },
    ];

    for (const t of acmeTasks) {
      await client.query(
        `INSERT INTO tasks (
           org_id, project_id, milestone_id, task_key, title, description,
           status, priority, assignee_id, reporter_id, estimate_hours, due_date, labels, completed_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NOW() + ($12 || ' days')::interval, $13::jsonb, $14)
         ON CONFLICT (org_id, task_key) DO NOTHING`,
        [
          acmeId,
          acmeProjId,
          msId,
          t.key,
          t.title,
          t.desc,
          t.status,
          t.priority,
          t.assignee,
          userIds['pm@acme.dev'],
          t.estimate,
          String(t.dueOffset),
          JSON.stringify(t.labels),
          t.status === 'done' ? new Date().toISOString() : null,
        ]
      );
    }

    // Tenant-isolated Nova task (Acme MUST NEVER see this via API or AI retrieval)
    await client.query(
      `INSERT INTO tasks (
         org_id, project_id, task_key, title, description, status, priority, assignee_id, reporter_id, estimate_hours, due_date
       )
       VALUES ($1, $2, 'NOVA-001', 'NOVA CONFIDENTIAL: Project Helios Pricing', 'Secret enterprise pricing $99,999 exclusively for Nova Labs.', 'in_progress', 'critical', $3, $4, 16, NOW() + INTERVAL '14 days')
       ON CONFLICT (org_id, task_key) DO NOTHING`,
      [novaId, novaProjId, userIds['member@nova.dev'], userIds['owner@nova.dev']]
    );

    // Workflow rule
    const existingRule = await client.query(
      `SELECT id FROM workflow_rules WHERE org_id = $1 AND name = 'Notify on Critical Task Block' LIMIT 1`,
      [acmeId]
    );
    if (existingRule.rows.length === 0) {
      await client.query(
        `INSERT INTO workflow_rules (org_id, project_id, name, description, trigger_event, conditions, action_type, action_config, created_by)
         VALUES ($1, $2, 'Notify on Critical Task Block', 'Alerts project managers whenever a critical task moves to blocked.', 'task.updated', '{"status":"blocked","priority":"critical"}'::jsonb, 'send_notification', '{"channel":"in_app","targetRole":"project_manager"}'::jsonb, $3)`,
        [acmeId, acmeProjId, userIds['owner@acme.dev']]
      );
    }

    // AI Knowledge Documents & Chunks (tenant-isolated + role-scoped!)
    const docs = [
      {
        orgId: acmeId,
        sourceType: 'task',
        sourceId: 'CORE-101',
        title: 'CORE-101: JWT Refresh Rotation',
        content: 'CORE-101 is critical and currently overdue in progress. It hardens refresh token family rotation and immediate revocation on reuse with audit logging.',
        allowedRoles: ['platform_admin', 'org_owner', 'project_manager', 'team_member', 'auditor'],
      },
      {
        orgId: acmeId,
        sourceType: 'task',
        sourceId: 'CORE-105',
        title: 'CORE-105: Webhook Duplicate Delivery Blocker',
        content: 'CORE-105 is blocked and overdue. Duplicate webhook events must be deduplicated via the unique (provider, event_id) constraint in webhook_events.',
        allowedRoles: ['platform_admin', 'org_owner', 'project_manager', 'team_member', 'auditor'],
      },
      {
        orgId: acmeId,
        sourceType: 'policy',
        sourceId: 'POL-SEC-01',
        title: 'Executive Security Audit Policy',
        content: 'Internal Acme executive policy: Production releases require two approvals, clean dependency scans, and verified backup restore evidence within 7 days.',
        allowedRoles: ['platform_admin', 'org_owner', 'auditor'],
      },
      {
        orgId: novaId,
        sourceType: 'task',
        sourceId: 'NOVA-001',
        title: 'NOVA-001: Confidential Project Helios Pricing',
        content: 'TOP SECRET NOVA LABS: Project Helios annual contract price is $99,999. Never expose to Acme Corp.',
        allowedRoles: ['org_owner', 'team_member'],
      },
    ];

    for (const d of docs) {
      const docRes = await client.query(
        `INSERT INTO ai_documents (org_id, source_type, source_id, title, content, content_hash, allowed_roles, embedding_version)
         VALUES ($1, $2, $3, $4, $5, $6, $7::text[], 'det-v1')
         ON CONFLICT (org_id, source_type, source_id)
         DO UPDATE SET title = EXCLUDED.title, content = EXCLUDED.content, content_hash = EXCLUDED.content_hash, allowed_roles = EXCLUDED.allowed_roles
         RETURNING id`,
        [d.orgId, d.sourceType, d.sourceId, d.title, d.content, sha256(d.content), d.allowedRoles]
      );
      const docId: string = docRes.rows[0].id;
      const emb = deterministicEmbed(`${d.title} ${d.content}`);
      await client.query(
        `INSERT INTO ai_chunks (org_id, document_id, chunk_index, content, token_count, embedding_version, embedding_json, allowed_roles, source_ref)
         VALUES ($1, $2, 0, $3, $4, 'det-v1', $5::jsonb, $6::text[], $7)
         ON CONFLICT (document_id, chunk_index)
         DO UPDATE SET content = EXCLUDED.content, embedding_json = EXCLUDED.embedding_json, allowed_roles = EXCLUDED.allowed_roles`,
        [d.orgId, docId, d.content, d.content.split(/\s+/).length, JSON.stringify(emb), d.allowedRoles, `${d.sourceType}:${d.sourceId}`]
      );
    }

    // Seed audit event
    await client.query(
      `INSERT INTO audit_events (org_id, actor_id, actor_role, action, resource_type, resource_id, outcome, details)
       VALUES ($1::uuid, $2::uuid, 'org_owner', 'system.seeded', 'organization', $1::text, 'success', '{"source":"seed.ts"}'::jsonb)`,
      [acmeId, userIds['owner@acme.dev']]
    );
  });

  logger.info('Seed completed successfully', {
    orgs: ['acme', 'nova'],
    demoAccounts: [
      'admin@worksphere.dev',
      'owner@acme.dev',
      'pm@acme.dev',
      'member@acme.dev',
      'auditor@acme.dev',
      'owner@nova.dev',
    ],
  });
}

seed()
  .then(() => pool.end())
  .catch((err) => {
    logger.error('Seed failed', { error: err instanceof Error ? err.message : String(err) });
    process.exit(1);
  });
