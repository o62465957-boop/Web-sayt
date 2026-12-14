import { Router, type Response } from 'express';
import { count, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import { accountingDocs, accounts, hrPositions, ledgerEntries } from '../../db/schema.ts';
import { getClientIp, requireAuth, requirePermission, requireStepUp, type AuthedRequest } from '../auth.ts';
import { decryptField } from '../crypto.ts';
import { emitDomainEvent, writeAuditLog } from '../audit.ts';

const router = Router();

export function computeTrialBalance(
  accountRows: (typeof accounts.$inferSelect)[],
  entries: (typeof ledgerEntries.$inferSelect)[],
) {
  const balances = accountRows.map((a) => {
    let drSum = 0;
    let crSum = 0;
    for (const e of entries) {
      if (e.drAccount === a.code) drSum += e.amount;
      if (e.crAccount === a.code) crSum += e.amount;
    }
    const closing = a.side === 0 ? a.openingBalance + drSum - crSum : a.openingBalance + crSum - drSum;
    return {
      ...a,
      drTurnover: Number(drSum.toFixed(2)),
      crTurnover: Number(crSum.toFixed(2)),
      closingBalance: Number(closing.toFixed(2)),
    };
  });

  const totalActive = Number(
    balances
      .filter((b) => b.side === 0)
      .reduce((acc, b) => acc + b.closingBalance, 0)
      .toFixed(2),
  );
  const totalPassive = Number(
    balances
      .filter((b) => b.side === 1)
      .reduce((acc, b) => acc + b.closingBalance, 0)
      .toFixed(2),
  );
  return { balances, totalActive, totalPassive, balanced: Math.abs(totalActive - totalPassive) < 0.01 };
}

router.get('/', requireAuth, requirePermission('books:view'), async (_req: AuthedRequest, res: Response) => {
  const [accountRows, entries, docs, positions] = await Promise.all([
    db.select().from(accounts).orderBy(accounts.code),
    db.select().from(ledgerEntries).orderBy(desc(ledgerEntries.id)),
    db.select().from(accountingDocs).orderBy(desc(accountingDocs.id)),
    db.select().from(hrPositions),
  ]);

  const trial = computeTrialBalance(accountRows, entries);
  const monthlyPayroll = Number(
    positions
      .reduce((sum, p) => {
        const sal = Number(decryptField(p.salaryEnc)) || 0;
        return sum + p.headcount * sal;
      }, 0)
      .toFixed(2),
  );

  res.json({
    trialBalance: trial,
    entries,
    docs,
    monthlyPayroll,
  });
});

router.post('/entries', requireAuth, requirePermission('books:post'), requireStepUp, async (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    drAccount: z.string().min(4).max(10),
    crAccount: z.string().min(4).max(10),
    amount: z.number().positive().max(1000000),
    note: z.string().trim().max(300).default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid ledger entry' });
    return;
  }
  if (parsed.data.drAccount === parsed.data.crAccount) {
    res.status(400).json({ error: 'Debit and Credit accounts must differ' });
    return;
  }

  const accRows = await db.select({ code: accounts.code }).from(accounts);
  const validCodes = new Set(accRows.map((a) => a.code));
  if (!validCodes.has(parsed.data.drAccount) || !validCodes.has(parsed.data.crAccount)) {
    res.status(400).json({ error: 'Unknown account code' });
    return;
  }

  const cntRes = await db.select({ value: count() }).from(ledgerEntries);
  const entryNo = `JE-${new Date().getFullYear()}-${String((cntRes[0]?.value ?? 0) + 1).padStart(5, '0')}`;

  const [created] = await db
    .insert(ledgerEntries)
    .values({
      entryNo,
      drAccount: parsed.data.drAccount,
      crAccount: parsed.data.crAccount,
      amount: Number(parsed.data.amount.toFixed(2)),
      note: parsed.data.note,
      createdBy: req.authUser!.id,
      createdByName: req.authUser!.fullName,
    })
    .returning();

  await writeAuditLog({
    userId: req.authUser!.id,
    username: req.authUser!.username,
    userName: req.authUser!.fullName,
    userRole: req.authUser!.roleKey,
    action: 'LEDGER_POSTED',
    entityType: 'ledger_entry',
    entityId: created.entryNo,
    newValue: created,
    ip: getClientIp(req),
  });

  await emitDomainEvent({
    eventType: 'books:entry_posted',
    module: 'books',
    actorName: req.authUser!.fullName,
    payload: { entry: created },
  });

  res.status(201).json({ entry: created });
});

