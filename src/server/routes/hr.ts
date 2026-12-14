import { Router, type Response } from 'express';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import { hrCandidates, hrPositions } from '../../db/schema.ts';
import { getClientIp, requireAuth, requirePermission, type AuthedRequest } from '../auth.ts';
import { decryptField, encryptField } from '../crypto.ts';
import { emitDomainEvent, writeAuditLog } from '../audit.ts';
import { hasPermission } from '../../shared/permissions.ts';

const router = Router();

router.get('/', requireAuth, requirePermission('hr:view'), async (req: AuthedRequest, res: Response) => {
  const canSeeSalaries = hasPermission(req.authUser!.permissions, 'hr:salaries_view');
  const [posRows, candRows] = await Promise.all([
    db.select().from(hrPositions).orderBy(hrPositions.id),
    db.select().from(hrCandidates).orderBy(desc(hrCandidates.id)),
  ]);

  const positions = posRows.map((p) => ({
    id: p.id,
    posKey: p.posKey,
    titleUz: p.titleUz,
    titleEn: p.titleEn,
    titleRu: p.titleRu,
    headcount: p.headcount,
    filled: p.filled,
    salaryMln: canSeeSalaries ? Number(decryptField(p.salaryEnc)) || 0 : null,
    updatedByName: p.updatedByName,
    version: p.version,
    updatedAt: p.updatedAt,
  }));

  const candidates = candRows.map((c) => ({
    id: c.id,
    fullName: decryptField(c.fullNameEnc),
    contact: decryptField(c.contactEnc),
    posKey: c.posKey,
    interviewAt: c.interviewAt,
    status: c.status,
    notes: decryptField(c.notesEnc),
    updatedByName: c.updatedByName,
    version: c.version,
    updatedAt: c.updatedAt,
  }));

  res.json({ positions, candidates, salariesVisible: canSeeSalaries });
});

router.post('/positions', requireAuth, requirePermission('hr:edit'), async (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    titleUz: z.string().trim().min(2).max(100),
    titleEn: z.string().trim().max(100).optional(),
    titleRu: z.string().trim().max(100).optional(),
    headcount: z.number().int().min(1).max(500).default(1),
    salaryMln: z.number().min(0).max(500).default(5),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid position details' });
    return;
  }

  const posKey = `p_${Date.now().toString(36)}`;
  const [created] = await db
    .insert(hrPositions)
    .values({
      posKey,
      titleUz: parsed.data.titleUz,
      titleEn: parsed.data.titleEn?.trim() || parsed.data.titleUz,
      titleRu: parsed.data.titleRu?.trim() || parsed.data.titleUz,
      headcount: parsed.data.headcount,
      filled: 0,
      salaryEnc: encryptField(String(parsed.data.salaryMln)),
      updatedBy: req.authUser!.id,
      updatedByName: req.authUser!.fullName,
    })
    .returning();

  await writeAuditLog({
    userId: req.authUser!.id,
    username: req.authUser!.username,
    userName: req.authUser!.fullName,
    userRole: req.authUser!.roleKey,
    action: 'HR_POSITION_CREATED',
    entityType: 'hr_position',
    entityId: created.posKey,
    newValue: { titleUz: created.titleUz, headcount: created.headcount },
    ip: getClientIp(req),
  });

  await emitDomainEvent({
    eventType: 'hr:updated',
    module: 'hr',
    actorName: req.authUser!.fullName,
    payload: { positionId: created.id },
  });

  res.status(201).json({ id: created.id, posKey: created.posKey });
});

router.patch('/positions/:id', requireAuth, requirePermission('hr:edit'), async (req: AuthedRequest, res: Response) => {
  const id = Number(req.params.id);
  const schema = z.object({
    headcount: z.number().int().min(1).max(500).optional(),
    filled: z.number().int().min(0).max(500).optional(),
    salaryMln: z.number().min(0).max(500).optional(),
    version: z.number().int().min(1),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid position update' });
    return;
  }

  const rows = await db.select().from(hrPositions).where(eq(hrPositions.id, id)).limit(1);
  const pos = rows[0];
  if (!pos) {
    res.status(404).json({ error: 'Position not found' });
    return;
  }

  const filled = parsed.data.filled !== undefined ? parsed.data.filled : pos.filled;
  const baseHeadcount = parsed.data.headcount !== undefined ? parsed.data.headcount : pos.headcount;
  const headcount = Math.max(baseHeadcount, filled);
  const salaryEnc = parsed.data.salaryMln !== undefined ? encryptField(String(parsed.data.salaryMln)) : pos.salaryEnc;

  const updated = await db
    .update(hrPositions)
    .set({
      headcount,
      filled,
      salaryEnc,
      updatedBy: req.authUser!.id,
      updatedByName: req.authUser!.fullName,
      version: pos.version + 1,
      updatedAt: new Date(),
    })
    .where(and(eq(hrPositions.id, id), eq(hrPositions.version, parsed.data.version)))
    .returning();

  if (updated.length === 0) {
    res.status(409).json({ error: 'Conflict: position modified concurrently' });
    return;
  }

  await writeAuditLog({
    userId: req.authUser!.id,
    username: req.authUser!.username,
    userName: req.authUser!.fullName,
    userRole: req.authUser!.roleKey,
    action: 'HR_POSITION_UPDATED',
    entityType: 'hr_position',
    entityId: pos.posKey,
    newValue: { headcount, filled },
    ip: getClientIp(req),
  });

  await emitDomainEvent({
    eventType: 'hr:updated',
    module: 'hr',
    actorName: req.authUser!.fullName,
    payload: { positionId: id },
  });

  res.json({ ok: true });
});

router.post('/employees', requireAuth, requirePermission('hr:edit'), async (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    fullName: z.string().trim().min(2).max(120),
    contact: z.string().trim().max(120).default(''),
    posKey: z.string().trim().min(1),
    notes: z.string().trim().max(500).default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid employee details' });
    return;
  }

  const posRows = await db.select().from(hrPositions).where(eq(hrPositions.posKey, parsed.data.posKey)).limit(1);
  const pos = posRows[0];
  if (!pos) {
    res.status(404).json({ error: 'Position not found' });
    return;
  }

  const [created] = await db
    .insert(hrCandidates)
    .values({
      fullNameEnc: encryptField(parsed.data.fullName),
      contactEnc: encryptField(parsed.data.contact),
      posKey: parsed.data.posKey,
      interviewAt: new Date().toISOString().slice(0, 10),
      status: 4, // Directly hired
      notesEnc: encryptField(parsed.data.notes),
      updatedBy: req.authUser!.id,
      updatedByName: req.authUser!.fullName,
    })
    .returning();

  const nextFilled = pos.filled + 1;
  const nextHeadcount = Math.max(pos.headcount, nextFilled);
  await db
    .update(hrPositions)
    .set({
      filled: nextFilled,
      headcount: nextHeadcount,
      updatedBy: req.authUser!.id,
      updatedByName: req.authUser!.fullName,
      version: pos.version + 1,
      updatedAt: new Date(),
    })
    .where(eq(hrPositions.id, pos.id));

  await writeAuditLog({
    userId: req.authUser!.id,
    username: req.authUser!.username,
    userName: req.authUser!.fullName,
    userRole: req.authUser!.roleKey,
    action: 'HR_EMPLOYEE_HIRED',
    entityType: 'hr_candidate',
    entityId: created.id,
    newValue: { posKey: pos.posKey, filled: nextFilled, headcount: nextHeadcount },
    ip: getClientIp(req),
  });

  await emitDomainEvent({
    eventType: 'hr:updated',
    module: 'hr',
    actorName: req.authUser!.fullName,
    payload: { candidateId: created.id, positionId: pos.id },
  });

  res.status(201).json({ id: created.id });
});

