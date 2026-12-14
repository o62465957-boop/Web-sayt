import { Router, type Response } from 'express';
import { desc, eq, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import { invites, roles, users } from '../../db/schema.ts';
import { getClientIp, requireAuth, requirePermission, requireStepUp, type AuthedRequest } from '../auth.ts';
import { hashPasswordArgon2id, randomToken, sha256Hex, validateNewPassword } from '../crypto.ts';
import { validateQuickPin } from '../../shared/domain.ts';
import { emitDomainEvent, writeAuditLog } from '../audit.ts';
import { ALL_MODULES, ALL_PERMISSIONS, DEPARTMENTS } from '../../shared/permissions.ts';

const router = Router();

router.get('/users', requireAuth, requirePermission('users:manage'), async (_req: AuthedRequest, res: Response) => {
  const list = await db
    .select({
      id: users.id,
      username: users.username,
      email: users.email,
      fullName: users.fullName,
      roleKey: users.roleKey,
      department: users.department,
      totpEnabled: users.totpEnabled,
      quickCodeEnabled: sql<boolean>`${users.quickCodeHash} is not null`,
      require2fa: users.require2fa,
      active: users.active,
      lastLoginAt: users.lastLoginAt,
      createdAt: users.createdAt,
    })
    .from(users)
    .orderBy(users.id);
  res.json({ users: list });
});

const createUserSchema = z.object({
  username: z.string().trim().min(3).max(40).regex(/^[a-z0-9._-]+$/i),
  email: z.string().trim().email().optional().or(z.literal('')),
  fullName: z.string().trim().min(2).max(100),
  roleKey: z.string().trim().min(1),
  department: z.enum(DEPARTMENTS),
  password: z.string().min(8).max(128),
  quickPin: z.string().trim().optional().or(z.literal('')),
});

router.post(
  '/users',
  requireAuth,
  requirePermission('users:manage'),
  requireStepUp,
  async (req: AuthedRequest, res: Response) => {
    const parsed = createUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid user details', details: parsed.error.flatten() });
      return;
    }

    const pwCheck = validateNewPassword(parsed.data.password);
    if (!pwCheck.ok) {
      res.status(400).json({ error: pwCheck.error });
      return;
    }

    let quickCodeHash: string | null = null;
    if (parsed.data.quickPin && parsed.data.quickPin.length > 0) {
      const pinCheck = validateQuickPin(parsed.data.quickPin);
      if (!pinCheck.ok) {
        res.status(400).json({ error: pinCheck.error });
        return;
      }
      quickCodeHash = hashPasswordArgon2id(parsed.data.quickPin.trim());
    }

    const roleRows = await db.select().from(roles).where(eq(roles.key, parsed.data.roleKey)).limit(1);
    if (!roleRows[0]) {
      res.status(400).json({ error: 'Selected role does not exist' });
      return;
    }

    const normalizedUsername = parsed.data.username.toLowerCase();
    const normalizedEmail = (parsed.data.email?.trim() || `${normalizedUsername}@peak.local`).toLowerCase();

    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(or(eq(users.username, normalizedUsername), eq(users.email, normalizedEmail)))
      .limit(1);

    if (existing[0]) {
      res.status(409).json({ error: 'Username or email is already registered' });
      return;
    }

    const [created] = await db
      .insert(users)
      .values({
        username: normalizedUsername,
        email: normalizedEmail,
        fullName: parsed.data.fullName,
        roleKey: parsed.data.roleKey,
        department: parsed.data.department,
        passwordHash: hashPasswordArgon2id(parsed.data.password),
        quickCodeHash,
        require2fa: false,
        active: true,
      })
      .returning({
        id: users.id,
        username: users.username,
        email: users.email,
        fullName: users.fullName,
        roleKey: users.roleKey,
        department: users.department,
        totpEnabled: users.totpEnabled,
        quickCodeEnabled: sql<boolean>`${users.quickCodeHash} is not null`,
        require2fa: users.require2fa,
        active: users.active,
        lastLoginAt: users.lastLoginAt,
        createdAt: users.createdAt,
      });

    await writeAuditLog({
      userId: req.authUser!.id,
      username: req.authUser!.username,
      userName: req.authUser!.fullName,
      userRole: req.authUser!.roleKey,
      action: 'USER_CREATED',
      entityType: 'user',
      entityId: created.id,
      newValue: { username: created.username, roleKey: created.roleKey, department: created.department },
      ip: getClientIp(req),
    });

    await emitDomainEvent({
      eventType: 'users:updated',
      module: 'admin',
      actorName: req.authUser!.fullName,
      payload: { userId: created.id },
    });

    res.status(201).json({ user: created });
  },
);

