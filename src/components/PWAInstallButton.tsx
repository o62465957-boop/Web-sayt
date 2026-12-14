import { useEffect, useState } from 'react';
import { PeakIcon } from './Icons.tsx';
import { useUiStore } from '../store/uiStore.ts';
import { tr } from '../shared/i18n.ts';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function useOnlineStatus(): boolean {
  const [online, setOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

export function OfflineBanner() {
  const online = useOnlineStatus();
  const lang = useUiStore((s) => s.lang);
  if (online) return null;
  return (
    <div
      role="status"
      className="fixed bottom-16 left-4 right-4 z-50 flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900 shadow-sm dark:bg-amber-950/90 dark:text-amber-100 md:bottom-4 md:left-auto md:right-4 md:max-w-sm"
    >
      <PeakIcon name="alert" size={15} />
      <span>{tr('offline_banner', lang)}</span>
    </div>
  );
}

export function PWAInstallButton() {
  const lang = useUiStore((s) => s.lang);
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);
  const [showIosGuide, setShowIosGuide] = useState(false);

  useEffect(() => {
    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(standalone);
    setIsIOS(/iphone|ipad|ipod/i.test(window.navigator.userAgent));

    const handlePrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const handleInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };
    window.addEventListener('beforeinstallprompt', handlePrompt);
    window.addEventListener('appinstalled', handleInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handlePrompt);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, []);

  if (isInstalled) return null;

  if (deferredPrompt) {
    return (
      <button
        type="button"
        onClick={async () => {
          await deferredPrompt.prompt();
          const choice = await deferredPrompt.userChoice;
          if (choice.outcome === 'accepted') setIsInstalled(true);
          setDeferredPrompt(null);
        }}
        className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#D6E4EE] bg-[#F3F8FB] px-3 text-xs font-semibold text-[#0B3C5D] hover:bg-[#E1EEF6] dark:border-[#1C3D53] dark:bg-[#0A1D2B] dark:text-[#4FC3F7]"
      >
        <PeakIcon name="download" size={14} />
        <span>{tr('install_app', lang)}</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIosGuide(true)}
          className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#D6E4EE] bg-[#F3F8FB] px-3 text-xs font-semibold text-[#0B3C5D] dark:border-[#1C3D53] dark:bg-[#0A1D2B] dark:text-[#4FC3F7]"
        >
          <PeakIcon name="download" size={14} />
          <span>{tr('install_app', lang)}</span>
        </button>
        {showIosGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
            <div className="w-full max-w-sm rounded-xl border border-[#D6E4EE] bg-white p-5 dark:border-[#1C3D53] dark:bg-[#0E2535]">
              <h3 className="text-base font-bold text-[#0B3C5D] dark:text-[#4FC3F7]">{tr('ios_install_title', lang)}</h3>
              <p className="mt-2 text-sm text-[#5B7183] dark:text-[#92AAB9]">
                {tr('ios_install_desc', lang)}
              </p>
              <button
                type="button"
                onClick={() => setShowIosGuide(false)}
                className="mt-4 h-10 w-full rounded-lg bg-[#0B3C5D] text-sm font-semibold text-white dark:bg-[#4FC3F7] dark:text-[#06202F]"
              >
                {tr('close', lang)}
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}
