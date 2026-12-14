import { Router, type Response } from 'express';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import { tasks } from '../../db/schema.ts';
import { getClientIp, requireAuth, requirePermission, requireStepUp, type AuthedRequest } from '../auth.ts';
import { emitDomainEvent, writeAuditLog } from '../audit.ts';
import { createAndDispatchNotification } from '../notify.ts';
import { hasPermission } from '../../shared/permissions.ts';

const router = Router();

function canSeeTask(task: typeof tasks.$inferSelect, user: NonNullable<AuthedRequest['authUser']>): boolean {
  if (user.roleKey === 'ceo' || hasPermission(user.permissions, 'tasks:create')) return true;
  if (task.assigneeId && task.assigneeId === user.id) return true;
  if (task.assigneeRole === user.roleKey) return true;
  if (task.department === user.department) return true;
  return false;
}

router.get('/', requireAuth, requirePermission('tasks:view'), async (req: AuthedRequest, res: Response) => {
  const rows = await db.select().from(tasks).orderBy(desc(tasks.id));
  const visible = rows.filter((t) => canSeeTask(t, req.authUser!));
  res.json({ tasks: visible });
});

router.post('/', requireAuth, requirePermission('tasks:create'), async (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    title: z.string().trim().min(2).max(200),
    description: z.string().trim().max(1500).default(''),
    assigneeId: z.number().int().nullable().optional(),
    assigneeRole: z.string().trim().min(1),
    assigneeName: z.string().trim().min(1),
    department: z.string().trim().min(1).default('factory'),
    dueDate: z.string().trim().max(30).default(''),
    priority: z.number().int().min(0).max(1).default(0),
    attachments: z.array(z.object({ fileId: z.number().int(), name: z.string(), size: z.number() })).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid task payload', details: parsed.error.flatten() });
    return;
  }

  const [created] = await db
    .insert(tasks)
    .values({
      title: parsed.data.title,
      description: parsed.data.description,
      assigneeId: parsed.data.assigneeId ?? null,
      assigneeRole: parsed.data.assigneeRole,
      assigneeName: parsed.data.assigneeName,
      department: parsed.data.department,
      dueDate: parsed.data.dueDate,
      priority: parsed.data.priority,
      status: 0,
      attachments: parsed.data.attachments ?? [],
      statusHistory: [{ status: 0, by: req.authUser!.fullName, at: new Date().toISOString() }],
      updatedBy: req.authUser!.id,
      updatedByName: req.authUser!.fullName,
    })
    .returning();

  await writeAuditLog({
    userId: req.authUser!.id,
    username: req.authUser!.username,
    userName: req.authUser!.fullName,
    userRole: req.authUser!.roleKey,
    action: 'TASK_CREATED',
    entityType: 'task',
    entityId: created.id,
    newValue: { title: created.title, assigneeRole: created.assigneeRole, department: created.department },
    ip: getClientIp(req),
  });

  await emitDomainEvent({
    eventType: 'task:created',
    module: 'tasks',
    actorName: req.authUser!.fullName,
    targetRoles: [created.assigneeRole],
    targetDepts: [created.department],
    targetUserId: created.assigneeId,
    payload: { task: created },
  });

  await createAndDispatchNotification({
    targetUserId: created.assigneeId,
    targetRole: created.assigneeRole,
    targetDept: created.department,
    type: 'task_assigned',
    category: 'tasks',
    titleUz: `Yangi vazifa: ${created.title}`,
    titleEn: `New task assigned: ${created.title}`,
    titleRu: `Новая задача: ${created.title}`,
    senderName: req.authUser!.fullName,
    department: req.authUser!.department,
    relatedModule: 'tasks',
    relatedId: created.id,
  });

  res.status(201).json({ task: created });
});

