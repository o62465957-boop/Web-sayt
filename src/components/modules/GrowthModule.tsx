import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ApiError, apiFetch, type UserProfile } from '../../lib/api.ts';
import { FINANCE_CONSTANTS, KPI_TARGETS, formatNumber, formatRelativeTime } from '../../shared/domain.ts';
import { tr } from '../../shared/i18n.ts';
import { hasPermission } from '../../shared/permissions.ts';
import { useUiStore } from '../../store/uiStore.ts';
import { ModuleSkeleton, ViewOnlyNotice } from './ModuleShared.tsx';

interface KpiRow {
  id: number;
  kpiKey: string;
  periodMonth: string;
  target: number;
  actual: number | null;
  updatedByName: string;
  updatedAt: string;
  version: number;
}

export function GrowthModule({ user }: { user: UserProfile }) {
  const { lang, pushToast } = useUiStore();
  const queryClient = useQueryClient();
  const canEdit = hasPermission(user.permissions, 'growth:edit');
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const kpiQ = useQuery({
    queryKey: ['kpi', month],
    queryFn: () => apiFetch<{ entries: KpiRow[] }>(`/api/kpi?month=${encodeURIComponent(month)}`),
  });

  const saveKpi = useMutation({
    mutationFn: (payload: { kpiKey: string; periodMonth: string; actual: number | null; version?: number }) =>
      apiFetch<{ entry: KpiRow }>('/api/kpi', { method: 'PUT', body: JSON.stringify(payload) }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['kpi'] });
      pushToast(tr('save', lang), 'success');
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status === 409) {
        pushToast(tr('conflict_msg', lang), 'error');
        queryClient.invalidateQueries({ queryKey: ['kpi'] });
      } else {
        pushToast(err instanceof Error ? err.message : tr('auth_setup_failed', lang), 'error');
      }
    },
  });

  const entryMap = useMemo(() => {
    const map = new Map<string, KpiRow>();
    for (const row of kpiQ.data?.entries ?? []) {
      map.set(row.kpiKey, row);
    }
    return map;
  }, [kpiQ.data]);

  if (kpiQ.isLoading) return <ModuleSkeleton />;

  const quarterlyData = FINANCE_CONSTANTS.QUARTERLY_SALES.map((q, idx) => ({
    q: `Q${idx + 1}`,
    units: q,
  }));

  const outletData = FINANCE_CONSTANTS.OUTLET_MILESTONES.map(([m, count]) => ({
    month: `M${m}`,
    outlets: count,
  }));

  return (
    <div className="space-y-6">
      {!canEdit && <ViewOnlyNotice lang={lang} />}

      {/* Charts */}
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-[#D6E4EE] bg-white p-5 dark:border-[#1C3D53] dark:bg-[#0E2535]">
          <h3 className="mb-3 text-sm font-extrabold text-[#0B3C5D] dark:text-[#4FC3F7]">
            {tr('k0', lang)} (Q1–Q4)
          </h3>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={quarterlyData} margin={{ top: 18, right: 12, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.22)" vertical={false} />
                <XAxis dataKey="q" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="units" fill="#0B3C5D" radius={[6, 6, 0, 0]}>
                  <LabelList dataKey="units" position="top" fontSize={11} />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl border border-[#D6E4EE] bg-white p-5 dark:border-[#1C3D53] dark:bg-[#0E2535]">
          <h3 className="mb-3 text-sm font-extrabold text-[#0B3C5D] dark:text-[#4FC3F7]">{tr('k2', lang)}</h3>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={outletData} margin={{ top: 16, right: 12, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.22)" vertical={false} />
                <XAxis dataKey="month" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Area type="monotone" dataKey="outlets" stroke="#4FC3F7" fill="#4FC3F7" fillOpacity={0.22} strokeWidth={2.5} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Monthly KPI Table */}
      <div className="rounded-xl border border-[#D6E4EE] bg-white p-5 dark:border-[#1C3D53] dark:bg-[#0E2535]">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-extrabold text-[#0B3C5D] dark:text-[#4FC3F7]">{tr('growth', lang)}</h2>
          <input
            type="month"
            value={month}
            onChange={(e) => {
              setMonth(e.target.value);
              setDrafts({});
            }}
            className="h-9 rounded-lg border border-[#D6E4EE] bg-white px-3 text-xs font-bold dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
          />
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#D6E4EE] bg-[#F3F8FB] text-[11px] font-bold uppercase text-[#5B7183] dark:border-[#1C3D53] dark:bg-[#0A1D2B] dark:text-[#92AAB9]">
              <tr>
                <th className="px-3 py-2.5">KPI</th>
                <th className="px-3 py-2.5 text-right">{tr('planned', lang)}</th>
                <th className="px-3 py-2.5 text-right">{tr('actual', lang)}</th>
                <th className="px-3 py-2.5 text-right">%</th>
                <th className="px-3 py-2.5">{tr('updated_by', lang)}</th>
                {canEdit && <th className="px-3 py-2.5 text-right">{tr('save', lang)}</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EAF1F6] dark:divide-[#1C3D53]">
              {KPI_TARGETS.map((meta) => {
                const row = entryMap.get(meta.key);
                const draftVal = drafts[meta.key] ?? (row?.actual != null ? String(row.actual) : '');
                const numActual = draftVal === '' ? null : Number(draftVal);
                const pct = numActual != null && meta.target > 0 ? Math.round((numActual / meta.target) * 100) : null;
                return (
                  <tr key={meta.key}>
                    <td className="px-3 py-2.5 font-bold">{tr(meta.key, lang)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-[#5B7183] dark:text-[#92AAB9]">
                      {formatNumber(meta.target, meta.target < 20 ? 2 : 0)}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      {canEdit ? (
                        <input
                          type="number"
                          step="any"
                          min={0}
                          value={draftVal}
                          onChange={(e) => setDrafts((d) => ({ ...d, [meta.key]: e.target.value }))}
                          className="h-8 w-28 rounded-lg border border-[#D6E4EE] bg-white px-2 text-right font-bold tabular-nums dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
                        />
                      ) : (
                        <span className="font-bold tabular-nums">{numActual != null ? formatNumber(numActual, 2) : '—'}</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right font-bold tabular-nums">
                      {pct != null ? (
                        <span className={pct >= 90 ? 'text-emerald-600 dark:text-emerald-400' : pct >= 60 ? 'text-amber-600' : 'text-red-600'}>
                          {pct}%
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-[#5B7183] dark:text-[#92AAB9]">
                      {row ? `${row.updatedByName} · ${formatRelativeTime(row.updatedAt, lang)}` : '—'}
                    </td>
                    {canEdit && (
                      <td className="px-3 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() =>
                            saveKpi.mutate({
                              kpiKey: meta.key,
                              periodMonth: month,
                              actual: numActual,
                              version: row?.version,
                            })
                          }
                          className="h-8 rounded-lg bg-[#0B3C5D] px-3 text-[11px] font-bold text-white dark:bg-[#4FC3F7] dark:text-[#06202F]"
                        >
                          {tr('save', lang)}
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
