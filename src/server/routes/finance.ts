import { Router, type Response } from 'express';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import ExcelJS from 'exceljs';
import { db } from '../../db/index.ts';
import { financeConfigs, kpiEntries } from '../../db/schema.ts';
import { getClientIp, requireAuth, requirePermission, requireStepUp, type AuthedRequest } from '../auth.ts';
import { emitDomainEvent, writeAuditLog } from '../audit.ts';
import { KPI_TARGETS } from '../../shared/domain.ts';

const router = Router();

router.get('/finance', requireAuth, requirePermission('finance:view'), async (_req: AuthedRequest, res: Response) => {
  const rows = await db.select().from(financeConfigs).orderBy(financeConfigs.id).limit(1);
  res.json({ config: rows[0] ?? null });
});

router.put('/finance', requireAuth, requirePermission('finance:edit'), async (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    scenario: z.number().int().min(0).max(2),
    price: z.number().int().min(2000).max(10000),
    vol: z.number().min(0.5).max(30),
    version: z.number().int().min(1),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid finance configuration', details: parsed.error.flatten() });
    return;
  }

  const existing = await db.select().from(financeConfigs).orderBy(financeConfigs.id).limit(1);
  const current = existing[0];
  if (!current) {
    res.status(404).json({ error: 'Finance config missing' });
    return;
  }

  const updatedRows = await db
    .update(financeConfigs)
    .set({
      scenario: parsed.data.scenario,
      price: parsed.data.price,
      vol: parsed.data.vol,
      updatedBy: req.authUser!.id,
      updatedByName: req.authUser!.fullName,
      version: current.version + 1,
      updatedAt: new Date(),
    })
    .where(and(eq(financeConfigs.id, current.id), eq(financeConfigs.version, parsed.data.version)))
    .returning();

  if (updatedRows.length === 0) {
    res.status(409).json({ error: 'Conflict: finance configuration was updated by another user', latest: current });
    return;
  }

  const updated = updatedRows[0];
  await writeAuditLog({
    userId: req.authUser!.id,
    username: req.authUser!.username,
    userName: req.authUser!.fullName,
    userRole: req.authUser!.roleKey,
    action: 'FINANCE_CONFIG_UPDATED',
    entityType: 'finance_config',
    entityId: updated.id,
    oldValue: { scenario: current.scenario, price: current.price, vol: current.vol },
    newValue: { scenario: updated.scenario, price: updated.price, vol: updated.vol },
    ip: getClientIp(req),
  });

  await emitDomainEvent({
    eventType: 'finance:updated',
    module: 'finance',
    actorName: req.authUser!.fullName,
    payload: { config: updated },
  });

  res.json({ config: updated });
});

router.get('/kpi', requireAuth, requirePermission('growth:view'), async (req: AuthedRequest, res: Response) => {
  const periodMonth = typeof req.query['month'] === 'string' ? req.query['month'] : undefined;
  const rows = periodMonth
    ? await db.select().from(kpiEntries).where(eq(kpiEntries.periodMonth, periodMonth)).orderBy(kpiEntries.kpiKey)
    : await db.select().from(kpiEntries).orderBy(kpiEntries.periodMonth, kpiEntries.kpiKey);
  res.json({ entries: rows });
});

router.put('/kpi', requireAuth, requirePermission('growth:edit'), async (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    kpiKey: z.enum(['k0', 'k1', 'k2', 'k3', 'k4', 'k5', 'k6']),
    periodMonth: z.string().regex(/^\d{4}-\d{2}$/),
    actual: z.number().min(0).nullable(),
    version: z.number().int().min(1).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid KPI entry' });
    return;
  }

  const targetMeta = KPI_TARGETS.find((k) => k.key === parsed.data.kpiKey);
  const existing = await db
    .select()
    .from(kpiEntries)
    .where(and(eq(kpiEntries.kpiKey, parsed.data.kpiKey), eq(kpiEntries.periodMonth, parsed.data.periodMonth)))
    .limit(1);

  let saved: typeof kpiEntries.$inferSelect;
  if (existing[0]) {
    if (parsed.data.version && existing[0].version !== parsed.data.version) {
      res.status(409).json({ error: 'Conflict: KPI entry changed concurrently', latest: existing[0] });
      return;
    }
    const [upd] = await db
      .update(kpiEntries)
      .set({
        actual: parsed.data.actual,
        updatedBy: req.authUser!.id,
        updatedByName: req.authUser!.fullName,
        version: existing[0].version + 1,
        updatedAt: new Date(),
      })
      .where(eq(kpiEntries.id, existing[0].id))
      .returning();
    saved = upd;
  } else {
    const [ins] = await db
      .insert(kpiEntries)
      .values({
        kpiKey: parsed.data.kpiKey,
        periodMonth: parsed.data.periodMonth,
        target: targetMeta?.target ?? 0,
        actual: parsed.data.actual,
        updatedBy: req.authUser!.id,
        updatedByName: req.authUser!.fullName,
      })
      .returning();
    saved = ins;
  }

  await writeAuditLog({
    userId: req.authUser!.id,
    username: req.authUser!.username,
    userName: req.authUser!.fullName,
    userRole: req.authUser!.roleKey,
    action: 'KPI_UPDATED',
    entityType: 'kpi',
    entityId: `${saved.periodMonth}:${saved.kpiKey}`,
    oldValue: existing[0] ? { actual: existing[0].actual } : null,
    newValue: { actual: saved.actual },
    ip: getClientIp(req),
  });

  await emitDomainEvent({
    eventType: 'kpi:updated',
    module: 'growth',
    actorName: req.authUser!.fullName,
    payload: { entry: saved },
  });

  res.json({ entry: saved });
});

