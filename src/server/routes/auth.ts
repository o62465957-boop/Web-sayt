import { Router, type Request, type Response } from 'express';
import { count, eq, and, isNull } from 'drizzle-orm';
import { z } from 'zod';
import * as OTPAuth from 'otpauth';
import QRCode from 'qrcode';
import { db } from '../../db/index.ts';
import { ensureSystemDefaults, seedDemoOperationalData } from '../../db/seed.ts';
import { invites, sessions, users } from '../../db/schema.ts';
import {
  clearAuthCookies,
  getClientIp,
  issueSessionTokens,
  loadUserContext,
  requireAuth,
  requireStepUp,
  setAuthCookies,
  type AuthedRequest,
} from '../auth.ts';
import {
  decryptField,
  encryptField,
  hashPasswordArgon2id,
  randomToken,
  sha256Hex,
  signAccessToken,
  validateNewPassword,
  verifyPasswordArgon2id,
} from '../crypto.ts';
import { validateQuickPin } from '../../shared/domain.ts';
import { DEPARTMENTS } from '../../shared/permissions.ts';
import { checkRateLimit, clearAuthFailures, recordAuthFailure } from '../rateLimit.ts';
import { writeAuditLog } from '../audit.ts';

const router = Router();

function generateRecoveryCodes(): { plain: string[]; hashed: string[] } {
  const plain: string[] = [];
  const hashed: string[] = [];
  for (let i = 0; i < 10; i++) {
    const code = `${randomToken(3).slice(0, 4).toUpperCase()}-${randomToken(3).slice(0, 4).toUpperCase()}`;
    plain.push(code);
    hashed.push(sha256Hex(code));
  }
  return { plain, hashed };
}

function verifyTotpOrRecovery(userRow: typeof users.$inferSelect, codeInput: string): { ok: boolean; usedRecoveryIdx: number } {
  const clean = codeInput.trim().toUpperCase();
  if (userRow.totpEnabled && userRow.totpSecretEnc) {
    const secretBase32 = decryptField(userRow.totpSecretEnc);
    const totp = new OTPAuth.TOTP({
      issuer: 'PEAK FACTORY OS',
      label: userRow.username,
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(secretBase32),
    });
    const delta = totp.validate({ token: clean.replace(/\s+/g, ''), window: 1 });
    if (delta !== null) return { ok: true, usedRecoveryIdx: -1 };
  }
  const hashedInput = sha256Hex(clean);
  const idx = userRow.recoveryCodesHash.findIndex((h) => h === hashedInput);
  if (idx >= 0) return { ok: true, usedRecoveryIdx: idx };
  return { ok: false, usedRecoveryIdx: -1 };
}

router.get('/bootstrap-status', async (_req: Request, res: Response) => {
  try {
    await ensureSystemDefaults();
    const resCount = await db.select({ value: count() }).from(users);
    res.json({ needsSetup: (resCount[0]?.value ?? 0) === 0 });
  } catch (err) {
    console.error('bootstrap-status error:', err);
    res.status(500).json({ error: 'Database unavailable' });
  }
});

const initialStaffSchema = z.object({
  username: z.string().trim().min(3).max(40).regex(/^[a-z0-9._-]+$/i),
  email: z.string().trim().email().optional().or(z.literal('')),
  fullName: z.string().trim().min(2).max(100),
  roleKey: z.string().trim().min(1),
  department: z.enum(DEPARTMENTS),
  password: z.string().min(8).max(128),
  quickPin: z.string().trim().optional().or(z.literal('')),
});

const bootstrapSchema = z.object({
  username: z.string().trim().min(3).max(40).regex(/^[a-z0-9._-]+$/i),
  email: z.string().trim().email().optional().or(z.literal('')),
  fullName: z.string().trim().min(2).max(100),
  password: z.string().min(8).max(128),
  quickPin: z.string().trim().optional().or(z.literal('')),
  initialTeam: z.array(initialStaffSchema).max(10).optional(),
  seedDemo: z.boolean().optional(),
});

