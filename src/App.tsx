import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { apiFetch, registerStepUpHandler, setAccessToken, setStepUpToken, type UserProfile } from './lib/api.ts';
import { connectRealtimeSocket } from './lib/socket.ts';
import { tr } from './shared/i18n.ts';
import type { ModuleKey } from './shared/permissions.ts';
import { useUiStore } from './store/uiStore.ts';
import { AppShell } from './components/AppShell.tsx';
import { LoginPage } from './components/LoginPage.tsx';
import { ProfileSecurityModal } from './components/ProfileSecurityModal.tsx';
import { SetupWizard } from './components/SetupWizard.tsx';
import { StepUpModal } from './components/StepUpModal.tsx';
import { ModuleSkeleton } from './components/modules/ModuleShared.tsx';

const HomeModule = lazy(() => import('./components/modules/HomeModule.tsx').then((m) => ({ default: m.HomeModule })));
const FinanceModule = lazy(() => import('./components/modules/FinanceModule.tsx').then((m) => ({ default: m.FinanceModule })));
const GrowthModule = lazy(() => import('./components/modules/GrowthModule.tsx').then((m) => ({ default: m.GrowthModule })));
const FactoryModule = lazy(() => import('./components/modules/FactoryModule.tsx').then((m) => ({ default: m.FactoryModule })));
const QualityModule = lazy(() => import('./components/modules/QualityModule.tsx').then((m) => ({ default: m.QualityModule })));
const BooksModule = lazy(() => import('./components/modules/BooksModule.tsx').then((m) => ({ default: m.BooksModule })));
const HrModule = lazy(() => import('./components/modules/HrModule.tsx').then((m) => ({ default: m.HrModule })));
const LettersModule = lazy(() => import('./components/modules/LettersModule.tsx').then((m) => ({ default: m.LettersModule })));
const TasksModule = lazy(() => import('./components/modules/TasksModule.tsx').then((m) => ({ default: m.TasksModule })));
const IdeasModule = lazy(() => import('./components/modules/IdeasModule.tsx').then((m) => ({ default: m.IdeasModule })));
const ExportCenterModule = lazy(() => import('./components/modules/ExportCenterModule.tsx').then((m) => ({ default: m.ExportCenterModule })));
const AdminAuditModule = lazy(() => import('./components/modules/AdminAuditModule.tsx').then((m) => ({ default: m.AdminAuditModule })));

export default function App() {
  const queryClient = useQueryClient();
  const { lang, theme, activeTab, setActiveTab, profileOpen, setProfileOpen } = useUiStore();

  const [bootState, setBootState] = useState<'loading' | 'setup' | 'login' | 'ready'>('loading');
  const [user, setUser] = useState<UserProfile | null>(null);

  // Step-Up Modal Promise bridge
  const [stepUpOpen, setStepUpOpen] = useState(false);
  const stepUpPromiseRef = useRef<((ok: boolean) => void) | null>(null);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    document.documentElement.lang = lang;
  }, [theme, lang]);

  useEffect(() => {
    registerStepUpHandler(() => {
      return new Promise<boolean>((resolve) => {
        stepUpPromiseRef.current = resolve;
        setStepUpOpen(true);
      });
    });
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const boot = await apiFetch<{ needsSetup: boolean }>('/api/auth/bootstrap-status', {}, false);
        if (!active) return;
        if (boot.needsSetup) {
          setBootState('setup');
          return;
        }
        try {
          const me = await apiFetch<{ user: UserProfile }>('/api/auth/me');
          if (!active) return;
          setUser(me.user);
          if (!me.user.modules.includes(activeTab)) {
            setActiveTab((me.user.modules[0] as ModuleKey) || 'factory');
          }
          setBootState('ready');
        } catch {
          if (!active) return;
          setBootState('login');
        }
      } catch {
        if (!active) return;
        setBootState('login');
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // Connect real-time Socket.IO when authenticated
  useEffect(() => {
    if (!user || bootState !== 'ready') return;
    const disconnect = connectRealtimeSocket(queryClient, user.soundEnabled, user.pushEnabled);
    return () => disconnect();
  }, [user, bootState, queryClient]);

  const handleAuthSuccess = (authedUser: UserProfile) => {
    setUser(authedUser);
    if (!authedUser.modules.includes(activeTab)) {
      setActiveTab((authedUser.modules[0] as ModuleKey) || 'factory');
    }
    setBootState('ready');
  };

  const handleSignOut = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setAccessToken(null);
    setStepUpToken(null);
    setUser(null);
    queryClient.clear();
    setBootState('login');
  };

  const handleSignOutAll = async () => {
    try {
      await apiFetch('/api/auth/logout-all', { method: 'POST' });
    } catch {
      // ignore
    }
    setAccessToken(null);
    setStepUpToken(null);
    setUser(null);
    setProfileOpen(false);
    queryClient.clear();
    setBootState('login');
  };

  if (bootState === 'loading') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#EAF1F6] p-8 dark:bg-[#07151F]">
        <div className="w-full max-w-md">
          <ModuleSkeleton />
        </div>
      </div>
    );
  }

  if (bootState === 'setup') {
    return <SetupWizard onComplete={(u) => handleAuthSuccess(u)} />;
  }

  if (bootState === 'login' || !user) {
    return <LoginPage onLoginSuccess={handleAuthSuccess} />;
  }

  const allowedTab: ModuleKey = user.modules.includes(activeTab)
    ? activeTab
    : ((user.modules[0] as ModuleKey) || 'home');

  const renderModule = () => {
    switch (allowedTab) {
      case 'home':
        return <HomeModule user={user} />;
      case 'finance':
        return <FinanceModule user={user} />;
      case 'growth':
        return <GrowthModule user={user} />;
      case 'factory':
        return <FactoryModule user={user} />;
      case 'quality':
        return <QualityModule user={user} />;
      case 'books':
        return <BooksModule user={user} />;
      case 'hr':
        return <HrModule user={user} />;
      case 'letters':
        return <LettersModule user={user} />;
      case 'tasks':
        return <TasksModule user={user} />;
      case 'ideas':
        return <IdeasModule user={user} />;
      case 'export':
        return <ExportCenterModule user={user} />;
      case 'admin':
        return <AdminAuditModule user={user} />;
      default:
        return (
          <div className="rounded-xl border border-[#D6E4EE] bg-white p-6 text-center text-sm font-semibold dark:border-[#1C3D53] dark:bg-[#0E2535]">
            {tr('view_only', lang)}
          </div>
        );
    }
  };

  return (
    <>
      <AppShell user={user} onSignOut={handleSignOut} onSignOutAll={handleSignOutAll}>
        <Suspense fallback={<ModuleSkeleton />}>{renderModule()}</Suspense>
      </AppShell>

      <ProfileSecurityModal
        user={user}
        open={profileOpen}
        onClose={() => setProfileOpen(false)}
        onUserUpdated={(updated) => setUser(updated)}
        onSignOutEverywhere={handleSignOutAll}
      />

      <StepUpModal
        user={user}
        open={stepUpOpen}
        onSuccess={() => {
          setStepUpOpen(false);
          stepUpPromiseRef.current?.(true);
          stepUpPromiseRef.current = null;
        }}
        onCancel={() => {
          setStepUpOpen(false);
          stepUpPromiseRef.current?.(false);
          stepUpPromiseRef.current = null;
        }}
      />
    </>
  );
}