router.post(
  '/kpi/import',
  requireAuth,
  requirePermission('export:import'),
  async (req: AuthedRequest, res: Response, next) => {
    if (req.body?.dryRun === false) {
      return requireStepUp(req, res, next);
    }
    next();
  },
  async (req: AuthedRequest, res: Response) => {
    const schema = z.object({
      dryRun: z.boolean().default(true),
      rows: z
        .array(
          z.object({
            kpiKey: z.string(),
            periodMonth: z.string(),
            actual: z.union([z.number(), z.string(), z.null()]),
          }),
        )
        .max(500),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid import payload', details: parsed.error.flatten() });
      return;
    }

    const validKeys = new Set(['k0', 'k1', 'k2', 'k3', 'k4', 'k5', 'k6']);
    const results = parsed.data.rows.map((row, idx) => {
      const errors: string[] = [];
      if (!validKeys.has(row.kpiKey)) errors.push('Unknown kpiKey (expected k0..k6)');
      if (!/^\d{4}-\d{2}$/.test(row.periodMonth)) errors.push('Invalid periodMonth (expected YYYY-MM)');
      const numVal = row.actual === null || row.actual === '' ? null : Number(row.actual);
      if (numVal !== null && (!Number.isFinite(numVal) || numVal < 0)) errors.push('Actual must be non-negative number');
      return {
        rowNumber: idx + 1,
        kpiKey: row.kpiKey,
        periodMonth: row.periodMonth,
        actual: numVal,
        valid: errors.length === 0,
        errors,
      };
    });

    const invalidCount = results.filter((r) => !r.valid).length;
    if (parsed.data.dryRun) {
      res.json({ dryRun: true, total: results.length, validCount: results.length - invalidCount, invalidCount, rows: results });
      return;
    }

    if (invalidCount > 0) {
      res.status(400).json({ error: 'Fix validation errors before committing import', rows: results });
      return;
    }

    for (const r of results) {
      const targetMeta = KPI_TARGETS.find((k) => k.key === r.kpiKey);
      const existing = await db
        .select()
        .from(kpiEntries)
        .where(and(eq(kpiEntries.kpiKey, r.kpiKey), eq(kpiEntries.periodMonth, r.periodMonth)))
        .limit(1);
      if (existing[0]) {
        await db
          .update(kpiEntries)
          .set({
            actual: r.actual,
            updatedBy: req.authUser!.id,
            updatedByName: req.authUser!.fullName,
            version: existing[0].version + 1,
            updatedAt: new Date(),
          })
          .where(eq(kpiEntries.id, existing[0].id));
      } else {
        await db.insert(kpiEntries).values({
          kpiKey: r.kpiKey,
          periodMonth: r.periodMonth,
          target: targetMeta?.target ?? 0,
          actual: r.actual,
          updatedBy: req.authUser!.id,
          updatedByName: req.authUser!.fullName,
        });
      }
    }

    await writeAuditLog({
      userId: req.authUser!.id,
      username: req.authUser!.username,
      userName: req.authUser!.fullName,
      userRole: req.authUser!.roleKey,
      action: 'KPI_BULK_IMPORT',
      entityType: 'kpi',
      entityId: String(results.length),
      newValue: { importedRows: results.length },
      ip: getClientIp(req),
    });

    await emitDomainEvent({
      eventType: 'kpi:imported',
      module: 'growth',
      actorName: req.authUser!.fullName,
      payload: { count: results.length },
    });

    res.json({ dryRun: false, imported: results.length });
  },
);

router.post('/kpi/parse-file', requireAuth, requirePermission('export:import'), async (req: AuthedRequest, res: Response) => {
  const { base64, filename } = req.body as { base64?: string; filename?: string };
  if (!base64 || !filename) {
    res.status(400).json({ error: 'Missing file payload' });
    return;
  }
  try {
    const buf = Buffer.from(base64, 'base64');
    if (buf.length > 5 * 1024 * 1024) {
      res.status(400).json({ error: 'File exceeds 5MB limit' });
      return;
    }
    const lower = filename.toLowerCase();
    const rawRows: Record<string, string>[] = [];

    if (lower.endsWith('.csv')) {
      const text = buf.toString('utf8').replace(/^\uFEFF/, '');
      const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
      if (lines.length > 1) {
        const headers = lines[0].split(',').map((h) => h.trim().replace(/^"|"$/g, ''));
        for (let i = 1; i < lines.length; i++) {
          const cols = lines[i].split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
          const obj: Record<string, string> = {};
          headers.forEach((h, idx) => {
            obj[h] = cols[idx] ?? '';
          });
          rawRows.push(obj);
        }
      }
    } else if (lower.endsWith('.xlsx')) {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buf as unknown as ArrayBuffer);
      const ws = wb.worksheets[0];
      if (ws) {
        const headers: string[] = [];
        ws.getRow(1).eachCell((cell, colNumber) => {
          headers[colNumber - 1] = String(cell.value ?? `col_${colNumber}`).trim();
        });
        ws.eachRow((row, rowNumber) => {
          if (rowNumber === 1) return;
          const obj: Record<string, string> = {};
          headers.forEach((h, idx) => {
            const val = row.getCell(idx + 1).value;
            obj[h] = val == null ? '' : String(val);
          });
          rawRows.push(obj);
        });
      }
    } else {
      res.status(400).json({ error: 'Unsupported file type; use .xlsx or .csv' });
      return;
    }

    const headers = rawRows[0] ? Object.keys(rawRows[0]) : [];
    res.json({ headers, previewRows: rawRows.slice(0, 200) });
  } catch (err) {
    console.error('parse-file error:', err);
    res.status(400).json({ error: 'Could not parse spreadsheet file' });
  }
});

export default router;
