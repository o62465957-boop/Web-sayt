import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch, type UserProfile } from '../../lib/api.ts';
import { tr } from '../../shared/i18n.ts';
import { hasPermission } from '../../shared/permissions.ts';
import { useUiStore } from '../../store/uiStore.ts';
import { PeakIcon } from '../Icons.tsx';
import { ModuleSkeleton, downloadWithAuth } from './ModuleShared.tsx';

interface ExportPreset {
  id: number;
  name: string;
  dataset: string;
  format: string;
  weeklySchedule: boolean;
  deliveryChannel: string;
}

interface DryRunRow {
  rowNumber: number;
  kpiKey: string;
  periodMonth: string;
  actual: number | null;
  valid: boolean;
  errors: string[];
}

export function ExportCenterModule({ user }: { user: UserProfile }) {
  const { lang, pushToast } = useUiStore();
  const queryClient = useQueryClient();
  const canRun = hasPermission(user.permissions, 'export:run');
  const canImport = hasPermission(user.permissions, 'export:import');

  const [dataset, setDataset] = useState<'production' | 'batches' | 'quality' | 'inventory' | 'kpi' | 'finance' | 'hr'>('batches');
  const [lineFilter, setLineFilter] = useState('');
  const [productFilter, setProductFilter] = useState('');
  const [presetName, setPresetName] = useState('');
  const [weeklySchedule, setWeeklySchedule] = useState(false);

  const [printPreview, setPrintPreview] = useState<{ title: string; headers: string[]; rows: (string | number)[][] } | null>(null);

  // Bulk Excel/CSV KPI Import Wizard state
  const [parsedHeaders, setParsedHeaders] = useState<string[]>([]);
  const [rawPreview, setRawPreview] = useState<Record<string, string>[]>([]);
  const [colKey, setColKey] = useState('');
  const [colMonth, setColMonth] = useState('');
  const [colActual, setColActual] = useState('');
  const [dryRunResult, setDryRunResult] = useState<{ validCount: number; invalidCount: number; rows: DryRunRow[] } | null>(null);

  const presetsQ = useQuery({
    queryKey: ['export-presets'],
    queryFn: () => apiFetch<{ presets: ExportPreset[] }>('/api/export/presets'),
  });

  const savePresetMut = useMutation({
    mutationFn: () =>
      apiFetch('/api/export/presets', {
        method: 'POST',
        body: JSON.stringify({
          name: presetName,
          dataset,
          filters: { line: lineFilter, product: productFilter },
          format: 'xlsx',
          weeklySchedule,
        }),
      }),
    onSuccess: () => {
      setPresetName('');
      queryClient.invalidateQueries({ queryKey: ['export-presets'] });
      pushToast(tr('save', lang), 'success');
    },
  });

  const runExport = async (format: 'xlsx' | 'csv') => {
    try {
      await downloadWithAuth(
        '/api/export/generate',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            dataset,
            format,
            lang,
            line: lineFilter || undefined,
            product: productFilter || undefined,
          }),
        },
        `peak-${dataset}.${format}`,
      );
      pushToast(`${format.toUpperCase()} ${tr('downloaded_word', lang)}`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : tr('auth_setup_failed', lang), 'error');
    }
  };

  const loadPrintView = async () => {
    const res = await apiFetch<{ title: string; headers: string[]; rows: (string | number)[][] }>('/api/export/generate', {
      method: 'POST',
      body: JSON.stringify({ dataset, format: 'json', lang, line: lineFilter || undefined, product: productFilter || undefined }),
    });
    setPrintPreview(res);
    setTimeout(() => window.print(), 250);
  };

  const handleParseImportFile = async (file: File) => {
    try {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      const base64 = btoa(bin);
      const res = await apiFetch<{ headers: string[]; previewRows: Record<string, string>[] }>('/api/kpi/parse-file', {
        method: 'POST',
        body: JSON.stringify({ filename: file.name, base64 }),
      });
      setParsedHeaders(res.headers);
      setRawPreview(res.previewRows);
      setColKey(res.headers[0] || '');
      setColMonth(res.headers[1] || '');
      setColActual(res.headers[2] || '');
      setDryRunResult(null);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : tr('auth_setup_failed', lang), 'error');
    }
  };

  const runDryOrCommit = async (dryRun: boolean) => {
    const mapped = rawPreview.map((r) => ({
      kpiKey: String(r[colKey] || ''),
      periodMonth: String(r[colMonth] || ''),
      actual: r[colActual] ?? null,
    }));
    try {
      const res = await apiFetch<{ dryRun: boolean; validCount: number; invalidCount: number; rows: DryRunRow[]; imported?: number }>(
        '/api/kpi/import',
        { method: 'POST', body: JSON.stringify({ dryRun, rows: mapped }) },
      );
      if (dryRun) {
        setDryRunResult({ validCount: res.validCount, invalidCount: res.invalidCount, rows: res.rows });
      } else {
        pushToast(`${res.imported} ${tr('imported_rows_word', lang)}`, 'success');
        queryClient.invalidateQueries({ queryKey: ['kpi'] });
        setRawPreview([]);
        setDryRunResult(null);
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : tr('auth_setup_failed', lang), 'error');
    }
  };

  if (presetsQ.isLoading) return <ModuleSkeleton />;

  return (
    <div className="space-y-6">
      {/* Export Generator */}
      <div className="rounded-xl border border-[#D6E4EE] bg-white p-5 dark:border-[#1C3D53] dark:bg-[#0E2535]">
        <h2 className="text-sm font-extrabold text-[#0B3C5D] dark:text-[#4FC3F7]">{tr('export', lang)}</h2>
        <div className="mt-4 grid gap-3 sm:grid-cols-4">
          <select
            value={dataset}
            onChange={(e) => setDataset(e.target.value as typeof dataset)}
            className="h-10 rounded-lg border border-[#D6E4EE] bg-white px-3 text-xs font-bold dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
          >
            <option value="batches">{tr('ds_batches', lang)}</option>
            <option value="production">{tr('ds_production', lang)}</option>
            <option value="quality">{tr('ds_quality', lang)}</option>
            <option value="inventory">{tr('ds_inventory', lang)}</option>
            <option value="kpi">{tr('ds_kpi', lang)}</option>
            <option value="finance">{tr('ds_finance', lang)}</option>
            <option value="hr">{tr('ds_hr', lang)}</option>
          </select>

          <select
            value={lineFilter}
            onChange={(e) => setLineFilter(e.target.value)}
            className="h-10 rounded-lg border border-[#D6E4EE] bg-white px-3 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
          >
            <option value="">{tr('all_lines', lang)}</option>
            <option value="1">{tr('line', lang)} 1</option>
            <option value="2">{tr('line', lang)} 2</option>
          </select>

          <select
            value={productFilter}
            onChange={(e) => setProductFilter(e.target.value)}
            className="h-10 rounded-lg border border-[#D6E4EE] bg-white px-3 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
          >
            <option value="">{tr('all_products', lang)}</option>
            <option value="FROST">PEAK Frost</option>
            <option value="CITRUS">PEAK Citrus</option>
            <option value="BERRY">PEAK Berry</option>
            <option value="ZERO">PEAK Zero</option>
          </select>

          {canRun && (
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => runExport('xlsx')}
                className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#0B3C5D] px-3 text-xs font-bold text-white whitespace-nowrap dark:bg-[#4FC3F7] dark:text-[#06202F]"
              >
                <PeakIcon name="download" size={14} />
                <span>.XLSX</span>
              </button>
              <button
                type="button"
                onClick={() => runExport('csv')}
                className="h-10 rounded-lg border border-[#D6E4EE] px-3 text-xs font-bold dark:border-[#1C3D53]"
              >
                .CSV
              </button>
              <button
                type="button"
                onClick={loadPrintView}
                className="grid h-10 w-10 place-items-center rounded-lg border border-[#D6E4EE] dark:border-[#1C3D53]"
                title={tr('print', lang)}
              >
                <PeakIcon name="print" size={15} />
              </button>
            </div>
          )}
        </div>

        {/* Save Preset */}
        {canRun && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              savePresetMut.mutate();
            }}
            className="mt-4 flex flex-wrap items-center gap-2 border-t border-[#EAF1F6] pt-4 text-xs dark:border-[#1C3D53]"
          >
            <input
              type="text"
              required
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              placeholder={tr('preset_placeholder', lang)}
              className="h-9 flex-1 rounded-lg border border-[#D6E4EE] bg-white px-3 dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
            />
            <label className="flex items-center gap-1.5 font-semibold">
              <input type="checkbox" checked={weeklySchedule} onChange={(e) => setWeeklySchedule(e.target.checked)} />
              <span>{tr('weekly_monday', lang)}</span>
            </label>
            <button type="submit" className="h-9 rounded-lg border border-[#D6E4EE] px-3 font-bold dark:border-[#1C3D53]">
              {tr('save', lang)}
            </button>
          </form>
        )}

        {(presetsQ.data?.presets ?? []).length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2">
            {presetsQ.data!.presets.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setDataset(p.dataset as typeof dataset)}
                className="rounded-lg border border-[#D6E4EE] bg-[#F3F8FB] px-3 py-1.5 text-xs font-semibold dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
              >
                {p.name} ({tr(`ds_${p.dataset}`, lang)})
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Bulk Excel/CSV KPI Import Wizard */}
      {canImport && (
        <div className="rounded-xl border border-[#D6E4EE] bg-white p-5 dark:border-[#1C3D53] dark:bg-[#0E2535]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-extrabold text-[#0B3C5D] dark:text-[#4FC3F7]">{tr('bulk_import', lang)}</h3>
              <p className="text-xs text-[#5B7183] dark:text-[#92AAB9]">{tr('import_wizard_desc', lang)}</p>
            </div>
            <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg bg-[#0B3C5D] px-3.5 text-xs font-bold text-white dark:bg-[#4FC3F7] dark:text-[#06202F]">
              <PeakIcon name="upload" size={14} />
              <span>{tr('upload', lang)} .XLSX / .CSV</span>
              <input
                type="file"
                accept=".xlsx,.csv"
                className="hidden"
                onChange={(e) => e.target.files?.[0] && handleParseImportFile(e.target.files[0])}
              />
            </label>
          </div>

          {rawPreview.length > 0 && (
            <div className="mt-4 space-y-3 border-t border-[#EAF1F6] pt-4 text-xs dark:border-[#1C3D53]">
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="font-semibold">
                  {tr('kpi_key_col', lang)}
                  <select value={colKey} onChange={(e) => setColKey(e.target.value)} className="mt-1 h-9 w-full rounded border border-[#D6E4EE] bg-white px-2 dark:border-[#1C3D53] dark:bg-[#0A1D2B]">
                    {parsedHeaders.map((h) => (
                      <option key={h} value={h}>{h}</option>
                    ))}
                  </select>
                </label>
                <label className="font-semibold">
                  {tr('period_month_col', lang)}
                  <select value={colMonth} onChange={(e) => setColMonth(e.target.value)} className="mt-1 h-9 w-full rounded border border-[#D6E4EE] bg-white px-2 dark:border-[#1C3D53] dark:bg-[#0A1D2B]">
                    {parsedHeaders.map((h) => (
                      <option key={h} value={h}>{h}</option>
                    ))}
                  </select>
                </label>
                <label className="font-semibold">
                  {tr('actual_val_col', lang)}
                  <select value={colActual} onChange={(e) => setColActual(e.target.value)} className="mt-1 h-9 w-full rounded border border-[#D6E4EE] bg-white px-2 dark:border-[#1C3D53] dark:bg-[#0A1D2B]">
                    {parsedHeaders.map((h) => (
                      <option key={h} value={h}>{h}</option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="flex gap-2">
                <button type="button" onClick={() => runDryOrCommit(true)} className="h-9 rounded-lg border border-[#D6E4EE] px-4 font-bold dark:border-[#1C3D53]">
                  {tr('dry_run_btn', lang)} ({rawPreview.length} {tr('rows_word', lang)})
                </button>
                {dryRunResult && dryRunResult.invalidCount === 0 && (
                  <button
                    type="button"
                    onClick={() => runDryOrCommit(false)}
                    className="h-9 rounded-lg bg-emerald-600 px-4 font-bold text-white"
                  >
                    {tr('commit_rows', lang)} {dryRunResult.validCount} {tr('rows_word', lang)}
                  </button>
                )}
              </div>
              {dryRunResult && (
                <div className="text-xs font-semibold">
                  {tr('valid_word', lang)} <span className="text-emerald-600">{dryRunResult.validCount}</span> · {tr('errors_word', lang)}{' '}
                  <span className="text-red-600">{dryRunResult.invalidCount}</span>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Printable Summary Table */}
      {printPreview && (
        <div className="rounded-xl border border-[#D6E4EE] bg-white p-5 dark:border-[#1C3D53] dark:bg-[#0E2535]">
          <h3 className="mb-3 text-base font-extrabold">{printPreview.title}</h3>
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#D6E4EE]">
                {printPreview.headers.map((h) => (
                  <th key={h} className="px-2 py-1.5 font-bold">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {printPreview.rows.map((r, i) => (
                <tr key={i} className="border-b border-[#EAF1F6]">
                  {r.map((c, j) => (
                    <td key={j} className="px-2 py-1.5">{c}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
