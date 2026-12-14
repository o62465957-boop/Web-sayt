import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, apiFetch, type UserProfile } from '../../lib/api.ts';
import { PRODUCTS, formatNumber, formatRelativeTime } from '../../shared/domain.ts';
import { tr } from '../../shared/i18n.ts';
import { hasPermission } from '../../shared/permissions.ts';
import { useUiStore } from '../../store/uiStore.ts';
import { PeakIcon } from '../Icons.tsx';
import { ConfirmDialog, ModuleSkeleton, ViewOnlyNotice } from './ModuleShared.tsx';

interface OrderRow {
  id: number;
  orderNo: string;
  productCode: string;
  productName: string;
  line: string;
  plannedQty: number;
  actualQty: number;
  status: string;
  updatedByName: string;
  updatedAt: string;
  version: number;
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
  lotNumber: string;
  version: number;
}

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
  released: boolean;
  cancelled: boolean;
  checks: number[];
  version: number;
  createdAt: string;
}

export function FactoryModule({ user }: { user: UserProfile }) {
  const { lang, kioskMode, setKioskMode, pushToast } = useUiStore();
  const queryClient = useQueryClient();
  const canEdit = hasPermission(user.permissions, 'factory:edit');

  const facQ = useQuery({
    queryKey: ['factory'],
    queryFn: () => apiFetch<{ orders: OrderRow[]; inventory: InventoryRow[]; batches: BatchRow[] }>('/api/factory'),
  });

  const [productCode, setProductCode] = useState<'FROST' | 'CITRUS' | 'BERRY' | 'ZERO'>('FROST');
  const [line, setLine] = useState<'1' | '2'>('1');
  const [qty, setQty] = useState(10000);
  const [rejects, setRejects] = useState(0);
  const [density, setDensity] = useState<'normal' | 'compact'>('normal');
  const [search, setSearch] = useState('');
  const [cancelTarget, setCancelTarget] = useState<BatchRow | null>(null);
  const [restockTarget, setRestockTarget] = useState<InventoryRow | null>(null);
  const [restockAmt, setRestockAmt] = useState('5000');
  const [restockLot, setRestockLot] = useState('');

  const openBatchMut = useMutation({
    mutationFn: () =>
      apiFetch('/api/factory/batches', {
        method: 'POST',
        body: JSON.stringify({ productCode, line, qty, rejects }),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['factory'] });
      queryClient.invalidateQueries({ queryKey: ['quality'] });
      pushToast(tr('open_batch', lang), 'success');
    },
    onError: (err) => pushToast(err instanceof Error ? err.message : tr('auth_setup_failed', lang), 'error'),
  });

  const cancelBatchMut = useMutation({
    mutationFn: (b: BatchRow) =>
      apiFetch(`/api/factory/batches/${b.id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ version: b.version }),
      }),
    onSuccess: () => {
      setCancelTarget(null);
      queryClient.invalidateQueries({ queryKey: ['factory'] });
      queryClient.invalidateQueries({ queryKey: ['quality'] });
      pushToast(tr('cancel_batch', lang), 'info');
    },
    onError: (err) => pushToast(err instanceof Error ? err.message : tr('auth_setup_failed', lang), 'error'),
  });

  const restockMut = useMutation({
    mutationFn: ({ itemKey, amount, lotNumber, version }: { itemKey: string; amount: number; lotNumber?: string; version: number }) =>
      apiFetch(`/api/factory/inventory/${encodeURIComponent(itemKey)}/restock`, {
        method: 'POST',
        body: JSON.stringify({ amount, lotNumber: lotNumber || undefined, version }),
      }),
    onSuccess: () => {
      setRestockTarget(null);
      queryClient.invalidateQueries({ queryKey: ['factory'] });
      pushToast(tr('restock', lang), 'success');
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status === 409) {
        pushToast(tr('conflict_msg', lang), 'error');
        queryClient.invalidateQueries({ queryKey: ['factory'] });
      } else {
        pushToast(err instanceof Error ? err.message : tr('auth_setup_failed', lang), 'error');
      }
    },
  });

  const progressMut = useMutation({
    mutationFn: ({ id, actualQty, version }: { id: number; actualQty: number; version: number }) =>
      apiFetch(`/api/factory/orders/${id}/progress`, {
        method: 'PATCH',
        body: JSON.stringify({ actualQty, version }),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['factory'] });
      pushToast(tr('save', lang), 'success');
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status === 409) {
        pushToast(tr('conflict_msg', lang), 'error');
        queryClient.invalidateQueries({ queryKey: ['factory'] });
      }
    },
  });

  const orders = facQ.data?.orders ?? [];
  const inventory = facQ.data?.inventory ?? [];
  const batches = facQ.data?.batches ?? [];

  const filteredBatches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return batches;
    return batches.filter((b) => `${b.batchCode} ${b.orderNo} ${b.productName}`.toLowerCase().includes(q));
  }, [batches, search]);

  if (facQ.isLoading) return <ModuleSkeleton />;

  const selectedProduct = PRODUCTS.find((p) => p.code === productCode)!;
  const bomRequired = selectedProduct.bom.map((per1k) => Number(((per1k * qty) / 1000).toFixed(2)));
  const activeLine1 = orders.find((o) => o.line === '1' && o.status === 'active');
  const activeLine2 = orders.find((o) => o.line === '2' && o.status === 'active');

  const copyText = (val: string) => {
    navigator.clipboard?.writeText(val).then(() => pushToast(`${tr('copied', lang)}: ${val}`, 'info')).catch(() => {});
  };

  // Shop-floor Kiosk Mode (44px+ touch buttons for factory floor operators)
  if (kioskMode) {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between rounded-xl border border-[#D6E4EE] bg-white p-4 dark:border-[#1C3D53] dark:bg-[#0E2535]">
          <div>
            <h2 className="text-lg font-extrabold text-[#0B3C5D] dark:text-[#4FC3F7]">{tr('kiosk_mode', lang)}</h2>
            <p className="text-xs text-[#5B7183] dark:text-[#92AAB9]">{user.fullName}</p>
          </div>
          <button
            type="button"
            onClick={() => setKioskMode(false)}
            className="min-h-[44px] rounded-lg bg-[#0B3C5D] px-5 text-sm font-bold text-white dark:bg-[#4FC3F7] dark:text-[#06202F]"
          >
            {tr('close', lang)}
          </button>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          {orders.filter((o) => o.status === 'active').map((o) => {
            const pct = o.plannedQty > 0 ? Math.round((o.actualQty / o.plannedQty) * 100) : 0;
            return (
              <div key={o.id} className="rounded-xl border border-[#D6E4EE] bg-white p-5 dark:border-[#1C3D53] dark:bg-[#0E2535]">
                <div className="text-xs font-bold uppercase text-[#5B7183] dark:text-[#92AAB9]">
                  {tr('line', lang)} {o.line} · {o.orderNo}
                </div>
                <div className="mt-1 text-xl font-extrabold">{o.productName}</div>
                <div className="mt-3 text-2xl font-extrabold tabular-nums text-[#0B3C5D] dark:text-[#4FC3F7]">
                  {formatNumber(o.actualQty)} / {formatNumber(o.plannedQty)} ({pct}%)
                </div>
                <div className="mt-4 grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => progressMut.mutate({ id: o.id, actualQty: o.actualQty + 1000, version: o.version })}
                    className="min-h-[54px] rounded-xl bg-[#0B3C5D] text-base font-extrabold text-white dark:bg-[#4FC3F7] dark:text-[#06202F]"
                  >
                    +1 000
                  </button>
                  <button
                    type="button"
                    onClick={() => progressMut.mutate({ id: o.id, actualQty: o.plannedQty, version: o.version })}
                    className="min-h-[54px] rounded-xl border border-emerald-600 bg-emerald-50 text-base font-extrabold text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
                  >
                    100% {tr('confirm', lang)}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {!canEdit ? <ViewOnlyNotice lang={lang} /> : <div />}
        <button
          type="button"
          onClick={() => setKioskMode(true)}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[#D6E4EE] bg-white px-4 text-xs font-bold text-[#0B3C5D] hover:bg-[#F3F8FB] dark:border-[#1C3D53] dark:bg-[#0E2535] dark:text-[#4FC3F7]"
        >
          <PeakIcon name="factory" size={16} />
          <span>{tr('kiosk_mode', lang)}</span>
        </button>
      </div>

      {/* Live Lines 1 & 2 */}
      <div className="grid gap-4 md:grid-cols-2">
        {[
          { num: '1', order: activeLine1 },
          { num: '2', order: activeLine2 },
        ].map((l) => (
          <div key={l.num} className="rounded-xl border border-[#D6E4EE] bg-white p-5 dark:border-[#1C3D53] dark:bg-[#0E2535]">
            <div className="flex items-center justify-between">
              <div className="text-sm font-extrabold">
                {tr('line', lang)} {l.num}
              </div>
              <span className={`text-xs font-bold ${l.order ? 'text-emerald-600 dark:text-emerald-400' : 'text-[#5B7183]'}`}>
                {l.order ? tr('line_running', lang) : tr('line_idle', lang)}
              </span>
            </div>
            {l.order ? (
              <div className="mt-2 space-y-2 text-xs">
                <div className="font-bold text-[#0B3C5D] dark:text-[#4FC3F7]">
                  {l.order.orderNo} · {l.order.productName}
                </div>
                <div className="flex justify-between tabular-nums text-[#5B7183] dark:text-[#92AAB9]">
                  <span>{formatNumber(l.order.actualQty)} / {formatNumber(l.order.plannedQty)}</span>
                  <span>{formatRelativeTime(l.order.updatedAt, lang)}</span>
                </div>
              </div>
            ) : (
              <p className="mt-2 text-xs text-[#5B7183] dark:text-[#92AAB9]">{tr('line_idle', lang)}</p>
            )}
          </div>
        ))}
      </div>

      {/* Open New Batch w/ Live BOM Check */}
      {canEdit && (
        <div className="rounded-xl border border-[#D6E4EE] bg-white p-5 dark:border-[#1C3D53] dark:bg-[#0E2535]">
          <h3 className="text-sm font-extrabold text-[#0B3C5D] dark:text-[#4FC3F7]">{tr('open_batch', lang)}</h3>
          <div className="mt-4 grid gap-3 sm:grid-cols-4">
            <label className="text-xs font-semibold text-[#5B7183] dark:text-[#92AAB9]">
              {tr('product', lang)}
              <select
                value={productCode}
                onChange={(e) => setProductCode(e.target.value as typeof productCode)}
                className="mt-1 h-10 w-full rounded-lg border border-[#D6E4EE] bg-white px-3 text-sm text-[#0E2433] dark:border-[#1C3D53] dark:bg-[#0A1D2B] dark:text-[#E8F1F7]"
              >
                {PRODUCTS.map((p) => (
                  <option key={p.code} value={p.code}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="text-xs font-semibold text-[#5B7183] dark:text-[#92AAB9]">
              {tr('line', lang)}
              <select
                value={line}
                onChange={(e) => setLine(e.target.value as '1' | '2')}
                className="mt-1 h-10 w-full rounded-lg border border-[#D6E4EE] bg-white px-3 text-sm text-[#0E2433] dark:border-[#1C3D53] dark:bg-[#0A1D2B] dark:text-[#E8F1F7]"
              >
                <option value="1">{tr('line', lang)} 1</option>
                <option value="2">{tr('line', lang)} 2</option>
              </select>
            </label>

            <label className="text-xs font-semibold text-[#5B7183] dark:text-[#92AAB9]">
              {tr('planned', lang)} ({tr('units_word', lang)})
              <input
                type="number"
                min={100}
                step={500}
                value={qty}
                onChange={(e) => setQty(Math.max(100, Number(e.target.value)))}
                className="mt-1 h-10 w-full rounded-lg border border-[#D6E4EE] bg-white px-3 text-sm tabular-nums text-[#0E2433] dark:border-[#1C3D53] dark:bg-[#0A1D2B] dark:text-[#E8F1F7]"
              />
            </label>

            <div className="flex items-end">
              <button
                type="button"
                disabled={openBatchMut.isPending}
                onClick={() => openBatchMut.mutate()}
                className="h-10 w-full rounded-lg bg-[#0B3C5D] px-4 text-xs font-bold text-white whitespace-nowrap hover:bg-[#082B42] disabled:opacity-60 dark:bg-[#4FC3F7] dark:text-[#06202F]"
              >
                {tr('open_batch', lang)}
              </button>
            </div>
          </div>

          {/* BOM preview */}
          <div className="mt-4 grid gap-2 sm:grid-cols-4 lg:grid-cols-7">
            {inventory.map((item, idx) => {
              const need = bomRequired[idx] ?? 0;
              const ok = item.quantity >= need;
              const itemName = lang === 'uz' ? item.nameUz : lang === 'ru' ? item.nameRu : item.nameEn;
              return (
                <div
                  key={item.id}
                  className={`rounded-lg border px-2.5 py-2 text-[11px] ${
                    ok
                      ? 'border-[#D6E4EE] bg-[#F3F8FB] dark:border-[#1C3D53] dark:bg-[#0A1D2B]'
                      : 'border-red-300 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300'
                  }`}
                >
                  <div className="truncate font-bold">{itemName}</div>
                  <div className="mt-0.5 tabular-nums">
                    -{formatNumber(need, 1)} {item.unit}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Raw Material Inventory */}
      <div className="rounded-xl border border-[#D6E4EE] bg-white dark:border-[#1C3D53] dark:bg-[#0E2535]">
        <div className="border-b border-[#D6E4EE] px-4 py-3 dark:border-[#1C3D53]">
          <h3 className="text-sm font-extrabold text-[#0B3C5D] dark:text-[#4FC3F7]">{tr('bom_inventory', lang)}</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#F3F8FB] text-[11px] font-bold uppercase text-[#5B7183] dark:bg-[#0A1D2B] dark:text-[#92AAB9]">
              <tr>
                <th className="px-4 py-2.5">{tr('product', lang)}</th>
                <th className="px-4 py-2.5">{tr('lot_number', lang)}</th>
                <th className="px-4 py-2.5 text-right">{tr('actual', lang)}</th>
                <th className="px-4 py-2.5 text-right">{tr('min_label', lang)}</th>
                <th className="px-4 py-2.5">{tr('filter', lang)}</th>
                {canEdit && <th className="px-4 py-2.5 text-right">{tr('restock', lang)}</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EAF1F6] dark:divide-[#1C3D53]">
              {inventory.map((i) => {
                const low = i.quantity < i.minStock;
                const name = lang === 'uz' ? i.nameUz : lang === 'ru' ? i.nameRu : i.nameEn;
                return (
                  <tr key={i.id}>
                    <td className="px-4 py-2.5 font-bold">{name}</td>
                    <td className="px-4 py-2.5 font-mono text-[11px]">{i.lotNumber}</td>
                    <td className="px-4 py-2.5 text-right font-bold tabular-nums">
                      {formatNumber(i.quantity, 1)} {i.unit}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-[#5B7183] dark:text-[#92AAB9]">
                      {formatNumber(i.minStock)} {i.unit}
                    </td>
                    <td className="px-4 py-2.5">
                      <span className={`font-bold ${low ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                        {low ? tr('low_stock', lang) : tr('ok_stock', lang)}
                      </span>
                    </td>
                    {canEdit && (
                      <td className="px-4 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            setRestockTarget(i);
                            setRestockLot(i.lotNumber);
                          }}
                          className="h-7 rounded-md border border-[#D6E4EE] px-2.5 text-[11px] font-bold hover:bg-[#F3F8FB] dark:border-[#1C3D53] dark:hover:bg-[#0A1D2B]"
                        >
                          +{tr('restock', lang)}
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

      {/* Batches Table w/ Sticky Header, Density & Copy ID */}
      <div className="rounded-xl border border-[#D6E4EE] bg-white dark:border-[#1C3D53] dark:bg-[#0E2535]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#D6E4EE] px-4 py-3 dark:border-[#1C3D53]">
          <h3 className="text-sm font-extrabold text-[#0B3C5D] dark:text-[#4FC3F7]">{tr('batches_title', lang)} ({filteredBatches.length})</h3>
          <div className="flex items-center gap-2">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={tr('search', lang)}
              className="h-8 rounded-lg border border-[#D6E4EE] bg-white px-2.5 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
            />
            <button
              type="button"
              onClick={() => setDensity((d) => (d === 'normal' ? 'compact' : 'normal'))}
              className="h-8 rounded-lg border border-[#D6E4EE] px-2.5 text-[11px] font-semibold dark:border-[#1C3D53]"
            >
              {density === 'normal' ? tr('density_compact', lang) : tr('density_normal', lang)}
            </button>
          </div>
        </div>
        <div className="max-h-96 overflow-auto">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-[#F3F8FB] text-[11px] font-bold uppercase text-[#5B7183] dark:bg-[#0A1D2B] dark:text-[#92AAB9]">
              <tr>
                <th className="px-4 py-2.5">{tr('batch_id', lang)}</th>
                <th className="px-4 py-2.5">{tr('order', lang)}</th>
                <th className="px-4 py-2.5">{tr('product', lang)}</th>
                <th className="px-4 py-2.5 text-right">{tr('planned', lang)}</th>
                <th className="px-4 py-2.5">{tr('quality', lang)}</th>
                {canEdit && <th className="px-4 py-2.5 text-right">{tr('cancel', lang)}</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EAF1F6] dark:divide-[#1C3D53]">
              {filteredBatches.map((b) => {
                const py = density === 'compact' ? 'py-1.5' : 'py-2.5';
                return (
                  <tr key={b.id}>
                    <td className={`px-4 ${py} font-mono text-[11px] font-bold`}>
                      <button type="button" onClick={() => copyText(b.batchCode)} className="inline-flex items-center gap-1 hover:underline">
                        <span>{b.batchCode}</span>
                        <PeakIcon name="copy" size={12} />
                      </button>
                    </td>
                    <td className={`px-4 ${py}`}>{b.orderNo}</td>
                    <td className={`px-4 ${py}`}>{b.productName}</td>
                    <td className={`px-4 ${py} text-right tabular-nums`}>{formatNumber(b.qty)}</td>
                    <td className={`px-4 ${py} font-bold`}>
                      {b.released ? (
                        <span className="text-emerald-600 dark:text-emerald-400">{tr('released', lang)}</span>
                      ) : b.checks.includes(2) ? (
                        <span className="text-red-600 dark:text-red-400">{tr('quarantined', lang)}</span>
                      ) : (
                        <span className="text-amber-600 dark:text-amber-400">{tr('inspecting', lang)}</span>
                      )}
                    </td>
                    {canEdit && (
                      <td className={`px-4 ${py} text-right`}>
                        {!b.released && (
                          <button
                            type="button"
                            onClick={() => setCancelTarget(b)}
                            className="text-xs font-semibold text-red-600 hover:underline dark:text-red-400"
                          >
                            {tr('cancel_batch', lang)}
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(cancelTarget)}
        title={tr('cancel_batch', lang)}
        message={cancelTarget ? `${cancelTarget.batchCode} — ${tr('cancel_batch_msg', lang)}` : ''}
        danger
        lang={lang}
        onCancel={() => setCancelTarget(null)}
        onConfirm={() => cancelTarget && cancelBatchMut.mutate(cancelTarget)}
      />

      {restockTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-sm rounded-xl border border-[#D6E4EE] bg-white p-5 dark:border-[#1C3D53] dark:bg-[#0E2535]">
            <h3 className="text-sm font-extrabold">{tr('restock', lang)}: {lang === 'uz' ? restockTarget.nameUz : restockTarget.nameEn}</h3>
            <div className="mt-3 space-y-3 text-xs">
              <label className="block font-semibold">
                + {restockTarget.unit}
                <input
                  type="number"
                  min={1}
                  value={restockAmt}
                  onChange={(e) => setRestockAmt(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-[#D6E4EE] bg-white px-3 dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
                />
              </label>
              <label className="block font-semibold">
                {tr('lot_number', lang)}
                <input
                  type="text"
                  value={restockLot}
                  onChange={(e) => setRestockLot(e.target.value)}
                  className="mt-1 h-9 w-full rounded-lg border border-[#D6E4EE] bg-white px-3 dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
                />
              </label>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setRestockTarget(null)} className="h-9 px-3 text-xs font-semibold text-[#5B7183]">
                {tr('cancel', lang)}
              </button>
              <button
                type="button"
                onClick={() =>
                  restockMut.mutate({
                    itemKey: restockTarget.itemKey,
                    amount: Number(restockAmt),
                    lotNumber: restockLot,
                    version: restockTarget.version,
                  })
                }
                className="h-9 rounded-lg bg-[#0B3C5D] px-4 text-xs font-bold text-white dark:bg-[#4FC3F7] dark:text-[#06202F]"
              >
                {tr('confirm', lang)}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
