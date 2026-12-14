import type { NextFunction, Request, Response } from 'express';
import { and, eq, isNull } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { roles, sessions, users } from '../db/schema.ts';
import { sha256Hex, signAccessToken, verifyAccessToken } from './crypto.ts';
import { DEFAULT_ROLES, hasPermission, type Permission } from '../shared/permissions.ts';

export interface AuthenticatedUser {
  id: number;
  username: string;
  email: string;
  fullName: string;
  roleKey: string;
  department: string;
  modules: string[];
  permissions: string[];
  sessionId: number | null;
  totpEnabled: boolean;
  quickCodeEnabled: boolean;
  require2fa: boolean;
  lockMinutes: number;
  soundEnabled: boolean;
  pushEnabled: boolean;
  telegramChatId: string | null;
}

export interface AuthedRequest extends Request {
  authUser?: AuthenticatedUser;
}

export function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) {
    return fwd.split(',')[0].trim();
  }
  return req.socket.remoteAddress ?? 'unknown';
}

export function isSecureRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string' && proto.split(',')[0].trim() === 'https') return true;
  return false;
}

export function setAuthCookies(
  req: Request,
  res: Response,
  accessToken: string,
  refreshToken: string,
): void {
  const secure = isSecureRequest(req);
  const sameSiteMode: 'strict' | 'none' = secure ? 'none' : 'strict';
  res.cookie('peak_access', accessToken, {
    httpOnly: true,
    secure,
    sameSite: sameSiteMode,
    partitioned: secure || undefined,
    maxAge: 15 * 60 * 1000,
    path: '/',
  });
  res.cookie('peak_refresh', refreshToken, {
    httpOnly: true,
    secure,
    sameSite: sameSiteMode,
    partitioned: secure || undefined,
    maxAge: 14 * 24 * 60 * 60 * 1000,
    path: '/api/auth',
  });
}

export function clearAuthCookies(req: Request, res: Response): void {
  const secure = isSecureRequest(req);
  const sameSiteMode: 'strict' | 'none' = secure ? 'none' : 'strict';
  res.clearCookie('peak_access', { httpOnly: true, secure, sameSite: sameSiteMode, path: '/' });
  res.clearCookie('peak_refresh', { httpOnly: true, secure, sameSite: sameSiteMode, path: '/api/auth' });
}

export async function loadUserContext(userRow: typeof users.$inferSelect, sessionId: number | null): Promise<AuthenticatedUser> {
  const roleRows = await db.select().from(roles).where(eq(roles.key, userRow.roleKey)).limit(1);
  const fallbackRole = DEFAULT_ROLES.find((r) => r.key === userRow.roleKey) ?? DEFAULT_ROLES[6];
  const role = roleRows[0] ?? fallbackRole;

  return {
    id: userRow.id,
    username: userRow.username,
    email: userRow.email,
    fullName: userRow.fullName,
    roleKey: userRow.roleKey,
    department: userRow.department,
    modules: role.modules,
    permissions: role.permissions,
    sessionId,
    totpEnabled: userRow.totpEnabled,
    quickCodeEnabled: Boolean(userRow.quickCodeHash),
    require2fa: userRow.require2fa,
    lockMinutes: userRow.lockMinutes,
    soundEnabled: userRow.soundEnabled,
    pushEnabled: userRow.pushEnabled,
    telegramChatId: userRow.telegramChatId,
  };
}

export async function authenticateTokenOrCookies(
  bearerToken?: string,
  cookieAccessToken?: string,
): Promise<AuthenticatedUser | null> {
  const rawToken = bearerToken || cookieAccessToken;
  if (!rawToken) return null;

  const payload = verifyAccessToken(rawToken);
  if (!payload) return null;

  const sessRows = await db
    .select()
    .from(sessions)
    .where(and(eq(sessions.id, payload.sid), eq(sessions.userId, payload.sub), isNull(sessions.revokedAt)))
    .limit(1);
  const sess = sessRows[0];
  if (!sess || sess.expiresAt.getTime() < Date.now()) {
    return null;
  }

  const userRows = await db.select().from(users).where(eq(users.id, payload.sub)).limit(1);
  const userRow = userRows[0];
  if (!userRow || !userRow.active) return null;

  // Update session activity lazily (ignore errors)
  db.update(sessions).set({ lastActiveAt: new Date() }).where(eq(sessions.id, sess.id)).catch(() => {});
  return loadUserContext(userRow, sess.id);
}