router.post('/bootstrap', async (req: Request, res: Response) => {
  try {
    await ensureSystemDefaults();
    const resCount = await db.select({ value: count() }).from(users);
    if ((resCount[0]?.value ?? 0) > 0) {
      res.status(409).json({ error: 'Initial CEO account has already been configured' });
      return;
    }

    const parsed = bootstrapSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
      return;
    }

    const pwCheck = validateNewPassword(parsed.data.password);
    if (!pwCheck.ok) {
      res.status(400).json({ error: pwCheck.error });
      return;
    }

    let ceoQuickHash: string | null = null;
    if (parsed.data.quickPin && parsed.data.quickPin.length > 0) {
      const pinCheck = validateQuickPin(parsed.data.quickPin);
      if (!pinCheck.ok) {
        res.status(400).json({ error: pinCheck.error });
        return;
      }
      ceoQuickHash = hashPasswordArgon2id(parsed.data.quickPin.trim());
    }

    const ceoUsername = parsed.data.username.toLowerCase();
    const ceoEmail = (parsed.data.email?.trim() || `${ceoUsername}@peak.local`).toLowerCase();

    const passwordHash = hashPasswordArgon2id(parsed.data.password);
    const [ceo] = await db
      .insert(users)
      .values({
        username: ceoUsername,
        email: ceoEmail,
        fullName: parsed.data.fullName,
        roleKey: 'ceo',
        department: 'management',
        passwordHash,
        quickCodeHash: ceoQuickHash,
        require2fa: false,
        lockMinutes: 5,
        active: true,
      })
      .returning();

    // Optionally initialize core leadership / department staff accounts during first-run setup
    if (parsed.data.initialTeam && parsed.data.initialTeam.length > 0) {
      const seenUsernames = new Set<string>([ceoUsername]);
      const seenEmails = new Set<string>([ceoEmail]);
      for (const member of parsed.data.initialTeam) {
        const mUser = member.username.toLowerCase();
        const mEmail = (member.email?.trim() || `${mUser}@peak.local`).toLowerCase();
        if (seenUsernames.has(mUser) || seenEmails.has(mEmail)) continue;
        const mPw = validateNewPassword(member.password);
        if (!mPw.ok) {
          res.status(400).json({ error: `${member.fullName}: ${mPw.error}` });
          return;
        }
        let mPinHash: string | null = null;
        if (member.quickPin && member.quickPin.length > 0) {
          const pinOk = validateQuickPin(member.quickPin);
          if (!pinOk.ok) {
            res.status(400).json({ error: `${member.fullName}: ${pinOk.error}` });
            return;
          }
          mPinHash = hashPasswordArgon2id(member.quickPin.trim());
        }
        seenUsernames.add(mUser);
        seenEmails.add(mEmail);
        await db.insert(users).values({
          username: mUser,
          email: mEmail,
          fullName: member.fullName,
          roleKey: member.roleKey,
          department: member.department,
          passwordHash: hashPasswordArgon2id(member.password),
          quickCodeHash: mPinHash,
          require2fa: false,
          lockMinutes: 5,
          active: true,
        });
      }
    }

    if (parsed.data.seedDemo || process.env['SEED_DEMO'] === 'true') {
      await seedDemoOperationalData(ceo.fullName);
    }

    const { accessToken, sessionId } = await issueSessionTokens(req, res, ceo);
    const userContext = await loadUserContext(ceo, sessionId);
    await writeAuditLog({
      userId: ceo.id,
      username: ceo.username,
      userName: ceo.fullName,
      userRole: ceo.roleKey,
      action: 'BOOTSTRAP_CEO',
      entityType: 'user',
      entityId: ceo.id,
      newValue: { username: ceo.username, roleKey: 'ceo', seedDemo: Boolean(parsed.data.seedDemo) },
      ip: getClientIp(req),
      device: req.headers['user-agent'],
    });

    res.status(201).json({ accessToken, user: userContext });
  } catch (err) {
    console.error('bootstrap error:', err);
    res.status(500).json({ error: 'Failed to initialize CEO account' });
  }
});