router.patch('/:id/status', requireAuth, requirePermission('tasks:work'), async (req: AuthedRequest, res: Response) => {
  const id = Number(req.params.id);
  const schema = z.object({
    status: z.number().int().min(0).max(4),
    version: z.number().int().min(1),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid task status' });
    return;
  }

  const rows = await db.select().from(tasks).where(eq(tasks.id, id)).limit(1);
  const task = rows[0];
  if (!task || !canSeeTask(task, req.authUser!)) {
    res.status(404).json({ error: 'Task not found' });
    return;
  }

  const canApprove = hasPermission(req.authUser!.permissions, 'tasks:approve');
  if (parsed.data.status === 4 && !canApprove) {
    res.status(403).json({ error: 'Only managers can approve completed tasks' });
    return;
  }

  const history = [...task.statusHistory, { status: parsed.data.status, by: req.authUser!.fullName, at: new Date().toISOString() }];
  const updated = await db
    .update(tasks)
    .set({
      status: parsed.data.status,
      statusHistory: history,
      updatedBy: req.authUser!.id,
      updatedByName: req.authUser!.fullName,
      version: task.version + 1,
      updatedAt: new Date(),
    })
    .where(and(eq(tasks.id, id), eq(tasks.version, parsed.data.version)))
    .returning();

  if (updated.length === 0) {
    res.status(409).json({ error: 'Conflict: task updated concurrently', latest: task });
    return;
  }

  await emitDomainEvent({
    eventType: 'task:updated',
    module: 'tasks',
    actorName: req.authUser!.fullName,
    payload: { task: updated[0] },
  });

  if (parsed.data.status === 3) {
    await createAndDispatchNotification({
      targetRole: 'ops',
      targetDept: 'management',
      type: 'approval_request',
      category: 'tasks',
      titleUz: `Vazifa tasdiqlashni kutmoqda: ${task.title}`,
      titleEn: `Task awaiting approval: ${task.title}`,
      titleRu: `Задача ждёт утверждения: ${task.title}`,
      senderName: req.authUser!.fullName,
      department: req.authUser!.department,
      relatedModule: 'tasks',
      relatedId: task.id,
    });
  }

  res.json({ task: updated[0] });
});

router.post('/:id/comments', requireAuth, requirePermission('tasks:work'), async (req: AuthedRequest, res: Response) => {
  const id = Number(req.params.id);
  const { text } = req.body as { text?: string };
  if (!text?.trim()) {
    res.status(400).json({ error: 'Comment required' });
    return;
  }

  const rows = await db.select().from(tasks).where(eq(tasks.id, id)).limit(1);
  const task = rows[0];
  if (!task || !canSeeTask(task, req.authUser!)) {
    res.status(404).json({ error: 'Task not found' });
    return;
  }

  const comments = [
    ...task.comments,
    { id: String(Date.now()), userName: req.authUser!.fullName, text: text.trim().slice(0, 600), createdAt: new Date().toISOString() },
  ];
  const [updated] = await db
    .update(tasks)
    .set({ comments, updatedBy: req.authUser!.id, updatedByName: req.authUser!.fullName, version: task.version + 1, updatedAt: new Date() })
    .where(eq(tasks.id, id))
    .returning();

  await emitDomainEvent({
    eventType: 'task:updated',
    module: 'tasks',
    actorName: req.authUser!.fullName,
    payload: { task: updated },
  });
  res.json({ task: updated });
});

router.delete('/:id', requireAuth, requirePermission('tasks:create'), requireStepUp, async (req: AuthedRequest, res: Response) => {
  const id = Number(req.params.id);
  const existing = await db.select().from(tasks).where(eq(tasks.id, id)).limit(1);
  if (!existing[0]) {
    res.status(404).json({ error: 'Task not found' });
    return;
  }
  await db.delete(tasks).where(eq(tasks.id, id));
  await writeAuditLog({
    userId: req.authUser!.id,
    username: req.authUser!.username,
    userName: req.authUser!.fullName,
    userRole: req.authUser!.roleKey,
    action: 'TASK_DELETED',
    entityType: 'task',
    entityId: id,
    oldValue: { title: existing[0].title },
    ip: getClientIp(req),
  });
  await emitDomainEvent({
    eventType: 'task:deleted',
    module: 'tasks',
    actorName: req.authUser!.fullName,
    payload: { id },
  });
  res.json({ ok: true });
});

export default router;