router.post('/candidates', requireAuth, requirePermission('hr:edit'), async (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    fullName: z.string().trim().min(2).max(120),
    contact: z.string().trim().max(120).default(''),
    posKey: z.string().trim().min(1),
    interviewAt: z.string().trim().max(40).default(''),
    notes: z.string().trim().max(500).default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid candidate details' });
    return;
  }

  const [created] = await db
    .insert(hrCandidates)
    .values({
      fullNameEnc: encryptField(parsed.data.fullName),
      contactEnc: encryptField(parsed.data.contact),
      posKey: parsed.data.posKey,
      interviewAt: parsed.data.interviewAt,
      status: 0,
      notesEnc: encryptField(parsed.data.notes),
      updatedBy: req.authUser!.id,
      updatedByName: req.authUser!.fullName,
    })
    .returning();

  await writeAuditLog({
    userId: req.authUser!.id,
    username: req.authUser!.username,
    userName: req.authUser!.fullName,
    userRole: req.authUser!.roleKey,
    action: 'CANDIDATE_ADDED',
    entityType: 'hr_candidate',
    entityId: created.id,
    newValue: { posKey: created.posKey },
    ip: getClientIp(req),
  });

  await emitDomainEvent({
    eventType: 'hr:updated',
    module: 'hr',
    actorName: req.authUser!.fullName,
    payload: { candidateId: created.id },
  });

  res.status(201).json({ id: created.id });
});

router.patch('/candidates/:id', requireAuth, requirePermission('hr:edit'), async (req: AuthedRequest, res: Response) => {
  const id = Number(req.params.id);
  const schema = z.object({
    status: z.number().int().min(0).max(4).optional(),
    interviewAt: z.string().trim().max(40).optional(),
    version: z.number().int().min(1),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid candidate update' });
    return;
  }

  const rows = await db.select().from(hrCandidates).where(eq(hrCandidates.id, id)).limit(1);
  const cand = rows[0];
  if (!cand) {
    res.status(404).json({ error: 'Candidate not found' });
    return;
  }

  const updated = await db
    .update(hrCandidates)
    .set({
      ...(parsed.data.status !== undefined ? { status: parsed.data.status } : {}),
      ...(parsed.data.interviewAt !== undefined ? { interviewAt: parsed.data.interviewAt } : {}),
      updatedBy: req.authUser!.id,
      updatedByName: req.authUser!.fullName,
      version: cand.version + 1,
      updatedAt: new Date(),
    })
    .where(and(eq(hrCandidates.id, id), eq(hrCandidates.version, parsed.data.version)))
    .returning();

  if (updated.length === 0) {
    res.status(409).json({ error: 'Conflict: candidate updated concurrently' });
    return;
  }

  // If transitioned to Hired (status=4), increment filled count (and expand headcount if needed)
  if (parsed.data.status === 4 && cand.status !== 4) {
    const posRows = await db.select().from(hrPositions).where(eq(hrPositions.posKey, cand.posKey)).limit(1);
    if (posRows[0]) {
      const nextFilled = posRows[0].filled + 1;
      await db
        .update(hrPositions)
        .set({
          filled: nextFilled,
          headcount: Math.max(posRows[0].headcount, nextFilled),
          version: posRows[0].version + 1,
          updatedAt: new Date(),
        })
        .where(eq(hrPositions.id, posRows[0].id));
    }
  }

  await emitDomainEvent({
    eventType: 'hr:updated',
    module: 'hr',
    actorName: req.authUser!.fullName,
    payload: { candidateId: id },
  });

  res.json({ ok: true });
});

export default router;