router.get('/users/invites', requireAuth, requirePermission('users:manage'), async (_req: AuthedRequest, res: Response) => {
  const rows = await db
    .select({
      id: invites.id,
      username: invites.username,
      email: invites.email,
      fullName: invites.fullName,
      roleKey: invites.roleKey,
      department: invites.department,
      purpose: invites.purpose,
      expiresAt: invites.expiresAt,
      usedAt: invites.usedAt,
      createdAt: invites.createdAt,
    })
    .from(invites)
    .orderBy(desc(invites.id))
    .limit(30);
  res.json({ invites: rows });
});

const inviteSchema = z.object({
  username: z.string().trim().min(3).max(40).regex(/^[a-z0-9._-]+$/i),
  email: z.string().trim().email().optional().or(z.literal('')),
  fullName: z.string().trim().min(2).max(100),
  roleKey: z.string().trim().min(1),
  department: z.enum(DEPARTMENTS),
  purpose: z.enum(['onboard', 'recovery']).optional(),
});

router.post(
  '/users/invite',
  requireAuth,
  requirePermission('users:manage'),
  requireStepUp,
  async (req: AuthedRequest, res: Response) => {
    const parsed = inviteSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid invite details', details: parsed.error.flatten() });
      return;
    }

    const roleRows = await db.select().from(roles).where(eq(roles.key, parsed.data.roleKey)).limit(1);
    if (!roleRows[0]) {
      res.status(400).json({ error: 'Selected role does not exist' });
      return;
    }

    const normalizedUsername = parsed.data.username.toLowerCase();
    const normalizedEmail = (parsed.data.email?.trim() || `${normalizedUsername}@peak.local`).toLowerCase();

    const tokenPlain = randomToken(24);
    const tokenHash = sha256Hex(tokenPlain);
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

    const [inv] = await db
      .insert(invites)
      .values({
        tokenHash,
        username: normalizedUsername,
        email: normalizedEmail,
        fullName: parsed.data.fullName,
        roleKey: parsed.data.roleKey,
        department: parsed.data.department,
        purpose: parsed.data.purpose ?? 'onboard',
        createdByUserId: req.authUser!.id,
        expiresAt,
      })
      .returning();

    await writeAuditLog({
      userId: req.authUser!.id,
      username: req.authUser!.username,
      userName: req.authUser!.fullName,
      userRole: req.authUser!.roleKey,
      action: 'USER_INVITE_CREATED',
      entityType: 'invite',
      entityId: inv.id,
      newValue: { username: inv.username, roleKey: inv.roleKey, purpose: inv.purpose },
      ip: getClientIp(req),
    });

    res.status(201).json({
      inviteId: inv.id,
      token: tokenPlain,
      expiresAt: expiresAt.toISOString(),
    });
  },
);