export const requireAuth = async (req: AuthedRequest, res: Response, next: NextFunction): Promise<void> => {
  const authHeader = req.headers.authorization;
  const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
  const cookieAccess = (req.cookies as Record<string, string> | undefined)?.['peak_access'];

  const user = await authenticateTokenOrCookies(bearer, cookieAccess);
  if (!user) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  req.authUser = user;
  next();
};

export const requirePermission = (permission: Permission) => {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!hasPermission(req.authUser.permissions, permission)) {
      res.status(403).json({ error: 'Forbidden: insufficient permissions', required: permission });
      return;
    }
    next();
  };
};

export const requireStepUp = async (req: AuthedRequest, res: Response, next: NextFunction): Promise<void> => {
  if (!req.authUser) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  const stepToken = req.headers['x-step-up-token'];
  if (typeof stepToken === 'string') {
    const verified = verifyAccessToken(stepToken);
    if (verified && verified.sub === req.authUser.id) {
      next();
      return;
    }
  }

  if (!req.authUser.sessionId) {
    res.status(428).json({ error: 'Step-up authentication required', code: 'STEP_UP_REQUIRED' });
    return;
  }

  const sessRows = await db.select().from(sessions).where(eq(sessions.id, req.authUser.sessionId)).limit(1);
  const sess = sessRows[0];
  if (!sess?.stepUpUntil || sess.stepUpUntil.getTime() < Date.now()) {
    res.status(428).json({ error: 'Step-up authentication required', code: 'STEP_UP_REQUIRED' });
    return;
  }
  next();
};

export async function issueSessionTokens(
  req: Request,
  res: Response,
  userRow: typeof users.$inferSelect,
): Promise<{ accessToken: string; sessionId: number }> {
  const refreshRaw = cryptoRandomRefresh();
  const refreshHash = sha256Hex(refreshRaw);
  const expiresAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
  const deviceInfo = String(req.headers['user-agent'] ?? 'Browser').slice(0, 140);
  const ip = getClientIp(req);

  const [sess] = await db
    .insert(sessions)
    .values({
      userId: userRow.id,
      refreshTokenHash: refreshHash,
      deviceInfo,
      ip,
      expiresAt,
    })
    .returning();

  const accessToken = signAccessToken({
    sub: userRow.id,
    sid: sess.id,
    role: userRow.roleKey,
    dept: userRow.department,
  });

  setAuthCookies(req, res, accessToken, `${sess.id}.${refreshRaw}`);
  return { accessToken, sessionId: sess.id };
}

function cryptoRandomRefresh(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Buffer.from(bytes).toString('base64url');
}

export function csrfProtection(req: Request, res: Response, next: NextFunction): void {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    next();
    return;
  }
  // If using Authorization Bearer without cookies, CSRF does not apply
  if (req.headers.authorization?.startsWith('Bearer ')) {
    next();
    return;
  }
  const hasCookie = Boolean((req.cookies as Record<string, string> | undefined)?.['peak_access'] || (req.cookies as Record<string, string> | undefined)?.['peak_refresh']);
  if (!hasCookie) {
    next();
    return;
  }
  const origin = req.headers.origin;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const requestedWith = req.headers['x-requested-with'];
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === host) {
        next();
        return;
      }
    } catch {
      // ignore
    }
  }
  if (requestedWith === 'XMLHttpRequest') {
    next();
    return;
  }
  res.status(403).json({ error: 'CSRF verification failed' });
}
