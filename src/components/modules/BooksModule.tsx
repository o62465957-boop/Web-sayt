import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch, type UserProfile } from '../../lib/api.ts';
import { formatNumber, formatTashkentTime } from '../../shared/domain.ts';
import { tr } from '../../shared/i18n.ts';
import { hasPermission } from '../../shared/permissions.ts';
import { useUiStore } from '../../store/uiStore.ts';
import { PeakIcon } from '../Icons.tsx';
import { KpiCard, ModuleSkeleton, ViewOnlyNotice } from './ModuleShared.tsx';

interface AccountBalance {
  code: string;
  nameKey: string;
  side: number;
  openingBalance: number;
  drTurnover: number;
  crTurnover: number;
  closingBalance: number;
}

interface LedgerEntry {
  id: number;
  entryNo: string;
  drAccount: string;
  crAccount: string;
  amount: number;
  note: string;
  reversesEntryId: number | null;
  createdByName: string;
  createdAt: string;
}

interface AccountingDoc {
  id: number;
  docType: number;
  docNumber: string;
  amount: number;
  note: string;
  fileId: number | null;
  createdByName: string;
  createdAt: string;
}

interface BooksPayload {
  trialBalance: {
    balances: AccountBalance[];
    totalActive: number;
    totalPassive: number;
    balanced: boolean;
  };
  entries: LedgerEntry[];
  docs: AccountingDoc[];
  monthlyPayroll: number;
}

