import { Router, type Response } from 'express';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import { batches, inventoryItems, productionOrders } from '../../db/schema.ts';
import { getClientIp, requireAuth, requirePermission, type AuthedRequest } from '../auth.ts';
import { emitDomainEvent, writeAuditLog } from '../audit.ts';
import { createAndDispatchNotification } from '../notify.ts';
import { PRODUCTS } from '../../shared/domain.ts';

const router = Router();

router.get('/', requireAuth, requirePermission('factory:view'), async (_req: AuthedRequest, res: Response) => {
  const [orders, inv, batchList] = await Promise.all([
    db.select().from(productionOrders).orderBy(desc(productionOrders.id)),
    db.select().from(inventoryItems).orderBy(inventoryItems.itemKey),
    db.select().from(batches).where(eq(batches.cancelled, false)).orderBy(desc(batches.id)),
  ]);
  res.json({ orders, inventory: inv, batches: batchList });
});

router.post('/batches', requireAuth, requirePermission('factory:edit'), async (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    productCode: z.enum(['FROST', 'CITRUS', 'BERRY', 'ZERO']),
    line: z.enum(['1', '2']),
    qty: z.number().int().min(100).max(500000),
    rejects: z.number().int().min(0).max(500000).default(0),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid batch parameters', details: parsed.error.flatten() });
    return;
  }

  const product = PRODUCTS.find((p) => p.code === parsed.data.productCode)!;
  const used = product.bom.map((per1k) => Number(((per1k * parsed.data.qty) / 1000).toFixed(2)));

  try {
    const result = await db.transaction(async (tx) => {
      const invRows = await tx.select().from(inventoryItems).orderBy(inventoryItems.itemKey);
      const rawLots: Record<string, string> = {};

      for (let i = 0; i < invRows.length; i++) {
        const item = invRows[i];
        const needed = used[i] ?? 0;
        if (needed > item.quantity) {
          throw new Error(`SHORTAGE:${item.itemKey}:${item.nameEn}`);
        }
        if (needed > 0) {
          rawLots[item.itemKey] = item.lotNumber;
          await tx
            .update(inventoryItems)
            .set({
              quantity: Number((item.quantity - needed).toFixed(2)),
              updatedBy: req.authUser!.id,
              updatedByName: req.authUser!.fullName,
              version: item.version + 1,
              updatedAt: new Date(),
            })
            .where(eq(inventoryItems.id, item.id));
        }
      }

      const existingOrders = await tx.select({ orderNo: productionOrders.orderNo }).from(productionOrders);
      const maxPo = existingOrders.reduce((m, o) => Math.max(m, Number(o.orderNo.replace('PO-', '')) || 0), 2040);
      const orderNo = `PO-${maxPo + 1}`;

      const [newOrder] = await tx
        .insert(productionOrders)
        .values({
          orderNo,
          productCode: product.code,
          productName: product.name,
          line: parsed.data.line,
          plannedQty: parsed.data.qty,
          actualQty: parsed.data.qty,
          status: 'active',
          updatedBy: req.authUser!.id,
          updatedByName: req.authUser!.fullName,
        })
        .returning();

      const dt = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const prefix = `PEAK-${product.code}-${dt}-`;
      const existingBatches = await tx.select({ batchCode: batches.batchCode }).from(batches);
      const maxSeq = existingBatches
        .filter((b) => b.batchCode.startsWith(prefix))
        .reduce((m, b) => Math.max(m, Number(b.batchCode.slice(prefix.length)) || 0), 0);
      const batchCode = `${prefix}${String(maxSeq + 1).padStart(3, '0')}`;

      const [newBatch] = await tx
        .insert(batches)
        .values({
          batchCode,
          orderId: newOrder.id,
          orderNo,
          productCode: product.code,
          productName: product.name,
          line: parsed.data.line,
          qty: parsed.data.qty,
          rejects: Math.min(parsed.data.rejects, parsed.data.qty),
          rawLots,
          bomUsed: used,
          checks: [0, 0, 0, 0, 0, 0],
          measurements: [null, null, null, null, null, null],
          released: false,
          updatedBy: req.authUser!.id,
          updatedByName: req.authUser!.fullName,
        })
        .returning();

      const updatedInv = await tx.select().from(inventoryItems).orderBy(inventoryItems.itemKey);
      return { newOrder, newBatch, updatedInv };
    });

    await writeAuditLog({
      userId: req.authUser!.id,
      username: req.authUser!.username,
      userName: req.authUser!.fullName,
      userRole: req.authUser!.roleKey,
      action: 'BATCH_OPENED',
      entityType: 'batch',
      entityId: result.newBatch.batchCode,
      newValue: { qty: result.newBatch.qty, line: result.newBatch.line, bomUsed: used },
      ip: getClientIp(req),
    });

    await emitDomainEvent({
      eventType: 'factory:batch_opened',
      module: 'factory',
      actorName: req.authUser!.fullName,
      payload: { batch: result.newBatch, order: result.newOrder },
    });

    await createAndDispatchNotification({
      targetRole: 'qc',
      targetDept: 'quality',
      type: 'batch_awaiting',
      category: 'alerts',
      titleUz: `Yangi partiya laboratoriya tekshiruvini kutmoqda: ${result.newBatch.batchCode}`,
      titleEn: `New batch awaiting QC inspection: ${result.newBatch.batchCode}`,
      titleRu: `Новая партия ожидает проверки качества: ${result.newBatch.batchCode}`,
      senderName: req.authUser!.fullName,
      department: req.authUser!.department,
      relatedModule: 'quality',
      relatedId: result.newBatch.id,
    });

    for (const item of result.updatedInv) {
      if (item.quantity < item.minStock) {
        await createAndDispatchNotification({
          targetRole: 'ops',
          targetDept: 'operations',
          type: 'low_stock',
          category: 'alerts',
          titleUz: `Xomashyo minimumdan kam: ${item.nameUz} (${item.quantity} ${item.unit})`,
          titleEn: `Low raw material stock: ${item.nameEn} (${item.quantity} ${item.unit})`,
          titleRu: `Низкий остаток сырья: ${item.nameRu} (${item.quantity} ${item.unit})`,
          senderName: req.authUser!.fullName,
          department: 'factory',
          relatedModule: 'factory',
          relatedId: item.id,
        });
      }
    }

    res.status(201).json({ batch: result.newBatch, order: result.newOrder });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.startsWith('SHORTAGE:')) {
      res.status(400).json({ error: 'Insufficient raw materials', detail: msg });
      return;
    }
    console.error('open batch error:', err);
    res.status(500).json({ error: 'Failed to open batch' });
  }
});