const loginSchema = z.object({
  username: z.string().trim().min(1),
  password: z.string().min(1),
  totpCode: z.string().optional(),
});

router.post('/login', async (req: Request, res: Response) => {
  const ip = getClientIp(req);
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid credentials' });
    return;
  }

  const username = parsed.data.username.toLowerCase();
  const ipKey = `ip:${ip}`;
  const acctKey = `acct:${username}`;

  const [ipRl, acctRl] = await Promise.all([checkRateLimit(ipKey), checkRateLimit(acctKey)]);
  if (!ipRl.allowed || !acctRl.allowed) {
    const retryAfter = Math.max(ipRl.retryAfterSec, acctRl.retryAfterSec);
    res.status(429).json({ error: 'Too many attempts. Please try again later.', retryAfterSec: retryAfter });
    return;
  }

  const rows = await db.select().from(users).where(eq(users.username, username)).limit(1);
  const userRow = rows[0];
  const rawInput = parsed.data.password.trim();
  const pwMatch = userRow ? verifyPasswordArgon2id(parsed.data.password, userRow.passwordHash) : false;
  const quickMatch =
    Boolean(userRow?.quickCodeHash) &&
    /^\d{4,6}$/.test(rawInput) &&
    verifyPasswordArgon2id(rawInput, userRow!.quickCodeHash!);

  if (!userRow || !userRow.active || (!pwMatch && !quickMatch)) {
    await Promise.all([recordAuthFailure(ipKey), recordAuthFailure(acctKey)]);
    res.status(401).json({ error: 'Invalid credentials' });
    return;
  }

  if (userRow.totpEnabled) {
    if (!parsed.data.totpCode) {
      res.status(200).json({ requires2fa: true });
      return;
    }
    const check = verifyTotpOrRecovery(userRow, parsed.data.totpCode);
    if (!check.ok) {
      await Promise.all([recordAuthFailure(ipKey), recordAuthFailure(acctKey)]);
      res.status(401).json({ error: 'Invalid credentials' });
      return;
    }
    if (check.usedRecoveryIdx >= 0) {
      const updatedCodes = [...userRow.recoveryCodesHash];
      updatedCodes.splice(check.usedRecoveryIdx, 1);
      await db.update(users).set({ recoveryCodesHash: updatedCodes }).where(eq(users.id, userRow.id));
    }
  }

  await Promise.all([clearAuthFailures(ipKey), clearAuthFailures(acctKey)]);
  await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, userRow.id));

  const { accessToken, sessionId } = await issueSessionTokens(req, res, userRow);
  const ctx = await loadUserContext(userRow, sessionId);

  await writeAuditLog({
    userId: userRow.id,
    username: userRow.username,
    userName: userRow.fullName,
    userRole: userRow.roleKey,
    action: 'LOGIN_CODE',
    entityType: 'session',
    entityId: sessionId,
    ip,
    device: req.headers['user-agent'],
  });

  res.json({ accessToken, user: ctx });
});

