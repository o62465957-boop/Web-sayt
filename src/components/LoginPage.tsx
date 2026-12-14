import React, { useEffect, useState } from 'react';
import { apiFetch, setAccessToken, type UserProfile } from '../lib/api.ts';
import { evaluatePasswordStrength, validateQuickPin } from '../shared/domain.ts';
import { tr } from '../shared/i18n.ts';
import { useUiStore } from '../store/uiStore.ts';
import { MountainLineArt, PeakIcon, PeakLogoMark } from './Icons.tsx';

export function LoginPage({
  onLoginSuccess,
}: {
  onLoginSuccess: (user: UserProfile) => void;
}) {
  const { lang, setLang, theme, setTheme } = useUiStore();
  const initialInvite =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('invite') || '' : '';
  const [mode, setMode] = useState<'login' | 'invite'>(initialInvite ? 'invite' : 'login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [totpCode, setTotpCode] = useState('');
  const [needs2fa, setNeeds2fa] = useState(false);

  const [inviteToken, setInviteToken] = useState(initialInvite);
  const [inviteInfo, setInviteInfo] = useState<{ fullName: string; username: string; roleKey: string; purpose?: string } | null>(null);
  const [invitePass, setInvitePass] = useState('');
  const [invitePin, setInvitePin] = useState('');
  const [showInvitePass, setShowInvitePass] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!initialInvite) return;
    let active = true;
    apiFetch<{ fullName: string; username: string; roleKey: string; purpose?: string }>(
      `/api/auth/invite/${encodeURIComponent(initialInvite.trim())}`,
    )
      .then((info) => {
        if (active) setInviteInfo(info);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : tr('auth_invite_invalid', lang));
      });
    return () => {
      active = false;
    };
  }, [initialInvite]);

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await apiFetch<{
        requires2fa?: boolean;
        accessToken?: string;
        user?: UserProfile;
      }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          username: username.trim(),
          password,
          totpCode: needs2fa ? totpCode : undefined,
        }),
      });
      if (res.requires2fa) {
        setNeeds2fa(true);
        setBusy(false);
        return;
      }
      if (res.accessToken && res.user) {
        setAccessToken(res.accessToken);
        onLoginSuccess(res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : tr('auth_signin_failed', lang));
    } finally {
      setBusy(false);
    }
  };

  const handleLookupInvite = async () => {
    setError('');
    setBusy(true);
    try {
      const info = await apiFetch<{ fullName: string; username: string; roleKey: string; purpose?: string }>(
        `/api/auth/invite/${encodeURIComponent(inviteToken.trim())}`,
      );
      setInviteInfo(info);
    } catch (err) {
      setError(err instanceof Error ? err.message : tr('auth_invite_invalid', lang));
    } finally {
      setBusy(false);
    }
  };

  const handleAcceptInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const strength = evaluatePasswordStrength(invitePass);
    if (!strength.valid) {
      setError(strength.reasons.includes('breached') ? tr('pass_breached', lang) : tr('pass_min12', lang));
      return;
    }
    if (invitePin.trim()) {
      const pinCheck = validateQuickPin(invitePin);
      if (!pinCheck.ok) {
        setError(pinCheck.error || tr('auth_setup_failed', lang));
        return;
      }
    }
    setBusy(true);
    try {
      const res = await apiFetch<{ accessToken: string; user: UserProfile }>(
        `/api/auth/invite/${encodeURIComponent(inviteToken.trim())}/accept`,
        {
          method: 'POST',
          body: JSON.stringify({ password: invitePass, quickPin: invitePin.trim() || undefined }),
        },
      );
      setAccessToken(res.accessToken);
      onLoginSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : tr('auth_invite_activate_err', lang));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid min-h-screen lg:grid-cols-[1.05fr_1fr]">
      <section className="relative flex flex-col justify-between overflow-hidden bg-gradient-to-b from-[#0D4468] via-[#0B3C5D] to-[#082B42] p-8 text-white lg:p-12">
        <div className="relative z-10 flex items-center gap-3">
          <PeakLogoMark size={42} />
          <div>
            <div className="text-lg font-extrabold tracking-wide">PEAK</div>
            <div className="text-[11px] font-semibold tracking-[0.18em] text-[#A9CCE3]">FACTORY OS</div>
          </div>
        </div>
        <div className="relative z-10 my-auto max-w-lg py-10">
          <h2 className="text-3xl font-extrabold leading-tight tracking-tight lg:text-4xl" style={{ textWrap: 'balance' }}>
            {tr('art_h', lang)}
          </h2>
          <p className="mt-4 text-base text-[#C2DCEB]">{tr('art_p', lang)}</p>
        </div>
        <MountainLineArt />
        <div className="relative z-10 text-xs text-[#9CC1D9]">{tr('tashkent_erp_footer', lang)}</div>
      </section>

      <section className="relative flex flex-col justify-center bg-[#EAF1F6] px-6 py-10 dark:bg-[#07151F] sm:px-12">
        <div className="absolute right-6 top-5 flex items-center gap-2">
          <div className="inline-flex rounded-lg border border-[#D6E4EE] bg-white p-0.5 dark:border-[#1C3D53] dark:bg-[#0E2535]">
            {(['uz', 'en', 'ru'] as const).map((l) => (
              <button
                key={l}
                type="button"
                onClick={() => setLang(l)}
                className={`rounded-md px-2.5 py-1 text-xs font-bold uppercase ${
                  lang === l ? 'bg-[#0B3C5D] text-white dark:bg-[#4FC3F7] dark:text-[#06202F]' : 'text-[#5B7183] dark:text-[#92AAB9]'
                }`}
              >
                {l}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            aria-label="Toggle theme"
            className="grid h-9 w-9 place-items-center rounded-lg border border-[#D6E4EE] bg-white text-[#0E2433] dark:border-[#1C3D53] dark:bg-[#0E2535] dark:text-[#E8F1F7]"
          >
            <PeakIcon name={theme === 'dark' ? 'sun' : 'moon'} size={16} />
          </button>
        </div>

        <div className="mx-auto w-full max-w-md rounded-xl border border-[#D6E4EE] bg-white p-6 shadow-sm dark:border-[#1C3D53] dark:bg-[#0E2535] sm:p-8">
          <h1 className="text-2xl font-extrabold text-[#0B3C5D] dark:text-[#4FC3F7]">{tr('sign_in_password', lang)}</h1>
          <p className="mt-1 text-sm text-[#5B7183] dark:text-[#92AAB9]">{tr('app_subtitle', lang)}</p>

          <div className="mt-4 flex gap-1 rounded-lg bg-[#F3F8FB] p-1 dark:bg-[#0A1D2B]">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError('');
              }}
              className={`flex-1 rounded-md py-1.5 text-xs font-bold ${
                mode === 'login' ? 'bg-white text-[#0B3C5D] shadow-xs dark:bg-[#0E2535] dark:text-[#4FC3F7]' : 'text-[#5B7183] dark:text-[#92AAB9]'
              }`}
            >
              {tr('sign_in', lang)}
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('invite');
                setError('');
              }}
              className={`flex-1 rounded-md py-1.5 text-xs font-bold ${
                mode === 'invite' ? 'bg-white text-[#0B3C5D] shadow-xs dark:bg-[#0E2535] dark:text-[#4FC3F7]' : 'text-[#5B7183] dark:text-[#92AAB9]'
              }`}
            >
              {tr('use_invite', lang)}
            </button>
          </div>

          {error && (
            <div role="alert" className="mt-4 flex items-center gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-700 dark:bg-red-950/60 dark:text-red-300">
              <PeakIcon name="alert" size={16} />
              <span>{error}</span>
            </div>
          )}

          {mode === 'login' ? (
            <form onSubmit={handlePasswordLogin} className="mt-5 space-y-4">
              <label className="block text-xs font-semibold text-[#5B7183] dark:text-[#92AAB9]">
                {tr('username', lang)}
                <input
                  type="text"
                  required
                  autoFocus
                  autoComplete="username"
                  placeholder="director / ozodbek / jasur / sardor"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="mt-1 h-11 w-full rounded-lg border border-[#D6E4EE] bg-white px-3 text-sm font-semibold text-[#0E2433] dark:border-[#1C3D53] dark:bg-[#0A1D2B] dark:text-[#E8F1F7]"
                />
              </label>

              <label className="block text-xs font-semibold text-[#5B7183] dark:text-[#92AAB9]">
                {tr('password', lang)}
                <div className="relative mt-1">
                  <input
                    type={showPass ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="h-11 w-full rounded-lg border border-[#D6E4EE] bg-white pl-3 pr-10 text-sm font-semibold text-[#0E2433] dark:border-[#1C3D53] dark:bg-[#0A1D2B] dark:text-[#E8F1F7]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass((v) => !v)}
                    aria-label="Toggle visibility"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-[#5B7183] hover:text-[#0B3C5D] dark:text-[#92AAB9]"
                  >
                    <PeakIcon name={showPass ? 'eyeOff' : 'eye'} size={17} />
                  </button>
                </div>
              </label>

              {needs2fa && (
                <label className="block text-xs font-semibold text-[#0B3C5D] dark:text-[#4FC3F7]">
                  {tr('totp_code', lang)}
                  <input
                    type="text"
                    required
                    autoFocus
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value)}
                    placeholder="123456"
                    className="mt-1 h-11 w-full rounded-lg border border-[#4FC3F7] bg-white px-3 text-sm font-bold tracking-widest text-[#0E2433] dark:bg-[#0A1D2B] dark:text-[#E8F1F7]"
                  />
                </label>
              )}

              <button
                type="submit"
                disabled={busy}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#0B3C5D] text-sm font-bold text-white transition hover:brightness-110 disabled:opacity-50 dark:bg-[#4FC3F7] dark:text-[#06202F]"
              >
                <PeakIcon name="key" size={16} />
                <span>{busy ? '...' : tr('sign_in', lang)}</span>
              </button>

              <p className="text-[11px] leading-relaxed text-[#5B7183] dark:text-[#92AAB9]">
                {tr('login_helper_note', lang)}
              </p>
            </form>
          ) : (
            <div className="mt-5 space-y-4">
              {!inviteInfo ? (
                <div className="space-y-3">
                  <label className="block text-xs font-semibold text-[#5B7183] dark:text-[#92AAB9]">
                    {tr('invite_token', lang)}
                    <input
                      type="text"
                      value={inviteToken}
                      onChange={(e) => setInviteToken(e.target.value)}
                      className="mt-1 h-11 w-full rounded-lg border border-[#D6E4EE] bg-white px-3 text-sm font-mono dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={handleLookupInvite}
                    disabled={busy || !inviteToken.trim()}
                    className="h-11 w-full rounded-lg bg-[#0B3C5D] text-sm font-bold text-white dark:bg-[#4FC3F7] dark:text-[#06202F]"
                  >
                    {tr('confirm', lang)}
                  </button>
                </div>
              ) : (
                <form onSubmit={handleAcceptInvite} className="space-y-3">
                  <div className="rounded-lg bg-[#F3F8FB] p-3 text-xs dark:bg-[#0A1D2B]">
                    <div className="font-bold text-[#0B3C5D] dark:text-[#4FC3F7]">{inviteInfo.fullName}</div>
                    <div className="text-[#5B7183] dark:text-[#92AAB9]">
                      Login: <span className="font-bold">{inviteInfo.username}</span> · {tr(inviteInfo.roleKey === 'hr' ? 'hr_role' : inviteInfo.roleKey, lang)}
                    </div>
                    {inviteInfo.purpose === 'recovery' && (
                      <div className="mt-1 font-semibold text-emerald-700 dark:text-emerald-400">
                        {tr('recovery_set_codes', lang)}
                      </div>
                    )}
                  </div>
                  <label className="block text-xs font-semibold text-[#5B7183] dark:text-[#92AAB9]">
                    {tr('password', lang)}
                    <div className="relative mt-1">
                      <input
                        type={showInvitePass ? 'text' : 'password'}
                        required
                        minLength={8}
                        value={invitePass}
                        onChange={(e) => setInvitePass(e.target.value)}
                        className="h-11 w-full rounded-lg border border-[#D6E4EE] bg-white pl-3 pr-10 text-sm dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowInvitePass((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-[#5B7183]"
                      >
                        <PeakIcon name={showInvitePass ? 'eyeOff' : 'eye'} size={17} />
                      </button>
                    </div>
                  </label>
                  <label className="block text-xs font-semibold text-[#5B7183] dark:text-[#92AAB9]">
                    {tr('quick_pin_label', lang)}
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={invitePin}
                      onChange={(e) => setInvitePin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder={tr('quick_pin_placeholder', lang)}
                      className="mt-1 h-11 w-full rounded-lg border border-[#D6E4EE] bg-white px-3 text-sm tracking-widest dark:border-[#1C3D53] dark:bg-[#0A1D2B]"
                    />
                  </label>
                  <button
                    type="submit"
                    disabled={busy}
                    className="h-11 w-full rounded-lg bg-[#0B3C5D] text-sm font-bold text-white dark:bg-[#4FC3F7] dark:text-[#06202F]"
                  >
                    {tr('sign_in', lang)}
                  </button>
                </form>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
