import { desc, gt } from 'drizzle-orm';
import type { Server as SocketIOServer } from 'socket.io';
import { db } from '../db/index.ts';
import { auditLogs, eventLogs } from '../db/schema.ts';
import { computeAuditHash } from './crypto.ts';

let ioInstance: SocketIOServer | null = null;

export function registerSocketServer(io: SocketIOServer): void {
  ioInstance = io;
}

export function getSocketServer(): SocketIOServer | null {
  return ioInstance;
}

export interface AuditInput {
  userId?: number | null;
  username?: string;
  userName?: string;
  userRole?: string;
  action: string;
  entityType: string;
  entityId?: string | number;
  oldValue?: unknown;
  newValue?: unknown;
  ip?: string;
  device?: string;
}

export async function writeAuditLog(input: AuditInput): Promise<void> {
  try {
    const latest = await db
      .select({ seq: auditLogs.seq, entryHash: auditLogs.entryHash })
      .from(auditLogs)
      .orderBy(desc(auditLogs.seq))
      .limit(1);

    const prevSeq = latest[0]?.seq ?? 0;
    const prevHash = latest[0]?.entryHash ?? 'GENESIS_PEAK_FACTORY_OS_2026';
    const seq = prevSeq + 1;

    const payload = {
      seq,
      userId: input.userId ?? null,
      username: input.username ?? '',
      userRole: input.userRole ?? '',
      action: input.action,
      entityType: input.entityType,
      entityId: String(input.entityId ?? ''),
      oldValue: input.oldValue ?? null,
      newValue: input.newValue ?? null,
      ip: input.ip ?? '',
    };
    const entryHash = computeAuditHash(prevHash, payload);

    await db.insert(auditLogs).values({
      seq,
      prevHash,
      entryHash,
      userId: input.userId ?? null,
      username: input.username ?? '',
      userName: input.userName ?? '',
      userRole: input.userRole ?? '',
      action: input.action,
      entityType: input.entityType,
      entityId: String(input.entityId ?? ''),
      oldValue: input.oldValue ?? null,
      newValue: input.newValue ?? null,
      ip: input.ip ?? '',
      device: (input.device ?? '').slice(0, 140),
    });
  } catch (err) {
    console.error('Failed to write audit log:', err);
  }
}

export async function verifyAuditLogChain(): Promise<{
  valid: boolean;
  totalRows: number;
  brokenAtSeq?: number;
}> {
  const rows = await db.select().from(auditLogs).orderBy(auditLogs.seq);
  let expectedPrev = 'GENESIS_PEAK_FACTORY_OS_2026';
  for (const row of rows) {
    if (row.prevHash !== expectedPrev) {
      return { valid: false, totalRows: rows.length, brokenAtSeq: row.seq };
    }
    const recomputed = computeAuditHash(row.prevHash, {
      seq: row.seq,
      userId: row.userId ?? null,
      username: row.username,
      userRole: row.userRole,
      action: row.action,
      entityType: row.entityType,
      entityId: row.entityId,
      oldValue: row.oldValue ?? null,
      newValue: row.newValue ?? null,
      ip: row.ip,
    });
    if (recomputed !== row.entryHash) {
      return { valid: false, totalRows: rows.length, brokenAtSeq: row.seq };
    }
    expectedPrev = row.entryHash;
  }
  return { valid: true, totalRows: rows.length };
}

export interface DomainEventInput {
  eventType: string;
  module: string;
  payload: Record<string, unknown>;
  actorName: string;
  targetRoles?: string[] | null;
  targetDepts?: string[] | null;
  targetUserId?: number | null;
}

export async function emitDomainEvent(input: DomainEventInput): Promise<number | null> {
  try {
    const [inserted] = await db
      .insert(eventLogs)
      .values({
        eventType: input.eventType,
        module: input.module,
        payload: input.payload,
        targetRoles: input.targetRoles ?? null,
        targetDepts: input.targetDepts ?? null,
        targetUserId: input.targetUserId ?? null,
        actorName: input.actorName,
      })
      .returning();

    if (ioInstance && inserted) {
      const eventMsg = {
        eventId: inserted.id,
        eventType: inserted.eventType,
        module: inserted.module,
        payload: inserted.payload,
        actorName: inserted.actorName,
        createdAt: inserted.createdAt.toISOString(),
      };

      const sockets = await ioInstance.fetchSockets();
      for (const s of sockets) {
        const user = s.data.user as
          | { id: number; roleKey: string; department: string; modules: string[] }
          | undefined;
        if (!user) continue;
        // Enforce server-side module & row-level visibility before broadcasting
        const canSeeModule =
          input.module === 'notifications' ||
          user.roleKey === 'ceo' ||
          user.modules.includes(input.module);
        if (!canSeeModule) continue;

        if (input.targetUserId && user.id !== input.targetUserId && user.roleKey !== 'ceo') {
          continue;
        }
        if (input.targetRoles && input.targetRoles.length > 0 && !input.targetRoles.includes(user.roleKey) && user.roleKey !== 'ceo') {
          continue;
        }
        if (input.targetDepts && input.targetDepts.length > 0 && !input.targetDepts.includes(user.department) && user.roleKey !== 'ceo') {
          continue;
        }
        s.emit('domain:event', eventMsg);
      }
    }
    return inserted?.id ?? null;
  } catch (err) {
    console.error('emitDomainEvent error:', err);
    return null;
  }
}

export async function getReplayEvents(
  sinceEventId: number,
  user: { id: number; roleKey: string; department: string; modules: string[] },
) {
  const rows = await db
    .select()
    .from(eventLogs)
    .where(gt(eventLogs.id, sinceEventId))
    .orderBy(eventLogs.id)
    .limit(200);

  return rows.filter((ev) => {
    if (ev.module !== 'notifications' && user.roleKey !== 'ceo' && !user.modules.includes(ev.module)) {
      return false;
    }
    if (ev.targetUserId && ev.targetUserId !== user.id && user.roleKey !== 'ceo') return false;
    if (ev.targetRoles && ev.targetRoles.length > 0 && !ev.targetRoles.includes(user.roleKey) && user.roleKey !== 'ceo') {
      return false;
    }
    if (ev.targetDepts && ev.targetDepts.length > 0 && !ev.targetDepts.includes(user.department) && user.roleKey !== 'ceo') {
      return false;
    }
    return true;
  });
}