router.post(
  '/entries/:id/reverse',
  requireAuth,
  requirePermission('books:post'),
  requireStepUp,
  async (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    const existing = await db.select().from(ledgerEntries).where(eq(ledgerEntries.id, id)).limit(1);
    const orig = existing[0];
    if (!orig) {
      res.status(404).json({ error: 'Ledger entry not found' });
      return;
    }

    const alreadyReversed = await db
      .select()
      .from(ledgerEntries)
      .where(eq(ledgerEntries.reversesEntryId, orig.id))
      .limit(1);
    if (alreadyReversed[0]) {
      res.status(400).json({ error: 'Entry has already been reversed' });
      return;
    }

    const cntRes = await db.select({ value: count() }).from(ledgerEntries);
    const entryNo = `JE-${new Date().getFullYear()}-${String((cntRes[0]?.value ?? 0) + 1).padStart(5, '0')}`;

    const [reversal] = await db
      .insert(ledgerEntries)
      .values({
        entryNo,
        drAccount: orig.crAccount,
        crAccount: orig.drAccount,
        amount: orig.amount,
        note: `REVERSAL of ${orig.entryNo}: ${orig.note}`,
        reversesEntryId: orig.id,
        createdBy: req.authUser!.id,
        createdByName: req.authUser!.fullName,
      })
      .returning();

    await writeAuditLog({
      userId: req.authUser!.id,
      username: req.authUser!.username,
      userName: req.authUser!.fullName,
      userRole: req.authUser!.roleKey,
      action: 'LEDGER_REVERSED',
      entityType: 'ledger_entry',
      entityId: reversal.entryNo,
      oldValue: { reversedEntryNo: orig.entryNo },
      newValue: reversal,
      ip: getClientIp(req),
    });

    await emitDomainEvent({
      eventType: 'books:entry_posted',
      module: 'books',
      actorName: req.authUser!.fullName,
      payload: { entry: reversal },
    });

    res.status(201).json({ entry: reversal });
  },
);

router.post('/payroll', requireAuth, requirePermission('books:payroll'), requireStepUp, async (req: AuthedRequest, res: Response) => {
  const { mode } = req.body as { mode: 'accrue' | 'pay' };
  const positions = await db.select().from(hrPositions);
  const totalPayroll = Number(
    positions
      .reduce((sum, p) => {
        const sal = Number(decryptField(p.salaryEnc)) || 0;
        return sum + p.headcount * sal;
      }, 0)
      .toFixed(2),
  );
  if (totalPayroll <= 0) {
    res.status(400).json({ error: 'No payroll amounts configured' });
    return;
  }

  const cntRes = await db.select({ value: count() }).from(ledgerEntries);
  const entryNo = `JE-${new Date().getFullYear()}-${String((cntRes[0]?.value ?? 0) + 1).padStart(5, '0')}`;
  const isAccrue = mode === 'accrue';

  const [created] = await db
    .insert(ledgerEntries)
    .values({
      entryNo,
      drAccount: isAccrue ? '9430' : '6710',
      crAccount: isAccrue ? '6710' : '5110',
      amount: totalPayroll,
      note: isAccrue ? 'Monthly payroll accrual' : 'Monthly payroll disbursement',
      createdBy: req.authUser!.id,
      createdByName: req.authUser!.fullName,
    })
    .returning();

  await writeAuditLog({
    userId: req.authUser!.id,
    username: req.authUser!.username,
    userName: req.authUser!.fullName,
    userRole: req.authUser!.roleKey,
    action: isAccrue ? 'PAYROLL_ACCRUED' : 'PAYROLL_PAID',
    entityType: 'ledger_entry',
    entityId: created.entryNo,
    newValue: created,
    ip: getClientIp(req),
  });

  await emitDomainEvent({
    eventType: 'books:entry_posted',
    module: 'books',
    actorName: req.authUser!.fullName,
    payload: { entry: created },
  });

  res.status(201).json({ entry: created });
});

router.post('/docs', requireAuth, requirePermission('books:post'), async (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    docType: z.number().int().min(0).max(3),
    docNumber: z.string().trim().min(1).max(60),
    amount: z.number().min(0).default(0),
    note: z.string().trim().max(240).default(''),
    fileId: z.number().int().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid document payload' });
    return;
  }

  const [doc] = await db
    .insert(accountingDocs)
    .values({
      docType: parsed.data.docType,
      docNumber: parsed.data.docNumber,
      amount: parsed.data.amount,
      note: parsed.data.note,
      fileId: parsed.data.fileId ?? null,
      createdBy: req.authUser!.id,
      createdByName: req.authUser!.fullName,
    })
    .returning();

  await emitDomainEvent({
    eventType: 'books:doc_added',
    module: 'books',
    actorName: req.authUser!.fullName,
    payload: { doc },
  });
  res.status(201).json({ doc });
});

export default router;
