import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch, type UserProfile } from '../../lib/api.ts';
import { evaluatePasswordStrength, formatTashkentTime, validateQuickPin } from '../../shared/domain.ts';
import { tr } from '../../shared/i18n.ts';
import { ALL_MODULES, ALL_PERMISSIONS, DEPARTMENTS, type ModuleKey, type Permission } from '../../shared/permissions.ts';
import { useUiStore } from '../../store/uiStore.ts';
import { PeakIcon } from '../Icons.tsx';
import { ModuleSkeleton, downloadWithAuth } from './ModuleShared.tsx';

interface UserRow {
  id: number;
  username: string;
  email: string;
  fullName: string;
  roleKey: string;
  department: string;
  totpEnabled: boolean;
  quickCodeEnabled?: boolean;
  active: boolean;
  lastLoginAt: string | null;
}

interface InviteRow {
  id: number;
  username: string;
  email: string;
  fullName: string;
  roleKey: string;
  department: string;
  purpose: string;
  expiresAt: string;
  usedAt: string | null;
  createdAt: string;
}

interface RoleRow {
  key: string;
  nameUz: string;
  nameEn: string;
  nameRu: string;
  isSystem: boolean;
  modules: ModuleKey[];
  permissions: Permission[];
}

interface AuditLogRow {
  id: number;
  seq: number;
  username: string;
  userRole: string;
  action: string;
  entityType: string;
  entityId: string;
  ip: string;
  entryHash: string;
  createdAt: string;
}

const DEFAULT_DEPT_BY_ROLE: Record<string, (typeof DEPARTMENTS)[number]> = {
  ceo: 'management',
  acc: 'accounting',
  ops: 'operations',
  hr: 'hr',
  qc: 'quality',
  stat: 'statistics',
  emp: 'factory',
};

const STAFF_PRESETS: {
  fullName: string;
  username: string;
  email: string;
  roleKey: string;
  department: (typeof DEPARTMENTS)[number];
  badgeUz: string;
}[] = [
  { fullName: 'Abduraxatov Ozodbek', username: 'ozodbek', email: 'ozodbek@peak.uz', roleKey: 'ceo', department: 'management', badgeUz: 'Direktor' },
  { fullName: 'Boypoʻlatov Jasur', username: 'jasur', email: 'jasur@peak.uz', roleKey: 'acc', department: 'accounting', badgeUz: 'Buxgalteriya' },
  { fullName: 'Mingboyev Sardor', username: 'sardor', email: 'sardor@peak.uz', roleKey: 'stat', department: 'statistics', badgeUz: 'Statistika' },
  { fullName: 'Operatsion menejer', username: 'ops_manager', email: 'ops@peak.uz', roleKey: 'ops', department: 'operations', badgeUz: 'Operatsiyalar' },
  { fullName: 'Kadrlar (HR)', username: 'hr_manager', email: 'hr@peak.uz', roleKey: 'hr', department: 'hr', badgeUz: 'HR' },
  { fullName: 'Sifat nazorati (QC)', username: 'qc_lab', email: 'qc@peak.uz', roleKey: 'qc', department: 'quality', badgeUz: 'Sifat lab' },
  { fullName: 'Zavod xodimi', username: 'xodim_1', email: 'xodim1@peak.uz', roleKey: 'emp', department: 'factory', badgeUz: 'Sex' },
];

