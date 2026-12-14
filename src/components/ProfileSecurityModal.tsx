import React, { useState } from 'react';
import { apiFetch, type UserProfile } from '../lib/api.ts';
import { evaluatePasswordStrength, validateQuickPin } from '../shared/domain.ts';
import { tr } from '../shared/i18n.ts';
import { useUiStore } from '../store/uiStore.ts';
import { PeakIcon } from './Icons.tsx';

export function ProfileSecurityModal({
  user,
  open,
  onClose,
  onUserUpdated,
  onSignOutEverywhere,
}: {
  user: UserProfile;
  open: boolean;
  onClose: () => void;
  onUserUpdated: (u: UserProfile) => void;
  onSignOutEverywhere: () => void;
}) {
  const { lang, pushToast } = useUiStore();
  const [pinCurrentPass, setPinCurrentPass] = useState('');
  const [newQuickPin, setNewQuickPin] = useState('');
  const [totpSetup, setTotpSetup] = useState<{ secret: string; qrDataUrl: string; recoveryCodes: string[] } | null>(null);
  const [totpVerifyCode, setTotpVerifyCode] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showNewPass, setShowNewPass] = useState(false);
  const [lockMinutes, setLockMinutes] = useState(user.lockMinutes);
  const [soundEnabled, setSoundEnabled] = useState(user.soundEnabled);
  const [pushEnabled, setPushEnabled] = useState(user.pushEnabled);
  const [telegramChatId, setTelegramChatId] = useState(user.telegramChatId || '');

  if (!open) return null;

  const handleSaveQuickPin = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateQuickPin(newQuickPin);
    if (!check.ok) {
      pushToast(check.error || tr('auth_setup_failed', lang), 'error');
      return;
    }
    try {
      const res = await apiFetch<{ user: UserProfile }>('/api/auth/quick-code', {
        method: 'POST',
        body: JSON.stringify({ currentPassword: pinCurrentPass, quickPin: newQuickPin.trim() }),
      });
      onUserUpdated(res.user);
      setPinCurrentPass('');
      setNewQuickPin('');
      pushToast(tr('quick_pin_saved', lang), 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : tr('auth_invalid_password', lang), 'error');
    }
  };

  const handleClearQuickPin = async () => {
    if (!pinCurrentPass) {
      pushToast(tr('current_password', lang), 'error');
      return;
    }
    try {
      const res = await apiFetch<{ user: UserProfile }>('/api/auth/quick-code', {
        method: 'POST',
        body: JSON.stringify({ currentPassword: pinCurrentPass, quickPin: null }),
      });
      onUserUpdated(res.user);
      setPinCurrentPass('');
      setNewQuickPin('');
      pushToast(tr('quick_pin_cleared', lang), 'info');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : tr('auth_invalid_password', lang), 'error');
    }
  };

  const beginTotp = async () => {
    const res = await apiFetch<{ secret: string; qrDataUrl: string; recoveryCodes: string[] }>('/api/auth/totp/setup', {
      method: 'POST',
    });
    setTotpSetup(res);
  };

  const confirmTotp = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/auth/totp/enable', {
        method: 'POST',
        body: JSON.stringify({ code: totpVerifyCode }),
      });
      onUserUpdated({ ...user, totpEnabled: true });
      setTotpSetup(null);
      setTotpVerifyCode('');
      pushToast(tr('totp_enabled_toast', lang), 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : tr('auth_signin_failed', lang), 'error');
    }
  };

  const savePrefs = async () => {
    let finalPush = pushEnabled;
    if (pushEnabled && typeof Notification !== 'undefined' && Notification.permission === 'default') {
      const perm = await Notification.requestPermission();
      finalPush = perm === 'granted';
      setPushEnabled(finalPush);
    }
    const res = await apiFetch<{ user: UserProfile }>('/api/auth/preferences', {
      method: 'PATCH',
      body: JSON.stringify({
        lockMinutes,
        soundEnabled,
        pushEnabled: finalPush,
        telegramChatId: telegramChatId.trim() || null,
      }),
    });
    onUserUpdated(res.user);
    pushToast(tr('save', lang), 'success');
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    const strength = evaluatePasswordStrength(newPassword);
    if (!strength.valid) {
      pushToast(strength.reasons.includes('breached') ? tr('pass_breached', lang) : tr('pass_min12', lang), 'error');
      return;
    }
    try {
      await apiFetch('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      pushToast(tr('password_updated', lang), 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : tr('auth_signin_failed', lang), 'error');
    }
  };

  const roleLabel = tr(user.roleKey === 'hr' ? 'hr_role' : user.roleKey, lang);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4" role="dialog" aria-modal="true">
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-[#D6E4EE] bg-white p-6 shadow-xl dark:border-[#1C3D53] dark:bg-[#0E2535]">
        <div className="flex items-center justify-between border-b border-[#D6E4EE] pb-4 dark:border-[#1C3D53]">
          <div>
            <h2 className="text-lg font-extrabold text-[#0B3C5D] dark:text-[#4FC3F7]">{tr('profile', lang)}</h2>
            <p className="text-xs text-[#5B7183] dark:text-[#92AAB9]">
              {user.fullName} · {user.username} · {roleLabel}
            </p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-[#5B7183]">
            <PeakIcon name="x" size={18} />
          </button>
        </div>

        <div className="mt-5 space-y-6">
          {/* Quick PIN Code Section */}
          <form onSubmit={handleSaveQuickPin} className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#0E2433] dark:text-[#E8F1F7]">{tr('quick_pin_label', lang)}</h3>
              <span className="text-xs font-bold text-[#0B3C5D] dark:text-[#4FC3F7]">
                {user.quickCodeEnabled ? tr('active_label', lang) : tr('inactive_label', lang)}
              </span>
            </div>
            <p className="text-xs text-[#5B7183] dark:text-[#92AAB9]">{tr('quick_pin_desc', lang)}</p>
            <div className="grid gap-2 sm:grid-cols-3">
              <input
                type="password"
                required
                value={pinCurrentPass}
                onChange={(e) => setPinCurrentPass(e.target.value)}
                placeholder={tr('current_password', lang)}
                className="h-10 rounded-lg border border-[#D6E4EE] bg-white px-3 text-sm dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
              />
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                required
                value={newQuickPin}
                onChange={(e) => setNewQuickPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="4829"
                className="h-10 rounded-lg border border-[#D6E4EE] bg-white px-3 text-sm font-bold tracking-widest dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
              />
              <div className="flex gap-1.5">
                <button
                  type="submit"
                  className="h-10 flex-1 rounded-lg bg-[#0B3C5D] px-3 text-xs font-bold text-white dark:bg-[#4FC3F7] dark:text-[#06202F]"
                >
                  {tr('save', lang)}
                </button>
                {user.quickCodeEnabled && (
                  <button
                    type="button"
                    onClick={handleClearQuickPin}
                    className="h-10 rounded-lg border border-red-300 px-3 text-xs font-bold text-red-600 dark:border-red-900 dark:text-red-400"
                  >
                    {tr('delete', lang)}
                  </button>
                )}
              </div>
            </div>
          </form>

          {/* Change Access Code (Password) */}
          <form onSubmit={handlePasswordChange} className="space-y-3 border-t border-[#D6E4EE] pt-4 dark:border-[#1C3D53]">
            <h3 className="text-sm font-bold">{tr('password', lang)}</h3>
            <div className="grid gap-2 sm:grid-cols-3">
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder={tr('current_password', lang)}
                className="h-10 rounded-lg border border-[#D6E4EE] bg-white px-3 text-sm dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
              />
              <div className="relative">
                <input
                  type={showNewPass ? 'text' : 'password'}
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder={tr('new_password_hint', lang)}
                  className="h-10 w-full rounded-lg border border-[#D6E4EE] bg-white pl-3 pr-9 text-sm dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
                />
                <button
                  type="button"
                  onClick={() => setShowNewPass((v) => !v)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[#5B7183]"
                >
                  <PeakIcon name={showNewPass ? 'eyeOff' : 'eye'} size={15} />
                </button>
              </div>
              <button
                type="submit"
                className="h-10 rounded-lg border border-[#D6E4EE] bg-[#F3F8FB] text-xs font-bold text-[#0B3C5D] dark:border-[#1C3D53] dark:bg-[#0A1D2B] dark:text-[#4FC3F7]"
              >
                {tr('save', lang)}
              </button>
            </div>
            <p className="text-[11px] text-[#5B7183] dark:text-[#92AAB9]">{tr('pass_min12', lang)}</p>
          </form>

          {/* Optional TOTP 2FA Section */}
          <section className="space-y-3 border-t border-[#D6E4EE] pt-4 dark:border-[#1C3D53]">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold">{tr('totp_setup', lang)}</h3>
              <span className="text-xs font-semibold text-[#5B7183] dark:text-[#92AAB9]">
                {user.totpEnabled ? tr('active_label', lang) : tr('inactive_label', lang)}
              </span>
            </div>
            {!user.totpEnabled && !totpSetup && (
              <button
                type="button"
                onClick={beginTotp}
                className="h-9 rounded-lg border border-[#D6E4EE] bg-[#F3F8FB] px-3 text-xs font-bold text-[#0B3C5D] dark:border-[#1C3D53] dark:bg-[#0A1D2B] dark:text-[#4FC3F7]"
              >
                {tr('enable_totp', lang)}
              </button>
            )}
            {totpSetup && (
              <div className="space-y-3 rounded-lg border border-[#D6E4EE] bg-[#F3F8FB] p-4 dark:border-[#1C3D53] dark:bg-[#0A1D2B]">
                <div className="flex flex-col items-center gap-4 sm:flex-row">
                  <img src={totpSetup.qrDataUrl} alt="TOTP QR" className="h-32 w-32 rounded-lg bg-white p-1" />
                  <div className="flex-1 text-xs">
                    <div className="font-bold">{tr('recovery_codes', lang)}</div>
                    <div className="mt-1.5 grid grid-cols-2 gap-1 font-mono text-[11px]">
                      {totpSetup.recoveryCodes.map((c) => (
                        <span key={c} className="rounded bg-white px-2 py-0.5 dark:bg-[#0E2535]">
                          {c}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
                <form onSubmit={confirmTotp} className="flex gap-2">
                  <input
                    type="text"
                    required
                    value={totpVerifyCode}
                    onChange={(e) => setTotpVerifyCode(e.target.value)}
                    placeholder={tr('six_digit_code', lang)}
                    className="h-9 flex-1 rounded-lg border border-[#D6E4EE] bg-white px-3 text-sm dark:border-[#1C3D53] dark:bg-[#0E2535]"
                  />
                  <button type="submit" className="h-9 rounded-lg bg-[#0B3C5D] px-4 text-xs font-bold text-white dark:bg-[#4FC3F7] dark:text-[#06202F]">
                    {tr('confirm', lang)}
                  </button>
                </form>
              </div>
            )}
          </section>

          {/* Preferences */}
          <section className="space-y-3 border-t border-[#D6E4EE] pt-4 dark:border-[#1C3D53]">
            <h3 className="text-sm font-bold">{tr('auto_lock', lang)} & {tr('notifications', lang)}</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-xs font-semibold text-[#5B7183] dark:text-[#92AAB9]">
                {tr('auto_lock', lang)}
                <select
                  value={lockMinutes}
                  onChange={(e) => setLockMinutes(Number(e.target.value))}
                  className="mt-1 h-10 w-full rounded-lg border border-[#D6E4EE] bg-white px-3 text-sm text-[#0E2433] dark:border-[#1C3D53] dark:bg-[#0A1D2B] dark:text-[#E8F1F7]"
                >
                  <option value={1}>1 {tr('minute_short', lang)}</option>
                  <option value={5}>5 {tr('minute_short', lang)}</option>
                  <option value={15}>15 {tr('minute_short', lang)}</option>
                  <option value={30}>30 {tr('minute_short', lang)}</option>
                  <option value={0}>{tr('off_label', lang)}</option>
                </select>
              </label>

              <label className="text-xs font-semibold text-[#5B7183] dark:text-[#92AAB9]">
                {tr('telegram_id', lang)}
                <input
                  type="text"
                  value={telegramChatId}
                  onChange={(e) => setTelegramChatId(e.target.value)}
                  placeholder="123456789"
                  className="mt-1 h-10 w-full rounded-lg border border-[#D6E4EE] bg-white px-3 text-sm text-[#0E2433] dark:border-[#1C3D53] dark:bg-[#0A1D2B] dark:text-[#E8F1F7]"
                />
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-xs font-semibold">
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={soundEnabled} onChange={(e) => setSoundEnabled(e.target.checked)} className="h-4 w-4" />
                <span>{tr('sound_toggle', lang)}</span>
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={pushEnabled} onChange={(e) => setPushEnabled(e.target.checked)} className="h-4 w-4" />
                <span>{tr('push_toggle', lang)}</span>
              </label>
              <button
                type="button"
                onClick={savePrefs}
                className="ml-auto h-9 rounded-lg bg-[#0B3C5D] px-4 text-xs font-bold text-white dark:bg-[#4FC3F7] dark:text-[#06202F]"
              >
                {tr('save', lang)}
              </button>
            </div>
          </section>

          {/* Sign out everywhere */}
          <div className="flex justify-end border-t border-[#D6E4EE] pt-4 dark:border-[#1C3D53]">
            <button
              type="button"
              onClick={onSignOutEverywhere}
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-red-50 px-4 text-xs font-bold text-red-700 hover:bg-red-100 dark:bg-red-950/60 dark:text-red-300"
            >
              <PeakIcon name="logout" size={15} />
              <span>{tr('sign_out_all', lang)}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
