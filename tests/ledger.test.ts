import { describe, expect, it } from 'vitest';
import { computeTrialBalance } from '../src/server/routes/books.ts';
import { CHART_OF_ACCOUNTS } from '../src/shared/domain.ts';

function makeAccountRows() {
  return CHART_OF_ACCOUNTS.map((a, idx) => ({
    id: idx + 1,
    code: a.code,
    nameKey: a.nameKey,
    side: a.side,
    openingBalance: a.opening,
    createdAt: new Date(),
  }));
}

describe('Double-Entry Accounting Ledger', () => {
  it('keeps Active equal to Passive after posting entries and reversing entries', () => {
    const accts = makeAccountRows();
    const now = new Date();
    const entries = [
      {
        id: 1,
        entryNo: 'JE-2026-00001',
        drAccount: '5110',
        crAccount: '9010',
        amount: 120.5,
        note: 'Beverage wholesale sales',
        reversesEntryId: null,
        createdBy: 1,
        createdByName: 'Accountant',
        createdAt: now,
      },
      {
        id: 2,
        entryNo: 'JE-2026-00002',
        drAccount: '9430',
        crAccount: '6710',
        amount: 45.0,
        note: 'Payroll accrual',
        reversesEntryId: null,
        createdBy: 1,
        createdByName: 'Accountant',
        createdAt: now,
      },
    ];

    const trial = computeTrialBalance(accts, entries);
    expect(trial.balanced).toBe(true);
    expect(trial.totalActive).toBe(trial.totalPassive);

    // Reversal entry restores exact net balances
    const reversed = [
      ...entries,
      {
        id: 3,
        entryNo: 'JE-2026-00003',
        drAccount: '9010',
        crAccount: '5110',
        amount: 120.5,
        note: 'REVERSAL of JE-2026-00001',
        reversesEntryId: 1,
        createdBy: 1,
        createdByName: 'Accountant',
        createdAt: now,
      },
    ];

    const trialAfterRev = computeTrialBalance(accts, reversed);
    expect(trialAfterRev.balanced).toBe(true);
    const bankAfter = trialAfterRev.balances.find((b) => b.code === '5110')!;
    expect(bankAfter.closingBalance).toBe(270);
  });
});