router.post('/unlock', async (req: Request, res: Response) => {
  const ip = getClientIp(req);
  const schema = z.object({
    username: z.string().trim().min(1),
    code: z.string().min(1).max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid unlock code' });
    return;
  }

  const username = parsed.data.username.toLowerCase();
  const ipKey = `ip:${ip}`;
  const acctKey = `acct:${username}`;

  const [ipRl, acctRl] = await Promise.all([checkRateLimit(ipKey), checkRateLimit(acctKey)]);
  if (!ipRl.allowed || !acctRl.allowed) {
    const retryAfter = Math.max(ipRl.retryAfterSec, acctRl.retryAfterSec);
    res.status(429).json({ error: 'Too many attempts. Please try again later.', retryAfterSec: retryAfter });
    return;
  }

  const rows = await db.select().from(users).where(eq(users.username, username)).limit(1);
  const userRow = rows[0];
  if (!userRow || !userRow.active) {
    await Promise.all([recordAuthFailure(ipKey), recordAuthFailure(acctKey)]);
    res.status(401).json({ error: 'Invalid unlock code' });
    return;
  }

  const rawCode = parsed.data.code.trim();
  const quickMatch =
    Boolean(userRow.quickCodeHash) &&
    /^\d{4,6}$/.test(rawCode) &&
    verifyPasswordArgon2id(rawCode, userRow.quickCodeHash!);
  const pwMatch = verifyPasswordArgon2id(parsed.data.code, userRow.passwordHash);

  if (!quickMatch && !pwMatch) {
    await Promise.all([recordAuthFailure(ipKey), recordAuthFailure(acctKey)]);
    res.status(401).json({ error: 'Invalid unlock code' });
    return;
  }

  await Promise.all([clearAuthFailures(ipKey), clearAuthFailures(acctKey)]);
  const { accessToken, sessionId } = await issueSessionTokens(req, res, userRow);
  const ctx = await loadUserContext(userRow, sessionId);
  res.json({ accessToken, user: ctx });
});

router.post('/refresh', async (req: Request, res: Response) => {
  const cookieVal = (req.cookies as Record<string, string> | undefined)?.['peak_refresh'];
  if (!cookieVal || !cookieVal.includes('.')) {
    res.status(401).json({ error: 'Missing refresh token' });
    return;
  }

  const [sidStr, rawToken] = cookieVal.split('.');
  const sid = Number(sidStr);
  if (!sid || !rawToken) {
    res.status(401).json({ error: 'Invalid refresh token' });
    return;
  }

  const sessRows = await db
    .select()
    .from(sessions)
    .where(and(eq(sessions.id, sid), isNull(sessions.revokedAt)))
    .limit(1);
  const sess = sessRows[0];
  if (!sess || sess.expiresAt.getTime() < Date.now()) {
    clearAuthCookies(req, res);
    res.status(401).json({ error: 'Session expired' });
    return;
  }

  if (sha256Hex(rawToken) !== sess.refreshTokenHash) {
    await db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.id, sess.id));
    clearAuthCookies(req, res);
    res.status(401).json({ error: 'Session compromised; revoked' });
    return;
  }

  const userRows = await db.select().from(users).where(eq(users.id, sess.userId)).limit(1);
  const userRow = userRows[0];
  if (!userRow || !userRow.active) {
    clearAuthCookies(req, res);
    res.status(401).json({ error: 'Account disabled' });
    return;
  }

  const newRefreshRaw = randomToken(32);
  await db
    .update(sessions)
    .set({ refreshTokenHash: sha256Hex(newRefreshRaw), lastActiveAt: new Date() })
    .where(eq(sessions.id, sess.id));

  const newAccess = signAccessToken({
    sub: userRow.id,
    sid: sess.id,
    role: userRow.roleKey,
    dept: userRow.department,
  });
  setAuthCookies(req, res, newAccess, `${sess.id}.${newRefreshRaw}`);
  const ctx = await loadUserContext(userRow, sess.id);
  res.json({ accessToken: newAccess, user: ctx });
});

router.post('/logout', requireAuth, async (req: AuthedRequest, res: Response) => {
  if (req.authUser?.sessionId) {
    await db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.id, req.authUser.sessionId));
  }
  clearAuthCookies(req, res);
  await writeAuditLog({
    userId: req.authUser?.id,
    username: req.authUser?.username,
    userName: req.authUser?.fullName,
    userRole: req.authUser?.roleKey,
    action: 'LOGOUT',
    entityType: 'session',
    entityId: req.authUser?.sessionId ?? '',
    ip: getClientIp(req),
    device: req.headers['user-agent'],
  });
  res.json({ ok: true });
});

router.post('/logout-all', requireAuth, async (req: AuthedRequest, res: Response) => {
  if (req.authUser) {
    await db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.userId, req.authUser.id));
  }
  clearAuthCookies(req, res);
  await writeAuditLog({
    userId: req.authUser?.id,
    username: req.authUser?.username,
    userName: req.authUser?.fullName,
    userRole: req.authUser?.roleKey,
    action: 'LOGOUT_ALL_DEVICES',
    entityType: 'user',
    entityId: req.authUser?.id ?? '',
    ip: getClientIp(req),
    device: req.headers['user-agent'],
  });
  res.json({ ok: true });
});

