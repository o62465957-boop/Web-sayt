import { Router, type Response } from 'express';
import { desc, eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { notifications } from '../../db/schema.ts';
import { requireAuth, type AuthedRequest } from '../auth.ts';

const router = Router();

function isRecipient(n: typeof notifications.$inferSelect, user: NonNullable<AuthedRequest['authUser']>): boolean {
  if (user.roleKey === 'ceo') return true;
  if (n.targetUserId && n.targetUserId === user.id) return true;
  if (n.targetRole && n.targetRole === user.roleKey) return true;
  if (n.targetDept && n.targetDept === user.department) return true;
  if (!n.targetUserId && !n.targetRole && !n.targetDept) return true;
  return false;
}

router.get('/', requireAuth, async (req: AuthedRequest, res: Response) => {
  const rows = await db.select().from(notifications).orderBy(desc(notifications.id)).limit(150);
  const uid = req.authUser!.id;
  const filtered = rows
    .filter((n) => isRecipient(n, req.authUser!))
    .map((n) => ({
      ...n,
      read: n.readByUserIds.includes(uid),
    }));

  const unreadCount = filtered.filter((n) => !n.read).length;
  res.json({ notifications: filtered, unreadCount });
});

router.post('/:id/read', requireAuth, async (req: AuthedRequest, res: Response) => {
  const id = Number(req.params.id);
  const rows = await db.select().from(notifications).where(eq(notifications.id, id)).limit(1);
  const n = rows[0];
  if (!n || !isRecipient(n, req.authUser!)) {
    res.status(404).json({ error: 'Notification not found' });
    return;
  }
  if (!n.readByUserIds.includes(req.authUser!.id)) {
    await db
      .update(notifications)
      .set({ readByUserIds: [...n.readByUserIds, req.authUser!.id] })
      .where(eq(notifications.id, id));
  }
  res.json({ ok: true });
});

router.post('/read-all', requireAuth, async (req: AuthedRequest, res: Response) => {
  const rows = await db.select().from(notifications).orderBy(desc(notifications.id)).limit(150);
  const uid = req.authUser!.id;
  for (const n of rows) {
    if (isRecipient(n, req.authUser!) && !n.readByUserIds.includes(uid)) {
      await db
        .update(notifications)
        .set({ readByUserIds: [...n.readByUserIds, uid] })
        .where(eq(notifications.id, n.id));
    }
  }
  res.json({ ok: true });
});

export default router;
