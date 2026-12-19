import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { AuthUser, Permission, Role, hasPermission } from '@worksphere/shared';
import { config } from '../config/env';
import { Errors } from '../lib/errors';
import { query } from '../db/pool';

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export interface AccessTokenPayload {
  sub: string;
  email: string;
  fullName: string;
  orgId: string;
  orgName: string;
  orgSlug: string;
  role: Role;
  type: 'access';
}

export function signAccessToken(user: AuthUser): string {
  const payload: AccessTokenPayload = {
    sub: user.id,
    email: user.email,
    fullName: user.fullName,
    orgId: user.orgId,
    orgName: user.orgName,
    orgSlug: user.orgSlug,
    role: user.role,
    type: 'access',
  };
  return jwt.sign(payload, config.JWT_ACCESS_SECRET, {
    expiresIn: config.JWT_ACCESS_TTL as jwt.SignOptions['expiresIn'],
  });
}

export function verifyAccessToken(token: string): AuthUser {
  const decoded = jwt.verify(token, config.JWT_ACCESS_SECRET) as AccessTokenPayload;
  if (decoded.type !== 'access' || !decoded.sub || !decoded.orgId || !decoded.role) {
    throw Errors.unauthorized('Invalid token claims');
  }
  return {
    id: decoded.sub,
    email: decoded.email,
    fullName: decoded.fullName,
    orgId: decoded.orgId,
    orgName: decoded.orgName,
    orgSlug: decoded.orgSlug,
    role: decoded.role,
  };
}

export function authenticate(req: Request, _res: Response, next: NextFunction) {
  try {
    const authHeader = req.header('authorization');
    const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
    if (!bearer) return next(Errors.unauthorized('Missing Bearer access token'));
    req.user = verifyAccessToken(bearer);
    next();
  } catch {
    next(Errors.unauthorized('Invalid or expired access token'));
  }
}

export function requirePermission(permission: Permission) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) return next(Errors.unauthorized());
    if (!hasPermission(req.user.role, permission)) {
      // Best-effort audit record for authorization denials
      void query(
        `INSERT INTO audit_events (org_id, actor_id, actor_role, action, resource_type, outcome, ip_address, request_id, details)
         VALUES ($1, $2, $3, $4, 'endpoint', 'denied', $5, $6, $7::jsonb)`,
        [
          req.user.orgId,
          req.user.id,
          req.user.role,
          `permission.denied:${permission}`,
          req.ip ?? null,
          res.locals.requestId ?? null,
          JSON.stringify({ path: req.originalUrl, method: req.method }),
        ]
      ).catch(() => undefined);
      return next(Errors.forbidden(`Missing required permission: ${permission}`));
    }
    next();
  };
}

/** Simple sliding-window in-memory rate limiter (swap with Redis store in multi-instance prod). */
export function createRateLimiter(maxPerMinute: number, keyPrefix = 'global') {
  const buckets = new Map<string, number[]>();
  return (req: Request, _res: Response, next: NextFunction) => {
    const now = Date.now();
    const key = `${keyPrefix}:${req.user?.orgId ?? 'anon'}:${req.user?.id ?? req.ip ?? 'unknown'}`;
    const timestamps = (buckets.get(key) ?? []).filter((t) => now - t < 60_000);
    if (timestamps.length >= maxPerMinute) {
      return next(Errors.rateLimited(`Rate limit (${maxPerMinute}/min) exceeded`));
    }
    timestamps.push(now);
    buckets.set(key, timestamps);
    next();
  };
}

/** Enforce strict tenant isolation when a resource orgId is checked against the caller. */
export function assertSameTenant(user: AuthUser, resourceOrgId: string) {
  if (user.role === 'platform_admin') return;
  if (user.orgId !== resourceOrgId) {
    throw Errors.forbidden('Cross-tenant access denied');
  }
}