router.get('/me', requireAuth, async (req: AuthedRequest, res: Response) => {
  res.json({ user: req.authUser });
});

router.patch('/preferences', requireAuth, async (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    lockMinutes: z.number().int().min(0).max(120).optional(),
    soundEnabled: z.boolean().optional(),
    pushEnabled: z.boolean().optional(),
    telegramChatId: z.string().trim().max(40).nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid preferences' });
    return;
  }

  await db
    .update(users)
    .set({
      ...(parsed.data.lockMinutes !== undefined ? { lockMinutes: parsed.data.lockMinutes } : {}),
      ...(parsed.data.soundEnabled !== undefined ? { soundEnabled: parsed.data.soundEnabled } : {}),
      ...(parsed.data.pushEnabled !== undefined ? { pushEnabled: parsed.data.pushEnabled } : {}),
      ...(parsed.data.telegramChatId !== undefined ? { telegramChatId: parsed.data.telegramChatId } : {}),
      updatedAt: new Date(),
    })
    .where(eq(users.id, req.authUser!.id));

  const updatedRows = await db.select().from(users).where(eq(users.id, req.authUser!.id)).limit(1);
  const ctx = await loadUserContext(updatedRows[0], req.authUser!.sessionId);
  res.json({ user: ctx });
});

router.post('/change-password', requireAuth, async (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    currentPassword: z.string().min(1),
    newPassword: z.string().min(8).max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid login code format' });
    return;
  }

  const rows = await db.select().from(users).where(eq(users.id, req.authUser!.id)).limit(1);
  const userRow = rows[0];
  if (!userRow || !verifyPasswordArgon2id(parsed.data.currentPassword, userRow.passwordHash)) {
    res.status(400).json({ error: 'Current login code is incorrect' });
    return;
  }

  const pwCheck = validateNewPassword(parsed.data.newPassword);
  if (!pwCheck.ok) {
    res.status(400).json({ error: pwCheck.error });
    return;
  }

  await db
    .update(users)
    .set({ passwordHash: hashPasswordArgon2id(parsed.data.newPassword), updatedAt: new Date() })
    .where(eq(users.id, userRow.id));

  await writeAuditLog({
    userId: userRow.id,
    username: userRow.username,
    userName: userRow.fullName,
    userRole: userRow.roleKey,
    action: 'PASSWORD_CHANGED',
    entityType: 'user',
    entityId: userRow.id,
    ip: getClientIp(req),
    device: req.headers['user-agent'],
  });
  res.json({ ok: true });
});

router.post('/quick-code', requireAuth, async (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    currentPassword: z.string().min(1),
    quickPin: z.string().trim().nullable(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid PIN payload' });
    return;
  }

  const rows = await db.select().from(users).where(eq(users.id, req.authUser!.id)).limit(1);
  const userRow = rows[0];
  if (!userRow || !verifyPasswordArgon2id(parsed.data.currentPassword, userRow.passwordHash)) {
    res.status(400).json({ error: 'Current login code is incorrect' });
    return;
  }

  let nextHash: string | null = null;
  if (parsed.data.quickPin !== null && parsed.data.quickPin.length > 0) {
    const check = validateQuickPin(parsed.data.quickPin);
    if (!check.ok) {
      res.status(400).json({ error: check.error });
      return;
    }
    nextHash = hashPasswordArgon2id(parsed.data.quickPin.trim());
  }

  const [updated] = await db
    .update(users)
    .set({ quickCodeHash: nextHash, updatedAt: new Date() })
    .where(eq(users.id, userRow.id))
    .returning();

  await writeAuditLog({
    userId: userRow.id,
    username: userRow.username,
    userName: userRow.fullName,
    userRole: userRow.roleKey,
    action: nextHash ? 'QUICK_PIN_SET' : 'QUICK_PIN_CLEARED',
    entityType: 'user',
    entityId: userRow.id,
    ip: getClientIp(req),
  });

  const ctx = await loadUserContext(updated, req.authUser!.sessionId);
  res.json({ user: ctx });
});

