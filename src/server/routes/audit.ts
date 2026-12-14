import { Router, type Response } from 'express';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import { appSettings, auditLogs } from '../../db/schema.ts';
import { requireAuth, requirePermission, requireStepUp, type AuthedRequest } from '../auth.ts';
import { verifyAuditLogChain, writeAuditLog } from '../audit.ts';

const router = Router();

router.get('/', requireAuth, requirePermission('audit:view'), async (req: AuthedRequest, res: Response) => {
  const actionFilter = typeof req.query['action'] === 'string' ? req.query['action'].trim() : '';
  const userFilter = typeof req.query['username'] === 'string' ? req.query['username'].trim().toLowerCase() : '';

  const rows = await db.select().from(auditLogs).orderBy(desc(auditLogs.seq)).limit(300);
  const filtered = rows.filter((r) => {
    if (actionFilter && !r.action.toLowerCase().includes(actionFilter.toLowerCase())) return false;
    if (userFilter && !r.username.toLowerCase().includes(userFilter)) return false;
    return true;
  });
  const chainStatus = await verifyAuditLogChain();
  res.json({ logs: filtered, chainStatus });
});

router.get('/export', requireAuth, requirePermission('audit:view'), async (_req: AuthedRequest, res: Response) => {
  const rows = await db.select().from(auditLogs).orderBy(auditLogs.seq);
  const header = 'seq,timestamp,username,role,action,entityType,entityId,ip,entryHash';
  const lines = rows.map((r) =>
    [r.seq, r.createdAt.toISOString(), r.username, r.userRole, r.action, r.entityType, r.entityId, r.ip, r.entryHash]
      .map((v) => `"${String(v).replace(/"/g, '""')}"`)
      .join(','),
  );
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="peak-audit-log.csv"');
  res.send('\uFEFF' + [header, ...lines].join('\r\n'));
});

router.get('/retention', requireAuth, requirePermission('audit:view'), async (_req: AuthedRequest, res: Response) => {
  const rows = await db.select().from(appSettings).where(eq(appSettings.key, 'data_retention')).limit(1);
  res.json({ retention: rows[0]?.value ?? { auditDays: 1825, eventLogDays: 90, candidateDays: 365 } });
});

router.put(
  '/retention',
  requireAuth,
  requirePermission('roles:manage'),
  requireStepUp,
  async (req: AuthedRequest, res: Response) => {
    const schema = z.object({
      auditDays: z.number().int().min(365).max(3650),
      eventLogDays: z.number().int().min(7).max(365),
      candidateDays: z.number().int().min(30).max(1825),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid retention configuration' });
      return;
    }

    await db
      .insert(appSettings)
      .values({ key: 'data_retention', value: parsed.data, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: appSettings.key,
        set: { value: parsed.data, updatedAt: new Date() },
      });

    await writeAuditLog({
      userId: req.authUser!.id,
      username: req.authUser!.username,
      userName: req.authUser!.fullName,
      userRole: req.authUser!.roleKey,
      action: 'RETENTION_UPDATED',
      entityType: 'settings',
      entityId: 'data_retention',
      newValue: parsed.data,
    });
    res.json({ retention: parsed.data });
  },
);

export default router;
