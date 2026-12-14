import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ApiError, apiFetch, type UserProfile } from '../../lib/api.ts';
import {
  FINANCE_CONSTANTS,
  calcFinanceYear,
  calcPaybackMonths,
  formatNumber,
  formatRelativeTime,
} from '../../shared/domain.ts';
import { tr } from '../../shared/i18n.ts';
import { hasPermission } from '../../shared/permissions.ts';
import { useUiStore } from '../../store/uiStore.ts';
import { KpiCard, ModuleSkeleton, ViewOnlyNotice } from './ModuleShared.tsx';

interface FinanceConfig {
  id: number;
  scenario: number;
  price: number;
  vol: number;
  version: number;
  updatedByName: string;
  updatedAt: string;
}

export function FinanceModule({ user }: { user: UserProfile }) {
  const { lang, pushToast } = useUiStore();
  const queryClient = useQueryClient();
  const canEdit = hasPermission(user.permissions, 'finance:edit');

  const finQ = useQuery({
    queryKey: ['finance'],
    queryFn: () => apiFetch<{ config: FinanceConfig | null }>('/api/finance'),
  });

  const [scenario, setScenario] = useState(1);
  const [price, setPrice] = useState(3600);
  const [vol, setVol] = useState(3.6);
  const [version, setVersion] = useState(1);

  useEffect(() => {
    if (finQ.data?.config) {
      setScenario(finQ.data.config.scenario);
      setPrice(finQ.data.config.price);
      setVol(finQ.data.config.vol);
      setVersion(finQ.data.config.version);
    }
  }, [finQ.data]);

  const saveMutation = useMutation({
    mutationFn: (payload: { scenario: number; price: number; vol: number; version: number }) =>
      apiFetch<{ config: FinanceConfig }>('/api/finance', {
        method: 'PUT',
        body: JSON.stringify(payload),
      }),
    onSuccess: (data) => {
      queryClient.setQueryData(['finance'], { config: data.config });
      setVersion(data.config.version);
      pushToast(tr('save', lang), 'success');
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status === 409) {
        pushToast(tr('conflict_msg', lang), 'error');
        queryClient.invalidateQueries({ queryKey: ['finance'] });
      } else {
        pushToast(err instanceof Error ? err.message : tr('auth_setup_failed', lang), 'error');
      }
    },
  });

  if (finQ.isLoading) return <ModuleSkeleton />;

  const years = [0, 1, 2].map((idx) => ({
    idx,
    label: tr(`y${idx + 1}`, lang),
    ...calcFinanceYear(idx, scenario, price, vol),
  }));
  const payback = calcPaybackMonths(scenario, price, vol);

  const bePoints: { vol: number; rev: number; cost: number }[] = [];
  const y1 = years[0];
  for (let mv = 0; mv <= 10; mv += 1) {
    bePoints.push({
      vol: mv,
      rev: Number(((mv * price) / 1000).toFixed(2)),
      cost: Number((y1.fm + (mv * y1.vc) / 1000).toFixed(2)),
    });
  }

  const commit = (nextSc = scenario, nextPrice = price, nextVol = vol) => {
    if (!canEdit) return;
    saveMutation.mutate({ scenario: nextSc, price: nextPrice, vol: nextVol, version });
  };

  const budgetTotal = FINANCE_CONSTANTS.BUDGET_BREAKDOWN.reduce((s, n) => s + n, 0);

  return (
    <div className="space-y-6">
      {!canEdit && <ViewOnlyNotice lang={lang} />}

      {/* Scenario & Slider Controls */}
      <div className="rounded-xl border border-[#D6E4EE] bg-white p-5 dark:border-[#1C3D53] dark:bg-[#0E2535]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-lg border border-[#D6E4EE] bg-[#F3F8FB] p-1 dark:border-[#1C3D53] dark:bg-[#0A1D2B]">
            {[0, 1, 2].map((sc) => (
              <button
                key={sc}
                type="button"
                disabled={!canEdit}
                onClick={() => {
                  setScenario(sc);
                  commit(sc, price, vol);
                }}
                className={`rounded-md px-3.5 py-1.5 text-xs font-bold whitespace-nowrap transition-colors ${
                  scenario === sc
                    ? 'bg-[#0B3C5D] text-white dark:bg-[#4FC3F7] dark:text-[#06202F]'
                    : 'text-[#5B7183] hover:text-[#0E2433] dark:text-[#92AAB9]'
                }`}
              >
                {tr(`sc${sc}`, lang)}
              </button>
            ))}
          </div>
          {finQ.data?.config && (
            <div className="text-xs text-[#5B7183] dark:text-[#92AAB9]">
              {tr('updated_by', lang)} <strong className="text-[#0E2433] dark:text-[#E8F1F7]">{finQ.data.config.updatedByName}</strong> ·{' '}
              {formatRelativeTime(finQ.data.config.updatedAt, lang)}
            </div>
          )}
        </div>

        <div className="mt-5 grid gap-5 md:grid-cols-2">
          <div>
            <div className="flex justify-between text-xs font-bold">
              <span>{tr('price', lang)}</span>
              <span className="tabular-nums text-[#0B3C5D] dark:text-[#4FC3F7]">{formatNumber(price)}</span>
            </div>
            <input
              type="range"
              min={2600}
              max={6000}
              step={100}
              disabled={!canEdit}
              value={price}
              onChange={(e) => setPrice(Number(e.target.value))}
              onMouseUp={() => commit(scenario, price, vol)}
              onTouchEnd={() => commit(scenario, price, vol)}
              className="mt-2 w-full accent-[#0B3C5D] dark:accent-[#4FC3F7]"
            />
          </div>

          <div>
            <div className="flex justify-between text-xs font-bold">
              <span>{tr('vol', lang)}</span>
              <span className="tabular-nums text-[#0B3C5D] dark:text-[#4FC3F7]">{vol.toFixed(1)}</span>
            </div>
            <input
              type="range"
              min={1.0}
              max={12.0}
              step={0.2}
              disabled={!canEdit}
              value={vol}
              onChange={(e) => setVol(Number(e.target.value))}
              onMouseUp={() => commit(scenario, price, vol)}
              onTouchEnd={() => commit(scenario, price, vol)}
              className="mt-2 w-full accent-[#0B3C5D] dark:accent-[#4FC3F7]"
            />
          </div>
        </div>
      </div>

      {/* KPI Row */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard label={`${tr('rev', lang)} (${tr('y1', lang)})`} value={`${formatNumber(y1.rev, 2)} ${tr('bn', lang)}`} highlightKey="finance" />
        <KpiCard
          label={`${tr('op', lang)} (${tr('y1', lang)})`}
          value={`${y1.op >= 0 ? '+' : ''}${formatNumber(y1.op, 2)} ${tr('bn', lang)}`}
          tone={y1.op >= 0 ? 'good' : 'bad'}
          highlightKey="finance"
        />
        <KpiCard label={tr('be', lang)} value={`${formatNumber(y1.be, 2)} ${tr('mu', lang)}`} />
        <KpiCard
          label={tr('pay', lang)}
          value={payback ? `${payback.toFixed(1)} ${tr('mo', lang)}` : y1.op >= 0 ? '< 12 ' + tr('mo', lang) : tr('na_label', lang)}
          tone={payback || y1.op >= 0 ? 'good' : 'warn'}
        />
      </div>

      {/* Break-even Chart & Marketing Budget */}
      <div className="grid gap-6 lg:grid-cols-5">
        <div className="rounded-xl border border-[#D6E4EE] bg-white p-5 dark:border-[#1C3D53] dark:bg-[#0E2535] lg:col-span-3">
          <h3 className="mb-3 text-sm font-extrabold text-[#0B3C5D] dark:text-[#4FC3F7]">
            {tr('be', lang)} ({tr('rl', lang)} vs {tr('cl', lang)})
          </h3>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={bePoints} margin={{ top: 10, right: 16, left: -10, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.22)" />
                <XAxis dataKey="vol" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                {y1.be > 0 && y1.be <= 10 && (
                  <ReferenceLine x={Math.round(y1.be)} stroke="#D6453D" strokeDasharray="4 4" />
                )}
                <Line type="monotone" dataKey="rev" name={tr('rl', lang)} stroke="#0B3C5D" strokeWidth={2.5} dot={false} />
                <Line type="monotone" dataKey="cost" name={tr('cl', lang)} stroke="#4FC3F7" strokeWidth={2.5} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl border border-[#D6E4EE] bg-white p-5 dark:border-[#1C3D53] dark:bg-[#0E2535] lg:col-span-2">
          <h3 className="mb-4 text-sm font-extrabold text-[#0B3C5D] dark:text-[#4FC3F7]">{tr('bud', lang)}</h3>
          <div className="space-y-3">
            {FINANCE_CONSTANTS.BUDGET_BREAKDOWN.map((amt, i) => {
              const pct = Math.round((amt / budgetTotal) * 100);
              return (
                <div key={i} className="space-y-1">
                  <div className="flex justify-between text-xs font-semibold">
                    <span>{tr(`b${i}`, lang)}</span>
                    <span className="tabular-nums font-bold">
                      {amt.toFixed(1)} {tr('bn', lang)} · {pct}%
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-[#EAF1F6] dark:bg-[#0A1D2B]">
                    <div className="h-full rounded-full bg-[#0B3C5D] dark:bg-[#4FC3F7]" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* 3-Year Projection Table */}
      <div className="overflow-x-auto rounded-xl border border-[#D6E4EE] bg-white dark:border-[#1C3D53] dark:bg-[#0E2535]">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[#D6E4EE] bg-[#F3F8FB] text-[11px] font-bold uppercase text-[#5B7183] dark:border-[#1C3D53] dark:bg-[#0A1D2B] dark:text-[#92AAB9]">
            <tr>
              <th className="px-4 py-3">{tr('period_col', lang)}</th>
              <th className="px-4 py-3 text-right">{tr('mu', lang)}</th>
              <th className="px-4 py-3 text-right">{tr('rev', lang)}</th>
              <th className="px-4 py-3 text-right">{tr('cl', lang)}</th>
              <th className="px-4 py-3 text-right">{tr('op', lang)}</th>
              <th className="px-4 py-3 text-right">{tr('be', lang)}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#EAF1F6] dark:divide-[#1C3D53]">
            {years.map((y) => (
              <tr key={y.idx} className="tabular-nums">
                <td className="px-4 py-3 font-bold">{y.label}</td>
                <td className="px-4 py-3 text-right">{y.v.toFixed(2)}</td>
                <td className="px-4 py-3 text-right font-semibold">{y.rev.toFixed(2)} {tr('bn', lang)}</td>
                <td className="px-4 py-3 text-right">{(y.fm + (y.v * y.vc) / 1000).toFixed(2)} {tr('bn', lang)}</td>
                <td className={`px-4 py-3 text-right font-bold ${y.op >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
                  {y.op >= 0 ? '+' : ''}
                  {y.op.toFixed(2)} {tr('bn', lang)}
                </td>
                <td className="px-4 py-3 text-right">{y.be.toFixed(2)} {tr('mu', lang)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