// ================= TOTP 2FA (Optional) & Step-Up Verification =================
router.post('/totp/setup', requireAuth, async (req: AuthedRequest, res: Response) => {
  const secret = new OTPAuth.Secret({ size: 20 });
  const totp = new OTPAuth.TOTP({
    issuer: 'PEAK FACTORY OS',
    label: req.authUser!.username,
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret,
  });
  const uri = totp.toString();
  const qrDataUrl = await QRCode.toDataURL(uri);
  const recovery = generateRecoveryCodes();

  await db
    .update(users)
    .set({
      totpSecretEnc: encryptField(secret.base32),
      recoveryCodesHash: recovery.hashed,
      updatedAt: new Date(),
    })
    .where(eq(users.id, req.authUser!.id));

  res.json({
    secret: secret.base32,
    qrDataUrl,
    recoveryCodes: recovery.plain,
  });
});

router.post('/totp/enable', requireAuth, async (req: AuthedRequest, res: Response) => {
  const { code } = req.body as { code?: string };
  if (!code) {
    res.status(400).json({ error: 'Verification code required' });
    return;
  }
  const rows = await db.select().from(users).where(eq(users.id, req.authUser!.id)).limit(1);
  const userRow = rows[0];
  if (!userRow?.totpSecretEnc) {
    res.status(400).json({ error: 'Run TOTP setup first' });
    return;
  }

  const secretBase32 = decryptField(userRow.totpSecretEnc);
  const totp = new OTPAuth.TOTP({
    issuer: 'PEAK FACTORY OS',
    label: userRow.username,
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret: OTPAuth.Secret.fromBase32(secretBase32),
  });
  if (totp.validate({ token: code.trim(), window: 1 }) === null) {
    res.status(400).json({ error: 'Invalid TOTP code' });
    return;
  }

  await db.update(users).set({ totpEnabled: true, updatedAt: new Date() }).where(eq(users.id, userRow.id));
  await writeAuditLog({
    userId: userRow.id,
    username: userRow.username,
    userName: userRow.fullName,
    userRole: userRow.roleKey,
    action: 'TOTP_ENABLED',
    entityType: 'user',
    entityId: userRow.id,
    ip: getClientIp(req),
  });
  res.json({ ok: true });
});

router.post('/totp/disable', requireAuth, requireStepUp, async (req: AuthedRequest, res: Response) => {
  await db
    .update(users)
    .set({ totpEnabled: false, totpSecretEnc: null, recoveryCodesHash: [], updatedAt: new Date() })
    .where(eq(users.id, req.authUser!.id));
  res.json({ ok: true });
});

router.post('/step-up', requireAuth, async (req: AuthedRequest, res: Response) => {
  const { method, code, password } = req.body as {
    method: 'quick_code' | 'totp' | 'password';
    code?: string;
    password?: string;
  };
  const rows = await db.select().from(users).where(eq(users.id, req.authUser!.id)).limit(1);
  const userRow = rows[0];
  if (!userRow) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }

  let verified = false;
  if (method === 'quick_code' && code && userRow.quickCodeHash) {
    verified = verifyPasswordArgon2id(code.trim(), userRow.quickCodeHash);
  } else if (method === 'totp' && code) {
    const check = verifyTotpOrRecovery(userRow, code);
    verified = check.ok;
    if (check.ok && check.usedRecoveryIdx >= 0) {
      const updated = [...userRow.recoveryCodesHash];
      updated.splice(check.usedRecoveryIdx, 1);
      await db.update(users).set({ recoveryCodesHash: updated }).where(eq(users.id, userRow.id));
    }
  } else if (method === 'password' && password) {
    verified = verifyPasswordArgon2id(password, userRow.passwordHash);
  }

  if (!verified) {
    res.status(401).json({ error: 'Verification code is incorrect' });
    return;
  }

  const validUntil = new Date(Date.now() + 5 * 60 * 1000);
  if (req.authUser!.sessionId) {
    await db.update(sessions).set({ stepUpUntil: validUntil }).where(eq(sessions.id, req.authUser!.sessionId));
  }
  const stepUpToken = signAccessToken(
    { sub: userRow.id, sid: req.authUser!.sessionId ?? 0, role: userRow.roleKey, dept: userRow.department },
    5 * 60 * 1000,
  );
  res.json({ verified: true, validUntil: validUntil.toISOString(), stepUpToken });
});

