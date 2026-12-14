import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { DEFAULT_ROLES } from '../src/shared/permissions.ts';
import { signAccessToken } from '../src/server/crypto.ts';

// Mock DB so RBAC integration tests verify Express middleware and route guards deterministically
vi.mock('../src/db/index.ts', () => {
  const activeUsers: Record<number, {
    id: number;
    username: string;
    email: string;
    fullName: string;
    roleKey: string;
    department: string;
    passwordHash: string;
    quickCodeHash: string | null;
    totpEnabled: boolean;
    totpSecretEnc: string | null;
    recoveryCodesHash: string[];
    require2fa: boolean;
    lockMinutes: number;
    soundEnabled: boolean;
    pushEnabled: boolean;
    telegramChatId: string | null;
    active: boolean;
    lastLoginAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
  }> = {
    1: {
      id: 1, username: 'emp1', email: 'emp@peak.uz', fullName: 'Factory Operator',
      roleKey: 'emp', department: 'factory', passwordHash: '', quickCodeHash: null, totpEnabled: false, totpSecretEnc: null,
      recoveryCodesHash: [], require2fa: false, lockMinutes: 5, soundEnabled: true, pushEnabled: false,
      telegramChatId: null, active: true, lastLoginAt: null, createdAt: new Date(), updatedAt: new Date(),
    },
    2: {
      id: 2, username: 'ops1', email: 'ops@peak.uz', fullName: 'Ops Manager',
      roleKey: 'ops', department: 'operations', passwordHash: '', quickCodeHash: null, totpEnabled: false, totpSecretEnc: null,
      recoveryCodesHash: [], require2fa: false, lockMinutes: 5, soundEnabled: true, pushEnabled: false,
      telegramChatId: null, active: true, lastLoginAt: null, createdAt: new Date(), updatedAt: new Date(),
    },
    3: {
      id: 3, username: 'acc1', email: 'acc@peak.uz', fullName: 'Chief Accountant',
      roleKey: 'acc', department: 'accounting', passwordHash: '', quickCodeHash: null, totpEnabled: false, totpSecretEnc: null,
      recoveryCodesHash: [], require2fa: false, lockMinutes: 5, soundEnabled: true, pushEnabled: false,
      telegramChatId: null, active: true, lastLoginAt: null, createdAt: new Date(), updatedAt: new Date(),
    },
  };

  let currentTable = '';
  const chain: Record<string, unknown> = {
    from: (tbl: unknown) => {
      const sym = Object.getOwnPropertySymbols(tbl as object).find((s) => String(s).includes('Name'));
      currentTable = sym ? String((tbl as Record<symbol, unknown>)[sym]) : '';
      return chain;
    },
    where: () => chain,
    orderBy: () => chain,
    limit: async () => {
      if (currentTable === 'sessions') {
        return [{ id: 100, userId: lastSub, expiresAt: new Date(Date.now() + 60_000), revokedAt: null, stepUpUntil: new Date(Date.now() + 60_000) }];
      }
      if (currentTable === 'users') {
        return activeUsers[lastSub] ? [activeUsers[lastSub]] : [];
      }
      if (currentTable === 'roles') {
        const u = activeUsers[lastSub];
        const r = DEFAULT_ROLES.find((d) => d.key === u?.roleKey);
        return r ? [r] : [];
      }
      return [];
    },
    set: () => ({ where: () => ({ catch: () => {} }) }),
  };

  let lastSub = 1;
  (globalThis as Record<string, unknown>).__setMockSub = (sub: number) => {
    lastSub = sub;
  };

  return {
    db: {
      select: () => chain,
      update: () => chain,
    },
  };
});

import { createExpressApp } from '../src/server/app.ts';

describe('API Authentication & RBAC Enforcement (401 / 403)', () => {
  const app = createExpressApp();

  it('serves /api/health publicly with 200', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
  });

  it('rejects unauthenticated requests with 401', async () => {
    const endpoints = ['/api/finance', '/api/factory', '/api/books', '/api/hr', '/api/audit', '/api/users'];
    for (const ep of endpoints) {
      const res = await request(app).get(ep);
      expect(res.status).toBe(401);
    }
  });

  const setSub = (n: number) => {
    (globalThis as unknown as { __setMockSub: (x: number) => void }).__setMockSub(n);
  };

  it('returns 403 Forbidden when Factory Employee accesses Finance, Books, HR, Audit, or Admin', async () => {
    setSub(1);
    const empToken = signAccessToken({ sub: 1, sid: 100, role: 'emp', dept: 'factory' });

    for (const ep of ['/api/finance', '/api/books', '/api/hr', '/api/audit', '/api/users', '/api/export/presets']) {
      const res = await request(app).get(ep).set('Authorization', `Bearer ${empToken}`);
      expect(res.status).toBe(403);
    }

    const releaseRes = await request(app)
      .post('/api/quality/batches/1/release')
      .set('Authorization', `Bearer ${empToken}`)
      .set('X-Requested-With', 'XMLHttpRequest');
    expect(releaseRes.status).toBe(403);
  });

  it('returns 403 Forbidden when Operations Manager tries QC batch release or posting ledger entries', async () => {
    setSub(2);
    const opsToken = signAccessToken({ sub: 2, sid: 100, role: 'ops', dept: 'operations' });

    const releaseRes = await request(app)
      .post('/api/quality/batches/1/release')
      .set('Authorization', `Bearer ${opsToken}`)
      .set('X-Requested-With', 'XMLHttpRequest');
    expect(releaseRes.status).toBe(403);

    const ledgerRes = await request(app)
      .post('/api/books/entries')
      .set('Authorization', `Bearer ${opsToken}`)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({ drAccount: '5110', crAccount: '9010', amount: 10 });
    expect(ledgerRes.status).toBe(403);
  });

  it('returns 403 Forbidden when Accountant accesses HR salaries or Audit log', async () => {
    setSub(3);
    const accToken = signAccessToken({ sub: 3, sid: 100, role: 'acc', dept: 'accounting' });

    expect((await request(app).get('/api/hr').set('Authorization', `Bearer ${accToken}`)).status).toBe(403);
    expect((await request(app).get('/api/audit').set('Authorization', `Bearer ${accToken}`)).status).toBe(403);
  });
});
