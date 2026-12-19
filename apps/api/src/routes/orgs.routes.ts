import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../db/pool';
import { generateOpaqueToken, hashPassword, sha256 } from '../lib/crypto';
import { Errors } from '../lib/errors';
import { sendSuccess } from '../lib/response';
import { authenticate, requirePermission } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import { sendEmailSafe } from '../services/integrations';

export const publicInvitationsRouter = Router();

const AcceptInviteSchema = z.object({
  token: z.string().min(16),
  fullName: z.string().min(2).max(160),
  password: z.string().min(8).max(128),
});

publicInvitationsRouter.post('/accept', validateBody(AcceptInviteSchema), async (req, res, next) => {
  try {
    const { token, fullName, password } = req.body as z.infer<typeof AcceptInviteSchema>;
    const result = await withTransaction(async (client) => {
      const invRes = await client.query(
        `SELECT * FROM invitations WHERE token_hash = $1 AND status = 'pending' FOR UPDATE`,
        [sha256(token)]
      );
      if (invRes.rows.length === 0) throw Errors.notFound('Valid invitation');
      const inv = invRes.rows[0];
      if (new Date(inv.expires_at).getTime() < Date.now()) {
        await client.query(`UPDATE invitations SET status = 'expired' WHERE id = $1`, [inv.id]);
        throw Errors.badRequest('Invitation has expired');
      }
      const userRes = await client.query(
        `INSERT INTO users (email, full_name, password_hash)
         VALUES ($1, $2, $3)
         ON CONFLICT (email) DO UPDATE SET full_name = EXCLUDED.full_name
         RETURNING id, email, full_name`,
        [inv.email, fullName, hashPassword(password)]
      );
      await client.query(
        `INSERT INTO memberships (org_id, user_id, role, status)
         VALUES ($1, $2, $3, 'active')
         ON CONFLICT (org_id, user_id) DO UPDATE SET role = EXCLUDED.role, status = 'active'`,
        [inv.org_id, userRes.rows[0].id, inv.role]
      );
      await client.query(`UPDATE invitations SET status = 'accepted', accepted_at = NOW() WHERE id = $1`, [inv.id]);
      return { user: userRes.rows[0], orgId: inv.org_id, role: inv.role };
    });
    return sendSuccess(res, result, 200);
  } catch (err) {
    next(err);
  }
});

const router = Router();
router.use(authenticate);

// Current org info
router.get('/current', requirePermission('org:read'), async (req, res, next) => {
  try {
    const orgRes = await query(
      `SELECT id, name, slug, plan, ai_enabled, settings, created_at, updated_at FROM organizations WHERE id = $1`,
      [req.user!.orgId]
    );
    if (orgRes.rows.length === 0) throw Errors.notFound('Organization');
    return sendSuccess(res, orgRes.rows[0]);
  } catch (err) {
    next(err);
  }
});

// List all organizations (platform_admin only)
router.get('/', requirePermission('org:platform_manage'), async (_req, res, next) => {
  try {
    const result = await query(
      `SELECT o.id, o.name, o.slug, o.plan, o.ai_enabled, o.created_at,
              COUNT(DISTINCT m.user_id)::int AS member_count,
              COUNT(DISTINCT p.id)::int AS project_count
       FROM organizations o
       LEFT JOIN memberships m ON m.org_id = o.id AND m.status = 'active'
       LEFT JOIN projects p ON p.org_id = o.id AND p.deleted_at IS NULL
       GROUP BY o.id
       ORDER BY o.created_at DESC`
    );
    return sendSuccess(res, result.rows);
  } catch (err) {
    next(err);
  }
});

// Update current org settings (incl. AI feature flag toggle)
const UpdateOrgSchema = z.object({
  name: z.string().min(2).max(160).optional(),
  aiEnabled: z.boolean().optional(),
});

