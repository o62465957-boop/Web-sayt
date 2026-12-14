import { describe, expect, it } from 'vitest';
import {
  ALL_MODULES,
  ALL_PERMISSIONS,
  DEFAULT_ROLES,
  canAccessModule,
  hasPermission,
} from '../src/shared/permissions.ts';

describe('RBAC Permission Matrix', () => {
  it('grants CEO all modules and all permissions', () => {
    const ceo = DEFAULT_ROLES.find((r) => r.key === 'ceo')!;
    expect(ceo).toBeDefined();
    expect(ceo.modules).toEqual(ALL_MODULES);
    expect(ceo.permissions).toEqual(ALL_PERMISSIONS);
  });

  it('restricts quality:release exclusively to QC and CEO', () => {
    const releasers = DEFAULT_ROLES.filter((r) => hasPermission(r.permissions, 'quality:release')).map((r) => r.key);
    expect(releasers.sort()).toEqual(['ceo', 'qc']);
  });

  it('restricts hr:salaries_view exclusively to HR and CEO', () => {
    const viewers = DEFAULT_ROLES.filter((r) => hasPermission(r.permissions, 'hr:salaries_view')).map((r) => r.key);
    expect(viewers.sort()).toEqual(['ceo', 'hr']);
  });

  it('prevents factory employees from accessing finance, books, hr, or admin', () => {
    const emp = DEFAULT_ROLES.find((r) => r.key === 'emp')!;
    expect(canAccessModule(emp.modules, 'finance')).toBe(false);
    expect(canAccessModule(emp.modules, 'books')).toBe(false);
    expect(canAccessModule(emp.modules, 'hr')).toBe(false);
    expect(canAccessModule(emp.modules, 'admin')).toBe(false);
    expect(canAccessModule(emp.modules, 'factory')).toBe(true);
    expect(canAccessModule(emp.modules, 'tasks')).toBe(true);
  });
});
