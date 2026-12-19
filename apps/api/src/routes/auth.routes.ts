import { Router } from 'express';
import crypto from 'crypto';
import { z } from 'zod';
import { AuthUser, Role } from '@worksphere/shared';
import { query, withTransaction } from '../db/pool';
import { generateOpaqueToken, hashPassword, sha256, verifyPassword } from '../lib/crypto';
import { Errors } from '../lib/errors';
import { sendSuccess } from '../lib/response';
import { authenticate, createRateLimiter, signAccessToken } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import { config } from '../config/env';

const router = Router();
const loginRateLimiter = createRateLimiter(20, 'login');

const RegisterSchema = z.object({
  organizationName: z.string().min(2).max(120),
  fullName: z.string().min(2).max(120),
  email: z.string().email().max(255),
  password: z.string().min(8).max(128),
});

const LoginSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(1).max(128),
  orgSlug: z.string().max(80).optional(),
});

const RefreshSchema = z.object({
  refreshToken: z.string().min(16).max(256),
});

async function issueTokenPair(user: AuthUser, existingFamilyId?: string) {
  const accessToken = signAccessToken(user);
  const rawRefresh = generateOpaqueToken(32);
  const familyId = existingFamilyId ?? crypto.randomUUID();
  const expiresAt = new Date(Date.now() + config.JWT_REFRESH_TTL_DAYS * 86400 * 1000);

  const inserted = await query<{ id: string }>(
    `INSERT INTO refresh_tokens (user_id, org_id, family_id, token_hash, expires_at)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id`,
    [user.id, user.orgId, familyId, sha256(rawRefresh), expiresAt]
  );

  return {
    accessToken,
    refreshToken: rawRefresh,
    refreshTokenId: inserted.rows[0].id,
    expiresIn: config.JWT_ACCESS_TTL,
  };
}

router.post('/register', validateBody(RegisterSchema), async (req, res, next) => {
  try {
    const { organizationName, fullName, email, password } = req.body as z.infer<typeof RegisterSchema>;
    const normalizedEmail = email.toLowerCase();
    const baseSlug = organizationName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48);
    const slug = `${baseSlug || 'org'}-${crypto.randomBytes(2).toString('hex')}`;

    const user = await withTransaction(async (client) => {
      const existing = await client.query(`SELECT id FROM users WHERE email = $1`, [normalizedEmail]);
      if (existing.rows.length > 0) {
        throw Errors.conflict('An account with this email already exists');
      }
      const orgRes = await client.query<{ id: string; name: string; slug: string }>(
        `INSERT INTO organizations (name, slug, plan) VALUES ($1, $2, 'free') RETURNING id, name, slug`,
        [organizationName, slug]
      );
      const userRes = await client.query<{ id: string }>(
        `INSERT INTO users (email, full_name, password_hash) VALUES ($1, $2, $3) RETURNING id`,
        [normalizedEmail, fullName, hashPassword(password)]
      );
      await client.query(
        `INSERT INTO memberships (org_id, user_id, role, status) VALUES ($1, $2, 'org_owner', 'active')`,
        [orgRes.rows[0].id, userRes.rows[0].id]
      );
      await client.query(
        `INSERT INTO billing_subscriptions (org_id, provider, external_customer_id, plan, status)
         VALUES ($1, 'sandbox', $2, 'free', 'active')`,
        [orgRes.rows[0].id, `cus_sandbox_${orgRes.rows[0].id.slice(0, 8)}`]
      );
      await client.query(
        `INSERT INTO audit_events (org_id, actor_id, actor_role, action, resource_type, resource_id, outcome, request_id)
         VALUES ($1::uuid, $2::uuid, 'org_owner', 'auth.register', 'organization', $1::text, 'success', $3)`,
        [orgRes.rows[0].id, userRes.rows[0].id, res.locals.requestId]
      );
      return {
        id: userRes.rows[0].id,
        email: normalizedEmail,
        fullName,
        orgId: orgRes.rows[0].id,
        orgName: orgRes.rows[0].name,
        orgSlug: orgRes.rows[0].slug,
        role: 'org_owner' as Role,
      };
    });

    const tokens = await issueTokenPair(user);
    return sendSuccess(res, { user, ...tokens }, 201);
  } catch (err) {
    next(err);
  }
});

