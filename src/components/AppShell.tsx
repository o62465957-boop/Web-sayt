import React, { useEffect, useState } from 'react';
import { apiFetch, setAccessToken, type UserProfile } from '../lib/api.ts';
import { tr } from '../shared/i18n.ts';
import type { ModuleKey } from '../shared/permissions.ts';
import { useUiStore } from '../store/uiStore.ts';
import { CommandPalette } from './CommandPalette.tsx';
import { PeakIcon, PeakLogoMark } from './Icons.tsx';
import { NotificationBell } from './NotificationBell.tsx';
import { OfflineBanner, PWAInstallButton } from './PWAInstallButton.tsx';

export function AppShell({
  user,
  onSignOut,
  onSignOutAll,
  children,
}: {
  user: UserProfile;
  onSignOut: () => void;
  onSignOutAll: () => void;
  children: React.ReactNode;
}) {
  const {
    lang,
    setLang,
    theme,
    setTheme,
    activeTab,
    setActiveTab,
    sidebarCollapsed,
    toggleSidebar,
    setCommandOpen,
    shortcutsOpen,
    setShortcutsOpen,
    setProfileOpen,
    isLocked,
    setLocked,
    unsavedDirty,
    setUnsavedDirty,
    connectionState,
    toasts,
    dismissToast,
  } = useUiStore();

  const [moreOpen, setMoreOpen] = useState(false);
  const [unlockPass, setUnlockPass] = useState('');
  const [showUnlockPass, setShowUnlockPass] = useState(false);
  const [unlockErr, setUnlockErr] = useState('');

  const modules = user.modules as ModuleKey[];
  const mobilePrimary = modules.length <= 4 ? modules : modules.slice(0, 4);

  // Idle auto-lock timer
  useEffect(() => {
    if (!user.lockMinutes || user.lockMinutes <= 0) return;
    let lastActivity = Date.now();
    const bump = () => {
      lastActivity = Date.now();
    };
    const events = ['pointerdown', 'keydown', 'scroll', 'touchstart'];
    events.forEach((ev) => window.addEventListener(ev, bump, { passive: true }));
    const timer = window.setInterval(() => {
      if (!isLocked && Date.now() - lastActivity > user.lockMinutes * 60_000) {
        setLocked(true);
      }
    }, 5000);
    return () => {
      events.forEach((ev) => window.removeEventListener(ev, bump));
      window.clearInterval(timer);
    };
  }, [user.lockMinutes, isLocked, setLocked]);

  // Keyboard shortcuts help (?)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target as HTMLElement)?.isContentEditable) return;
      if (e.key === '?') {
        e.preventDefault();
        setShortcutsOpen(!shortcutsOpen);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [shortcutsOpen, setShortcutsOpen]);

  // Warn before closing tab with unsaved changes
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (unsavedDirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [unsavedDirty]);

  const navigateTab = (tab: ModuleKey) => {
    if (unsavedDirty) {
      setUnsavedDirty(false);
    }
    setActiveTab(tab);
    setMoreOpen(false);
  };

  const handleUnlockCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setUnlockErr('');
    try {
      const res = await apiFetch<{ accessToken?: string }>('/api/auth/unlock', {
        method: 'POST',
        body: JSON.stringify({ username: user.username, code: unlockPass }),
      });
      if (res.accessToken) setAccessToken(res.accessToken);
      setUnlockPass('');
      setLocked(false);
    } catch {
      setUnlockErr(tr('auth_invalid_password', lang));
    }
  };

  const initials = user.fullName
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

  return (
    <div className="min-h-screen bg-[#EAF1F6] text-[#0E2433] dark:bg-[#07151F] dark:text-[#E8F1F7]">
      <div className="flex min-h-screen">
        {/* Desktop Sidebar */}
        <aside
          className={`hidden shrink-0 flex-col bg-gradient-to-b from-[#0D4468] via-[#0B3C5D] to-[#082B42] text-white transition-all duration-200 md:sticky md:top-0 md:flex md:h-screen ${
            sidebarCollapsed ? 'w-[76px] px-2.5' : 'w-[252px] px-3.5'
          } py-4`}
        >
          <div className="flex items-center justify-between px-1.5 pb-5">
            <div className="flex items-center gap-2.5 overflow-hidden">
              <PeakLogoMark size={36} />
              {!sidebarCollapsed && (
                <div className="min-w-0">
                  <div className="text-base font-extrabold tracking-wide leading-none">PEAK</div>
                  <div className="mt-0.5 text-[10px] font-semibold tracking-[0.16em] text-[#9CC1D9]">FACTORY OS</div>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={toggleSidebar}
              aria-label="Toggle sidebar"
              className="grid h-7 w-7 place-items-center rounded-md text-[#B9D3E4] hover:bg-white/10 hover:text-white"
            >
              <PeakIcon name={sidebarCollapsed ? 'chevronRight' : 'chevronLeft'} size={16} />
            </button>
          </div>

          <nav aria-label="Primary" className="flex-1 space-y-1 overflow-y-auto">
            {modules.map((mod) => {
              const active = activeTab === mod;
              return (
                <button
                  key={mod}
                  type="button"
                  onClick={() => navigateTab(mod)}
                  aria-current={active ? 'page' : undefined}
                  title={sidebarCollapsed ? tr(mod, lang) : undefined}
                  className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13.5px] font-semibold transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[#4FC3F7]/20 text-white'
                      : 'text-[#B9D3E4] hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <PeakIcon name={mod} size={18} />
                  {!sidebarCollapsed && <span className="truncate">{tr(mod, lang)}</span>}
                </button>
              );
            })}
          </nav>

          <div className="mt-3 rounded-xl bg-white/10 p-2.5">
            <div className="flex items-center gap-2.5">
              <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[#4FC3F7] text-xs font-extrabold text-[#06202F]">
                {initials}
              </div>
              {!sidebarCollapsed && (
                <div className="min-w-0">
                  <div className="truncate text-xs font-bold text-white">{user.fullName}</div>
                  <div className="truncate text-[11px] text-[#9CC1D9]">
                    {tr(user.roleKey === 'hr' ? 'hr_role' : user.roleKey, lang)}
                  </div>
                </div>
              )}
            </div>
            <div className={`mt-2.5 flex gap-1.5 ${sidebarCollapsed ? 'flex-col' : ''}`}>
              <button
                type="button"
                onClick={() => setProfileOpen(true)}
                title={tr('profile', lang)}
                className="grid h-8 flex-1 place-items-center rounded-lg bg-white/10 text-white hover:bg-white/20"
              >
                <PeakIcon name="user" size={15} />
              </button>
              <button
                type="button"
                onClick={() => setLocked(true)}
                title={tr('lock_now', lang)}
                className="grid h-8 flex-1 place-items-center rounded-lg bg-white/10 text-white hover:bg-white/20"
              >
                <PeakIcon name="lock" size={15} />
              </button>
              <button
                type="button"
                onClick={onSignOut}
                title={tr('sign_out', lang)}
                className="grid h-8 flex-1 place-items-center rounded-lg bg-white/10 text-white hover:bg-white/20"
              >
                <PeakIcon name="logout" size={15} />
              </button>
            </div>
          </div>
        </aside>

        {/* Main column */}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-[#D6E4EE] bg-[#EAF1F6]/90 px-4 py-2.5 backdrop-blur-md dark:border-[#1C3D53] dark:bg-[#07151F]/90 sm:px-6">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex items-center gap-2 md:hidden">
                <PeakLogoMark size={30} />
              </div>
              <h1 className="truncate text-lg font-extrabold text-[#0B3C5D] dark:text-[#4FC3F7]">
                {tr(activeTab, lang)}
              </h1>
              {/* Live Real-Time Connection Indicator */}
              <div
                className="hidden items-center gap-1.5 text-xs font-semibold text-[#5B7183] dark:text-[#92AAB9] sm:flex"
                title={tr(connectionState, lang)}
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    connectionState === 'live'
                      ? 'bg-emerald-500'
                      : connectionState === 'reconnecting'
                        ? 'bg-amber-500'
                        : 'bg-red-500'
                  }`}
                />
                <span>{tr(connectionState, lang)}</span>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => setCommandOpen(true)}
                className="hidden h-9 items-center gap-2 rounded-lg border border-[#D6E4EE] bg-white px-3 text-xs font-medium text-[#5B7183] hover:bg-[#F3F8FB] dark:border-[#1C3D53] dark:bg-[#0E2535] dark:text-[#92AAB9] lg:inline-flex"
              >
                <PeakIcon name="search" size={14} />
                <span>{tr('search', lang)}</span>
                <kbd className="rounded border border-[#D6E4EE] px-1 text-[10px] dark:border-[#1C3D53]">⌘K</kbd>
              </button>

              <PWAInstallButton />
              <NotificationBell />

              <div className="hidden rounded-lg border border-[#D6E4EE] bg-white p-0.5 dark:border-[#1C3D53] dark:bg-[#0E2535] sm:inline-flex">
                {(['uz', 'en', 'ru'] as const).map((l) => (
                  <button
                    key={l}
                    type="button"
                    onClick={() => setLang(l)}
                    className={`rounded-md px-2 py-1 text-[11px] font-bold uppercase ${
                      lang === l
                        ? 'bg-[#0B3C5D] text-white dark:bg-[#4FC3F7] dark:text-[#06202F]'
                        : 'text-[#5B7183] dark:text-[#92AAB9]'
                    }`}
                  >
                    {l}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
                aria-label="Theme"
                className="grid h-9 w-9 place-items-center rounded-lg border border-[#D6E4EE] bg-white text-[#0E2433] hover:bg-[#F3F8FB] dark:border-[#1C3D53] dark:bg-[#0E2535] dark:text-[#E8F1F7]"
              >
                <PeakIcon name={theme === 'dark' ? 'sun' : 'moon'} size={16} />
              </button>

              <button
                type="button"
                onClick={() => setShortcutsOpen(true)}
                aria-label={tr('shortcuts', lang)}
                className="hidden h-9 w-9 place-items-center rounded-lg border border-[#D6E4EE] bg-white text-[#0E2433] hover:bg-[#F3F8FB] dark:border-[#1C3D53] dark:bg-[#0E2535] dark:text-[#E8F1F7] sm:grid"
              >
                <PeakIcon name="keyboard" size={16} />
              </button>

              <button
                type="button"
                onClick={() => setProfileOpen(true)}
                aria-label={tr('profile', lang)}
                className="grid h-9 w-9 place-items-center rounded-lg border border-[#D6E4EE] bg-white text-[#0E2433] hover:bg-[#F3F8FB] dark:border-[#1C3D53] dark:bg-[#0E2535] dark:text-[#E8F1F7] md:hidden"
              >
                <PeakIcon name="user" size={16} />
              </button>
            </div>
          </header>

          <main className="mx-auto w-full max-w-[1280px] flex-1 px-4 py-6 pb-24 sm:px-6 md:pb-10">
            {children}
          </main>
        </div>
      </div>

      {/* Mobile Bottom Tab Bar (>= 44px touch targets) */}
      <nav
        aria-label="Mobile Navigation"
        className="fixed inset-x-0 bottom-0 z-40 grid auto-cols-fr grid-flow-col border-t border-[#D6E4EE] bg-white/95 px-1 pb-[env(safe-area-inset-bottom,0px)] pt-1 backdrop-blur-md dark:border-[#1C3D53] dark:bg-[#0E2535]/95 md:hidden"
      >
        {mobilePrimary.map((mod) => {
          const active = activeTab === mod;
          return (
            <button
              key={mod}
              type="button"
              onClick={() => navigateTab(mod)}
              className={`flex min-h-[48px] flex-col items-center justify-center gap-0.5 rounded-lg px-1 text-[10px] font-bold ${
                active ? 'text-[#0B3C5D] dark:text-[#4FC3F7]' : 'text-[#5B7183] dark:text-[#92AAB9]'
              }`}
            >
              <PeakIcon name={mod} size={20} />
              <span className="max-w-full truncate">{tr(mod, lang)}</span>
            </button>
          );
        })}
        {modules.length > 4 && (
          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            className="flex min-h-[48px] flex-col items-center justify-center gap-0.5 rounded-lg px-1 text-[10px] font-bold text-[#5B7183] dark:text-[#92AAB9]"
          >
            <PeakIcon name="more" size={20} />
            <span>{tr('all', lang)}</span>
          </button>
        )}
      </nav>

      {/* Mobile More Sheet */}
      {moreOpen && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/50 md:hidden" onClick={() => setMoreOpen(false)}>
          <div
            className="w-full rounded-t-2xl border-t border-[#D6E4EE] bg-white p-5 dark:border-[#1C3D53] dark:bg-[#0E2535]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-[#D6E4EE] dark:bg-[#1C3D53]" />
            <div className="grid grid-cols-2 gap-2">
              {modules.map((mod) => (
                <button
                  key={mod}
                  type="button"
                  onClick={() => navigateTab(mod)}
                  className="flex min-h-[44px] items-center gap-2.5 rounded-lg border border-[#D6E4EE] px-3 text-xs font-bold dark:border-[#1C3D53]"
                >
                  <PeakIcon name={mod} size={17} />
                  <span className="truncate">{tr(mod, lang)}</span>
                </button>
              ))}
            </div>
            <div className="mt-4 flex gap-2">
              {(['uz', 'en', 'ru'] as const).map((l) => (
                <button
                  key={l}
                  type="button"
                  onClick={() => setLang(l)}
                  className={`min-h-[44px] flex-1 rounded-lg border text-xs font-bold uppercase ${
                    lang === l ? 'border-[#0B3C5D] bg-[#0B3C5D] text-white' : 'border-[#D6E4EE] dark:border-[#1C3D53]'
                  }`}
                >
                  {l}
                </button>
              ))}
            </div>
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  setLocked(true);
                }}
                className="min-h-[44px] flex-1 rounded-lg border border-[#D6E4EE] text-xs font-bold dark:border-[#1C3D53]"
              >
                {tr('lock_now', lang)}
              </button>
              <button
                type="button"
                onClick={onSignOutAll}
                className="min-h-[44px] flex-1 rounded-lg bg-red-50 text-xs font-bold text-red-700 dark:bg-red-950/60 dark:text-red-300"
              >
                {tr('sign_out', lang)}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Idle Auto-Lock Overlay */}
      {isLocked && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-gradient-to-b from-[#0D4468] to-[#082B42] p-4 text-white">
          <div className="w-full max-w-sm rounded-xl border border-white/15 bg-white/10 p-6 text-center backdrop-blur-md">
            <div className="mx-auto mb-3 flex justify-center">
              <PeakLogoMark size={48} />
            </div>
            <h2 className="text-xl font-extrabold">{tr('session_locked', lang)}</h2>
            <p className="mt-1 text-sm text-[#B9D3E4]">{user.fullName}</p>
            {unlockErr && <div className="mt-3 rounded-lg bg-red-500/20 px-3 py-1.5 text-xs font-semibold text-red-200">{unlockErr}</div>}
            <form onSubmit={handleUnlockCode} className="mt-4 space-y-2.5">
              <div className="relative">
                <input
                  type={showUnlockPass ? 'text' : 'password'}
                  required
                  autoFocus
                  value={unlockPass}
                  onChange={(e) => setUnlockPass(e.target.value)}
                  placeholder={user.quickCodeEnabled ? tr('unlock_placeholder', lang) : tr('enter_login_code_only', lang)}
                  className="h-11 w-full rounded-lg border border-white/25 bg-white/10 pl-3 pr-10 text-center text-sm font-semibold text-white placeholder:text-white/55"
                />
                <button
                  type="button"
                  onClick={() => setShowUnlockPass((v) => !v)}
                  aria-label="Toggle visibility"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-white/75 hover:text-white"
                >
                  <PeakIcon name={showUnlockPass ? 'eyeOff' : 'eye'} size={16} />
                </button>
              </div>
              <button type="submit" className="h-11 w-full rounded-lg bg-[#4FC3F7] text-sm font-bold text-[#06202F] hover:brightness-110">
                {tr('unlock', lang)}
              </button>
            </form>
            <button type="button" onClick={onSignOut} className="mt-4 text-xs text-[#B9D3E4] underline">
              {tr('sign_out', lang)}
            </button>
          </div>
        </div>
      )}

      {/* Keyboard Shortcuts Help Modal */}
      {shortcutsOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setShortcutsOpen(false)}>
          <div
            className="w-full max-w-sm rounded-xl border border-[#D6E4EE] bg-white p-5 dark:border-[#1C3D53] dark:bg-[#0E2535]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#D6E4EE] pb-3 dark:border-[#1C3D53]">
              <h3 className="text-sm font-extrabold">{tr('shortcuts', lang)}</h3>
              <button type="button" onClick={() => setShortcutsOpen(false)}>
                <PeakIcon name="x" size={16} />
              </button>
            </div>
            <div className="mt-3 space-y-2 text-xs">
              <div className="flex justify-between">
                <span>{tr('search', lang)}</span>
                <kbd className="rounded border px-1.5 py-0.5 font-mono">Ctrl / Cmd + K</kbd>
              </div>
              <div className="flex justify-between">
                <span>{tr('shortcuts', lang)}</span>
                <kbd className="rounded border px-1.5 py-0.5 font-mono">?</kbd>
              </div>
              <div className="flex justify-between">
                <span>{tr('close', lang)}</span>
                <kbd className="rounded border px-1.5 py-0.5 font-mono">Esc</kbd>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Toasts with Undo */}
      <div className="fixed bottom-20 right-4 z-50 flex flex-col gap-2 md:bottom-5">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            role="status"
            className={`flex items-center gap-3 rounded-lg px-4 py-2.5 text-xs font-bold shadow-lg ${
              toast.tone === 'error'
                ? 'bg-[#D6453D] text-white'
                : toast.tone === 'success'
                  ? 'bg-[#0B3C5D] text-white dark:bg-[#4FC3F7] dark:text-[#06202F]'
                  : 'bg-[#0E2433] text-white'
            }`}
          >
            <span>{toast.message}</span>
            {toast.undoAction && (
              <button
                type="button"
                onClick={() => {
                  toast.undoAction?.();
                  dismissToast(toast.id);
                }}
                className="underline"
              >
                {tr('undo', lang)}
              </button>
            )}
          </div>
        ))}
      </div>

      <OfflineBanner />
      <CommandPalette user={user} />
    </div>
  );
}
