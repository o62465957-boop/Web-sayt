import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '../lib/api.ts';
import { formatRelativeTime, formatTashkentTime } from '../shared/domain.ts';
import { tr } from '../shared/i18n.ts';
import { DEPARTMENTS, type ModuleKey } from '../shared/permissions.ts';
import { useUiStore } from '../store/uiStore.ts';
import { PeakIcon, type IconName } from './Icons.tsx';

interface NotificationItem {
  id: number;
  type: string;
  category: 'tasks' | 'letters' | 'alerts';
  titleUz: string;
  titleEn: string;
  titleRu: string;
  senderName: string;
  department: string;
  relatedModule: string;
  relatedId: number | null;
  read: boolean;
  createdAt: string;
}

export function NotificationBell() {
  const { lang, setActiveTab } = useUiStore();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<'all' | 'tasks' | 'letters' | 'alerts'>('all');
  const containerRef = useRef<HTMLDivElement>(null);

  const { data } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => apiFetch<{ notifications: NotificationItem[]; unreadCount: number }>('/api/notifications'),
    refetchInterval: 60_000,
  });

  const unreadCount = data?.unreadCount ?? 0;

  // Reflect unread count in browser tab title
  useEffect(() => {
    const base = 'PEAK FACTORY OS';
    document.title = unreadCount > 0 ? `(${unreadCount > 99 ? '99+' : unreadCount}) ${base}` : base;
  }, [unreadCount]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, []);

  const markRead = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/notifications/${id}/read`, { method: 'POST' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['notifications'] }),
  });

  const markAllRead = useMutation({
    mutationFn: () => apiFetch('/api/notifications/read-all', { method: 'POST' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['notifications'] }),
  });

  const items = (data?.notifications ?? []).filter((n) => filter === 'all' || n.category === filter);
  const todayStr = new Date().toISOString().slice(0, 10);
  const todayItems = items.filter((n) => n.createdAt.slice(0, 10) === todayStr);
  const earlierItems = items.filter((n) => n.createdAt.slice(0, 10) !== todayStr);

  const getIcon = (cat: string): IconName => {
    if (cat === 'tasks') return 'tasks';
    if (cat === 'letters') return 'letters';
    return 'alert';
  };

  const renderGroup = (title: string, list: NotificationItem[]) => {
    if (list.length === 0) return null;
    return (
      <div>
        <div className="bg-[#F3F8FB] px-4 py-1.5 text-[11px] font-bold text-[#5B7183] dark:bg-[#0A1D2B] dark:text-[#92AAB9]">
          {title}
        </div>
        {list.map((n) => {
          const text = lang === 'uz' ? n.titleUz : lang === 'ru' ? n.titleRu : n.titleEn;
          return (
            <button
              key={n.id}
              type="button"
              onClick={() => {
                if (!n.read) markRead.mutate(n.id);
                setActiveTab(n.relatedModule as ModuleKey);
                setOpen(false);
              }}
              className="flex w-full items-start gap-3 border-b border-[#D6E4EE]/70 px-4 py-3 text-left transition hover:bg-[#F3F8FB] dark:border-[#1C3D53]/70 dark:hover:bg-[#0A1D2B]"
            >
              <div className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[#EAF1F6] text-[#0B3C5D] dark:bg-[#133247] dark:text-[#4FC3F7]">
                <PeakIcon name={getIcon(n.category)} size={15} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-2">
                  <p className={`text-xs leading-snug ${n.read ? 'font-medium text-[#5B7183] dark:text-[#92AAB9]' : 'font-bold text-[#0E2433] dark:text-[#E8F1F7]'}`}>
                    {text}
                  </p>
                  {!n.read && <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-[#1B87C4]" aria-label="Unread" />}
                </div>
                <div className="mt-1 flex items-center gap-1.5 text-[11px] text-[#5B7183] dark:text-[#92AAB9]" title={formatTashkentTime(n.createdAt)}>
                  <span className="truncate">{n.senderName}</span>
                  <span aria-hidden="true">·</span>
                  <span>{(DEPARTMENTS as readonly string[]).includes(n.department) ? tr(`dept_${n.department}`, lang) : n.department}</span>
                  <span aria-hidden="true">·</span>
                  <span className="whitespace-nowrap">{formatRelativeTime(n.createdAt, lang)}</span>
                </div>
              </div>
            </button>
          );
        })}
      </div>
    );
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={`${tr('notifications', lang)} (${unreadCount})`}
        aria-expanded={open}
        className="relative grid h-9 w-9 place-items-center rounded-lg border border-[#D6E4EE] bg-white text-[#0E2433] hover:bg-[#F3F8FB] dark:border-[#1C3D53] dark:bg-[#0E2535] dark:text-[#E8F1F7] dark:hover:bg-[#133247]"
      >
        <PeakIcon name="bell" size={17} />
        {unreadCount > 0 && (
          <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#D6453D] px-1 text-[10px] font-extrabold text-white">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="region"
          aria-label={tr('notifications', lang)}
          className="fixed left-4 right-4 top-16 z-50 max-h-[75vh] overflow-hidden rounded-xl border border-[#D6E4EE] bg-white shadow-xl dark:border-[#1C3D53] dark:bg-[#0E2535] sm:absolute sm:left-auto sm:right-0 sm:top-11 sm:w-96"
        >
          <div className="flex items-center justify-between border-b border-[#D6E4EE] px-4 py-3 dark:border-[#1C3D53]">
            <h3 className="text-sm font-extrabold text-[#0B3C5D] dark:text-[#4FC3F7]">{tr('notifications', lang)}</h3>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={() => markAllRead.mutate()}
                className="text-xs font-semibold text-[#1B87C4] hover:underline dark:text-[#4FC3F7]"
              >
                {tr('mark_all_read', lang)}
              </button>
            )}
          </div>

          <div className="flex gap-1 border-b border-[#D6E4EE] px-3 py-2 dark:border-[#1C3D53]">
            {(
              [
                ['all', 'all'],
                ['tasks', 'n_tasks'],
                ['letters', 'n_letters'],
                ['alerts', 'n_alerts'],
              ] as const
            ).map(([key, labelKey]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`rounded-md px-2.5 py-1 text-xs font-semibold ${
                  filter === key
                    ? 'bg-[#0B3C5D] text-white dark:bg-[#4FC3F7] dark:text-[#06202F]'
                    : 'text-[#5B7183] hover:bg-[#F3F8FB] dark:text-[#92AAB9] dark:hover:bg-[#0A1D2B]'
                }`}
              >
                {tr(labelKey, lang)}
              </button>
            ))}
          </div>

          <div className="max-h-[52vh] overflow-y-auto">
            {items.length === 0 ? (
              <div className="px-4 py-10 text-center text-xs text-[#5B7183] dark:text-[#92AAB9]">
                {tr('no_data', lang)}
              </div>
            ) : (
              <>
                {renderGroup(tr('today', lang), todayItems)}
                {renderGroup(tr('earlier', lang), earlierItems)}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
