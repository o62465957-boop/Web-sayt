import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, apiFetch, type UserProfile } from '../../lib/api.ts';
import { formatNumber } from '../../shared/domain.ts';
import { tr } from '../../shared/i18n.ts';
import { hasPermission } from '../../shared/permissions.ts';
import { useUiStore } from '../../store/uiStore.ts';
import { KpiCard, ModuleSkeleton, ViewOnlyNotice } from './ModuleShared.tsx';

interface HrPosition {
  id: number;
  posKey: string;
  titleUz: string;
  titleEn: string;
  titleRu: string;
  headcount: number;
  filled: number;
  salaryMln: number | null;
  version: number;
}

interface HrCandidate {
  id: number;
  fullName: string;
  contact: string;
  posKey: string;
  interviewAt: string;
  status: number;
  notes: string;
  version: number;
}

export function HrModule({ user }: { user: UserProfile }) {
  const { lang, pushToast } = useUiStore();
  const queryClient = useQueryClient();
  const canEdit = hasPermission(user.permissions, 'hr:edit');

  const hrQ = useQuery({
    queryKey: ['hr'],
    queryFn: () => apiFetch<{ positions: HrPosition[]; candidates: HrCandidate[]; salariesVisible: boolean }>('/api/hr'),
  });

  // Add Position state
  const [newPosUz, setNewPosUz] = useState('');
  const [newPosEn, setNewPosEn] = useState('');
  const [newPosHead, setNewPosHead] = useState('1');
  const [newPosSal, setNewPosSal] = useState('5');

  // Assign / Hire Employee state
  const [empName, setEmpName] = useState('');
  const [empContact, setEmpContact] = useState('');
  const [empPosKey, setEmpPosKey] = useState('');
  const [empNotes, setEmpNotes] = useState('');

  // Add Candidate state
  const [fullName, setFullName] = useState('');
  const [contact, setContact] = useState('');
  const [posKey, setPosKey] = useState('');
  const [interviewAt, setInterviewAt] = useState('');
  const [notes, setNotes] = useState('');

  const addPosMut = useMutation({
    mutationFn: () =>
      apiFetch('/api/hr/positions', {
        method: 'POST',
        body: JSON.stringify({
          titleUz: newPosUz,
          titleEn: newPosEn || newPosUz,
          titleRu: newPosEn || newPosUz,
          headcount: Math.max(1, Number(newPosHead) || 1),
          salaryMln: Math.max(0, Number(newPosSal) || 0),
        }),
      }),
    onSuccess: () => {
      setNewPosUz('');
      setNewPosEn('');
      setNewPosHead('1');
      setNewPosSal('5');
      queryClient.invalidateQueries({ queryKey: ['hr'] });
      queryClient.invalidateQueries({ queryKey: ['books'] });
      pushToast(tr('add', lang), 'success');
    },
    onError: (err) => pushToast(err instanceof Error ? err.message : tr('auth_setup_failed', lang), 'error'),
  });

  const updatePosMut = useMutation({
    mutationFn: (payload: { id: number; headcount?: number; filled?: number; salaryMln?: number; version: number }) =>
      apiFetch(`/api/hr/positions/${payload.id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['hr'] });
      queryClient.invalidateQueries({ queryKey: ['books'] });
      pushToast(tr('save', lang), 'success');
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status === 409) {
        pushToast(tr('conflict_msg', lang), 'error');
        queryClient.invalidateQueries({ queryKey: ['hr'] });
      } else {
        pushToast(err instanceof Error ? err.message : tr('auth_setup_failed', lang), 'error');
      }
    },
  });

  const addEmpMut = useMutation({
    mutationFn: (effectivePosKey: string) =>
      apiFetch('/api/hr/employees', {
        method: 'POST',
        body: JSON.stringify({
          fullName: empName,
          contact: empContact,
          posKey: effectivePosKey,
          notes: empNotes,
        }),
      }),
    onSuccess: () => {
      setEmpName('');
      setEmpContact('');
      setEmpNotes('');
      queryClient.invalidateQueries({ queryKey: ['hr'] });
      queryClient.invalidateQueries({ queryKey: ['books'] });
      pushToast(tr('hr_hired_toast', lang), 'success');
    },
    onError: (err) => pushToast(err instanceof Error ? err.message : tr('auth_setup_failed', lang), 'error'),
  });

  const addCandMut = useMutation({
    mutationFn: (effectivePosKey: string) =>
      apiFetch('/api/hr/candidates', {
        method: 'POST',
        body: JSON.stringify({ fullName, contact, posKey: effectivePosKey, interviewAt, notes }),
      }),
    onSuccess: () => {
      setFullName('');
      setContact('');
      setInterviewAt('');
      setNotes('');
      queryClient.invalidateQueries({ queryKey: ['hr'] });
      pushToast(tr('add', lang), 'success');
    },
    onError: (err) => pushToast(err instanceof Error ? err.message : tr('auth_setup_failed', lang), 'error'),
  });

  const updateCandMut = useMutation({
    mutationFn: (payload: { id: number; status: number; version: number }) =>
      apiFetch(`/api/hr/candidates/${payload.id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['hr'] });
      pushToast(tr('save', lang), 'success');
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status === 409) {
        pushToast(tr('conflict_msg', lang), 'error');
        queryClient.invalidateQueries({ queryKey: ['hr'] });
      } else {
        pushToast(err instanceof Error ? err.message : tr('auth_setup_failed', lang), 'error');
      }
    },
  });

  if (hrQ.isLoading || !hrQ.data) return <ModuleSkeleton />;

  const { positions, candidates, salariesVisible } = hrQ.data;
  const effectiveCandPos = posKey || positions[0]?.posKey || '';
  const effectiveEmpPos = empPosKey || positions[0]?.posKey || '';

  const totalHead = positions.reduce((s, p) => s + p.headcount, 0);
  const totalFilled = positions.reduce((s, p) => s + p.filled, 0);
  const totalMonthly = salariesVisible
    ? positions.reduce((s, p) => s + p.headcount * (p.salaryMln ?? 0), 0)
    : null;

  const getPosTitle = (p: HrPosition) => (lang === 'uz' ? p.titleUz : lang === 'ru' ? p.titleRu : p.titleEn);
  const resolvePosName = (key: string) => {
    const found = positions.find((p) => p.posKey === key);
    return found ? getPosTitle(found) : key;
  };

  return (
    <div className="space-y-6">
      {!canEdit && <ViewOnlyNotice lang={lang} />}

      <div className="grid gap-4 sm:grid-cols-3">
        <KpiCard
          label={tr('hr_staffing', lang)}
          value={`${totalFilled} / ${totalHead}`}
          meta={`${Math.max(0, totalHead - totalFilled)} ${tr('hr_open_slots', lang)}`}
          highlightKey="hr"
        />
        <KpiCard
          label={tr('monthly_payroll', lang)}
          value={totalMonthly != null ? formatNumber(totalMonthly, 2) : tr('hr_restricted', lang)}
        />
        <KpiCard label={tr('hr_pipeline', lang)} value={String(candidates.length)} />
      </div>

      {/* Add New Position */}
      {canEdit && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            addPosMut.mutate();
          }}
          className="rounded-xl border border-[#D6E4EE] bg-white p-5 dark:border-[#1C3D53] dark:bg-[#0E2535]"
        >
          <h3 className="text-sm font-extrabold text-[#0B3C5D] dark:text-[#4FC3F7]">{tr('hr_add_position', lang)}</h3>
          <div className="mt-3 grid gap-3 sm:grid-cols-5">
            <input
              type="text"
              required
              value={newPosUz}
              onChange={(e) => setNewPosUz(e.target.value)}
              placeholder={tr('hr_pos_uz', lang)}
              className="h-10 rounded-lg border border-[#D6E4EE] bg-white px-3 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
            />
            <input
              type="text"
              value={newPosEn}
              onChange={(e) => setNewPosEn(e.target.value)}
              placeholder={tr('hr_pos_en', lang)}
              className="h-10 rounded-lg border border-[#D6E4EE] bg-white px-3 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
            />
            <input
              type="number"
              min={1}
              max={500}
              value={newPosHead}
              onChange={(e) => setNewPosHead(e.target.value)}
              placeholder={tr('hr_headcount', lang)}
              className="h-10 rounded-lg border border-[#D6E4EE] bg-white px-3 text-xs tabular-nums dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
            />
            <input
              type="number"
              min={0}
              step="0.5"
              value={newPosSal}
              onChange={(e) => setNewPosSal(e.target.value)}
              placeholder={tr('mln_uzs', lang)}
              className="h-10 rounded-lg border border-[#D6E4EE] bg-white px-3 text-xs tabular-nums dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
            />
            <button type="submit" className="h-10 rounded-lg bg-[#0B3C5D] text-xs font-bold text-white dark:bg-[#4FC3F7] dark:text-[#06202F]">
              {tr('add', lang)}
            </button>
          </div>
        </form>
      )}

      {/* Positions Table */}
      <div className="overflow-x-auto rounded-xl border border-[#D6E4EE] bg-white dark:border-[#1C3D53] dark:bg-[#0E2535]">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[#D6E4EE] bg-[#F3F8FB] text-[11px] font-bold uppercase text-[#5B7183] dark:border-[#1C3D53] dark:bg-[#0A1D2B] dark:text-[#92AAB9]">
            <tr>
              <th className="px-4 py-2.5">{tr('hr_role_pos', lang)}</th>
              <th className="px-4 py-2.5 text-right">{tr('hr_headcount', lang)}</th>
              <th className="px-4 py-2.5 text-right">{tr('hr_filled', lang)}</th>
              <th className="px-4 py-2.5 text-right">{tr('hr_salary_col', lang)}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#EAF1F6] dark:divide-[#1C3D53]">
            {positions.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-4 py-6 text-center text-[#5B7183] dark:text-[#92AAB9]">
                  {tr('no_data', lang)}
                </td>
              </tr>
            ) : (
              positions.map((p) => (
                <tr key={p.id}>
                  <td className="px-4 py-2.5 font-bold">{getPosTitle(p)}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">
                    {canEdit ? (
                      <input
                        key={`h-${p.id}-${p.headcount}-${p.version}`}
                        type="number"
                        min={1}
                        max={500}
                        defaultValue={p.headcount}
                        onBlur={(e) => {
                          const val = Math.max(1, Number(e.target.value));
                          if (val !== p.headcount) updatePosMut.mutate({ id: p.id, headcount: val, version: p.version });
                        }}
                        className="h-8 w-20 rounded border border-[#D6E4EE] bg-white px-2 text-right font-bold tabular-nums dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
                      />
                    ) : (
                      p.headcount
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    {canEdit ? (
                      <input
                        key={`f-${p.id}-${p.filled}-${p.version}`}
                        type="number"
                        min={0}
                        max={500}
                        defaultValue={p.filled}
                        onBlur={(e) => {
                          const val = Math.max(0, Number(e.target.value));
                          if (val !== p.filled) updatePosMut.mutate({ id: p.id, filled: val, version: p.version });
                        }}
                        className="h-8 w-20 rounded border border-[#D6E4EE] bg-white px-2 text-right font-bold tabular-nums dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
                      />
                    ) : (
                      <span className="font-bold tabular-nums">{p.filled}</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums">
                    {salariesVisible ? (
                      canEdit ? (
                        <input
                          key={`s-${p.id}-${p.salaryMln}-${p.version}`}
                          type="number"
                          step="0.5"
                          min={0}
                          defaultValue={p.salaryMln ?? 0}
                          onBlur={(e) => {
                            const val = Number(e.target.value);
                            if (val !== p.salaryMln) updatePosMut.mutate({ id: p.id, salaryMln: val, version: p.version });
                          }}
                          className="h-8 w-24 rounded border border-[#D6E4EE] bg-white px-2 text-right font-bold tabular-nums dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
                        />
                      ) : (
                        formatNumber(p.salaryMln ?? 0, 2)
                      )
                    ) : (
                      '•••'
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Assign / Hire Employee Directly to ANY Position */}
      {canEdit && positions.length > 0 && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (effectiveEmpPos) addEmpMut.mutate(effectiveEmpPos);
          }}
          className="rounded-xl border border-[#D6E4EE] bg-white p-5 dark:border-[#1C3D53] dark:bg-[#0E2535]"
        >
          <h3 className="text-sm font-extrabold text-[#0B3C5D] dark:text-[#4FC3F7]">{tr('hr_add_employee', lang)}</h3>
          <div className="mt-3 grid gap-3 sm:grid-cols-5">
            <input
              type="text"
              required
              value={empName}
              onChange={(e) => setEmpName(e.target.value)}
              placeholder={tr('full_name', lang)}
              className="h-10 rounded-lg border border-[#D6E4EE] bg-white px-3 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
            />
            <input
              type="text"
              value={empContact}
              onChange={(e) => setEmpContact(e.target.value)}
              placeholder="+998 90 ..."
              className="h-10 rounded-lg border border-[#D6E4EE] bg-white px-3 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
            />
            <select
              value={effectiveEmpPos}
              onChange={(e) => setEmpPosKey(e.target.value)}
              className="h-10 rounded-lg border border-[#D6E4EE] bg-white px-2.5 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
            >
              {positions.map((p) => (
                <option key={p.posKey} value={p.posKey}>
                  {getPosTitle(p)} ({p.filled}/{p.headcount})
                </option>
              ))}
            </select>
            <input
              type="text"
              value={empNotes}
              onChange={(e) => setEmpNotes(e.target.value)}
              placeholder={tr('hr_notes_ph', lang)}
              className="h-10 rounded-lg border border-[#D6E4EE] bg-white px-3 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
            />
            <button type="submit" className="h-10 rounded-lg bg-[#0B3C5D] text-xs font-bold text-white dark:bg-[#4FC3F7] dark:text-[#06202F]">
              {tr('hr_cand_4', lang)}
            </button>
          </div>
        </form>
      )}

      {/* Add Candidate */}
      {canEdit && positions.length > 0 && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (effectiveCandPos) addCandMut.mutate(effectiveCandPos);
          }}
          className="rounded-xl border border-[#D6E4EE] bg-white p-5 dark:border-[#1C3D53] dark:bg-[#0E2535]"
        >
          <h3 className="text-sm font-extrabold text-[#0B3C5D] dark:text-[#4FC3F7]">{tr('hr_add_candidate', lang)}</h3>
          <div className="mt-3 grid gap-3 sm:grid-cols-5">
            <input
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder={tr('full_name', lang)}
              className="h-10 rounded-lg border border-[#D6E4EE] bg-white px-3 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
            />
            <input
              type="text"
              value={contact}
              onChange={(e) => setContact(e.target.value)}
              placeholder="+998 90 ..."
              className="h-10 rounded-lg border border-[#D6E4EE] bg-white px-3 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
            />
            <select
              value={effectiveCandPos}
              onChange={(e) => setPosKey(e.target.value)}
              className="h-10 rounded-lg border border-[#D6E4EE] bg-white px-2.5 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
            >
              {positions.map((p) => (
                <option key={p.posKey} value={p.posKey}>
                  {getPosTitle(p)}
                </option>
              ))}
            </select>
            <input
              type="date"
              value={interviewAt}
              onChange={(e) => setInterviewAt(e.target.value)}
              className="h-10 rounded-lg border border-[#D6E4EE] bg-white px-3 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
            />
            <button type="submit" className="h-10 rounded-lg bg-[#0B3C5D] text-xs font-bold text-white dark:bg-[#4FC3F7] dark:text-[#06202F]">
              {tr('add', lang)}
            </button>
          </div>
        </form>
      )}

      {/* Candidates Table */}
      <div className="overflow-x-auto rounded-xl border border-[#D6E4EE] bg-white dark:border-[#1C3D53] dark:bg-[#0E2535]">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[#D6E4EE] bg-[#F3F8FB] text-[11px] font-bold uppercase text-[#5B7183] dark:border-[#1C3D53] dark:bg-[#0A1D2B] dark:text-[#92AAB9]">
            <tr>
              <th className="px-4 py-2.5">{tr('full_name', lang)}</th>
              <th className="px-4 py-2.5">{tr('hr_contact', lang)}</th>
              <th className="px-4 py-2.5">{tr('hr_role_pos', lang)}</th>
              <th className="px-4 py-2.5">{tr('hr_interview', lang)}</th>
              <th className="px-4 py-2.5">{tr('hr_stage', lang)}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#EAF1F6] dark:divide-[#1C3D53]">
            {candidates.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-[#5B7183] dark:text-[#92AAB9]">
                  {tr('no_data', lang)}
                </td>
              </tr>
            ) : (
              candidates.map((c) => (
                <tr key={c.id}>
                  <td className="px-4 py-2.5 font-bold">{c.fullName}</td>
                  <td className="px-4 py-2.5">{c.contact || '—'}</td>
                  <td className="px-4 py-2.5">{resolvePosName(c.posKey)}</td>
                  <td className="px-4 py-2.5">{c.interviewAt || '—'}</td>
                  <td className="px-4 py-2.5">
                    {canEdit ? (
                      <select
                        value={c.status}
                        onChange={(e) => updateCandMut.mutate({ id: c.id, status: Number(e.target.value), version: c.version })}
                        className="h-8 rounded border border-[#D6E4EE] bg-white px-2 text-xs font-semibold dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
                      >
                        {[0, 1, 2, 3, 4].map((idx) => (
                          <option key={idx} value={idx}>
                            {tr(`hr_cand_${idx}`, lang)}
                          </option>
                        ))}
                      </select>
                    ) : (
                      tr(`hr_cand_${c.status}`, lang)
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
