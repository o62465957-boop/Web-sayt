import { Router, type Response } from 'express';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import { ideas } from '../../db/schema.ts';
import { getClientIp, requireAuth, requirePermission, type AuthedRequest } from '../auth.ts';
import { emitDomainEvent, writeAuditLog } from '../audit.ts';

const router = Router();

router.get('/', requireAuth, requirePermission('ideas:view'), async (_req: AuthedRequest, res: Response) => {
  const rows = await db.select().from(ideas).orderBy(desc(ideas.id));
  res.json({ ideas: rows });
});

router.post('/', requireAuth, requirePermission('ideas:create'), async (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    kind: z.enum(['business', 'app', 'risk']),
    title: z.string().trim().min(3).max(200),
    description: z.string().trim().max(1500).default(''),
    impact: z.number().int().min(1).max(5).default(3),
    effort: z.number().int().min(1).max(5).default(2),
    likelihood: z.number().int().min(1).max(5).default(3),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid idea payload' });
    return;
  }

  const [created] = await db
    .insert(ideas)
    .values({
      ...parsed.data,
      createdBy: req.authUser!.id,
      createdByName: req.authUser!.fullName,
    })
    .returning();

  await emitDomainEvent({
    eventType: 'idea:created',
    module: 'ideas',
    actorName: req.authUser!.fullName,
    payload: { idea: created },
  });
  res.status(201).json({ idea: created });
});

router.post('/:id/vote', requireAuth, requirePermission('ideas:view'), async (req: AuthedRequest, res: Response) => {
  const id = Number(req.params.id);
  const rows = await db.select().from(ideas).where(eq(ideas.id, id)).limit(1);
  const item = rows[0];
  if (!item) {
    res.status(404).json({ error: 'Idea not found' });
    return;
  }

  const uid = req.authUser!.id;
  const hasVoted = item.votes.includes(uid);
  const votes = hasVoted ? item.votes.filter((v) => v !== uid) : [...item.votes, uid];

  const [updated] = await db
    .update(ideas)
    .set({ votes, version: item.version + 1, updatedAt: new Date() })
    .where(eq(ideas.id, id))
    .returning();

  await emitDomainEvent({
    eventType: 'idea:updated',
    module: 'ideas',
    actorName: req.authUser!.fullName,
    payload: { idea: updated },
  });
  res.json({ idea: updated });
});

router.post('/:id/comments', requireAuth, requirePermission('ideas:view'), async (req: AuthedRequest, res: Response) => {
  const id = Number(req.params.id);
  const { text } = req.body as { text?: string };
  if (!text?.trim()) {
    res.status(400).json({ error: 'Comment text required' });
    return;
  }

  const rows = await db.select().from(ideas).where(eq(ideas.id, id)).limit(1);
  const item = rows[0];
  if (!item) {
    res.status(404).json({ error: 'Idea not found' });
    return;
  }

  const comments = [
    ...item.comments,
    { id: String(Date.now()), userName: req.authUser!.fullName, text: text.trim().slice(0, 600), createdAt: new Date().toISOString() },
  ];
  const [updated] = await db
    .update(ideas)
    .set({ comments, version: item.version + 1, updatedAt: new Date() })
    .where(eq(ideas.id, id))
    .returning();

  await emitDomainEvent({
    eventType: 'idea:updated',
    module: 'ideas',
    actorName: req.authUser!.fullName,
    payload: { idea: updated },
  });
  res.json({ idea: updated });
});

router.patch('/:id/decision', requireAuth, requirePermission('ideas:decide'), async (req: AuthedRequest, res: Response) => {
  const id = Number(req.params.id);
  const schema = z.object({
    ceoDecision: z.enum(['pending', 'approved', 'deferred', 'rejected']),
    ceoNote: z.string().trim().max(400).default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid decision' });
    return;
  }

  const [updated] = await db
    .update(ideas)
    .set({
      ceoDecision: parsed.data.ceoDecision,
      ceoNote: parsed.data.ceoNote,
      updatedAt: new Date(),
    })
    .where(eq(ideas.id, id))
    .returning();

  if (!updated) {
    res.status(404).json({ error: 'Idea not found' });
    return;
  }

  await writeAuditLog({
    userId: req.authUser!.id,
    username: req.authUser!.username,
    userName: req.authUser!.fullName,
    userRole: req.authUser!.roleKey,
    action: 'IDEA_DECISION',
    entityType: 'idea',
    entityId: id,
    newValue: parsed.data,
    ip: getClientIp(req),
  });

  await emitDomainEvent({
    eventType: 'idea:updated',
    module: 'ideas',
    actorName: req.authUser!.fullName,
    payload: { idea: updated },
  });
  res.json({ idea: updated });
});

export default router;
