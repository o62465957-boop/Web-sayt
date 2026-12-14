import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiFetch, type UserProfile } from '../lib/api.ts';
import { tr } from '../shared/i18n.ts';
import type { ModuleKey } from '../shared/permissions.ts';
import { useUiStore } from '../store/uiStore.ts';
import { PeakIcon } from './Icons.tsx';

export function CommandPalette({ user }: { user: UserProfile }) {
  const { lang, commandOpen, setCommandOpen, setActiveTab } = useUiStore();
  const [query, setQuery] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandOpen(!commandOpen);
      } else if (e.key === 'Escape' && commandOpen) {
        setCommandOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [commandOpen, setCommandOpen]);

  const { data } = useQuery({
    queryKey: ['global-search', query],
    queryFn: () =>
      apiFetch<{ results: { module: string; id: number; title: string; subtitle: string }[] }>(
        `/api/search?q=${encodeURIComponent(query)}`,
      ),
    enabled: commandOpen && query.trim().length >= 2,
  });

  if (!commandOpen) return null;

  const matchingModules = (user.modules as ModuleKey[]).filter((m) =>
    tr(m, lang).toLowerCase().includes(query.trim().toLowerCase()),
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 p-4 pt-20"
      onClick={() => setCommandOpen(false)}
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-xl border border-[#D6E4EE] bg-white shadow-2xl dark:border-[#1C3D53] dark:bg-[#0E2535]"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={tr('search', lang)}
      >
        <div className="flex items-center gap-2 border-b border-[#D6E4EE] px-4 py-3 dark:border-[#1C3D53]">
          <PeakIcon name="search" size={17} className="text-[#5B7183]" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`${tr('search', lang)}... (PO-2041, PEAK-FROST, OUT-2026)`}
            className="w-full bg-transparent text-sm text-[#0E2433] outline-none dark:text-[#E8F1F7]"
          />
          <kbd className="rounded border border-[#D6E4EE] px-1.5 py-0.5 text-[10px] font-semibold text-[#5B7183] dark:border-[#1C3D53]">
            ESC
          </kbd>
        </div>

        <div className="max-h-80 overflow-y-auto p-2">
          {matchingModules.length > 0 && (
            <div className="mb-2">
              <div className="px-2 py-1 text-[11px] font-bold text-[#5B7183] dark:text-[#92AAB9]">{tr('modules_label', lang)}</div>
              {matchingModules.map((mod) => (
                <button
                  key={mod}
                  type="button"
                  onClick={() => {
                    setActiveTab(mod);
                    setCommandOpen(false);
                    setQuery('');
                  }}
                  className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm font-semibold hover:bg-[#F3F8FB] dark:hover:bg-[#0A1D2B]"
                >
                  <PeakIcon name={mod} size={16} className="text-[#0B3C5D] dark:text-[#4FC3F7]" />
                  <span>{tr(mod, lang)}</span>
                </button>
              ))}
            </div>
          )}

          {data?.results && data.results.length > 0 && (
            <div>
              <div className="px-2 py-1 text-[11px] font-bold text-[#5B7183] dark:text-[#92AAB9]">{tr('records_label', lang)}</div>
              {data.results.map((r) => (
                <button
                  key={`${r.module}-${r.id}`}
                  type="button"
                  onClick={() => {
                    setActiveTab(r.module as ModuleKey);
                    setCommandOpen(false);
                    setQuery('');
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm hover:bg-[#F3F8FB] dark:hover:bg-[#0A1D2B]"
                >
                  <div>
                    <div className="font-bold text-[#0B3C5D] dark:text-[#4FC3F7]">{r.title}</div>
                    <div className="text-xs text-[#5B7183] dark:text-[#92AAB9]">{r.subtitle}</div>
                  </div>
                  <span className="text-xs font-semibold text-[#5B7183]">{tr(r.module, lang)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
