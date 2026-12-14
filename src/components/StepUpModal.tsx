import React, { useEffect, useState } from 'react';
import { apiFetch, setStepUpToken, type UserProfile } from '../lib/api.ts';
import { tr } from '../shared/i18n.ts';
import { useUiStore } from '../store/uiStore.ts';
import { PeakIcon } from './Icons.tsx';

type VerifyTab = 'quick_code' | 'password' | 'totp';

export function StepUpModal({
  user,
  open,
  onSuccess,
  onCancel,
}: {
  user: UserProfile;
  open: boolean;
  onSuccess: () => void;
  onCancel: () => void;
}) {
  const lang = useUiStore((s) => s.lang);
  const [tab, setTab] = useState<VerifyTab>(user.quickCodeEnabled ? 'quick_code' : 'password');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setTab(user.quickCodeEnabled ? 'quick_code' : 'password');
      setError('');
    }
  }, [open, user.quickCodeEnabled]);

  if (!open) return null;

  const verify = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const payload =
        tab === 'quick_code'
          ? { method: 'quick_code', code }
          : tab === 'totp'
            ? { method: 'totp', code }
            : { method: 'password', password };

      const res = await apiFetch<{ verified: boolean; stepUpToken?: string }>('/api/auth/step-up', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      if (res.stepUpToken) setStepUpToken(res.stepUpToken);
      setCode('');
      setPassword('');
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : tr('auth_invalid_password', lang));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-md rounded-xl border border-[#D6E4EE] bg-white p-6 shadow-xl dark:border-[#1C3D53] dark:bg-[#0E2535]">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2 text-[#0B3C5D] dark:text-[#4FC3F7]">
            <PeakIcon name="shield" size={20} />
            <h2 className="text-lg font-extrabold">{tr('step_up_title', lang)}</h2>
          </div>
          <button type="button" onClick={onCancel} aria-label={tr('close', lang)} className="rounded-lg p-1 text-[#5B7183]">
            <PeakIcon name="x" size={18} />
          </button>
        </div>
        <p className="mt-2 text-sm text-[#5B7183] dark:text-[#92AAB9]">{tr('step_up_desc', lang)}</p>

        {(user.quickCodeEnabled || user.totpEnabled) && (
          <div className="mt-3 flex gap-1 rounded-lg bg-[#F3F8FB] p-1 dark:bg-[#0A1D2B]">
            {user.quickCodeEnabled && (
              <button
                type="button"
                onClick={() => {
                  setTab('quick_code');
                  setError('');
                }}
                className={`flex-1 rounded-md py-1.5 text-xs font-bold ${
                  tab === 'quick_code' ? 'bg-white text-[#0B3C5D] shadow-xs dark:bg-[#0E2535] dark:text-[#4FC3F7]' : 'text-[#5B7183]'
                }`}
              >
                {tr('use_quick_pin_tab', lang)}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setTab('password');
                setError('');
              }}
              className={`flex-1 rounded-md py-1.5 text-xs font-bold ${
                tab === 'password' ? 'bg-white text-[#0B3C5D] shadow-xs dark:bg-[#0E2535] dark:text-[#4FC3F7]' : 'text-[#5B7183]'
              }`}
            >
              {tr('use_login_code_tab', lang)}
            </button>
            {user.totpEnabled && (
              <button
                type="button"
                onClick={() => {
                  setTab('totp');
                  setError('');
                }}
                className={`flex-1 rounded-md py-1.5 text-xs font-bold ${
                  tab === 'totp' ? 'bg-white text-[#0B3C5D] shadow-xs dark:bg-[#0E2535] dark:text-[#4FC3F7]' : 'text-[#5B7183]'
                }`}
              >
                {tr('use_totp_tab', lang)}
              </button>
            )}
          </div>
        )}

        {error && (
          <div className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 dark:bg-red-950/60 dark:text-red-300">
            {error}
          </div>
        )}

        <form onSubmit={verify} className="mt-4 space-y-3">
          {tab === 'quick_code' ? (
            <label className="block text-xs font-semibold text-[#5B7183] dark:text-[#92AAB9]">
              {tr('quick_pin_label', lang)}
              <input
                type="password"
                inputMode="numeric"
                maxLength={6}
                required
                autoFocus
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="••••"
                className="mt-1 h-11 w-full rounded-lg border border-[#D6E4EE] bg-white px-3 text-center text-base font-bold tracking-[0.35em] dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
              />
            </label>
          ) : tab === 'totp' ? (
            <label className="block text-xs font-semibold text-[#5B7183] dark:text-[#92AAB9]">
              {tr('totp_code', lang)}
              <input
                type="text"
                required
                autoFocus
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="123456"
                className="mt-1 h-11 w-full rounded-lg border border-[#D6E4EE] bg-white px-3 text-sm font-bold tracking-widest dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
              />
            </label>
          ) : (
            <label className="block text-xs font-semibold text-[#5B7183] dark:text-[#92AAB9]">
              {tr('password', lang)}
              <div className="relative mt-1">
                <input
                  type={showPw ? 'text' : 'password'}
                  required
                  autoFocus
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="h-11 w-full rounded-lg border border-[#D6E4EE] bg-white pl-3 pr-10 text-sm font-semibold dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
                />
                <button
                  type="button"
                  onClick={() => setShowPw((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#5B7183]"
                >
                  <PeakIcon name={showPw ? 'eyeOff' : 'eye'} size={16} />
                </button>
              </div>
            </label>
          )}
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={busy}
              className="h-10 flex-1 rounded-lg bg-[#0B3C5D] text-sm font-bold text-white dark:bg-[#4FC3F7] dark:text-[#06202F]"
            >
              {busy ? '...' : tr('confirm', lang)}
            </button>
            <button
              type="button"
              onClick={onCancel}
              className="h-10 rounded-lg border border-[#D6E4EE] px-4 text-sm font-semibold text-[#5B7183] dark:border-[#1C3D53]"
            >
              {tr('cancel', lang)}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
