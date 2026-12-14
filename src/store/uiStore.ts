import { create } from 'zustand';
import type { Lang } from '../shared/i18n.ts';
import type { ModuleKey } from '../shared/permissions.ts';

export type ConnectionState = 'live' | 'reconnecting' | 'offline';

interface ToastItem {
  id: string;
  message: string;
  tone: 'info' | 'success' | 'error';
  undoAction?: () => void;
}

interface UiState {
  lang: Lang;
  theme: 'light' | 'dark';
  activeTab: ModuleKey;
  sidebarCollapsed: boolean;
  kioskMode: boolean;
  commandOpen: boolean;
  shortcutsOpen: boolean;
  profileOpen: boolean;
  isLocked: boolean;
  unsavedDirty: boolean;
  connectionState: ConnectionState;
  lastEventId: number;
  liveHighlights: Record<string, number>;
  toasts: ToastItem[];
  setLang: (lang: Lang) => void;
  setTheme: (theme: 'light' | 'dark') => void;
  setActiveTab: (tab: ModuleKey) => void;
  toggleSidebar: () => void;
  setKioskMode: (v: boolean) => void;
  setCommandOpen: (v: boolean) => void;
  setShortcutsOpen: (v: boolean) => void;
  setProfileOpen: (v: boolean) => void;
  setLocked: (v: boolean) => void;
  setUnsavedDirty: (v: boolean) => void;
  setConnectionState: (s: ConnectionState) => void;
  setLastEventId: (id: number) => void;
  triggerHighlight: (key: string) => void;
  pushToast: (message: string, tone?: 'info' | 'success' | 'error', undoAction?: () => void) => void;
  dismissToast: (id: string) => void;
}

const getInitialLang = (): Lang => {
  try {
    const saved = localStorage.getItem('peak_lang');
    if (saved === 'uz' || saved === 'en' || saved === 'ru') return saved;
  } catch {
    // ignore
  }
  return 'uz';
};

const getInitialTheme = (): 'light' | 'dark' => {
  try {
    const saved = localStorage.getItem('peak_theme');
    if (saved === 'light' || saved === 'dark') return saved;
    if (typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches) return 'dark';
  } catch {
    // ignore
  }
  return 'light';
};

export const useUiStore = create<UiState>((set) => ({
  lang: getInitialLang(),
  theme: getInitialTheme(),
  activeTab: 'home',
  sidebarCollapsed: false,
  kioskMode: false,
  commandOpen: false,
  shortcutsOpen: false,
  profileOpen: false,
  isLocked: false,
  unsavedDirty: false,
  connectionState: 'reconnecting',
  lastEventId: 0,
  liveHighlights: {},
  toasts: [],

  setLang: (lang) => {
    try {
      localStorage.setItem('peak_lang', lang);
    } catch {
      // ignore
    }
    document.documentElement.lang = lang;
    set({ lang });
  },

  setTheme: (theme) => {
    try {
      localStorage.setItem('peak_theme', theme);
    } catch {
      // ignore
    }
    document.documentElement.classList.toggle('dark', theme === 'dark');
    set({ theme });
  },

  setActiveTab: (activeTab) => set({ activeTab }),
  toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
  setKioskMode: (kioskMode) => set({ kioskMode }),
  setCommandOpen: (commandOpen) => set({ commandOpen }),
  setShortcutsOpen: (shortcutsOpen) => set({ shortcutsOpen }),
  setProfileOpen: (profileOpen) => set({ profileOpen }),
  setLocked: (isLocked) => set({ isLocked }),
  setUnsavedDirty: (unsavedDirty) => set({ unsavedDirty }),
  setConnectionState: (connectionState) => set({ connectionState }),
  setLastEventId: (lastEventId) => set((s) => ({ lastEventId: Math.max(s.lastEventId, lastEventId) })),

  triggerHighlight: (key) => {
    const ts = Date.now();
    set((s) => ({ liveHighlights: { ...s.liveHighlights, [key]: ts } }));
    setTimeout(() => {
      set((s) => {
        if (s.liveHighlights[key] !== ts) return s;
        const copy = { ...s.liveHighlights };
        delete copy[key];
        return { liveHighlights: copy };
      });
    }, 1600);
  },

  pushToast: (message, tone = 'info', undoAction) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, message, tone, undoAction }] }));
    setTimeout(() => {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    }, 4500);
  },

  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));