export function AdminAuditModule({ user }: { user: UserProfile }) {
  const { lang, pushToast } = useUiStore();
  const queryClient = useQueryClient();

  // Direct Employee Account Creation state
  const [dirName, setDirName] = useState('');
  const [dirUser, setDirUser] = useState('');
  const [dirEmail, setDirEmail] = useState('');
  const [dirRole, setDirRole] = useState('emp');
  const [dirDept, setDirDept] = useState<(typeof DEPARTMENTS)[number]>('factory');
  const [dirPass, setDirPass] = useState('');
  const [dirPin, setDirPin] = useState('');
  const [showDirPass, setShowDirPass] = useState(false);

  // Edit User Login / Code Modal state
  const [editUser, setEditUser] = useState<UserRow | null>(null);
  const [editFullName, setEditFullName] = useState('');
  const [editUsername, setEditUsername] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editPass, setEditPass] = useState('');
  const [editPin, setEditPin] = useState('');
  const [showEditPass, setShowEditPass] = useState(false);

  // Invite Generator state
  const [invUser, setInvUser] = useState('');
  const [invEmail, setInvEmail] = useState('');
  const [invName, setInvName] = useState('');
  const [invRole, setInvRole] = useState('emp');
  const [invDept, setInvDept] = useState<(typeof DEPARTMENTS)[number]>('factory');
  const [issuedToken, setIssuedToken] = useState<string | null>(null);

  const [actionFilter, setActionFilter] = useState('');
  const [userFilter, setUserFilter] = useState('');

  const [newRoleKey, setNewRoleKey] = useState('');
  const [newRoleName, setNewRoleName] = useState('');
  const [newRoleModules, setNewRoleModules] = useState<ModuleKey[]>(['home', 'factory', 'tasks']);
  const [newRolePerms, setNewRolePerms] = useState<Permission[]>(['home:view', 'factory:view', 'tasks:view']);

  const canManageUsers = user.permissions.includes('users:manage');

  const usersQ = useQuery({
    queryKey: ['admin-users'],
    queryFn: () => apiFetch<{ users: UserRow[] }>('/api/users'),
    enabled: canManageUsers,
  });

  const invitesQ = useQuery({
    queryKey: ['admin-invites'],
    queryFn: () => apiFetch<{ invites: InviteRow[] }>('/api/users/invites'),
    enabled: canManageUsers,
  });

  const rolesQ = useQuery({
    queryKey: ['admin-roles'],
    queryFn: () => apiFetch<{ roles: RoleRow[] }>('/api/roles'),
  });

  const auditQ = useQuery({
    queryKey: ['audit-logs', actionFilter, userFilter],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (actionFilter) qs.set('action', actionFilter);
      if (userFilter) qs.set('username', userFilter);
      return apiFetch<{ logs: AuditLogRow[]; chainStatus: { valid: boolean; totalRows: number; brokenAtSeq?: number } }>(
        `/api/audit?${qs.toString()}`,
      );
    },
    enabled: user.permissions.includes('audit:view'),
  });

  const createUserMut = useMutation({
    mutationFn: () =>
      apiFetch<{ user: UserRow }>('/api/users', {
        method: 'POST',
        body: JSON.stringify({
          username: dirUser.trim(),
          email: dirEmail.trim() || undefined,
          fullName: dirName.trim(),
          roleKey: dirRole,
          department: dirDept,
          password: dirPass,
          quickPin: dirPin.trim() || undefined,
        }),
      }),
    onSuccess: () => {
      setDirName('');
      setDirUser('');
      setDirEmail('');
      setDirPass('');
      setDirPin('');
      queryClient.invalidateQueries({ queryKey: ['admin-users'] });
      pushToast(tr('admin_user_created', lang), 'success');
    },
    onError: (err) => pushToast(err instanceof Error ? err.message : tr('auth_setup_failed', lang), 'error'),
  });

  const updateCredsMut = useMutation({
    mutationFn: () =>
      apiFetch(`/api/users/${editUser!.id}/credentials`, {
        method: 'PATCH',
        body: JSON.stringify({
          fullName: editFullName.trim(),
          username: editUsername.trim(),
          email: editEmail.trim() || undefined,
          newPassword: editPass || undefined,
          quickPin: editPin.trim() ? editPin.trim() : undefined,
        }),
      }),
    onSuccess: () => {
      setEditUser(null);
      setEditPass('');
      setEditPin('');
      queryClient.invalidateQueries({ queryKey: ['admin-users'] });
      pushToast(tr('admin_creds_updated', lang), 'success');
    },
    onError: (err) => pushToast(err instanceof Error ? err.message : tr('auth_setup_failed', lang), 'error'),
  });

  const inviteMut = useMutation({
    mutationFn: () =>
      apiFetch<{ token: string; expiresAt: string }>('/api/users/invite', {
        method: 'POST',
        body: JSON.stringify({
          username: invUser.trim(),
          email: invEmail.trim() || undefined,
          fullName: invName.trim(),
          roleKey: invRole,
          department: invDept,
        }),
      }),
    onSuccess: (res) => {
      setIssuedToken(res.token);
      setInvUser('');
      setInvEmail('');
      setInvName('');
      queryClient.invalidateQueries({ queryKey: ['admin-invites'] });
      pushToast(tr('admin_invite_generated', lang), 'success');
    },
    onError: (err) => pushToast(err instanceof Error ? err.message : tr('auth_invite_activate_err', lang), 'error'),
  });

  const toggleUserMut = useMutation({
    mutationFn: (payload: { id: number; active?: boolean; roleKey?: string; department?: (typeof DEPARTMENTS)[number] }) =>
      apiFetch(`/api/users/${payload.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          ...(payload.active !== undefined ? { active: payload.active } : {}),
          ...(payload.roleKey !== undefined ? { roleKey: payload.roleKey } : {}),
          ...(payload.department !== undefined ? { department: payload.department } : {}),
        }),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin-users'] });
      pushToast(tr('save', lang), 'success');
    },
    onError: (err) => pushToast(err instanceof Error ? err.message : tr('auth_signin_failed', lang), 'error'),
  });

  const createRoleMut = useMutation({
    mutationFn: () =>
      apiFetch('/api/roles', {
        method: 'POST',
        body: JSON.stringify({
          key: newRoleKey,
          nameUz: newRoleName,
          nameEn: newRoleName,
          nameRu: newRoleName,
          modules: newRoleModules,
          permissions: newRolePerms,
        }),
      }),
    onSuccess: () => {
      setNewRoleKey('');
      setNewRoleName('');
      queryClient.invalidateQueries({ queryKey: ['admin-roles'] });
      pushToast(tr('admin_role_created', lang), 'success');
    },
    onError: (err) => pushToast(err instanceof Error ? err.message : tr('auth_setup_failed', lang), 'error'),
  });

  const retentionQ = useQuery({
    queryKey: ['audit-retention'],
    queryFn: () => apiFetch<{ retention: { auditDays: number; eventLogDays: number; candidateDays: number } }>('/api/audit/retention'),
    enabled: user.permissions.includes('audit:view'),
  });

  const [retAuditDays, setRetAuditDays] = useState<number | null>(null);
  const [retEventDays, setRetEventDays] = useState<number | null>(null);
  const [retCandDays, setRetCandDays] = useState<number | null>(null);

  const saveRetentionMut = useMutation({
    mutationFn: () =>
      apiFetch('/api/audit/retention', {
        method: 'PUT',
        body: JSON.stringify({
          auditDays: retAuditDays ?? retentionQ.data?.retention.auditDays ?? 1825,
          eventLogDays: retEventDays ?? retentionQ.data?.retention.eventLogDays ?? 90,
          candidateDays: retCandDays ?? retentionQ.data?.retention.candidateDays ?? 365,
        }),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['audit-retention'] });
      pushToast(tr('save', lang), 'success');
    },
    onError: (err) => pushToast(err instanceof Error ? err.message : tr('auth_setup_failed', lang), 'error'),
  });

  if (usersQ.isLoading || rolesQ.isLoading) return <ModuleSkeleton />;

  const usersList = usersQ.data?.users ?? [];
  const invitesList = invitesQ.data?.invites ?? [];
  const rolesList = rolesQ.data?.roles ?? [];
  const retention = retentionQ.data?.retention ?? { auditDays: 1825, eventLogDays: 90, candidateDays: 365 };
  const dirStrength = evaluatePasswordStrength(dirPass);

  const roleLabel = (r: RoleRow) => (lang === 'uz' ? r.nameUz : lang === 'ru' ? r.nameRu : r.nameEn);
  const roleLabelByKey = (key: string) => {
    const found = rolesList.find((r) => r.key === key);
    if (found) return roleLabel(found);
    return tr(key === 'hr' ? 'hr_role' : key, lang);
  };

  const applyPreset = (p: (typeof STAFF_PRESETS)[number]) => {
    setDirName(p.fullName);
    setDirUser(p.username);
    setDirEmail(p.email);
    setDirRole(p.roleKey);
    setDirDept(p.department);
  };

  const openEditCreds = (u: UserRow) => {
    setEditUser(u);
    setEditFullName(u.fullName);
    setEditUsername(u.username);
    setEditEmail(u.email);
    setEditPass('');
    setEditPin('');
    setShowEditPass(false);
  };

  return (
    <div className="space-y-6">
      {/* Direct Employee Account Creation with Presets */}
      {canManageUsers && (
        <div className="rounded-xl border border-[#D6E4EE] bg-white p-5 dark:border-[#1C3D53] dark:bg-[#0E2535]">
          <h2 className="text-sm font-extrabold text-[#0B3C5D] dark:text-[#4FC3F7]">{tr('admin_direct_add', lang)}</h2>

          {/* Quick Role & Named Employee Presets */}
          <div className="mt-3">
            <div className="mb-1.5 text-[11px] font-bold text-[#5B7183] dark:text-[#92AAB9]">
              {tr('admin_presets_title', lang)}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {STAFF_PRESETS.map((p) => (
                <button
                  key={p.username}
                  type="button"
                  onClick={() => applyPreset(p)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#D6E4EE] bg-[#F3F8FB] px-2.5 py-1.5 text-[11px] font-bold text-[#0B3C5D] transition hover:border-[#4FC3F7] hover:bg-[#E1EEF6] dark:border-[#1C3D53] dark:bg-[#0A1D2B] dark:text-[#E8F1F7] dark:hover:border-[#4FC3F7]"
                >
                  <span>{p.fullName}</span>
                  <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-semibold text-[#5B7183] dark:bg-[#0E2535] dark:text-[#92AAB9]">
                    {p.badgeUz}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!dirStrength.valid) {
                pushToast(dirStrength.reasons.includes('breached') ? tr('pass_breached', lang) : tr('pass_min12', lang), 'error');
                return;
              }
              if (dirPin.trim()) {
                const pinCheck = validateQuickPin(dirPin);
                if (!pinCheck.ok) {
                  pushToast(pinCheck.error || tr('auth_setup_failed', lang), 'error');
                  return;
                }
              }
              createUserMut.mutate();
            }}
            className="mt-3 grid gap-2 sm:grid-cols-4 lg:grid-cols-7"
          >
            <input
              type="text"
              required
              value={dirName}
              onChange={(e) => setDirName(e.target.value)}
              placeholder={tr('full_name', lang)}
              className="h-9 rounded-lg border border-[#D6E4EE] bg-white px-2.5 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
            />
            <input
              type="text"
              required
              value={dirUser}
              onChange={(e) => setDirUser(e.target.value)}
              placeholder={tr('username', lang)}
              className="h-9 rounded-lg border border-[#D6E4EE] bg-white px-2.5 font-mono text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
            />
            <input
              type="email"
              value={dirEmail}
              onChange={(e) => setDirEmail(e.target.value)}
              placeholder={tr('email', lang)}
              className="h-9 rounded-lg border border-[#D6E4EE] bg-white px-2.5 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
            />
            <select
              value={dirRole}
              onChange={(e) => {
                const nextRole = e.target.value;
                setDirRole(nextRole);
                const defDept = DEFAULT_DEPT_BY_ROLE[nextRole];
                if (defDept) setDirDept(defDept);
              }}
              className="h-9 rounded-lg border border-[#D6E4EE] bg-white px-2 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
            >
              {rolesList.map((r) => (
                <option key={r.key} value={r.key}>
                  {roleLabel(r)}
                </option>
              ))}
            </select>
            <select
              value={dirDept}
              onChange={(e) => setDirDept(e.target.value as (typeof DEPARTMENTS)[number])}
              className="h-9 rounded-lg border border-[#D6E4EE] bg-white px-2 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
            >
              {DEPARTMENTS.map((d) => (
                <option key={d} value={d}>
                  {tr(`dept_${d}`, lang)}
                </option>
              ))}
            </select>
            <div className="relative">
              <input
                type={showDirPass ? 'text' : 'password'}
                required
                minLength={8}
                value={dirPass}
                onChange={(e) => setDirPass(e.target.value)}
                placeholder={tr('password', lang)}
                className="h-9 w-full rounded-lg border border-[#D6E4EE] bg-white pl-2.5 pr-8 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
              />
              <button
                type="button"
                onClick={() => setShowDirPass((v) => !v)}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#5B7183]"
              >
                <PeakIcon name={showDirPass ? 'eyeOff' : 'eye'} size={14} />
              </button>
            </div>
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              value={dirPin}
              onChange={(e) => setDirPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder={tr('quick_pin_placeholder', lang)}
              className="h-9 rounded-lg border border-[#D6E4EE] bg-white px-2.5 text-xs font-bold tracking-widest dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
            />
            <div className="flex items-center justify-between gap-3 sm:col-span-4 lg:col-span-7">
              <span className="text-[11px] text-[#5B7183] dark:text-[#92AAB9]">
                {tr('pass_min12', lang)} {dirPass ? `(${dirStrength.score}/4)` : ''}
              </span>
              <button
                type="submit"
                disabled={createUserMut.isPending}
                className="h-9 rounded-lg bg-[#0B3C5D] px-4 text-xs font-bold text-white disabled:opacity-50 dark:bg-[#4FC3F7] dark:text-[#06202F]"
              >
                {tr('admin_add_user_btn', lang)}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* 24h Invite Generator */}
      {canManageUsers && (
        <div className="rounded-xl border border-[#D6E4EE] bg-white p-5 dark:border-[#1C3D53] dark:bg-[#0E2535]">
          <h2 className="text-sm font-extrabold text-[#0B3C5D] dark:text-[#4FC3F7]">{tr('admin_invite_title', lang)}</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              inviteMut.mutate();
            }}
            className="mt-3 grid gap-2 sm:grid-cols-6"
          >
            <input
              type="text"
              required
              value={invName}
              onChange={(e) => setInvName(e.target.value)}
              placeholder={tr('full_name', lang)}
              className="h-9 rounded-lg border border-[#D6E4EE] bg-white px-2.5 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
            />
            <input
              type="text"
              required
              value={invUser}
              onChange={(e) => setInvUser(e.target.value)}
              placeholder={tr('username', lang)}
              className="h-9 rounded-lg border border-[#D6E4EE] bg-white px-2.5 font-mono text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
            />
            <input
              type="email"
              value={invEmail}
              onChange={(e) => setInvEmail(e.target.value)}
              placeholder={tr('email', lang)}
              className="h-9 rounded-lg border border-[#D6E4EE] bg-white px-2.5 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
            />
            <select
              value={invRole}
              onChange={(e) => {
                const nextRole = e.target.value;
                setInvRole(nextRole);
                const defDept = DEFAULT_DEPT_BY_ROLE[nextRole];
                if (defDept) setInvDept(defDept);
              }}
              className="h-9 rounded-lg border border-[#D6E4EE] bg-white px-2 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
            >
              {rolesList.map((r) => (
                <option key={r.key} value={r.key}>
                  {roleLabel(r)}
                </option>
              ))}
            </select>
            <select
              value={invDept}
              onChange={(e) => setInvDept(e.target.value as (typeof DEPARTMENTS)[number])}
              className="h-9 rounded-lg border border-[#D6E4EE] bg-white px-2 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
            >
              {DEPARTMENTS.map((d) => (
                <option key={d} value={d}>
                  {tr(`dept_${d}`, lang)}
                </option>
              ))}
            </select>
            <button type="submit" className="h-9 rounded-lg bg-[#0B3C5D] text-xs font-bold text-white dark:bg-[#4FC3F7] dark:text-[#06202F]">
              {tr('admin_gen_invite', lang)}
            </button>
          </form>

          {issuedToken && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#4FC3F7] bg-[#F3F8FB] px-3 py-2 text-xs dark:bg-[#0A1D2B]">
              <span className="font-mono font-bold break-all">
                {window.location.origin}/?invite={issuedToken}
              </span>
              <button
                type="button"
                onClick={() => {
                  const link = `${window.location.origin}/?invite=${issuedToken}`;
                  navigator.clipboard?.writeText(link).then(() => pushToast(`${tr('copied', lang)} ${link}`, 'info')).catch(() => {});
                }}
                className="inline-flex items-center gap-1 font-bold text-[#0B3C5D] dark:text-[#4FC3F7]"
              >
                <PeakIcon name="copy" size={14} />
                <span>{tr('admin_copy_link', lang)}</span>
              </button>
            </div>
          )}

          {invitesList.length > 0 && (
            <div className="mt-4">
              <div className="mb-2 text-xs font-bold text-[#5B7183] dark:text-[#92AAB9]">{tr('admin_pending_invites', lang)}</div>
              <div className="max-h-40 overflow-auto rounded-lg border border-[#EAF1F6] dark:border-[#1C3D53]">
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-[#F3F8FB] font-bold uppercase text-[#5B7183] dark:bg-[#0A1D2B] dark:text-[#92AAB9]">
                    <tr>
                      <th className="px-3 py-1.5">{tr('full_name', lang)}</th>
                      <th className="px-3 py-1.5">{tr('username', lang)}</th>
                      <th className="px-3 py-1.5">{tr('admin_role_col', lang)}</th>
                      <th className="px-3 py-1.5">{tr('admin_status_col', lang)}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EAF1F6] dark:divide-[#1C3D53]">
                    {invitesList.slice(0, 8).map((inv) => {
                      const expired = !inv.usedAt && new Date(inv.expiresAt).getTime() < Date.now();
                      return (
                        <tr key={inv.id}>
                          <td className="px-3 py-1.5 font-semibold">{inv.fullName}</td>
                          <td className="px-3 py-1.5 font-mono">{inv.username}</td>
                          <td className="px-3 py-1.5">{roleLabelByKey(inv.roleKey)}</td>
                          <td className="px-3 py-1.5 font-bold">
                            {inv.usedAt ? (
                              <span className="text-emerald-600 dark:text-emerald-400">{tr('admin_used', lang)}</span>
                            ) : expired ? (
                              <span className="text-red-600 dark:text-red-400">{tr('admin_expired', lang)}</span>
                            ) : (
                              <span className="text-amber-600 dark:text-amber-400">{tr('active_label', lang)}</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Users Table */}
      <div className="overflow-x-auto rounded-xl border border-[#D6E4EE] bg-white dark:border-[#1C3D53] dark:bg-[#0E2535]">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[#D6E4EE] bg-[#F3F8FB] text-[11px] font-bold uppercase text-[#5B7183] dark:border-[#1C3D53] dark:bg-[#0A1D2B] dark:text-[#92AAB9]">
            <tr>
              <th className="px-4 py-2.5">{tr('full_name', lang)}</th>
              <th className="px-4 py-2.5">{tr('username', lang)}</th>
              <th className="px-4 py-2.5">{tr('admin_role_col', lang)}</th>
              <th className="px-4 py-2.5">{tr('admin_dept_col', lang)}</th>
              <th className="px-4 py-2.5">{tr('admin_2fa_col', lang)}</th>
              <th className="px-4 py-2.5">{tr('admin_status_col', lang)}</th>
              <th className="px-4 py-2.5 text-right">{tr('edit', lang)}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#EAF1F6] dark:divide-[#1C3D53]">
            {usersList.map((u) => (
              <tr key={u.id}>
                <td className="px-4 py-2.5 font-bold">
                  <div>{u.fullName}</div>
                  <div className="text-[11px] font-normal text-[#5B7183] dark:text-[#92AAB9]">{u.email}</div>
                </td>
                <td className="px-4 py-2.5 font-mono font-semibold text-[#0B3C5D] dark:text-[#4FC3F7]">{u.username}</td>
                <td className="px-4 py-2.5">
                  <select
                    value={u.roleKey}
                    disabled={u.id === user.id}
                    onChange={(e) => {
                      const nextRole = e.target.value;
                      const defDept = DEFAULT_DEPT_BY_ROLE[nextRole];
                      toggleUserMut.mutate({ id: u.id, roleKey: nextRole, ...(defDept ? { department: defDept } : {}) });
                    }}
                    className="h-8 rounded border border-[#D6E4EE] bg-white px-2 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
                  >
                    {rolesList.map((r) => (
                      <option key={r.key} value={r.key}>
                        {roleLabel(r)}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="px-4 py-2.5">
                  <select
                    value={u.department}
                    disabled={u.id === user.id}
                    onChange={(e) => toggleUserMut.mutate({ id: u.id, department: e.target.value as (typeof DEPARTMENTS)[number] })}
                    className="h-8 rounded border border-[#D6E4EE] bg-white px-2 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
                  >
                    {DEPARTMENTS.map((d) => (
                      <option key={d} value={d}>
                        {tr(`dept_${d}`, lang)}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="px-4 py-2.5 font-semibold">
                  {u.totpEnabled
                    ? 'TOTP + Kod'
                    : u.quickCodeEnabled
                      ? tr('admin_code_pin', lang)
                      : tr('admin_passkey_pw', lang)}
                </td>
                <td className="px-4 py-2.5">
                  <button
                    type="button"
                    disabled={u.id === user.id}
                    onClick={() => toggleUserMut.mutate({ id: u.id, active: !u.active })}
                    className={`font-bold ${u.active ? 'text-emerald-600' : 'text-red-600'}`}
                  >
                    {u.active ? tr('active_label', lang) : tr('disabled_label', lang)}
                  </button>
                </td>
                <td className="px-4 py-2.5 text-right">
                  <button
                    type="button"
                    onClick={() => openEditCreds(u)}
                    className="rounded-lg border border-[#D6E4EE] bg-[#F3F8FB] px-2.5 py-1 text-[11px] font-bold text-[#0B3C5D] hover:border-[#4FC3F7] dark:border-[#1C3D53] dark:bg-[#0A1D2B] dark:text-[#4FC3F7]"
                  >
                    {tr('admin_edit_creds', lang)}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Edit Credentials Modal */}
      {editUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-xl border border-[#D6E4EE] bg-white p-6 shadow-xl dark:border-[#1C3D53] dark:bg-[#0E2535]">
            <div className="flex items-center justify-between border-b border-[#D6E4EE] pb-3 dark:border-[#1C3D53]">
              <h3 className="text-base font-extrabold text-[#0B3C5D] dark:text-[#4FC3F7]">
                {tr('admin_edit_creds', lang)} — {editUser.fullName}
              </h3>
              <button type="button" onClick={() => setEditUser(null)} className="rounded p-1 text-[#5B7183]">
                <PeakIcon name="x" size={18} />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (editPass) {
                  const s = evaluatePasswordStrength(editPass);
                  if (!s.valid) {
                    pushToast(s.reasons.includes('breached') ? tr('pass_breached', lang) : tr('pass_min12', lang), 'error');
                    return;
                  }
                }
                if (editPin.trim()) {
                  const p = validateQuickPin(editPin);
                  if (!p.ok) {
                    pushToast(p.error || tr('auth_setup_failed', lang), 'error');
                    return;
                  }
                }
                updateCredsMut.mutate();
              }}
              className="mt-4 space-y-3 text-xs"
            >
              <label className="block font-semibold text-[#5B7183] dark:text-[#92AAB9]">
                {tr('full_name', lang)}
                <input
                  type="text"
                  required
                  value={editFullName}
                  onChange={(e) => setEditFullName(e.target.value)}
                  className="mt-1 h-10 w-full rounded-lg border border-[#D6E4EE] bg-white px-3 text-sm text-[#0E2433] dark:border-[#1C3D53] dark:bg-[#0A1D2B] dark:text-[#E8F1F7]"
                />
              </label>
              <label className="block font-semibold text-[#5B7183] dark:text-[#92AAB9]">
                {tr('username', lang)}
                <input
                  type="text"
                  required
                  value={editUsername}
                  onChange={(e) => setEditUsername(e.target.value)}
                  className="mt-1 h-10 w-full rounded-lg border border-[#D6E4EE] bg-white px-3 font-mono text-sm text-[#0E2433] dark:border-[#1C3D53] dark:bg-[#0A1D2B] dark:text-[#E8F1F7]"
                />
              </label>
              <label className="block font-semibold text-[#5B7183] dark:text-[#92AAB9]">
                {tr('email', lang)}
                <input
                  type="email"
                  value={editEmail}
                  onChange={(e) => setEditEmail(e.target.value)}
                  className="mt-1 h-10 w-full rounded-lg border border-[#D6E4EE] bg-white px-3 text-sm text-[#0E2433] dark:border-[#1C3D53] dark:bg-[#0A1D2B] dark:text-[#E8F1F7]"
                />
              </label>
              <label className="block font-semibold text-[#5B7183] dark:text-[#92AAB9]">
                {tr('admin_new_code_opt', lang)}
                <div className="relative mt-1">
                  <input
                    type={showEditPass ? 'text' : 'password'}
                    minLength={8}
                    value={editPass}
                    onChange={(e) => setEditPass(e.target.value)}
                    placeholder={tr('new_password_hint', lang)}
                    className="h-10 w-full rounded-lg border border-[#D6E4EE] bg-white pl-3 pr-9 text-sm text-[#0E2433] dark:border-[#1C3D53] dark:bg-[#0A1D2B] dark:text-[#E8F1F7]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowEditPass((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#5B7183]"
                  >
                    <PeakIcon name={showEditPass ? 'eyeOff' : 'eye'} size={16} />
                  </button>
                </div>
              </label>
              <label className="block font-semibold text-[#5B7183] dark:text-[#92AAB9]">
                {tr('quick_pin_label', lang)}
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={editPin}
                  onChange={(e) => setEditPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder={tr('quick_pin_placeholder', lang)}
                  className="mt-1 h-10 w-full rounded-lg border border-[#D6E4EE] bg-white px-3 text-sm font-bold tracking-widest text-[#0E2433] dark:border-[#1C3D53] dark:bg-[#0A1D2B] dark:text-[#E8F1F7]"
                />
              </label>
              <div className="flex gap-2 pt-2">
                <button
                  type="submit"
                  disabled={updateCredsMut.isPending}
                  className="h-10 flex-1 rounded-lg bg-[#0B3C5D] text-sm font-bold text-white dark:bg-[#4FC3F7] dark:text-[#06202F]"
                >
                  {tr('save', lang)}
                </button>
                <button
                  type="button"
                  onClick={() => setEditUser(null)}
                  className="h-10 rounded-lg border border-[#D6E4EE] px-4 text-sm font-semibold text-[#5B7183] dark:border-[#1C3D53]"
                >
                  {tr('cancel', lang)}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Custom Role Creator */}
      <div className="rounded-xl border border-[#D6E4EE] bg-white p-5 dark:border-[#1C3D53] dark:bg-[#0E2535]">
        <h3 className="text-sm font-extrabold text-[#0B3C5D] dark:text-[#4FC3F7]">{tr('admin_custom_roles', lang)}</h3>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createRoleMut.mutate();
          }}
          className="mt-3 space-y-3 text-xs"
        >
          <div className="grid gap-2 sm:grid-cols-3">
            <input
              type="text"
              required
              pattern="^[a-z0-9_]+$"
              value={newRoleKey}
              onChange={(e) => setNewRoleKey(e.target.value)}
              placeholder={tr('admin_role_key_ph', lang)}
              className="h-9 rounded-lg border border-[#D6E4EE] bg-white px-3 dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
            />
            <input
              type="text"
              required
              value={newRoleName}
              onChange={(e) => setNewRoleName(e.target.value)}
              placeholder={tr('admin_role_name_ph', lang)}
              className="h-9 rounded-lg border border-[#D6E4EE] bg-white px-3 dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
            />
            <button type="submit" className="h-9 rounded-lg bg-[#0B3C5D] font-bold text-white dark:bg-[#4FC3F7] dark:text-[#06202F]">
              {tr('admin_create_role', lang)}
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {ALL_MODULES.map((m) => (
              <label key={m} className="inline-flex items-center gap-1 rounded border border-[#D6E4EE] px-2 py-1 dark:border-[#1C3D53]">
                <input
                  type="checkbox"
                  checked={newRoleModules.includes(m)}
                  onChange={(e) =>
                    setNewRoleModules((prev) => (e.target.checked ? [...prev, m] : prev.filter((x) => x !== m)))
                  }
                />
                <span>{tr(m, lang)}</span>
              </label>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            {ALL_PERMISSIONS.map((p) => (
              <label key={p} className="inline-flex items-center gap-1 rounded border border-[#EAF1F6] px-2 py-0.5 text-[11px] dark:border-[#1C3D53]">
                <input
                  type="checkbox"
                  checked={newRolePerms.includes(p)}
                  onChange={(e) =>
                    setNewRolePerms((prev) => (e.target.checked ? [...prev, p] : prev.filter((x) => x !== p)))
                  }
                />
                <span>{p}</span>
              </label>
            ))}
          </div>
        </form>
      </div>

      {/* Hash-Chained Append-Only Audit Log */}
      <div className="rounded-xl border border-[#D6E4EE] bg-white dark:border-[#1C3D53] dark:bg-[#0E2535]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#D6E4EE] px-4 py-3 dark:border-[#1C3D53]">
          <div className="flex items-center gap-3">
            <h3 className="text-sm font-extrabold text-[#0B3C5D] dark:text-[#4FC3F7]">{tr('admin_audit_title', lang)}</h3>
            {auditQ.data?.chainStatus && (
              <span
                className={`text-xs font-bold ${
                  auditQ.data.chainStatus.valid ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600'
                }`}
              >
                {auditQ.data.chainStatus.valid
                  ? `${tr('admin_chain_ok', lang)} (${auditQ.data.chainStatus.totalRows} ${tr('rows_word', lang)})`
                  : `${tr('admin_chain_broken', lang)}${auditQ.data.chainStatus.brokenAtSeq}`}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              value={actionFilter}
              onChange={(e) => setActionFilter(e.target.value)}
              placeholder={tr('admin_action_filter', lang)}
              className="h-8 rounded border border-[#D6E4EE] bg-white px-2.5 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
            />
            <input
              type="search"
              value={userFilter}
              onChange={(e) => setUserFilter(e.target.value)}
              placeholder={tr('username', lang)}
              className="h-8 rounded border border-[#D6E4EE] bg-white px-2.5 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
            />
            <button
              type="button"
              onClick={() => downloadWithAuth('/api/audit/export', {}, 'peak-audit-log.csv').catch((e) => pushToast(e.message, 'error'))}
              className="inline-flex h-8 items-center gap-1 rounded border border-[#D6E4EE] px-3 text-xs font-bold dark:border-[#1C3D53]"
            >
              <PeakIcon name="download" size={13} />
              <span>CSV</span>
            </button>
          </div>
        </div>
        <div className="max-h-96 overflow-auto">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-[#F3F8FB] text-[11px] font-bold uppercase text-[#5B7183] dark:bg-[#0A1D2B] dark:text-[#92AAB9]">
              <tr>
                <th className="px-3 py-2">#</th>
                <th className="px-3 py-2">{tr('admin_time_col', lang)}</th>
                <th className="px-3 py-2">{tr('admin_user_col', lang)}</th>
                <th className="px-3 py-2">{tr('admin_action_col', lang)}</th>
                <th className="px-3 py-2">{tr('admin_target_col', lang)}</th>
                <th className="px-3 py-2">IP</th>
                <th className="px-3 py-2">SHA-256</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EAF1F6] dark:divide-[#1C3D53]">
              {(auditQ.data?.logs ?? []).map((l) => (
                <tr key={l.id}>
                  <td className="px-3 py-2 font-mono">{l.seq}</td>
                  <td className="px-3 py-2 tabular-nums">{formatTashkentTime(l.createdAt)}</td>
                  <td className="px-3 py-2 font-semibold">{l.username} ({roleLabelByKey(l.userRole)})</td>
                  <td className="px-3 py-2 font-bold text-[#0B3C5D] dark:text-[#4FC3F7]">{l.action}</td>
                  <td className="px-3 py-2">{l.entityType}:{l.entityId}</td>
                  <td className="px-3 py-2 font-mono text-[11px]">{l.ip}</td>
                  <td className="px-3 py-2 font-mono text-[10px] text-[#5B7183] dark:text-[#92AAB9]">{l.entryHash.slice(0, 14)}…</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Data Retention Settings */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          saveRetentionMut.mutate();
        }}
        className="rounded-xl border border-[#D6E4EE] bg-white p-5 dark:border-[#1C3D53] dark:bg-[#0E2535]"
      >
        <h3 className="text-sm font-extrabold text-[#0B3C5D] dark:text-[#4FC3F7]">{tr('admin_retention_title', lang)}</h3>
        <div className="mt-3 grid gap-3 text-xs sm:grid-cols-4">
          <label className="font-semibold">
            {tr('admin_ret_audit', lang)}
            <input
              type="number"
              min={365}
              max={3650}
              value={retAuditDays ?? retention.auditDays}
              onChange={(e) => setRetAuditDays(Number(e.target.value))}
              className="mt-1 h-9 w-full rounded-lg border border-[#D6E4EE] bg-white px-3 dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
            />
          </label>
          <label className="font-semibold">
            {tr('admin_ret_events', lang)}
            <input
              type="number"
              min={7}
              max={365}
              value={retEventDays ?? retention.eventLogDays}
              onChange={(e) => setRetEventDays(Number(e.target.value))}
              className="mt-1 h-9 w-full rounded-lg border border-[#D6E4EE] bg-white px-3 dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
            />
          </label>
          <label className="font-semibold">
            {tr('admin_ret_candidates', lang)}
            <input
              type="number"
              min={30}
              max={1825}
              value={retCandDays ?? retention.candidateDays}
              onChange={(e) => setRetCandDays(Number(e.target.value))}
              className="mt-1 h-9 w-full rounded-lg border border-[#D6E4EE] bg-white px-3 dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
            />
          </label>
          <div className="flex items-end">
            <button type="submit" className="h-9 w-full rounded-lg bg-[#0B3C5D] font-bold text-white dark:bg-[#4FC3F7] dark:text-[#06202F]">
              {tr('save', lang)}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
