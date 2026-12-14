import { Router, type Response } from 'express';
import { count, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import sanitizeHtml from 'sanitize-html';
import mammoth from 'mammoth';
import { Document, HeadingLevel, ImageRun, Packer, Paragraph, TextRun } from 'docx';
import QRCode from 'qrcode';
import { db } from '../../db/index.ts';
import { letterReplies, letters } from '../../db/schema.ts';
import { getClientIp, requireAuth, requirePermission, type AuthedRequest } from '../auth.ts';
import { emitDomainEvent, writeAuditLog } from '../audit.ts';
import { createAndDispatchNotification } from '../notify.ts';

const router = Router();

function cleanHtml(dirty: string): string {
  return sanitizeHtml(dirty, {
    allowedTags: ['p', 'b', 'strong', 'i', 'em', 'u', 'h1', 'h2', 'h3', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'br', 'blockquote'],
    allowedAttributes: {},
  });
}

function canViewLetter(letter: typeof letters.$inferSelect, user: NonNullable<AuthedRequest['authUser']>): boolean {
  if (user.roleKey === 'ceo') return true;
  if (letter.senderId === user.id) return true;
  if (letter.recipientUserId && letter.recipientUserId === user.id) return true;
  if (letter.recipientDept === user.department) return true;
  if (letter.recipientDept === 'all' && user.roleKey !== 'emp') return true;
  return false;
}

router.get('/', requireAuth, requirePermission('letters:view'), async (req: AuthedRequest, res: Response) => {
  const search = typeof req.query['q'] === 'string' ? req.query['q'].trim().toLowerCase() : '';
  const statusFilter = typeof req.query['status'] === 'string' ? req.query['status'] : '';

  const allLetters = await db.select().from(letters).orderBy(desc(letters.id));
  const visible = allLetters.filter((l) => {
    if (!canViewLetter(l, req.authUser!)) return false;
    if (statusFilter && l.status !== statusFilter) return false;
    if (search) {
      const hay = `${l.regNumber} ${l.subject} ${l.senderName} ${l.recipientDept} ${l.bodyHtml}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  const replies = await db.select().from(letterReplies).orderBy(letterReplies.id);
  const repliesByLetter = new Map<number, (typeof letterReplies.$inferSelect)[]>();
  for (const r of replies) {
    const arr = repliesByLetter.get(r.letterId) ?? [];
    arr.push(r);
    repliesByLetter.set(r.letterId, arr);
  }

  res.json({
    letters: visible.map((l) => ({ ...l, replies: repliesByLetter.get(l.id) ?? [] })),
  });
});

router.post('/', requireAuth, requirePermission('letters:send'), async (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    direction: z.enum(['outgoing', 'incoming']).default('outgoing'),
    templateType: z.enum(['order', 'request', 'notice', 'reply']).default('notice'),
    recipientDept: z.string().trim().min(1),
    recipientUserId: z.number().int().nullable().optional(),
    subject: z.string().trim().min(2).max(200),
    bodyHtml: z.string().min(1).max(60000),
    priority: z.enum(['normal', 'urgent']).default('normal'),
    deadline: z.string().trim().max(30).default(''),
    status: z.enum(['draft', 'sent']).default('sent'),
    attachments: z.array(z.object({ fileId: z.number().int(), name: z.string(), size: z.number() })).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid letter data', details: parsed.error.flatten() });
    return;
  }

  const cntRes = await db.select({ value: count() }).from(letters);
  const seq = (cntRes[0]?.value ?? 0) + 1;
  const prefix = parsed.data.direction === 'incoming' ? 'IN' : 'OUT';
  const regNumber = `${prefix}-${new Date().getFullYear()}-${String(seq).padStart(4, '0')}`;

  const [created] = await db
    .insert(letters)
    .values({
      regNumber,
      direction: parsed.data.direction,
      templateType: parsed.data.templateType,
      senderId: req.authUser!.id,
      senderName: req.authUser!.fullName,
      senderDept: req.authUser!.department,
      recipientDept: parsed.data.recipientDept,
      recipientUserId: parsed.data.recipientUserId ?? null,
      subject: parsed.data.subject,
      bodyHtml: cleanHtml(parsed.data.bodyHtml),
      priority: parsed.data.priority,
      deadline: parsed.data.deadline,
      status: parsed.data.status,
      attachments: parsed.data.attachments ?? [],
    })
    .returning();

  await writeAuditLog({
    userId: req.authUser!.id,
    username: req.authUser!.username,
    userName: req.authUser!.fullName,
    userRole: req.authUser!.roleKey,
    action: 'LETTER_CREATED',
    entityType: 'letter',
    entityId: created.regNumber,
    newValue: { subject: created.subject, recipientDept: created.recipientDept, status: created.status },
    ip: getClientIp(req),
  });

  if (created.status === 'sent') {
    await emitDomainEvent({
      eventType: 'letter:created',
      module: 'letters',
      actorName: req.authUser!.fullName,
      targetDepts: created.recipientDept === 'all' ? null : [created.recipientDept],
      targetUserId: created.recipientUserId,
      payload: { letter: created },
    });

    await createAndDispatchNotification({
      targetUserId: created.recipientUserId,
      targetDept: created.recipientDept === 'all' ? null : created.recipientDept,
      type: 'letter_new',
      category: 'letters',
      titleUz: `Yangi xat (${created.regNumber}): ${created.subject}`,
      titleEn: `New letter (${created.regNumber}): ${created.subject}`,
      titleRu: `Новое письмо (${created.regNumber}): ${created.subject}`,
      senderName: req.authUser!.fullName,
      department: req.authUser!.department,
      relatedModule: 'letters',
      relatedId: created.id,
    });
  }

  res.status(201).json({ letter: created });
});

router.post('/:id/read', requireAuth, requirePermission('letters:view'), async (req: AuthedRequest, res: Response) => {
  const id = Number(req.params.id);
  const rows = await db.select().from(letters).where(eq(letters.id, id)).limit(1);
  const letter = rows[0];
  if (!letter || !canViewLetter(letter, req.authUser!)) {
    res.status(404).json({ error: 'Letter not found' });
    return;
  }

  if (letter.status === 'sent' && letter.senderId !== req.authUser!.id) {
    const [updated] = await db
      .update(letters)
      .set({
        status: 'read',
        readAt: new Date(),
        readBy: req.authUser!.fullName,
        version: letter.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(letters.id, id))
      .returning();

    await emitDomainEvent({
      eventType: 'letter:updated',
      module: 'letters',
      actorName: req.authUser!.fullName,
      payload: { letter: updated },
    });
    res.json({ letter: updated });
    return;
  }

  res.json({ letter });
});

router.post('/:id/reply', requireAuth, requirePermission('letters:send'), async (req: AuthedRequest, res: Response) => {
  const id = Number(req.params.id);
  const { bodyHtml, attachments } = req.body as {
    bodyHtml?: string;
    attachments?: { fileId: number; name: string; size: number }[];
  };
  if (!bodyHtml?.trim()) {
    res.status(400).json({ error: 'Reply body required' });
    return;
  }

  const rows = await db.select().from(letters).where(eq(letters.id, id)).limit(1);
  const letter = rows[0];
  if (!letter || !canViewLetter(letter, req.authUser!)) {
    res.status(404).json({ error: 'Letter not found' });
    return;
  }

  const [reply] = await db
    .insert(letterReplies)
    .values({
      letterId: id,
      senderId: req.authUser!.id,
      senderName: req.authUser!.fullName,
      senderRole: req.authUser!.roleKey,
      bodyHtml: cleanHtml(bodyHtml),
      attachments: attachments ?? [],
    })
    .returning();

  const [updated] = await db
    .update(letters)
    .set({ status: 'answered', version: letter.version + 1, updatedAt: new Date() })
    .where(eq(letters.id, id))
    .returning();

  await emitDomainEvent({
    eventType: 'letter:replied',
    module: 'letters',
    actorName: req.authUser!.fullName,
    payload: { letter: updated, reply },
  });

  await createAndDispatchNotification({
    targetUserId: letter.senderId,
    targetDept: letter.senderDept,
    type: 'letter_reply',
    category: 'letters',
    titleUz: `Xatga javob (${letter.regNumber}): ${req.authUser!.fullName}`,
    titleEn: `Reply on letter (${letter.regNumber}) from ${req.authUser!.fullName}`,
    titleRu: `Ответ на письмо (${letter.regNumber}) от ${req.authUser!.fullName}`,
    senderName: req.authUser!.fullName,
    department: req.authUser!.department,
    relatedModule: 'letters',
    relatedId: letter.id,
  });

  res.status(201).json({ reply, letter: updated });
});

router.patch('/:id/status', requireAuth, requirePermission('letters:send'), async (req: AuthedRequest, res: Response) => {
  const id = Number(req.params.id);
  const { status } = req.body as { status?: string };
  if (!status || !['sent', 'closed'].includes(status)) {
    res.status(400).json({ error: 'Invalid status' });
    return;
  }
  const rows = await db.select().from(letters).where(eq(letters.id, id)).limit(1);
  const letter = rows[0];
  if (!letter || !canViewLetter(letter, req.authUser!)) {
    res.status(404).json({ error: 'Letter not found' });
    return;
  }
  const [updated] = await db
    .update(letters)
    .set({ status, version: letter.version + 1, updatedAt: new Date() })
    .where(eq(letters.id, id))
    .returning();
  await emitDomainEvent({
    eventType: 'letter:updated',
    module: 'letters',
    actorName: req.authUser!.fullName,
    payload: { letter: updated },
  });
  res.json({ letter: updated });
});

router.post('/import-docx', requireAuth, requirePermission('letters:word_io'), async (req: AuthedRequest, res: Response) => {
  const { base64, filename } = req.body as { base64?: string; filename?: string };
  if (!base64 || !filename) {
    res.status(400).json({ error: 'Missing Word document payload' });
    return;
  }
  const lower = filename.toLowerCase();
  if (!lower.endsWith('.docx')) {
    res.status(400).json({
      error: 'Please upload a .docx Word document (legacy .doc requires LibreOffice headless conversion on the server host).',
    });
    return;
  }
  try {
    const buf = Buffer.from(base64, 'base64');
    const result = await mammoth.convertToHtml({ buffer: buf });
    const sanitized = cleanHtml(result.value);
    res.json({ html: sanitized, warnings: result.messages.map((m) => m.message) });
  } catch (err) {
    console.error('import-docx error:', err);
    res.status(400).json({ error: 'Failed to parse .docx document' });
  }
});

router.get('/:id/export-docx', requireAuth, requirePermission('letters:view'), async (req: AuthedRequest, res: Response) => {
  const id = Number(req.params.id);
  const rows = await db.select().from(letters).where(eq(letters.id, id)).limit(1);
  const letter = rows[0];
  if (!letter || !canViewLetter(letter, req.authUser!)) {
    res.status(404).json({ error: 'Letter not found' });
    return;
  }

  const replies = await db.select().from(letterReplies).where(eq(letterReplies.letterId, id)).orderBy(letterReplies.id);
  const plainBody = sanitizeHtml(letter.bodyHtml, { allowedTags: [], allowedAttributes: {} });

  const verifyUrl = `${process.env['APP_URL'] || 'https://peak.uz'}/verify/${letter.regNumber}`;
  const qrBuffer = await QRCode.toBuffer(verifyUrl, { width: 110, margin: 1 });

  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({
            heading: HeadingLevel.HEADING_1,
            children: [
              new TextRun({ text: 'PEAK BEVERAGE FACTORY · UZBEKISTAN', bold: true, color: '0B3C5D', size: 28 }),
            ],
          }),
          new Paragraph({
            children: [
              new TextRun({ text: `Reg. No: ${letter.regNumber}   |   Date: ${letter.createdAt.toISOString().slice(0, 10)}   |   Priority: ${letter.priority.toUpperCase()}`, color: '475569', size: 20 }),
            ],
          }),
          new Paragraph({ text: '' }),
          new Paragraph({
            children: [
              new TextRun({ text: `From: ${letter.senderName} (${letter.senderDept})`, bold: true, size: 22 }),
            ],
          }),
          new Paragraph({
            children: [
              new TextRun({ text: `To Department: ${letter.recipientDept}`, bold: true, size: 22 }),
            ],
          }),
          new Paragraph({ text: '' }),
          new Paragraph({
            heading: HeadingLevel.HEADING_2,
            children: [new TextRun({ text: letter.subject, bold: true, color: '0B3C5D' })],
          }),
          ...plainBody.split(/\n+/).map(
            (line) =>
              new Paragraph({
                children: [new TextRun({ text: line, size: 22 })],
              }),
          ),
          ...replies.flatMap((r) => [
            new Paragraph({ text: '' }),
            new Paragraph({
              children: [
                new TextRun({ text: `Reply from ${r.senderName} (${r.createdAt.toISOString().slice(0, 16)}):`, bold: true, color: '0B3C5D', size: 20 }),
              ],
            }),
            new Paragraph({
              children: [
                new TextRun({ text: sanitizeHtml(r.bodyHtml, { allowedTags: [], allowedAttributes: {} }), size: 20 }),
              ],
            }),
          ]),
          new Paragraph({ text: '' }),
          new Paragraph({
            children: [new TextRun({ text: 'Signature: ___________________________', size: 22 })],
          }),
          new Paragraph({
            children: [
              new ImageRun({
                data: qrBuffer,
                transformation: { width: 88, height: 88 },
                type: 'png',
              }),
            ],
          }),
        ],
      },
    ],
  });

  const buffer = await Packer.toBuffer(doc);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  res.setHeader('Content-Disposition', `attachment; filename="${letter.regNumber}.docx"`);
  res.send(buffer);
});

export default router;
