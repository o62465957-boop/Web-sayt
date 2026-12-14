import { Router, type Response } from 'express';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import { batches } from '../../db/schema.ts';
import { getClientIp, requireAuth, requirePermission, requireStepUp, type AuthedRequest } from '../auth.ts';
import { emitDomainEvent, writeAuditLog } from '../audit.ts';
import { createAndDispatchNotification } from '../notify.ts';
import { PRODUCTS, QUALITY_SPECS } from '../../shared/domain.ts';

const router = Router();

router.get('/batches', requireAuth, requirePermission('quality:view'), async (_req: AuthedRequest, res: Response) => {
  const rows = await db.select().from(batches).where(eq(batches.cancelled, false)).orderBy(desc(batches.id));
  res.json({ batches: rows });
});

router.patch('/batches/:id/inspect', requireAuth, requirePermission('quality:inspect'), async (req: AuthedRequest, res: Response) => {
  const id = Number(req.params.id);
  const schema = z.object({
    checkIndex: z.number().int().min(0).max(5).optional(),
    measurement: z.number().nullable().optional(),
    status: z.number().int().min(0).max(2).optional(),
    rejects: z.number().int().min(0).optional(),
    version: z.number().int().min(1),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid quality inspection payload' });
    return;
  }

  const rows = await db.select().from(batches).where(eq(batches.id, id)).limit(1);
  const batch = rows[0];
  if (!batch || batch.cancelled) {
    res.status(404).json({ error: 'Batch not found' });
    return;
  }
  if (batch.released) {
    res.status(400).json({ error: 'Released batch cannot be modified' });
    return;
  }

  const checks = [...batch.checks];
  const measurements = [...batch.measurements];
  let outOfSpecTriggered = false;

  if (parsed.data.checkIndex !== undefined) {
    const ci = parsed.data.checkIndex;
    if (ci <= 3) {
      const mVal = parsed.data.measurement ?? null;
      measurements[ci] = mVal;
      if (mVal === null) {
        checks[ci] = 0;
      } else {
        let range: [number, number] | undefined;
        if (ci === 0) {
          const prod = PRODUCTS.find((p) => p.code === batch.productCode);
          range = prod?.brix ?? [9.5, 12.0];
        } else {
          range = QUALITY_SPECS[ci];
        }
        const pass = range ? mVal >= range[0] && mVal <= range[1] : true;
        checks[ci] = pass ? 1 : 2;
        if (!pass) outOfSpecTriggered = true;
      }
    } else if (parsed.data.status !== undefined) {
      checks[ci] = parsed.data.status;
      if (parsed.data.status === 2) outOfSpecTriggered = true;
    }
  }

  const rejects = parsed.data.rejects !== undefined ? Math.min(batch.qty, parsed.data.rejects) : batch.rejects;

  const updatedRows = await db
    .update(batches)
    .set({
      checks,
      measurements,
      rejects,
      updatedBy: req.authUser!.id,
      updatedByName: req.authUser!.fullName,
      version: batch.version + 1,
      updatedAt: new Date(),
    })
    .where(and(eq(batches.id, batch.id), eq(batches.version, parsed.data.version)))
    .returning();

  if (updatedRows.length === 0) {
    res.status(409).json({ error: 'Conflict: batch inspection modified concurrently', latest: batch });
    return;
  }

  const updated = updatedRows[0];
  await writeAuditLog({
    userId: req.authUser!.id,
    username: req.authUser!.username,
    userName: req.authUser!.fullName,
    userRole: req.authUser!.roleKey,
    action: 'QC_INSPECTED',
    entityType: 'batch',
    entityId: batch.batchCode,
    oldValue: { checks: batch.checks, measurements: batch.measurements, rejects: batch.rejects },
    newValue: { checks: updated.checks, measurements: updated.measurements, rejects: updated.rejects },
    ip: getClientIp(req),
  });

  await emitDomainEvent({
    eventType: 'quality:updated',
    module: 'quality',
    actorName: req.authUser!.fullName,
    payload: { batch: updated },
  });

  if (outOfSpecTriggered) {
    await createAndDispatchNotification({
      targetRole: 'ops',
      targetDept: 'operations',
      type: 'qc_alert',
      category: 'alerts',
      titleUz: `Sifat meʼyoridan chetga chiqish: ${batch.batchCode} (Karantin)`,
      titleEn: `Out-of-spec QC reading on ${batch.batchCode} (Quarantined)`,
      titleRu: `Отклонение от нормы качества в партии ${batch.batchCode} (Карантин)`,
      senderName: req.authUser!.fullName,
      department: 'quality',
      relatedModule: 'quality',
      relatedId: batch.id,
    });
  }

  res.json({ batch: updated });
});

router.post(
  '/batches/:id/release',
  requireAuth,
  requirePermission('quality:release'),
  requireStepUp,
  async (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    const rows = await db.select().from(batches).where(eq(batches.id, id)).limit(1);
    const batch = rows[0];
    if (!batch || batch.cancelled) {
      res.status(404).json({ error: 'Batch not found' });
      return;
    }
    if (batch.released) {
      res.status(400).json({ error: 'Batch already released' });
      return;
    }
    if (!batch.checks.every((c) => c === 1)) {
      res.status(400).json({ error: 'All 6 quality checks must pass before release' });
      return;
    }

    const [updated] = await db
      .update(batches)
      .set({
        released: true,
        releasedBy: `${req.authUser!.fullName} (${req.authUser!.roleKey.toUpperCase()})`,
        releasedAt: new Date(),
        updatedBy: req.authUser!.id,
        updatedByName: req.authUser!.fullName,
        version: batch.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(batches.id, batch.id))
      .returning();

    await writeAuditLog({
      userId: req.authUser!.id,
      username: req.authUser!.username,
      userName: req.authUser!.fullName,
      userRole: req.authUser!.roleKey,
      action: 'BATCH_RELEASED',
      entityType: 'batch',
      entityId: batch.batchCode,
      newValue: { releasedBy: updated.releasedBy },
      ip: getClientIp(req),
    });

    await emitDomainEvent({
      eventType: 'quality:released',
      module: 'quality',
      actorName: req.authUser!.fullName,
      payload: { batch: updated },
    });

    res.json({ batch: updated });
  },
);

export default router;