router.patch(
  '/users/:id',
  requireAuth,
  requirePermission('users:manage'),
  requireStepUp,
  async (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    const schema = z.object({
      roleKey: z.string().min(1).optional(),
      department: z.enum(DEPARTMENTS).optional(),
      active: z.boolean().optional(),
      fullName: z.string().trim().min(2).max(100).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid update payload' });
      return;
    }

    const existingRows = await db.select().from(users).where(eq(users.id, id)).limit(1);
    const target = existingRows[0];
    if (!target) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    if (target.id === req.authUser!.id && parsed.data.active === false) {
      res.status(400).json({ error: 'Cannot deactivate your own account' });
      return;
    }
    if (parsed.data.roleKey) {
      const rRows = await db.select().from(roles).where(eq(roles.key, parsed.data.roleKey)).limit(1);
      if (!rRows[0]) {
        res.status(400).json({ error: 'Role not found' });
        return;
      }
    }

    const [updated] = await db
      .update(users)
      .set({
        ...(parsed.data.roleKey !== undefined ? { roleKey: parsed.data.roleKey } : {}),
        ...(parsed.data.department !== undefined ? { department: parsed.data.department } : {}),
        ...(parsed.data.active !== undefined ? { active: parsed.data.active } : {}),
        ...(parsed.data.fullName !== undefined ? { fullName: parsed.data.fullName } : {}),
        updatedAt: new Date(),
      })
      .where(eq(users.id, id))
      .returning({
        id: users.id,
        username: users.username,
        email: users.email,
        fullName: users.fullName,
        roleKey: users.roleKey,
        department: users.department,
        totpEnabled: users.totpEnabled,
        quickCodeEnabled: sql<boolean>`${users.quickCodeHash} is not null`,
        active: users.active,
      });

    await writeAuditLog({
      userId: req.authUser!.id,
      username: req.authUser!.username,
      userName: req.authUser!.fullName,
      userRole: req.authUser!.roleKey,
      action: 'USER_UPDATED',
      entityType: 'user',
      entityId: id,
      oldValue: { roleKey: target.roleKey, active: target.active, department: target.department },
      newValue: { roleKey: updated.roleKey, active: updated.active, department: updated.department },
      ip: getClientIp(req),
    });

    await emitDomainEvent({
      eventType: 'users:updated',
      module: 'admin',
      actorName: req.authUser!.fullName,
      payload: { userId: id },
    });

    res.json({ user: updated });
  },
);

router.patch(
  '/users/:id/credentials',
  requireAuth,
  requirePermission('users:manage'),
  requireStepUp,
  async (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    const schema = z.object({
      fullName: z.string().trim().min(2).max(100).optional(),
      username: z.string().trim().min(3).max(40).regex(/^[a-z0-9._-]+$/i).optional(),
      email: z.string().trim().email().optional().or(z.literal('')),
      newPassword: z.string().min(8).max(128).optional().or(z.literal('')),
      quickPin: z.string().trim().nullable().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid credentials payload', details: parsed.error.flatten() });
      return;
    }

    const existingRows = await db.select().from(users).where(eq(users.id, id)).limit(1);
    const target = existingRows[0];
    if (!target) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const nextUsername = parsed.data.username ? parsed.data.username.toLowerCase() : target.username;
    const nextEmail = parsed.data.email?.trim()
      ? parsed.data.email.trim().toLowerCase()
      : parsed.data.username && target.email.endsWith('@peak.local')
        ? `${nextUsername}@peak.local`
        : target.email;

    if (nextUsername !== target.username) {
      const dupU = await db.select({ id: users.id }).from(users).where(eq(users.username, nextUsername)).limit(1);
      if (dupU[0] && dupU[0].id !== id) {
        res.status(409).json({ error: 'Username is already in use' });
        return;
      }
    }
    if (nextEmail !== target.email) {
      const dupE = await db.select({ id: users.id }).from(users).where(eq(users.email, nextEmail)).limit(1);
      if (dupE[0] && dupE[0].id !== id) {
        res.status(409).json({ error: 'Email is already in use' });
        return;
      }
    }

    let nextPwHash: string | undefined;
    if (parsed.data.newPassword && parsed.data.newPassword.length > 0) {
      const pwCheck = validateNewPassword(parsed.data.newPassword);
      if (!pwCheck.ok) {
        res.status(400).json({ error: pwCheck.error });
        return;
      }
      nextPwHash = hashPasswordArgon2id(parsed.data.newPassword);
    }

    let nextPinHash: string | null | undefined;
    if (parsed.data.quickPin !== undefined) {
      if (parsed.data.quickPin === null || parsed.data.quickPin === '') {
        nextPinHash = null;
      } else {
        const pinCheck = validateQuickPin(parsed.data.quickPin);
        if (!pinCheck.ok) {
          res.status(400).json({ error: pinCheck.error });
          return;
        }
        nextPinHash = hashPasswordArgon2id(parsed.data.quickPin.trim());
      }
    }

    const [updated] = await db
      .update(users)
      .set({
        fullName: parsed.data.fullName ?? target.fullName,
        username: nextUsername,
        email: nextEmail,
        ...(nextPwHash ? { passwordHash: nextPwHash } : {}),
        ...(nextPinHash !== undefined ? { quickCodeHash: nextPinHash } : {}),
        updatedAt: new Date(),
      })
      .where(eq(users.id, id))
      .returning({
        id: users.id,
        username: users.username,
        email: users.email,
        fullName: users.fullName,
        roleKey: users.roleKey,
        department: users.department,
        totpEnabled: users.totpEnabled,
        quickCodeEnabled: sql<boolean>`${users.quickCodeHash} is not null`,
        active: users.active,
      });

    await writeAuditLog({
      userId: req.authUser!.id,
      username: req.authUser!.username,
      userName: req.authUser!.fullName,
      userRole: req.authUser!.roleKey,
      action: 'USER_CREDENTIALS_UPDATED',
      entityType: 'user',
      entityId: id,
      oldValue: { username: target.username, fullName: target.fullName },
      newValue: {
        username: updated.username,
        fullName: updated.fullName,
        passwordChanged: Boolean(nextPwHash),
        quickPinUpdated: nextPinHash !== undefined,
      },
      ip: getClientIp(req),
    });

    await emitDomainEvent({
      eventType: 'users:updated',
      module: 'admin',
      actorName: req.authUser!.fullName,
      payload: { userId: id },
    });

    res.json({ user: updated });
  },
);

router.get('/roles', requireAuth, async (_req: AuthedRequest, res: Response) => {
  const list = await db.select().from(roles).orderBy(roles.id);
  res.json({ roles: list });
});

const roleSchema = z.object({
  key: z.string().trim().min(2).max(32).regex(/^[a-z0-9_]+$/),
  nameUz: z.string().trim().min(2).max(60),
  nameEn: z.string().trim().min(2).max(60),
  nameRu: z.string().trim().min(2).max(60),
  modules: z.array(z.enum(ALL_MODULES as [string, ...string[]])),
  permissions: z.array(z.enum(ALL_PERMISSIONS as [string, ...string[]])),
});

router.post(
  '/roles',
  requireAuth,
  requirePermission('roles:manage'),
  requireStepUp,
  async (req: AuthedRequest, res: Response) => {
    const parsed = roleSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid role definition', details: parsed.error.flatten() });
      return;
    }

    const [created] = await db
      .insert(roles)
      .values({
        key: parsed.data.key,
        nameUz: parsed.data.nameUz,
        nameEn: parsed.data.nameEn,
        nameRu: parsed.data.nameRu,
        isSystem: false,
        modules: parsed.data.modules,
        permissions: parsed.data.permissions,
      })
      .returning();

    await writeAuditLog({
      userId: req.authUser!.id,
      username: req.authUser!.username,
      userName: req.authUser!.fullName,
      userRole: req.authUser!.roleKey,
      action: 'ROLE_CREATED',
      entityType: 'role',
      entityId: created.key,
      newValue: created,
      ip: getClientIp(req),
    });
    res.status(201).json({ role: created });
  },
);

router.put(
  '/roles/:key',
  requireAuth,
  requirePermission('roles:manage'),
  requireStepUp,
  async (req: AuthedRequest, res: Response) => {
    const key = String(req.params.key || '');
    const schema = roleSchema.omit({ key: true });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid role definition' });
      return;
    }
    if (key === 'ceo') {
      res.status(400).json({ error: 'CEO role retains full access and cannot be restricted' });
      return;
    }

    const existing = await db.select().from(roles).where(eq(roles.key, key)).limit(1);
    if (!existing[0]) {
      res.status(404).json({ error: 'Role not found' });
      return;
    }

    const [updated] = await db
      .update(roles)
      .set({
        nameUz: parsed.data.nameUz,
        nameEn: parsed.data.nameEn,
        nameRu: parsed.data.nameRu,
        modules: parsed.data.modules,
        permissions: parsed.data.permissions,
        updatedAt: new Date(),
      })
      .where(eq(roles.key, key))
      .returning();

    await writeAuditLog({
      userId: req.authUser!.id,
      username: req.authUser!.username,
      userName: req.authUser!.fullName,
      userRole: req.authUser!.roleKey,
      action: 'ROLE_UPDATED',
      entityType: 'role',
      entityId: key,
      oldValue: existing[0],
      newValue: updated,
      ip: getClientIp(req),
    });
    res.json({ role: updated });
  },
);

export default router;