export function BooksModule({ user }: { user: UserProfile }) {
  const { lang, pushToast } = useUiStore();
  const queryClient = useQueryClient();
  const canPost = hasPermission(user.permissions, 'books:post');
  const canPayroll = hasPermission(user.permissions, 'books:payroll');

  const booksQ = useQuery({
    queryKey: ['books'],
    queryFn: () => apiFetch<BooksPayload>('/api/books'),
  });

  const [drAccount, setDrAccount] = useState('5110');
  const [crAccount, setCrAccount] = useState('9010');
  const [amount, setAmount] = useState('10');
  const [note, setNote] = useState('');

  const [docType, setDocType] = useState(0);
  const [docNumber, setDocNumber] = useState('');
  const [docAmount, setDocAmount] = useState('');
  const [docNote, setDocNote] = useState('');
  const [docFileId, setDocFileId] = useState<number | undefined>(undefined);
  const [uploading, setUploading] = useState(false);

  const postEntryMut = useMutation({
    mutationFn: () =>
      apiFetch('/api/books/entries', {
        method: 'POST',
        body: JSON.stringify({ drAccount, crAccount, amount: Number(amount), note }),
      }),
    onSuccess: () => {
      setNote('');
      queryClient.invalidateQueries({ queryKey: ['books'] });
      pushToast(tr('post_entry', lang), 'success');
    },
    onError: (err) => pushToast(err instanceof Error ? err.message : tr('auth_setup_failed', lang), 'error'),
  });

  const reverseMut = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/books/entries/${id}/reverse`, { method: 'POST' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['books'] });
      pushToast(tr('reverse_entry', lang), 'info');
    },
    onError: (err) => pushToast(err instanceof Error ? err.message : tr('auth_setup_failed', lang), 'error'),
  });

  const payrollMut = useMutation({
    mutationFn: (mode: 'accrue' | 'pay') =>
      apiFetch('/api/books/payroll', { method: 'POST', body: JSON.stringify({ mode }) }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['books'] });
      pushToast(tr('payroll_posted', lang), 'success');
    },
    onError: (err) => pushToast(err instanceof Error ? err.message : tr('auth_setup_failed', lang), 'error'),
  });

  const addDocMut = useMutation({
    mutationFn: () =>
      apiFetch('/api/books/docs', {
        method: 'POST',
        body: JSON.stringify({ docType, docNumber, amount: Number(docAmount) || 0, note: docNote, fileId: docFileId }),
      }),
    onSuccess: () => {
      setDocNumber('');
      setDocAmount('');
      setDocNote('');
      setDocFileId(undefined);
      queryClient.invalidateQueries({ queryKey: ['books'] });
      pushToast(tr('save', lang), 'success');
    },
    onError: (err) => pushToast(err instanceof Error ? err.message : tr('auth_setup_failed', lang), 'error'),
  });

  const handleFileAttach = async (file: File) => {
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiFetch<{ file: { id: number; name: string } }>('/api/files/upload', {
        method: 'POST',
        body: fd,
      });
      setDocFileId(res.file.id);
      pushToast(`${tr('attached', lang)}: ${res.file.name}`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : tr('auth_setup_failed', lang), 'error');
    } finally {
      setUploading(false);
    }
  };

  const openSignedFile = async (fileId: number) => {
    try {
      const res = await apiFetch<{ downloadUrl: string }>(`/api/files/${fileId}/signed-url`);
      const a = document.createElement('a');
      a.href = res.downloadUrl;
      a.download = '';
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : tr('auth_setup_failed', lang), 'error');
    }
  };

  if (booksQ.isLoading || !booksQ.data) return <ModuleSkeleton />;

  const { trialBalance, entries, docs, monthlyPayroll } = booksQ.data;
  const reversedIds = new Set(entries.map((e) => e.reversesEntryId).filter(Boolean));

  return (
    <div className="space-y-6">
      {!canPost && <ViewOnlyNotice lang={lang} />}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard label={tr('active_assets', lang)} value={formatNumber(trialBalance.totalActive, 2)} highlightKey="books" />
        <KpiCard label={tr('passive_liabilities', lang)} value={formatNumber(trialBalance.totalPassive, 2)} highlightKey="books" />
        <KpiCard
          label={tr('trial_balance', lang)}
          value={trialBalance.balanced ? tr('balanced_eq', lang) : tr('imbalance_label', lang)}
          tone={trialBalance.balanced ? 'good' : 'bad'}
        />
        <KpiCard label={tr('monthly_payroll', lang)} value={formatNumber(monthlyPayroll, 2)} />
      </div>

      {/* Payroll & Journal Entry Form */}
      {(canPost || canPayroll) && (
        <div className="grid gap-6 lg:grid-cols-3">
          {canPost && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                postEntryMut.mutate();
              }}
              className="rounded-xl border border-[#D6E4EE] bg-white p-5 dark:border-[#1C3D53] dark:bg-[#0E2535] lg:col-span-2"
            >
              <h3 className="text-sm font-extrabold text-[#0B3C5D] dark:text-[#4FC3F7]">{tr('post_entry', lang)} ({tr('mln_uzs', lang)})</h3>
              <div className="mt-3 grid gap-3 sm:grid-cols-4">
                <select
                  value={drAccount}
                  onChange={(e) => setDrAccount(e.target.value)}
                  className="h-10 rounded-lg border border-[#D6E4EE] bg-white px-2.5 text-xs font-semibold dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
                >
                  {trialBalance.balances.map((a) => (
                    <option key={a.code} value={a.code}>
                      Dr {a.code} · {tr(a.nameKey, lang)}
                    </option>
                  ))}
                </select>
                <select
                  value={crAccount}
                  onChange={(e) => setCrAccount(e.target.value)}
                  className="h-10 rounded-lg border border-[#D6E4EE] bg-white px-2.5 text-xs font-semibold dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
                >
                  {trialBalance.balances.map((a) => (
                    <option key={a.code} value={a.code}>
                      Cr {a.code} · {tr(a.nameKey, lang)}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  step="0.01"
                  min={0.01}
                  required
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder={tr('mln_uzs', lang)}
                  className="h-10 rounded-lg border border-[#D6E4EE] bg-white px-3 text-xs font-bold tabular-nums dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
                />
                <button
                  type="submit"
                  disabled={postEntryMut.isPending}
                  className="h-10 rounded-lg bg-[#0B3C5D] px-4 text-xs font-bold text-white whitespace-nowrap dark:bg-[#4FC3F7] dark:text-[#06202F]"
                >
                  {tr('post_entry', lang)}
                </button>
              </div>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={tr('entry_note_placeholder', lang)}
                className="mt-3 h-10 w-full rounded-lg border border-[#D6E4EE] bg-white px-3 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
              />
            </form>
          )}

          {canPayroll && (
            <div className="rounded-xl border border-[#D6E4EE] bg-white p-5 dark:border-[#1C3D53] dark:bg-[#0E2535]">
              <h3 className="text-sm font-extrabold text-[#0B3C5D] dark:text-[#4FC3F7]">{tr('payroll_title', lang)}</h3>
              <p className="mt-1 text-xs text-[#5B7183] dark:text-[#92AAB9]">
                {tr('monthly_total', lang)}: <strong className="tabular-nums">{formatNumber(monthlyPayroll, 2)} {tr('mln_uzs', lang)}</strong>
              </p>
              <div className="mt-4 flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => payrollMut.mutate('accrue')}
                  className="h-10 rounded-lg border border-[#D6E4EE] bg-[#F3F8FB] px-3 text-xs font-bold text-[#0B3C5D] dark:border-[#1C3D53] dark:bg-[#0A1D2B] dark:text-[#4FC3F7]"
                >
                  {tr('accrue_payroll', lang)} (Dr 9430 / Cr 6710)
                </button>
                <button
                  type="button"
                  onClick={() => payrollMut.mutate('pay')}
                  className="h-10 rounded-lg bg-[#0B3C5D] px-3 text-xs font-bold text-white dark:bg-[#4FC3F7] dark:text-[#06202F]"
                >
                  {tr('pay_payroll', lang)} (Dr 6710 / Cr 5110)
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Trial Balance Table */}
      <div className="overflow-x-auto rounded-xl border border-[#D6E4EE] bg-white dark:border-[#1C3D53] dark:bg-[#0E2535]">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[#D6E4EE] bg-[#F3F8FB] text-[11px] font-bold uppercase text-[#5B7183] dark:border-[#1C3D53] dark:bg-[#0A1D2B] dark:text-[#92AAB9]">
            <tr>
              <th className="px-4 py-2.5">{tr('code_col', lang)}</th>
              <th className="px-4 py-2.5">{tr('account_col', lang)}</th>
              <th className="px-4 py-2.5 text-right">{tr('opening_col', lang)}</th>
              <th className="px-4 py-2.5 text-right">{tr('dr_turn_col', lang)}</th>
              <th className="px-4 py-2.5 text-right">{tr('cr_turn_col', lang)}</th>
              <th className="px-4 py-2.5 text-right">{tr('closing_col', lang)}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#EAF1F6] tabular-nums dark:divide-[#1C3D53]">
            {trialBalance.balances.map((a) => (
              <tr key={a.code}>
                <td className="px-4 py-2 font-mono font-bold">{a.code}</td>
                <td className="px-4 py-2 font-semibold">{tr(a.nameKey, lang)}</td>
                <td className="px-4 py-2 text-right">{formatNumber(a.openingBalance, 2)}</td>
                <td className="px-4 py-2 text-right">{formatNumber(a.drTurnover, 2)}</td>
                <td className="px-4 py-2 text-right">{formatNumber(a.crTurnover, 2)}</td>
                <td className="px-4 py-2 text-right font-extrabold text-[#0B3C5D] dark:text-[#4FC3F7]">
                  {formatNumber(a.closingBalance, 2)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Immutable Ledger Journal */}
      <div className="rounded-xl border border-[#D6E4EE] bg-white dark:border-[#1C3D53] dark:bg-[#0E2535]">
        <div className="border-b border-[#D6E4EE] px-4 py-3 dark:border-[#1C3D53]">
          <h3 className="text-sm font-extrabold text-[#0B3C5D] dark:text-[#4FC3F7]">{tr('immutable_ledger', lang)} ({entries.length})</h3>
        </div>
        <div className="max-h-80 overflow-auto">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-[#F3F8FB] text-[11px] font-bold uppercase text-[#5B7183] dark:bg-[#0A1D2B] dark:text-[#92AAB9]">
              <tr>
                <th className="px-4 py-2.5">{tr('entry_no_col', lang)}</th>
                <th className="px-4 py-2.5">{tr('dr_cr_col', lang)}</th>
                <th className="px-4 py-2.5 text-right">{tr('amount_col', lang)}</th>
                <th className="px-4 py-2.5">{tr('note_col', lang)}</th>
                <th className="px-4 py-2.5">{tr('author_col', lang)}</th>
                {canPost && <th className="px-4 py-2.5 text-right">{tr('reverse_entry', lang)}</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EAF1F6] dark:divide-[#1C3D53]">
              {entries.map((e) => {
                const alreadyReversed = reversedIds.has(e.id) || e.reversesEntryId !== null;
                return (
                  <tr key={e.id}>
                    <td className="px-4 py-2.5 font-mono text-[11px] font-bold">{e.entryNo}</td>
                    <td className="px-4 py-2.5 font-mono font-bold">
                      {e.drAccount} → {e.crAccount}
                    </td>
                    <td className="px-4 py-2.5 text-right font-bold tabular-nums">{formatNumber(e.amount, 2)}</td>
                    <td className="px-4 py-2.5">{e.note}</td>
                    <td className="px-4 py-2.5 text-[#5B7183] dark:text-[#92AAB9]">
                      {e.createdByName} · {formatTashkentTime(e.createdAt)}
                    </td>
                    {canPost && (
                      <td className="px-4 py-2.5 text-right">
                        {!alreadyReversed && (
                          <button
                            type="button"
                            onClick={() => reverseMut.mutate(e.id)}
                            className="text-xs font-bold text-amber-700 hover:underline dark:text-amber-400"
                          >
                            {tr('reverse_entry', lang)}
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

      {/* Primary Accounting Documents */}
      <div className="rounded-xl border border-[#D6E4EE] bg-white p-5 dark:border-[#1C3D53] dark:bg-[#0E2535]">
        <h3 className="text-sm font-extrabold text-[#0B3C5D] dark:text-[#4FC3F7]">{tr('primary_docs', lang)}</h3>
        {canPost && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              addDocMut.mutate();
            }}
            className="mt-3 grid gap-2 sm:grid-cols-5"
          >
            <select
              value={docType}
              onChange={(e) => setDocType(Number(e.target.value))}
              className="h-9 rounded-lg border border-[#D6E4EE] bg-white px-2 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
            >
              {[0, 1, 2, 3].map((idx) => (
                <option key={idx} value={idx}>
                  {tr(`doc_type_${idx}`, lang)}
                </option>
              ))}
            </select>
            <input
              type="text"
              required
              value={docNumber}
              onChange={(e) => setDocNumber(e.target.value)}
              placeholder={tr('doc_no_placeholder', lang)}
              className="h-9 rounded-lg border border-[#D6E4EE] bg-white px-2.5 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
            />
            <input
              type="number"
              step="0.01"
              value={docAmount}
              onChange={(e) => setDocAmount(e.target.value)}
              placeholder={tr('mln_uzs', lang)}
              className="h-9 rounded-lg border border-[#D6E4EE] bg-white px-2.5 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
            />
            <label className="flex h-9 cursor-pointer items-center justify-center gap-1 rounded-lg border border-[#D6E4EE] bg-[#F3F8FB] px-2 text-xs font-semibold dark:border-[#1C3D53] dark:bg-[#0A1D2B]">
              <PeakIcon name="upload" size={14} />
              <span>{uploading ? '...' : docFileId ? tr('attached', lang) : tr('upload', lang)}</span>
              <input
                type="file"
                className="hidden"
                accept=".pdf,.docx,.xlsx,.png,.jpg,.jpeg"
                onChange={(e) => e.target.files?.[0] && handleFileAttach(e.target.files[0])}
              />
            </label>
            <button type="submit" className="h-9 rounded-lg bg-[#0B3C5D] text-xs font-bold text-white dark:bg-[#4FC3F7] dark:text-[#06202F]">
              {tr('add', lang)}
            </button>
          </form>
        )}
        <div className="mt-4 divide-y divide-[#EAF1F6] text-xs dark:divide-[#1C3D53]">
          {docs.map((d) => (
            <div key={d.id} className="flex items-center justify-between py-2.5">
              <div>
                <span className="font-bold">{d.docNumber}</span> · {tr(`doc_type_${d.docType}`, lang)} · {formatNumber(d.amount, 2)} {tr('mln_uzs', lang)}
                <span className="ml-2 text-[#5B7183] dark:text-[#92AAB9]">{d.createdByName}</span>
              </div>
              {d.fileId && (
                <button
                  type="button"
                  onClick={() => openSignedFile(d.fileId!)}
                  className="inline-flex items-center gap-1 font-bold text-[#1B87C4] hover:underline dark:text-[#4FC3F7]"
                >
                  <PeakIcon name="download" size={14} />
                  <span>{tr('download', lang)}</span>
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
