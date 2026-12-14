import React, { useState } from 'react';
import { apiFetch, setAccessToken, type UserProfile } from '../lib/api.ts';
import { evaluatePasswordStrength, validateQuickPin } from '../shared/domain.ts';
import { tr } from '../shared/i18n.ts';
import { useUiStore } from '../store/uiStore.ts';
import { MountainLineArt, PeakIcon, PeakLogoMark } from './Icons.tsx';

export function SetupWizard({ onComplete }: { onComplete: (user: UserProfile) => void }) {
  const { lang, setLang, theme, setTheme } = useUiStore();
  const [fullName, setFullName] = useState('Abduraxatov Ozodbek');
  const [username, setUsername] = useState('ozodbek');
  const [email, setEmail] = useState('ozodbek@peak.uz');
  const [password, setPassword] = useState('');
  const [quickPin, setQuickPin] = useState('');
  const [showPass, setShowPass] = useState(false);

  const [createTeam, setCreateTeam] = useState(true);
  const [accName, setAccName] = useState('Boypoʻlatov Jasur');
  const [accUser, setAccUser] = useState('jasur');
  const [accPass, setAccPass] = useState('');

  const [statName, setStatName] = useState('Mingboyev Sardor');
  const [statUser, setStatUser] = useState('sardor');
  const [statPass, setStatPass] = useState('');

  const [seedDemo, setSeedDemo] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const strength = evaluatePasswordStrength(password);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!strength.valid) {
      setError(strength.reasons.includes('breached') ? tr('pass_breached', lang) : tr('pass_min12', lang));
      return;
    }
    if (quickPin.trim()) {
      const pinCheck = validateQuickPin(quickPin);
      if (!pinCheck.ok) {
        setError(pinCheck.error || tr('auth_setup_failed', lang));
        return;
      }
    }

    const initialTeam: {
      fullName: string;
      username: string;
      email: string;
      roleKey: string;
      department: 'accounting' | 'statistics';
      password: string;
    }[] = [];

    if (createTeam) {
      if (accPass.trim()) {
        if (!evaluatePasswordStrength(accPass).valid) {
          setError(`${accName}: ${tr('pass_min12', lang)}`);
          return;
        }
        initialTeam.push({
          fullName: accName.trim(),
          username: accUser.trim(),
          email: `${accUser.trim().toLowerCase()}@peak.uz`,
          roleKey: 'acc',
          department: 'accounting',
          password: accPass,
        });
      }
      if (statPass.trim()) {
        if (!evaluatePasswordStrength(statPass).valid) {
          setError(`${statName}: ${tr('pass_min12', lang)}`);
          return;
        }
        initialTeam.push({
          fullName: statName.trim(),
          username: statUser.trim(),
          email: `${statUser.trim().toLowerCase()}@peak.uz`,
          roleKey: 'stat',
          department: 'statistics',
          password: statPass,
        });
      }
    }

    setBusy(true);
    try {
      const res = await apiFetch<{ accessToken: string; user: UserProfile }>('/api/auth/bootstrap', {
        method: 'POST',
        body: JSON.stringify({
          fullName: fullName.trim(),
          username: username.trim(),
          email: email.trim(),
          password,
          quickPin: quickPin.trim() || undefined,
          initialTeam,
          seedDemo,
        }),
      });
      setAccessToken(res.accessToken);
      onComplete(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : tr('auth_setup_failed', lang));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid min-h-screen lg:grid-cols-[1fr_1.15fr]">
      <section className="relative flex flex-col justify-between overflow-hidden bg-gradient-to-b from-[#0D4468] via-[#0B3C5D] to-[#082B42] p-8 text-white lg:p-12">
        <div className="relative z-10 flex items-center gap-3">
          <PeakLogoMark size={42} />
          <div>
            <div className="text-lg font-extrabold tracking-wide">PEAK</div>
            <div className="text-[11px] font-semibold tracking-[0.18em] text-[#A9CCE3]">FACTORY OS</div>
          </div>
        </div>
        <div className="relative z-10 my-auto max-w-lg py-12">
          <h2 className="text-3xl font-extrabold leading-tight tracking-tight lg:text-4xl" style={{ textWrap: 'balance' }}>
            {tr('art_h', lang)}
          </h2>
          <p className="mt-4 text-base text-[#C2DCEB]">{tr('art_p', lang)}</p>
        </div>
        <MountainLineArt />
        <div className="relative z-10 text-xs text-[#9CC1D9]">{tr('uzbekistan_footer', lang)}</div>
      </section>

      <section className="relative flex flex-col justify-center bg-[#EAF1F6] px-6 py-10 dark:bg-[#07151F] sm:px-10">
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

        <div className="mx-auto w-full max-w-lg rounded-xl border border-[#D6E4EE] bg-white p-6 shadow-sm dark:border-[#1C3D53] dark:bg-[#0E2535] sm:p-8">
          <h1 className="text-2xl font-extrabold text-[#0B3C5D] dark:text-[#4FC3F7]">{tr('setup_title', lang)}</h1>
          <p className="mt-1.5 text-sm text-[#5B7183] dark:text-[#92AAB9]">{tr('setup_sub', lang)}</p>

          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            {error && (
              <div role="alert" className="flex items-center gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-700 dark:bg-red-950/60 dark:text-red-300">
                <PeakIcon name="alert" size={16} />
                <span>{error}</span>
              </div>
            )}

            <div className="rounded-lg border border-[#D6E4EE] bg-[#F3F8FB] p-3.5 space-y-3 dark:border-[#1C3D53] dark:bg-[#0A1D2B]">
              <div className="text-xs font-extrabold uppercase tracking-wide text-[#0B3C5D] dark:text-[#4FC3F7]">
                {tr('ceo', lang)}
              </div>
              <label className="block text-xs font-semibold text-[#5B7183] dark:text-[#92AAB9]">
                {tr('full_name', lang)}
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="mt-1 h-10 w-full rounded-lg border border-[#D6E4EE] bg-white px-3 text-sm font-semibold text-[#0E2433] dark:border-[#1C3D53] dark:bg-[#0E2535] dark:text-[#E8F1F7]"
                />
              </label>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <label className="block text-xs font-semibold text-[#5B7183] dark:text-[#92AAB9]">
                  {tr('username', lang)}
                  <input
                    type="text"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    className="mt-1 h-10 w-full rounded-lg border border-[#D6E4EE] bg-white px-3 text-sm font-semibold text-[#0E2433] dark:border-[#1C3D53] dark:bg-[#0E2535] dark:text-[#E8F1F7]"
                  />
                </label>

                <label className="block text-xs font-semibold text-[#5B7183] dark:text-[#92AAB9]">
                  {tr('email', lang)}
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="mt-1 h-10 w-full rounded-lg border border-[#D6E4EE] bg-white px-3 text-sm font-medium text-[#0E2433] dark:border-[#1C3D53] dark:bg-[#0E2535] dark:text-[#E8F1F7]"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <label className="block text-xs font-semibold text-[#5B7183] dark:text-[#92AAB9]">
                  {tr('password', lang)}
                  <div className="relative mt-1">
                    <input
                      type={showPass ? 'text' : 'password'}
                      required
                      minLength={8}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Peak2026"
                      className="h-10 w-full rounded-lg border border-[#D6E4EE] bg-white pl-3 pr-9 text-sm font-semibold text-[#0E2433] dark:border-[#1C3D53] dark:bg-[#0E2535] dark:text-[#E8F1F7]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPass((v) => !v)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[#5B7183]"
                    >
                      <PeakIcon name={showPass ? 'eyeOff' : 'eye'} size={16} />
                    </button>
                  </div>
                </label>

                <label className="block text-xs font-semibold text-[#5B7183] dark:text-[#92AAB9]">
                  {tr('quick_pin_label', lang)}
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={quickPin}
                    onChange={(e) => setQuickPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder={tr('quick_pin_placeholder', lang)}
                    className="mt-1 h-10 w-full rounded-lg border border-[#D6E4EE] bg-white px-3 text-sm font-bold tracking-widest text-[#0E2433] dark:border-[#1C3D53] dark:bg-[#0E2535] dark:text-[#E8F1F7]"
                  />
                </label>
              </div>

              <div className="flex items-center gap-1.5">
                {[0, 1, 2, 3].map((idx) => (
                  <span
                    key={idx}
                    className={`h-1.5 flex-1 rounded-full ${
                      strength.score > idx
                        ? strength.score >= 2
                          ? 'bg-emerald-600'
                          : 'bg-amber-500'
                        : 'bg-[#D6E4EE] dark:bg-[#1C3D53]'
                    }`}
                  />
                ))}
                <span className="ml-2 text-[11px] font-medium text-[#5B7183] dark:text-[#92AAB9]">{strength.score}/4</span>
              </div>
              <p className="text-[11px] text-[#5B7183] dark:text-[#92AAB9]">{tr('pass_min12', lang)}</p>
            </div>

            <label className="flex cursor-pointer items-center gap-2.5 text-xs font-semibold text-[#0E2433] dark:text-[#E8F1F7]">
              <input
                type="checkbox"
                checked={createTeam}
                onChange={(e) => setCreateTeam(e.target.checked)}
                className="h-4 w-4 rounded accent-[#1B87C4]"
              />
              <span>{tr('setup_team_opt', lang)}</span>
            </label>

            {createTeam && (
              <div className="grid gap-3 rounded-lg border border-[#D6E4EE] bg-[#F3F8FB] p-3 text-xs dark:border-[#1C3D53] dark:bg-[#0A1D2B] sm:grid-cols-2">
                <div className="space-y-1.5">
                  <div className="font-bold text-[#0B3C5D] dark:text-[#4FC3F7]">{tr('acc', lang)}</div>
                  <input
                    type="text"
                    value={accName}
                    onChange={(e) => setAccName(e.target.value)}
                    placeholder={tr('full_name', lang)}
                    className="h-9 w-full rounded border border-[#D6E4EE] bg-white px-2.5 dark:border-[#1C3D53] dark:bg-[#0E2535]"
                  />
                  <input
                    type="text"
                    value={accUser}
                    onChange={(e) => setAccUser(e.target.value)}
                    placeholder={tr('username', lang)}
                    className="h-9 w-full rounded border border-[#D6E4EE] bg-white px-2.5 font-mono dark:border-[#1C3D53] dark:bg-[#0E2535]"
                  />
                  <input
                    type="text"
                    value={accPass}
                    onChange={(e) => setAccPass(e.target.value)}
                    placeholder={tr('password', lang)}
                    className="h-9 w-full rounded border border-[#D6E4EE] bg-white px-2.5 dark:border-[#1C3D53] dark:bg-[#0E2535]"
                  />
                </div>
                <div className="space-y-1.5">
                  <div className="font-bold text-[#0B3C5D] dark:text-[#4FC3F7]">{tr('stat', lang)}</div>
                  <input
                    type="text"
                    value={statName}
                    onChange={(e) => setStatName(e.target.value)}
                    placeholder={tr('full_name', lang)}
                    className="h-9 w-full rounded border border-[#D6E4EE] bg-white px-2.5 dark:border-[#1C3D53] dark:bg-[#0E2535]"
                  />
                  <input
                    type="text"
                    value={statUser}
                    onChange={(e) => setStatUser(e.target.value)}
                    placeholder={tr('username', lang)}
                    className="h-9 w-full rounded border border-[#D6E4EE] bg-white px-2.5 font-mono dark:border-[#1C3D53] dark:bg-[#0E2535]"
                  />
                  <input
                    type="text"
                    value={statPass}
                    onChange={(e) => setStatPass(e.target.value)}
                    placeholder={tr('password', lang)}
                    className="h-9 w-full rounded border border-[#D6E4EE] bg-white px-2.5 dark:border-[#1C3D53] dark:bg-[#0E2535]"
                  />
                </div>
              </div>
            )}

            <label className="flex cursor-pointer items-center gap-2.5 text-xs font-semibold text-[#0E2433] dark:text-[#E8F1F7]">
              <input
                type="checkbox"
                checked={seedDemo}
                onChange={(e) => setSeedDemo(e.target.checked)}
                className="h-4 w-4 rounded accent-[#1B87C4]"
              />
              <span>{tr('seed_demo_opt', lang)}</span>
            </label>

            <button
              type="submit"
              disabled={busy}
              className="h-11 w-full rounded-lg bg-[#0B3C5D] text-sm font-bold text-white transition hover:brightness-110 disabled:opacity-50 dark:bg-[#4FC3F7] dark:text-[#06202F]"
            >
              {busy ? '...' : tr('setup_btn', lang)}
            </button>
          </form>
        </div>
      </section>
    </div>
  );
}
