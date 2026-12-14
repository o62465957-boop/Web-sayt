import { or, isNotNull } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { notifications, users } from '../db/schema.ts';
import { emitDomainEvent } from './audit.ts';

export interface CreateNotificationInput {
  targetUserId?: number | null;
  targetRole?: string | null;
  targetDept?: string | null;
  type:
    | 'task_assigned'
    | 'task_status'
    | 'task_overdue'
    | 'letter_new'
    | 'letter_reply'
    | 'batch_awaiting'
    | 'low_stock'
    | 'kpi_missing'
    | 'approval_request'
    | 'qc_alert';
  category: 'tasks' | 'letters' | 'alerts';
  titleUz: string;
  titleEn: string;
  titleRu: string;
  senderName: string;
  department: string;
  relatedModule: string;
  relatedId?: number | null;
}

export async function createAndDispatchNotification(input: CreateNotificationInput): Promise<void> {
  try {
    const [row] = await db
      .insert(notifications)
      .values({
        targetUserId: input.targetUserId ?? null,
        targetRole: input.targetRole ?? null,
        targetDept: input.targetDept ?? null,
        type: input.type,
        category: input.category,
        titleUz: input.titleUz,
        titleEn: input.titleEn,
        titleRu: input.titleRu,
        senderName: input.senderName,
        department: input.department,
        relatedModule: input.relatedModule,
        relatedId: input.relatedId ?? null,
        readByUserIds: [],
      })
      .returning();

    if (!row) return;

    await emitDomainEvent({
      eventType: 'notification:created',
      module: 'notifications',
      actorName: input.senderName,
      targetUserId: input.targetUserId ?? null,
      targetRoles: input.targetRole ? [input.targetRole] : null,
      targetDepts: input.targetDept ? [input.targetDept] : null,
      payload: { notification: row },
    });

    // Optional Telegram bot delivery for opted-in matching users
    const botToken = process.env['TELEGRAM_BOT_TOKEN'];
    if (botToken) {
      const subscribed = await db
        .select({
          id: users.id,
          roleKey: users.roleKey,
          department: users.department,
          telegramChatId: users.telegramChatId,
        })
        .from(users)
        .where(or(isNotNull(users.telegramChatId)));

      for (const u of subscribed) {
        if (!u.telegramChatId) continue;
        const matches =
          u.roleKey === 'ceo' ||
          (input.targetUserId && u.id === input.targetUserId) ||
          (input.targetRole && u.roleKey === input.targetRole) ||
          (input.targetDept && u.department === input.targetDept);
        if (!matches) continue;

        fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: u.telegramChatId,
            text: `PEAK FACTORY OS\n${input.titleUz}\n(${input.senderName} · ${input.department})`,
          }),
        }).catch(() => {});
      }
    }
  } catch (err) {
    console.error('Notification dispatch failed:', err);
  }
}
