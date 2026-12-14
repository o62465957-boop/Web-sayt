import React from 'react';
import { getAccessToken } from '../../lib/api.ts';
import { tr, type Lang } from '../../shared/i18n.ts';
import { useUiStore } from '../../store/uiStore.ts';
import { PeakIcon } from '../Icons.tsx';

export function ModuleSkeleton() {
  return (
    <div className="space-y-4 animate-pulse">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="h-24 rounded-xl border border-[#D6E4EE] bg-white/70 dark:border-[#1C3D53] dark:bg-[#0E2535]/70" />
        ))}
      </div>
      <div className="h-64 rounded-xl border border-[#D6E4EE] bg-white/70 dark:border-[#1C3D53] dark:bg-[#0E2535]/70" />
    </div>
  );
}

export function ViewOnlyNotice({ lang }: { lang: Lang }) {
  return (
    <div className="flex items-center gap-2 rounded-lg border border-[#D6E4EE] bg-[#F3F8FB] px-3.5 py-2 text-xs font-semibold text-[#5B7183] dark:border-[#1C3D53] dark:bg-[#0A1D2B] dark:text-[#92AAB9]">
      <PeakIcon name="shield" size={15} />
      <span>{tr('view_only', lang)}</span>
    </div>
  );
}

export function KpiCard({
  label,
  value,
  meta,
  highlightKey,
  tone = 'default',
}: {
  label: string;
  value: string;
  meta?: string;
  highlightKey?: string;
  tone?: 'default' | 'good' | 'warn' | 'bad';
}) {
  const highlighted = useUiStore((s) => (highlightKey ? Boolean(s.liveHighlights[highlightKey]) : false));
  const valueColor =
    tone === 'good'
      ? 'text-emerald-700 dark:text-emerald-400'
      : tone === 'warn'
        ? 'text-amber-700 dark:text-amber-400'
        : tone === 'bad'
          ? 'text-red-700 dark:text-red-400'
          : 'text-[#0B3C5D] dark:text-[#E8F1F7]';

  return (
    <div
      className={`rounded-xl border border-[#D6E4EE] bg-white p-4 dark:border-[#1C3D53] dark:bg-[#0E2535] ${
        highlighted ? 'live-flash' : ''
      }`}
    >
      <div className="text-[11px] font-bold uppercase tracking-wider text-[#5B7183] dark:text-[#92AAB9]">{label}</div>
      <div className={`mt-1.5 text-2xl font-extrabold tabular-nums ${valueColor}`}>{value}</div>
      {meta && <div className="mt-1 truncate text-xs text-[#5B7183] dark:text-[#92AAB9]">{meta}</div>}
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  danger,
  onConfirm,
  onCancel,
  lang,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  lang: Lang;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-sm rounded-xl border border-[#D6E4EE] bg-white p-5 shadow-xl dark:border-[#1C3D53] dark:bg-[#0E2535]">
        <h3 className="text-base font-extrabold text-[#0E2433] dark:text-[#E8F1F7]">{title}</h3>
        <p className="mt-2 text-xs leading-relaxed text-[#5B7183] dark:text-[#92AAB9]">{message}</p>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="h-9 rounded-lg border border-[#D6E4EE] px-3.5 text-xs font-semibold text-[#5B7183] dark:border-[#1C3D53] dark:text-[#92AAB9]"
          >
            {tr('cancel', lang)}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`h-9 rounded-lg px-4 text-xs font-bold text-white ${
              danger ? 'bg-red-600 hover:bg-red-700' : 'bg-[#0B3C5D] hover:bg-[#082B42] dark:bg-[#4FC3F7] dark:text-[#06202F]'
            }`}
          >
            {confirmLabel ?? tr('confirm', lang)}
          </button>
        </div>
      </div>
    </div>
  );
}

export async function downloadWithAuth(url: string, init: RequestInit, fallbackFilename: string): Promise<void> {
  const headers = new Headers(init.headers);
  headers.set('X-Requested-With', 'XMLHttpRequest');
  const tok = getAccessToken();
  if (tok && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${tok}`);
  }
  const res = await fetch(url, { ...init, headers, credentials: 'include' });
  if (!res.ok) {
    throw new Error(`Download failed (${res.status})`);
  }
  const blob = await res.blob();
  const disp = res.headers.get('content-disposition') || '';
  const match = disp.match(/filename="?([^"]+)"?/i);
  const filename = match?.[1] || fallbackFilename;
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(href);
}