// ================= One-Time 24h Invite Redemption =================
router.get('/invite/:token', async (req: Request, res: Response) => {
  const token = String(req.params.token || '').trim();
  const hash = sha256Hex(token);
  const rows = await db.select().from(invites).where(eq(invites.tokenHash, hash)).limit(1);
  const inv = rows[0];
  if (!inv || inv.usedAt || inv.expiresAt.getTime() < Date.now()) {
    res.status(404).json({ error: 'Invite link is invalid or expired' });
    return;
  }
  res.json({
    username: inv.username,
    email: inv.email,
    fullName: inv.fullName,
    roleKey: inv.roleKey,
    department: inv.department,
    purpose: inv.purpose,
    expiresAt: inv.expiresAt.toISOString(),
  });
});

router.post('/invite/:token/accept', async (req: Request, res: Response) => {
  const token = String(req.params.token || '').trim();
  const { password, quickPin } = req.body as { password?: string; quickPin?: string };
  const pwCheck = validateNewPassword(password || '');
  if (!pwCheck.ok) {
    res.status(400).json({ error: pwCheck.error });
    return;
  }

  let quickCodeHash: string | null = null;
  if (quickPin && quickPin.trim().length > 0) {
    const pinCheck = validateQuickPin(quickPin);
    if (!pinCheck.ok) {
      res.status(400).json({ error: pinCheck.error });
      return;
    }
    quickCodeHash = hashPasswordArgon2id(quickPin.trim());
  }

  const hash = sha256Hex(token);
  const rows = await db.select().from(invites).where(eq(invites.tokenHash, hash)).limit(1);
  const inv = rows[0];
  if (!inv || inv.usedAt || inv.expiresAt.getTime() < Date.now()) {
    res.status(404).json({ error: 'Invite link is invalid or expired' });
    return;
  }

  const passwordHash = hashPasswordArgon2id(password!);
  const existingUsers = await db.select().from(users).where(eq(users.username, inv.username)).limit(1);
  let userRow: typeof users.$inferSelect;
  if (existingUsers[0]) {
    const [upd] = await db
      .update(users)
      .set({
        passwordHash,
        ...(quickCodeHash ? { quickCodeHash } : {}),
        active: true,
        updatedAt: new Date(),
      })
      .where(eq(users.id, existingUsers[0].id))
      .returning();
    userRow = upd;
  } else {
    const [ins] = await db
      .insert(users)
      .values({
        username: inv.username,
        email: inv.email,
        fullName: inv.fullName,
        roleKey: inv.roleKey,
        department: inv.department,
        passwordHash,
        quickCodeHash,
        require2fa: false,
        active: true,
      })
      .returning();
    userRow = ins;
  }

  await db.update(invites).set({ usedAt: new Date() }).where(eq(invites.id, inv.id));
  const { accessToken, sessionId } = await issueSessionTokens(req, res, userRow);
  const ctx = await loadUserContext(userRow, sessionId);
  await writeAuditLog({
    userId: userRow.id,
    username: userRow.username,
    userName: userRow.fullName,
    userRole: userRow.roleKey,
    action: 'INVITE_REDEEMED',
    entityType: 'invite',
    entityId: inv.id,
    ip: getClientIp(req),
  });
  res.json({ accessToken, user: ctx });
});

export default router;
