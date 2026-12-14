import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, apiFetch, type UserProfile } from '../../lib/api.ts';
import { PRODUCTS, QUALITY_SPECS, formatNumber, formatRelativeTime } from '../../shared/domain.ts';
import { tr } from '../../shared/i18n.ts';
import { hasPermission } from '../../shared/permissions.ts';
import { useUiStore } from '../../store/uiStore.ts';
import { PeakIcon } from '../Icons.tsx';
import { KpiCard, ModuleSkeleton, ViewOnlyNotice } from './ModuleShared.tsx';

interface BatchRow {
  id: number;
  batchCode: string;
  orderNo: string;
  productCode: string;
  productName: string;
  line: string;
  qty: number;
  rejects: number;
  rawLots: Record<string, string>;
  checks: number[];
  measurements: (number | null)[];
  released: boolean;
  releasedBy: string | null;
  releasedAt: string | null;
  updatedByName: string;
  updatedAt: string;
  version: number;
}

export function QualityModule({ user }: { user: UserProfile }) {
  const { lang, pushToast } = useUiStore();
  const queryClient = useQueryClient();
  const canInspect = hasPermission(user.permissions, 'quality:inspect');
  const canRelease = hasPermission(user.permissions, 'quality:release');
  const [measureInputs, setMeasureInputs] = useState<Record<string, string>>({});

  const qcQ = useQuery({
    queryKey: ['quality'],
    queryFn: () => apiFetch<{ batches: BatchRow[] }>('/api/quality/batches'),
  });

  const inspectMut = useMutation({
    mutationFn: (payload: { id: number; checkIndex?: number; measurement?: number | null; status?: number; rejects?: number; version: number }) =>
      apiFetch<{ batch: BatchRow }>(`/api/quality/batches/${payload.id}/inspect`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['quality'] });
      queryClient.invalidateQueries({ queryKey: ['factory'] });
      pushToast(tr('save', lang), 'success');
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status === 409) {
        pushToast(tr('conflict_msg', lang), 'error');
        queryClient.invalidateQueries({ queryKey: ['quality'] });
      } else {
        pushToast(err instanceof Error ? err.message : tr('auth_setup_failed', lang), 'error');
      }
    },
  });

  const releaseMut = useMutation({
    mutationFn: (id: number) => apiFetch<{ batch: BatchRow }>(`/api/quality/batches/${id}/release`, { method: 'POST' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['quality'] });
      queryClient.invalidateQueries({ queryKey: ['factory'] });
      pushToast(tr('released', lang), 'success');
    },
    onError: (err) => pushToast(err instanceof Error ? err.message : tr('auth_setup_failed', lang), 'error'),
  });

  if (qcQ.isLoading) return <ModuleSkeleton />;

  const batches = qcQ.data?.batches ?? [];
  const totalQty = batches.reduce((s, b) => s + b.qty, 0);
  const totalRej = batches.reduce((s, b) => s + b.rejects, 0);
  const yieldPct = totalQty > 0 ? (((totalQty - totalRej) / totalQty) * 100).toFixed(1) : '100.0';
  const quarantinedCount = batches.filter((b) => !b.released && b.checks.includes(2)).length;

  return (
    <div className="space-y-6">
      {!canInspect && <ViewOnlyNotice lang={lang} />}

      <div className="grid gap-4 sm:grid-cols-3">
        <KpiCard label={tr('qc_yield', lang)} value={`${yieldPct}%`} tone="good" highlightKey="quality" />
        <KpiCard label={tr('released', lang)} value={`${batches.filter((b) => b.released).length} / ${batches.length}`} />
        <KpiCard label={tr('quarantined', lang)} value={String(quarantinedCount)} tone={quarantinedCount > 0 ? 'bad' : 'default'} />
      </div>

      {batches.length === 0 ? (
        <div className="rounded-xl border border-[#D6E4EE] bg-white p-8 text-center text-xs text-[#5B7183] dark:border-[#1C3D53] dark:bg-[#0E2535] dark:text-[#92AAB9]">
          {tr('no_data', lang)}
        </div>
      ) : (
        <div className="space-y-4">
          {batches.map((b) => {
            const prod = PRODUCTS.find((p) => p.code === b.productCode);
            const allPassed = b.checks.every((c) => c === 1);
            const hasFail = b.checks.includes(2);
            return (
              <div
                key={b.id}
                className="rounded-xl border border-[#D6E4EE] bg-white p-5 dark:border-[#1C3D53] dark:bg-[#0E2535]"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EAF1F6] pb-3 dark:border-[#1C3D53]">
                  <div>
                    <div className="flex items-center gap-2 font-mono text-sm font-extrabold text-[#0B3C5D] dark:text-[#4FC3F7]">
                      <span>{b.batchCode}</span>
                      <span className="font-sans text-xs font-semibold text-[#5B7183] dark:text-[#92AAB9]">
                        · {b.productName} · {formatNumber(b.qty)} {tr('units_word', lang)} · {tr('line', lang)} {b.line}
                      </span>
                    </div>
                    <div className="mt-1 text-[11px] text-[#5B7183] dark:text-[#92AAB9]">
                      {tr('traceability', lang)}:{' '}
                      {Object.entries(b.rawLots || {})
                        .map(([k, v]) => `${k}:${v}`)
                        .join(' · ') || '—'}
                    </div>
                  </div>
                  <div className="flex items-center gap-3 text-xs">
                    {b.released ? (
                      <span className="inline-flex items-center gap-1 font-bold text-emerald-600 dark:text-emerald-400">
                        <PeakIcon name="check" size={14} />
                        <span>{tr('released', lang)} · {b.releasedBy}</span>
                      </span>
                    ) : hasFail ? (
                      <span className="font-bold text-red-600 dark:text-red-400">{tr('quarantined', lang)}</span>
                    ) : allPassed ? (
                      <span className="font-bold text-emerald-600 dark:text-emerald-400">{tr('ready_release', lang)}</span>
                    ) : (
                      <span className="font-bold text-amber-600 dark:text-amber-400">{tr('inspecting', lang)}</span>
                    )}

                    {canRelease && !b.released && allPassed && (
                      <button
                        type="button"
                        disabled={releaseMut.isPending}
                        onClick={() => releaseMut.mutate(b.id)}
                        className="h-9 rounded-lg bg-[#0B3C5D] px-3.5 text-xs font-bold text-white whitespace-nowrap dark:bg-[#4FC3F7] dark:text-[#06202F]"
                      >
                        {tr('release_batch', lang)}
                      </button>
                    )}
                  </div>
                </div>

                {/* 6 Lab Checks */}
                <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {[0, 1, 2, 3].map((ci) => {
                    const spec = ci === 0 ? prod?.brix ?? [9.5, 12.0] : QUALITY_SPECS[ci];
                    const status = b.checks[ci] ?? 0;
                    const key = `${b.id}-${ci}`;
                    const currentVal = measureInputs[key] ?? (b.measurements[ci] != null ? String(b.measurements[ci]) : '');
                    return (
                      <div key={ci} className="rounded-lg border border-[#EAF1F6] bg-[#F3F8FB] p-3 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]">
                        <div className="flex items-center justify-between">
                          <span className="font-bold">{tr(`c${ci}`, lang)}</span>
                          <span
                            className={`font-bold ${
                              status === 1 ? 'text-emerald-600 dark:text-emerald-400' : status === 2 ? 'text-red-600 dark:text-red-400' : 'text-[#5B7183]'
                            }`}
                          >
                            {status === 1 ? tr('pass', lang) : status === 2 ? tr('fail', lang) : tr('pending', lang)}
                          </span>
                        </div>
                        <div className="mt-1 text-[11px] text-[#5B7183] dark:text-[#92AAB9]">
                          {tr('spec_label', lang)}: {spec[0]} – {spec[1]}
                        </div>
                        {canInspect && !b.released ? (
                          <div className="mt-2 flex gap-1.5">
                            <input
                              type="number"
                              step="0.1"
                              value={currentVal}
                              onChange={(e) => setMeasureInputs((m) => ({ ...m, [key]: e.target.value }))}
                              className="h-8 flex-1 rounded border border-[#D6E4EE] bg-white px-2 text-xs tabular-nums dark:border-[#1C3D53] dark:bg-[#0E2535]"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                inspectMut.mutate({
                                  id: b.id,
                                  checkIndex: ci,
                                  measurement: currentVal === '' ? null : Number(currentVal),
                                  version: b.version,
                                })
                              }
                              className="h-8 rounded bg-[#0B3C5D] px-2.5 text-[11px] font-bold text-white dark:bg-[#4FC3F7] dark:text-[#06202F]"
                            >
                              {tr('save', lang)}
                            </button>
                          </div>
                        ) : (
                          <div className="mt-1.5 font-bold tabular-nums">{b.measurements[ci] ?? '—'}</div>
                        )}
                      </div>
                    );
                  })}

                  {[4, 5].map((ci) => {
                    const status = b.checks[ci] ?? 0;
                    return (
                      <div key={ci} className="rounded-lg border border-[#EAF1F6] bg-[#F3F8FB] p-3 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]">
                        <div className="flex items-center justify-between">
                          <span className="font-bold">{tr(`c${ci}`, lang)}</span>
                          <span
                            className={`font-bold ${
                              status === 1 ? 'text-emerald-600 dark:text-emerald-400' : status === 2 ? 'text-red-600 dark:text-red-400' : 'text-[#5B7183]'
                            }`}
                          >
                            {status === 1 ? tr('pass', lang) : status === 2 ? tr('fail', lang) : tr('pending', lang)}
                          </span>
                        </div>
                        {canInspect && !b.released && (
                          <div className="mt-3 flex gap-2">
                            <button
                              type="button"
                              onClick={() => inspectMut.mutate({ id: b.id, checkIndex: ci, status: 1, version: b.version })}
                              className="h-8 flex-1 rounded bg-emerald-600 text-[11px] font-bold text-white"
                            >
                              {tr('pass', lang)}
                            </button>
                            <button
                              type="button"
                              onClick={() => inspectMut.mutate({ id: b.id, checkIndex: ci, status: 2, version: b.version })}
                              className="h-8 flex-1 rounded bg-red-600 text-[11px] font-bold text-white"
                            >
                              {tr('fail', lang)}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#5B7183] dark:text-[#92AAB9]">
                  <span>
                    {tr('updated_by', lang)} {b.updatedByName} · {formatRelativeTime(b.updatedAt, lang)}
                  </span>
                  <div className="flex items-center gap-2">
                    <span>{tr('rejects_label', lang)}:</span>
                    {canInspect && !b.released ? (
                      <input
                        type="number"
                        min={0}
                        defaultValue={b.rejects}
                        onBlur={(e) => {
                          const val = Number(e.target.value);
                          if (val !== b.rejects) {
                            inspectMut.mutate({ id: b.id, rejects: val, version: b.version });
                          }
                        }}
                        className="h-7 w-20 rounded border border-[#D6E4EE] bg-white px-2 text-right font-bold tabular-nums dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
                      />
                    ) : (
                      <strong className="tabular-nums">{formatNumber(b.rejects)}</strong>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