router.post('/batches/:id/cancel', requireAuth, requirePermission('factory:edit'), async (req: AuthedRequest, res: Response) => {
  const id = Number(req.params.id);
  const { version } = (req.body || {}) as { version?: number };

  const existing = await db.select().from(batches).where(eq(batches.id, id)).limit(1);
  const batch = existing[0];
  if (!batch || batch.cancelled) {
    res.status(404).json({ error: 'Batch not found' });
    return;
  }
  if (batch.released) {
    res.status(400).json({ error: 'Cannot cancel a released batch' });
    return;
  }
  if (version && batch.version !== version) {
    res.status(409).json({ error: 'Conflict: batch modified concurrently', latest: batch });
    return;
  }

  await db.transaction(async (tx) => {
    const invRows = await tx.select().from(inventoryItems).orderBy(inventoryItems.itemKey);
    for (let i = 0; i < invRows.length; i++) {
      const restore = batch.bomUsed[i] ?? 0;
      if (restore > 0) {
        await tx
          .update(inventoryItems)
          .set({
            quantity: Number((invRows[i].quantity + restore).toFixed(2)),
            updatedBy: req.authUser!.id,
            updatedByName: req.authUser!.fullName,
            version: invRows[i].version + 1,
            updatedAt: new Date(),
          })
          .where(eq(inventoryItems.id, invRows[i].id));
      }
    }

    await tx
      .update(batches)
      .set({
        cancelled: true,
        updatedBy: req.authUser!.id,
        updatedByName: req.authUser!.fullName,
        version: batch.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(batches.id, batch.id));

    if (batch.orderId) {
      await tx
        .update(productionOrders)
        .set({ status: 'cancelled', updatedBy: req.authUser!.id, updatedByName: req.authUser!.fullName, updatedAt: new Date() })
        .where(eq(productionOrders.id, batch.orderId));
    }
  });

  await writeAuditLog({
    userId: req.authUser!.id,
    username: req.authUser!.username,
    userName: req.authUser!.fullName,
    userRole: req.authUser!.roleKey,
    action: 'BATCH_CANCELLED',
    entityType: 'batch',
    entityId: batch.batchCode,
    oldValue: { bomUsed: batch.bomUsed },
    ip: getClientIp(req),
  });

  await emitDomainEvent({
    eventType: 'factory:batch_cancelled',
    module: 'factory',
    actorName: req.authUser!.fullName,
    payload: { batchId: batch.id, batchCode: batch.batchCode },
  });

  res.json({ ok: true });
});

router.post('/inventory/:itemKey/restock', requireAuth, requirePermission('factory:edit'), async (req: AuthedRequest, res: Response) => {
  const itemKey = String(req.params.itemKey || '');
  const schema = z.object({
    amount: z.number().positive().max(1000000),
    lotNumber: z.string().trim().min(2).max(40).optional(),
    version: z.number().int().min(1).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid restock payload' });
    return;
  }

  const rows = await db.select().from(inventoryItems).where(eq(inventoryItems.itemKey, itemKey)).limit(1);
  const item = rows[0];
  if (!item) {
    res.status(404).json({ error: 'Inventory item not found' });
    return;
  }
  if (parsed.data.version && item.version !== parsed.data.version) {
    res.status(409).json({ error: 'Conflict: inventory item updated concurrently', latest: item });
    return;
  }

  const [updated] = await db
    .update(inventoryItems)
    .set({
      quantity: Number((item.quantity + parsed.data.amount).toFixed(2)),
      ...(parsed.data.lotNumber ? { lotNumber: parsed.data.lotNumber } : {}),
      updatedBy: req.authUser!.id,
      updatedByName: req.authUser!.fullName,
      version: item.version + 1,
      updatedAt: new Date(),
    })
    .where(and(eq(inventoryItems.id, item.id), eq(inventoryItems.version, item.version)))
    .returning();

  await writeAuditLog({
    userId: req.authUser!.id,
    username: req.authUser!.username,
    userName: req.authUser!.fullName,
    userRole: req.authUser!.roleKey,
    action: 'INVENTORY_RESTOCK',
    entityType: 'inventory',
    entityId: item.itemKey,
    oldValue: { quantity: item.quantity, lotNumber: item.lotNumber },
    newValue: { quantity: updated.quantity, lotNumber: updated.lotNumber },
    ip: getClientIp(req),
  });

  await emitDomainEvent({
    eventType: 'factory:inventory_updated',
    module: 'factory',
    actorName: req.authUser!.fullName,
    payload: { item: updated },
  });

  res.json({ item: updated });
});

router.patch('/orders/:id/progress', requireAuth, requirePermission('factory:view'), async (req: AuthedRequest, res: Response) => {
  const id = Number(req.params.id);
  const schema = z.object({
    actualQty: z.number().int().min(0),
    version: z.number().int().min(1),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid quantity' });
    return;
  }

  const rows = await db.select().from(productionOrders).where(eq(productionOrders.id, id)).limit(1);
  const order = rows[0];
  if (!order) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }
  const newStatus = parsed.data.actualQty >= order.plannedQty ? 'completed' : 'active';
  const updatedRows = await db
    .update(productionOrders)
    .set({
      actualQty: Math.min(order.plannedQty, parsed.data.actualQty),
      status: newStatus,
      updatedBy: req.authUser!.id,
      updatedByName: req.authUser!.fullName,
      version: order.version + 1,
      updatedAt: new Date(),
    })
    .where(and(eq(productionOrders.id, id), eq(productionOrders.version, parsed.data.version)))
    .returning();

  if (updatedRows.length === 0) {
    res.status(409).json({ error: 'Conflict: order updated concurrently', latest: order });
    return;
  }

  await emitDomainEvent({
    eventType: 'factory:order_updated',
    module: 'factory',
    actorName: req.authUser!.fullName,
    payload: { order: updatedRows[0] },
  });

  res.json({ order: updatedRows[0] });
});

export default router;
