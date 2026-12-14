import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { apiFetch, type UserProfile } from '../../lib/api.ts';
import { calcFinanceYear, calcPaybackMonths, formatNumber, formatRelativeTime } from '../../shared/domain.ts';
import { tr } from '../../shared/i18n.ts';
import type { ModuleKey } from '../../shared/permissions.ts';
import { useUiStore } from '../../store/uiStore.ts';
import { PeakIcon } from '../Icons.tsx';
import { KpiCard, ModuleSkeleton } from './ModuleShared.tsx';

interface FinanceConfig {
  scenario: number;
  price: number;
  vol: number;
  updatedByName: string;
  updatedAt: string;
}

interface OrderRow {
  id: number;
  orderNo: string;
  productName: string;
  line: string;
  plannedQty: number;
  actualQty: number;
  status: string;
}

interface BatchRow {
  id: number;
  batchCode: string;
  productName: string;
  checks: number[];
  released: boolean;
  qty: number;
}

interface InventoryRow {
  id: number;
  itemKey: string;
  nameUz: string;
  nameEn: string;
  nameRu: string;
  unit: string;
  quantity: number;
  minStock: number;
}

export function HomeModule({ user }: { user: UserProfile }) {
  const { lang, setActiveTab } = useUiStore();
  const canFin = user.modules.includes('finance');
  const canFactory = user.modules.includes('factory');
  const canQuality = user.modules.includes('quality');

  const finQ = useQuery({
    queryKey: ['finance'],
    queryFn: () => apiFetch<{ config: FinanceConfig | null }>('/api/finance'),
    enabled: canFin,
  });

  const facQ = useQuery({
    queryKey: ['factory'],
    queryFn: () => apiFetch<{ orders: OrderRow[]; inventory: InventoryRow[]; batches: BatchRow[] }>('/api/factory'),
    enabled: canFactory,
  });

  const qcQ = useQuery({
    queryKey: ['quality'],
    queryFn: () => apiFetch<{ batches: BatchRow[] }>('/api/quality/batches'),
    enabled: canQuality && !canFactory,
  });

  if ((canFin && finQ.isLoading) || (canFactory && facQ.isLoading)) {
    return <ModuleSkeleton />;
  }

  const cfg = finQ.data?.config ?? { scenario: 1, price: 3600, vol: 3.6, updatedByName: 'System', updatedAt: new Date().toISOString() };
  const y1 = calcFinanceYear(0, cfg.scenario, cfg.price, cfg.vol);
  const y2 = calcFinanceYear(1, cfg.scenario, cfg.price, cfg.vol);
  const y3 = calcFinanceYear(2, cfg.scenario, cfg.price, cfg.vol);
  const payback = calcPaybackMonths(cfg.scenario, cfg.price, cfg.vol);

  const orders = facQ.data?.orders ?? [];
  const inventory = facQ.data?.inventory ?? [];
  const batches = facQ.data?.batches ?? qcQ.data?.batches ?? [];

  const lowStock = inventory.filter((i) => i.quantity < i.minStock);
  const quarantined = batches.filter((b) => !b.released && b.checks.includes(2));
  const awaitingQc = batches.filter((b) => !b.released && !b.checks.includes(2));

  const chartData = [
    { year: tr('y1', lang), rev: Number(y1.rev.toFixed(2)), op: Number(y1.op.toFixed(2)) },
    { year: tr('y2', lang), rev: Number(y2.rev.toFixed(2)), op: Number(y2.op.toFixed(2)) },
    { year: tr('y3', lang), rev: Number(y3.rev.toFixed(2)), op: Number(y3.op.toFixed(2)) },
  ];

  const navIfAllowed = (mod: ModuleKey) => {
    if (user.modules.includes(mod)) setActiveTab(mod);
  };

  return (
    <div className="space-y-6">
      {/* Attention / Exception Strip */}
      {(lowStock.length > 0 || quarantined.length > 0 || awaitingQc.length > 0) && (
        <div className="grid gap-3 md:grid-cols-3">
          {lowStock.length > 0 && (
            <button
              type="button"
              onClick={() => navIfAllowed('factory')}
              className="flex items-center justify-between rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-left dark:border-amber-900/60 dark:bg-amber-950/30"
            >
              <div>
                <div className="text-xs font-bold text-amber-800 dark:text-amber-300">{tr('low_stock', lang)}</div>
                <div className="mt-0.5 text-sm font-extrabold text-amber-950 dark:text-amber-100">
                  {lowStock.length} {tr('factory', lang)}
                </div>
              </div>
              <PeakIcon name="alert" size={18} className="text-amber-600" />
            </button>
          )}
          {quarantined.length > 0 && (
            <button
              type="button"
              onClick={() => navIfAllowed('quality')}
              className="flex items-center justify-between rounded-xl border border-red-200 bg-red-50/70 px-4 py-3 text-left dark:border-red-900/60 dark:bg-red-950/30"
            >
              <div>
                <div className="text-xs font-bold text-red-700 dark:text-red-300">{tr('quarantined', lang)}</div>
                <div className="mt-0.5 text-sm font-extrabold text-red-950 dark:text-red-100">{quarantined.length}</div>
              </div>
              <PeakIcon name="shield" size={18} className="text-red-600" />
            </button>
          )}
          {awaitingQc.length > 0 && (
            <button
              type="button"
              onClick={() => navIfAllowed('quality')}
              className="flex items-center justify-between rounded-xl border border-[#D6E4EE] bg-white px-4 py-3 text-left dark:border-[#1C3D53] dark:bg-[#0E2535]"
            >
              <div>
                <div className="text-xs font-bold text-[#0B3C5D] dark:text-[#4FC3F7]">{tr('inspecting', lang)}</div>
                <div className="mt-0.5 text-sm font-extrabold">{awaitingQc.length}</div>
              </div>
              <PeakIcon name="quality" size={18} className="text-[#4FC3F7]" />
            </button>
          )}
        </div>
      )}

      {/* Executive KPIs */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {canFin && (
          <>
            <KpiCard
              label={`${tr('rev', lang)} (${tr('y1', lang)})`}
              value={`${formatNumber(y1.rev, 2)} ${tr('bn', lang)}`}
              meta={`${tr('updated_by', lang)} ${cfg.updatedByName} · ${formatRelativeTime(cfg.updatedAt, lang)}`}
              highlightKey="finance"
            />
            <KpiCard
              label={`${tr('op', lang)} (${tr('y2', lang)})`}
              value={`${y2.op >= 0 ? '+' : ''}${formatNumber(y2.op, 2)} ${tr('bn', lang)}`}
              meta={`${tr(`sc${cfg.scenario}`, lang)} · ${formatNumber(cfg.price)} ${tr('currency_uzs', lang)}`}
              tone={y2.op >= 0 ? 'good' : 'warn'}
              highlightKey="finance"
            />
            <KpiCard
              label={tr('pay', lang)}
              value={payback ? `${payback.toFixed(1)} ${tr('mo', lang)}` : `${tr('be', lang)}: ${formatNumber(y1.be, 2)} ${tr('mu', lang)}`}
              meta={`${tr('be', lang)}: ${formatNumber(y1.be, 2)} ${tr('mu', lang)}`}
            />
          </>
        )}
        <KpiCard
          label={`${tr('factory', lang)} · ${tr('released', lang)}`}
          value={`${batches.filter((b) => b.released).length} / ${batches.length}`}
          meta={`${orders.filter((o) => o.status === 'active').length} ${tr('active_orders_word', lang)} · ${formatNumber(batches.reduce((s, b) => s + b.qty, 0))} ${tr('units_word', lang)}`}
          highlightKey="factory"
          tone={quarantined.length > 0 ? 'warn' : 'good'}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-5">
        {canFin && (
          <div className="rounded-xl border border-[#D6E4EE] bg-white p-5 dark:border-[#1C3D53] dark:bg-[#0E2535] lg:col-span-3">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-sm font-extrabold text-[#0B3C5D] dark:text-[#4FC3F7]">
                {tr('rev', lang)} & {tr('op', lang)} ({tr('bn', lang)})
              </h2>
              <span className="text-xs font-semibold text-[#5B7183] dark:text-[#92AAB9]">{tr(`sc${cfg.scenario}`, lang)}</span>
            </div>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 18, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.22)" vertical={false} />
                  <XAxis dataKey="year" tick={{ fontSize: 12 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="rev" name={tr('rev', lang)} fill="#0B3C5D" radius={[6, 6, 0, 0]}>
                    <LabelList dataKey="rev" position="top" fontSize={11} />
                  </Bar>
                  <Bar dataKey="op" name={tr('op', lang)} radius={[6, 6, 0, 0]}>
                    {chartData.map((entry, idx) => (
                      <Cell key={idx} fill={entry.op >= 0 ? '#4FC3F7' : '#D6453D'} />
                    ))}
                    <LabelList dataKey="op" position="top" fontSize={11} />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}

        {/* Active Production Orders */}
        <div
          className={`rounded-xl border border-[#D6E4EE] bg-white p-5 dark:border-[#1C3D53] dark:bg-[#0E2535] ${
            canFin ? 'lg:col-span-2' : 'lg:col-span-5'
          }`}
        >
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-extrabold text-[#0B3C5D] dark:text-[#4FC3F7]">{tr('factory', lang)}</h2>
            {canFactory && (
              <button
                type="button"
                onClick={() => navIfAllowed('factory')}
                className="text-xs font-bold text-[#1B87C4] hover:underline dark:text-[#4FC3F7]"
              >
                {tr('all', lang)}
              </button>
            )}
          </div>
          {orders.length === 0 ? (
            <p className="py-8 text-center text-xs text-[#5B7183] dark:text-[#92AAB9]">{tr('no_data', lang)}</p>
          ) : (
            <div className="space-y-3">
              {orders.slice(0, 5).map((o) => {
                const pct = o.plannedQty > 0 ? Math.min(100, Math.round((o.actualQty / o.plannedQty) * 100)) : 0;
                return (
                  <div key={o.id} className="space-y-1.5 border-b border-[#EAF1F6] pb-3 last:border-b-0 last:pb-0 dark:border-[#1C3D53]">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="truncate font-bold">
                        {o.orderNo} · {o.productName}
                      </span>
                      <span className="shrink-0 font-bold tabular-nums text-[#0B3C5D] dark:text-[#4FC3F7]">{pct}%</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-[#EAF1F6] dark:bg-[#0A1D2B]">
                      <div className="h-full rounded-full bg-[#4FC3F7]" style={{ width: `${pct}%` }} />
                    </div>
                    <div className="text-[11px] text-[#5B7183] dark:text-[#92AAB9]">
                      {tr('line', lang)} {o.line} · {formatNumber(o.actualQty)} / {formatNumber(o.plannedQty)}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