router.post('/login', loginRateLimiter, validateBody(LoginSchema), async (req, res, next) => {
  try {
    const { email, password, orgSlug } = req.body as z.infer<typeof LoginSchema>;
    const normalizedEmail = email.toLowerCase();

    const params: unknown[] = [normalizedEmail];
    let sql = `
      SELECT u.id, u.email, u.full_name, u.password_hash, u.is_active,
             m.org_id, m.role, m.status AS membership_status,
             o.name AS org_name, o.slug AS org_slug
      FROM users u
      JOIN memberships m ON m.user_id = u.id
      JOIN organizations o ON o.id = m.org_id
      WHERE u.email = $1`;
    if (orgSlug) {
      params.push(orgSlug);
      sql += ` AND o.slug = $2`;
    }
    sql += ` ORDER BY m.created_at ASC LIMIT 1`;

    const result = await query(sql, params);
    const row = result.rows[0];
    if (!row || !row.is_active || row.membership_status !== 'active' || !verifyPassword(password, row.password_hash)) {
      await query(
        `INSERT INTO audit_events (actor_id, action, resource_type, outcome, ip_address, request_id, details)
         VALUES ($1, 'auth.login_failed', 'user', 'denied', $2, $3, $4::jsonb)`,
        [row?.id ?? null, req.ip ?? null, res.locals.requestId, JSON.stringify({ email: normalizedEmail })]
      ).catch(() => undefined);
      throw Errors.unauthorized('Invalid email or password');
    }

    const user: AuthUser = {
      id: row.id,
      email: row.email,
      fullName: row.full_name,
      orgId: row.org_id,
      orgName: row.org_name,
      orgSlug: row.org_slug,
      role: row.role as Role,
    };
    const tokens = await issueTokenPair(user);

    await query(
      `INSERT INTO audit_events (org_id, actor_id, actor_role, action, resource_type, resource_id, outcome, ip_address, request_id)
       VALUES ($1::uuid, $2::uuid, $3, 'auth.login', 'user', $2::text, 'success', $4, $5)`,
      [user.orgId, user.id, user.role, req.ip ?? null, res.locals.requestId]
    ).catch(() => undefined);

    return sendSuccess(res, { user, ...tokens });
  } catch (err) {
    next(err);
  }
});

router.post('/refresh', validateBody(RefreshSchema), async (req, res, next) => {
  try {
    const { refreshToken } = req.body as z.infer<typeof RefreshSchema>;
    const tokenHash = sha256(refreshToken);

    const data = await withTransaction(async (client) => {
      const resToken = await client.query(
        `SELECT rt.*, u.email, u.full_name, m.role, o.name AS org_name, o.slug AS org_slug
         FROM refresh_tokens rt
         JOIN users u ON u.id = rt.user_id
         JOIN memberships m ON m.user_id = rt.user_id AND m.org_id = rt.org_id
         JOIN organizations o ON o.id = rt.org_id
         WHERE rt.token_hash = $1
         FOR UPDATE`,
        [tokenHash]
      );
      if (resToken.rows.length === 0) throw Errors.unauthorized('Invalid refresh token');
      const rt = resToken.rows[0];

      // Reuse detection: if an already-revoked token is replayed, revoke the ENTIRE token family!
      if (rt.revoked_at) {
        await client.query(`UPDATE refresh_tokens SET revoked_at = NOW() WHERE family_id = $1 AND revoked_at IS NULL`, [
          rt.family_id,
        ]);
        await client.query(
          `INSERT INTO audit_events (org_id, actor_id, actor_role, action, resource_type, outcome, request_id, details)
           VALUES ($1, $2, $3, 'auth.refresh_reuse_detected', 'refresh_token', 'denied', $4, $5::jsonb)`,
          [rt.org_id, rt.user_id, rt.role, res.locals.requestId, JSON.stringify({ familyId: rt.family_id })]
        );
        throw Errors.unauthorized('Refresh token reuse detected. Session family revoked.');
      }

      if (new Date(rt.expires_at).getTime() < Date.now()) {
        throw Errors.unauthorized('Refresh token expired');
      }

      const user: AuthUser = {
        id: rt.user_id,
        email: rt.email,
        fullName: rt.full_name,
        orgId: rt.org_id,
        orgName: rt.org_name,
        orgSlug: rt.org_slug,
        role: rt.role as Role,
      };

      const rawNext = generateOpaqueToken(32);
      const nextExp = new Date(Date.now() + config.JWT_REFRESH_TTL_DAYS * 86400 * 1000);
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO refresh_tokens (user_id, org_id, family_id, token_hash, expires_at)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id`,
        [user.id, user.orgId, rt.family_id, sha256(rawNext), nextExp]
      );
      await client.query(
        `UPDATE refresh_tokens SET revoked_at = NOW(), replaced_by_token_id = $2 WHERE id = $1`,
        [rt.id, inserted.rows[0].id]
      );

      return {
        user,
        accessToken: signAccessToken(user),
        refreshToken: rawNext,
        expiresIn: config.JWT_ACCESS_TTL,
      };
    });

    return sendSuccess(res, data);
  } catch (err) {
    next(err);
  }
});

router.post('/logout', authenticate, async (req, res, next) => {
  try {
    const refreshToken = typeof req.body?.refreshToken === 'string' ? req.body.refreshToken : null;
    if (refreshToken) {
      await query(
        `UPDATE refresh_tokens SET revoked_at = NOW() WHERE token_hash = $1 AND user_id = $2`,
        [sha256(refreshToken), req.user!.id]
      );
    } else {
      await query(
        `UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = $1 AND org_id = $2 AND revoked_at IS NULL`,
        [req.user!.id, req.user!.orgId]
      );
    }
    return sendSuccess(res, { loggedOut: true });
  } catch (err) {
    next(err);
  }
});

router.get('/me', authenticate, async (req, res) => {
  return sendSuccess(res, { user: req.user });
});

export default router;