router.patch('/current', requirePermission('org:manage'), validateBody(UpdateOrgSchema), async (req, res, next) => {
  try {
    const { name, aiEnabled } = req.body as z.infer<typeof UpdateOrgSchema>;
    const updated = await query(
      `UPDATE organizations
       SET name = COALESCE($2, name),
           ai_enabled = COALESCE($3, ai_enabled),
           updated_at = NOW()
       WHERE id = $1
       RETURNING id, name, slug, plan, ai_enabled, updated_at`,
      [req.user!.orgId, name ?? null, aiEnabled ?? null]
    );
    return sendSuccess(res, updated.rows[0]);
  } catch (err) {
    next(err);
  }
});

// List org members
router.get('/members', requirePermission('member:read'), async (req, res, next) => {
  try {
    const result = await query(
      `SELECT u.id, u.email, u.full_name, m.role, m.status, m.created_at
       FROM memberships m
       JOIN users u ON u.id = m.user_id
       WHERE m.org_id = $1
       ORDER BY m.created_at ASC`,
      [req.user!.orgId]
    );
    return sendSuccess(res, result.rows);
  } catch (err) {
    next(err);
  }
});

// Invitations
const InviteSchema = z.object({
  email: z.string().email().max(255),
  role: z.enum(['org_owner', 'project_manager', 'team_member', 'auditor']),
});

router.get('/invitations', requirePermission('member:read'), async (req, res, next) => {
  try {
    const result = await query(
      `SELECT id, email, role, status, expires_at, created_at FROM invitations WHERE org_id = $1 ORDER BY created_at DESC`,
      [req.user!.orgId]
    );
    return sendSuccess(res, result.rows);
  } catch (err) {
    next(err);
  }
});

router.post('/invitations', requirePermission('member:invite'), validateBody(InviteSchema), async (req, res, next) => {
  try {
    const { email, role } = req.body as z.infer<typeof InviteSchema>;
    const rawToken = generateOpaqueToken(24);
    const expiresAt = new Date(Date.now() + 7 * 86400 * 1000);

    const created = await query(
      `INSERT INTO invitations (org_id, email, role, token_hash, invited_by, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, email, role, status, expires_at, created_at`,
      [req.user!.orgId, email.toLowerCase(), role, sha256(rawToken), req.user!.id, expiresAt]
    );

    await sendEmailSafe({
      orgId: req.user!.orgId,
      to: email.toLowerCase(),
      subject: `You are invited to ${req.user!.orgName} on WorkSphere`,
      body: `Accept your invitation using token: ${rawToken}`,
      idempotencyKey: `invite:${created.rows[0].id}`,
    });

    return sendSuccess(res, { ...created.rows[0], inviteToken: rawToken }, 201);
  } catch (err) {
    next(err);
  }
});

router.delete('/invitations/:id', requirePermission('member:invite'), async (req, res, next) => {
  try {
    const updated = await query(
      `UPDATE invitations SET status = 'revoked' WHERE id = $1 AND org_id = $2 AND status = 'pending' RETURNING id, status`,
      [String(req.params.id), req.user!.orgId]
    );
    if (updated.rows.length === 0) throw Errors.notFound('Pending invitation');
    return sendSuccess(res, updated.rows[0]);
  } catch (err) {
    next(err);
  }
});

// Teams
const CreateTeamSchema = z.object({
  name: z.string().min(2).max(120),
  description: z.string().max(500).default(''),
});

router.get('/teams', requirePermission('org:read'), async (req, res, next) => {
  try {
    const result = await query(
      `SELECT t.id, t.name, t.description, t.created_at,
              COUNT(tm.user_id)::int AS member_count
       FROM teams t
       LEFT JOIN team_members tm ON tm.team_id = t.id
       WHERE t.org_id = $1
       GROUP BY t.id
       ORDER BY t.created_at DESC`,
      [req.user!.orgId]
    );
    return sendSuccess(res, result.rows);
  } catch (err) {
    next(err);
  }
});

router.post('/teams', requirePermission('team:manage'), validateBody(CreateTeamSchema), async (req, res, next) => {
  try {
    const { name, description } = req.body as z.infer<typeof CreateTeamSchema>;
    const result = await query(
      `INSERT INTO teams (org_id, name, description) VALUES ($1, $2, $3) RETURNING id, name, description, created_at`,
      [req.user!.orgId, name, description]
    );
    return sendSuccess(res, result.rows[0], 201);
  } catch (err) {
    next(err);
  }
});

export default router;
