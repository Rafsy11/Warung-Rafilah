"use client";

import React, { useState, useCallback, useRef, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Eye, EyeOff, AlertCircle, Sun, Moon } from 'lucide-react';
import { clearMobileSnapshot } from '@/lib/mobile-snapshot';
import { sanitizeLoginRedirect } from '@/lib/auth-redirect';
import type { PublicStoreBranding } from '@/lib/store-settings-types';
import FahinexLogo from '@/components/brand/FahinexLogo';
import { useStoreSettings } from '@/components/providers/StoreSettingsProvider';
import LoginHelpDialog from '@/components/auth/LoginHelpDialog';

const MIN_USERNAME_LENGTH = 3;
const MAX_USERNAME_LENGTH = 50;
const MIN_PIN_LENGTH = 4;
const MAX_PIN_LENGTH = 64;
const USERNAME_PATTERN = /^[a-zA-Z0-9._-]+$/;
const SHAKE_DURATION_MS = 450;
const LIVE_ANNOUNCE_DELAY_MS = 450;
const DEFAULT_LOCKOUT_SECONDS = 60;
const LOCKOUT_TICK_MS = 1000;
const MOBILE_BREAKPOINT_QUERY = '(max-width: 639px)';

interface LoginFormViewProps {
  initialBranding: PublicStoreBranding;
}

function getUsernameValidationError(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return 'Username wajib diisi.';
  if (trimmed.length < MIN_USERNAME_LENGTH) {
    return `Username minimal ${MIN_USERNAME_LENGTH} karakter.`;
  }
  if (!USERNAME_PATTERN.test(trimmed)) {
    return 'Gunakan huruf, angka, titik (.), underscore (_), atau strip (-).';
  }
  return '';
}

function getPasswordValidationError(value: string): string {
  if (!value) return 'Password atau PIN wajib diisi.';
  if (value.length < MIN_PIN_LENGTH) {
    return `Password / PIN minimal ${MIN_PIN_LENGTH} karakter.`;
  }
  return '';
}

/**
 * Clean 50/50 split sign-in screen: minimalist cardless form on the left,
 * full-bleed editorial avatar illustration on the right, zero superfluous
 * telemetry or marketing clutter, with full browser autofill, 30-day session
 * toggle, post-interaction ARIA validation, and semantic progress loading.
 *
 * @param props.initialBranding Server-hydrated store name & subtitle to avoid first-paint flash.
 * @example <LoginFormView initialBranding={{ store_name: 'Toko Makmur', store_subtitle: 'POS Harian' }} />
 */
export default function LoginFormView({ initialBranding }: LoginFormViewProps) {
  const router = useRouter();
  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const announceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { refreshSettings } = useStoreSettings();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [showPwd, setShowPwd] = useState(false);
  const [capsLockOn, setCapsLockOn] = useState(false);
  const [loading, setLoading] = useState(false);
  const [serverError, setServerError] = useState('');
  const [shake, setShake] = useState(false);
  const [lockoutSeconds, setLockoutSeconds] = useState(0);
  const [lockoutTotal, setLockoutTotal] = useState(0);
  const [isDark, setIsDark] = useState(true);
  const [helpOpen, setHelpOpen] = useState(false);

  const [touched, setTouched] = useState({ username: false, password: false });
  const [submitted, setSubmitted] = useState(false);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');

  const usernameError = touched.username || submitted ? getUsernameValidationError(username) : '';
  const passwordError = touched.password || submitted ? getPasswordValidationError(password) : '';

  const announcePolite = useCallback((message: string) => {
    if (announceTimerRef.current) clearTimeout(announceTimerRef.current);
    setLiveAnnouncement('');
    if (!message) return;
    announceTimerRef.current = setTimeout(() => {
      setLiveAnnouncement(message);
    }, LIVE_ANNOUNCE_DELAY_MS);
  }, []);

  useEffect(() => {
    clearMobileSnapshot();
    const timer = setTimeout(() => {
      setIsDark(document.documentElement.classList.contains('dark'));
    }, 0);

    if (window.matchMedia('(pointer: fine)').matches) {
      usernameRef.current?.focus();
    }

    const handleStorage = (e: StorageEvent) => {
      if (e.key === 'theme') {
        const nextDark = e.newValue !== 'light';
        setIsDark(nextDark);
        document.documentElement.classList.toggle('dark', nextDark);
        document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', nextDark ? 'dark' : 'light');
      }
    };
    window.addEventListener('storage', handleStorage);

    return () => {
      clearTimeout(timer);
      if (announceTimerRef.current) clearTimeout(announceTimerRef.current);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  const toggleTheme = useCallback(() => {
    const nextDark = !isDark;
    setIsDark(nextDark);
    document.documentElement.classList.toggle('dark', nextDark);
    document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', nextDark ? 'dark' : 'light');
    try {
      localStorage.setItem('theme', nextDark ? 'dark' : 'light');
    } catch {
      // Ignore storage write restrictions
    }
  }, [isDark]);

  useEffect(() => {
    if (lockoutSeconds <= 0) return;
    const timer = setInterval(() => {
      setLockoutSeconds(prev => {
        if (prev <= 1) {
          setServerError('');
          setLockoutTotal(0);
          return 0;
        }
        return prev - 1;
      });
    }, LOCKOUT_TICK_MS);
    return () => clearInterval(timer);
  }, [lockoutSeconds]);

  const triggerShake = useCallback(() => {
    setShake(false);
    requestAnimationFrame(() => {
      setShake(true);
      setTimeout(() => setShake(false), SHAKE_DURATION_MS);
    });
  }, []);

  const handlePasswordKeyState = useCallback((e: React.KeyboardEvent<HTMLInputElement>) => {
    if (typeof e.getModifierState === 'function') {
      setCapsLockOn(e.getModifierState('CapsLock'));
    }
  }, []);

  const handleUsernameBlur = useCallback(() => {
    if (!username && !submitted) return;
    setTouched(prev => ({ ...prev, username: true }));
    const err = getUsernameValidationError(username);
    if (err) announcePolite(`Username: ${err}`);
  }, [username, submitted, announcePolite]);

  const handlePasswordBlur = useCallback(() => {
    setCapsLockOn(false);
    if (!password && !submitted) return;
    setTouched(prev => ({ ...prev, password: true }));
    const err = getPasswordValidationError(password);
    if (err) announcePolite(`Password atau PIN: ${err}`);
  }, [password, submitted, announcePolite]);

  const handleSubmit = useCallback(
    async (e: React.FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      if (loading || lockoutSeconds > 0) return;

      setSubmitted(true);
      setTouched({ username: true, password: true });
      setServerError('');

      const nextUserErr = getUsernameValidationError(username);
      const nextPassErr = getPasswordValidationError(password);
      if (nextUserErr) {
        usernameRef.current?.focus();
        triggerShake();
        return;
      }
      if (nextPassErr) {
        passwordRef.current?.focus();
        triggerShake();
        return;
      }

      setLoading(true);
      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: username.trim(),
            pin: password,
            rememberMe,
          }),
        });

        let data: { error?: { message?: string } | string } = {};
        try {
          data = await res.json();
        } catch {
          // Non-JSON response handled below
        }

        if (!res.ok) {
          const retryAfter = res.headers.get('Retry-After');
          if (res.status === 429 && retryAfter) {
            const parsed = parseInt(retryAfter, 10) || DEFAULT_LOCKOUT_SECONDS;
            setLockoutSeconds(parsed);
            setLockoutTotal(parsed);
          }

          const message =
            typeof data.error === 'string'
              ? data.error
              : data.error?.message || 'Username atau PIN tidak sesuai.';
          setServerError(message);
          triggerShake();

          if (res.status === 401) {
            passwordRef.current?.focus();
            passwordRef.current?.select();
          }
          return;
        }

        clearMobileSnapshot();
        void refreshSettings(true);
        const nextParam = new URLSearchParams(window.location.search).get('next');
        const isMobile = window.matchMedia(MOBILE_BREAKPOINT_QUERY).matches;
        const target = sanitizeLoginRedirect(nextParam, isMobile);
        router.push(target);
        router.refresh();
      } catch {
        setServerError('Koneksi ke server terputus. Periksa jaringan.');
        triggerShake();
      } finally {
        setLoading(false);
      }
    },
    [username, password, rememberMe, loading, lockoutSeconds, router, triggerShake, refreshSettings]
  );

  const lockoutProgressPct =
    lockoutTotal > 0 ? Math.max(0, Math.min(100, Math.round((lockoutSeconds / lockoutTotal) * 100))) : 0;

  const passwordDescribedBy = [
    capsLockOn ? 'caps-lock-hint' : '',
    passwordError ? 'password-error' : '',
  ]
    .filter(Boolean)
    .join(' ') || undefined;

  return (
    <div className="h-dvh w-full flex flex-col lg:flex-row bg-white dark:bg-[#070709] text-on-background overflow-hidden">
      {/* Left 50% — Pure Clean Form Column */}
      <main className="w-full lg:w-1/2 h-dvh overflow-y-auto overscroll-contain flex flex-col">
        {/* Minimal Corner Brand + Theme Icon */}
        <header className="px-6 pt-6 sm:px-10 sm:pt-8 shrink-0 flex items-center justify-between">
          <FahinexLogo variant="horizontal" tone="auto" size="sm" />
          <button
            id="btn-login-theme-toggle"
            type="button"
            onClick={toggleTheme}
            aria-label={isDark ? 'Gunakan mode terang' : 'Gunakan mode gelap'}
            aria-pressed={!isDark}
            title={isDark ? 'Mode Terang' : 'Mode Gelap'}
            className="inline-flex items-center justify-center w-9 h-9 rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high/60 transition-colors cursor-pointer"
          >
            {isDark ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
          </button>
        </header>

        {/* Centered Narrow Form (Top-first on mobile so keyboard never obscures CTA) */}
        <div className="flex-1 flex flex-col items-center justify-start lg:justify-center px-6 pt-12 pb-10 sm:px-10">
          <div className={`w-full max-w-[360px] ${shake ? 'login-shake' : ''}`}>
            <h1
              id="login-heading"
              className="font-heading text-[28px] sm:text-[30px] font-bold tracking-[-0.025em] text-on-surface leading-tight"
            >
              Selamat datang kembali
            </h1>
            <p className="text-sm text-on-surface-variant mt-2">
              {initialBranding.store_name} · Masuk ke akun Anda
            </p>

            <form onSubmit={handleSubmit} noValidate className="mt-8 flex flex-col gap-4">
              {/* Username */}
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="username"
                  className="text-xs font-medium text-on-surface"
                >
                  Username
                </label>
                <input
                  ref={usernameRef}
                  id="username"
                  name="username"
                  type="text"
                  autoComplete="username"
                  enterKeyHint="next"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  required
                  minLength={MIN_USERNAME_LENGTH}
                  maxLength={MAX_USERNAME_LENGTH}
                  pattern="[a-zA-Z0-9._-]+"
                  aria-invalid={usernameError ? 'true' : 'false'}
                  aria-describedby={usernameError ? 'username-error' : undefined}
                  value={username}
                  onChange={e => {
                    setUsername(e.target.value);
                    if (serverError) setServerError('');
                  }}
                  onBlur={handleUsernameBlur}
                  placeholder="Masukkan username"
                  disabled={loading || lockoutSeconds > 0}
                  className="login-field-input w-full h-11 rounded-lg border border-outline-variant bg-transparent dark:bg-[#0D0E12] px-3.5 text-sm text-on-surface focus:border-signal-teal outline-none transition-colors disabled:opacity-50"
                />
                {usernameError && (
                  <p id="username-error" className="flex items-start gap-1.5 text-xs text-error">
                    <AlertCircle size={13} className="shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{usernameError}</span>
                  </p>
                )}
              </div>

              {/* Password / PIN */}
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="password"
                    className="text-xs font-medium text-on-surface"
                  >
                    Password / PIN
                  </label>
                  {capsLockOn && (
                    <span id="caps-lock-hint" className="font-mono text-[11px] text-warning">
                      CAPS LOCK
                    </span>
                  )}
                </div>

                <div className="relative">
                  <input
                    ref={passwordRef}
                    id="password"
                    name="password"
                    type={showPwd ? 'text' : 'password'}
                    autoComplete="current-password"
                    enterKeyHint="done"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    required
                    minLength={MIN_PIN_LENGTH}
                    maxLength={MAX_PIN_LENGTH}
                    aria-invalid={passwordError ? 'true' : 'false'}
                    aria-describedby={passwordDescribedBy}
                    value={password}
                    onChange={e => {
                      setPassword(e.target.value);
                      if (serverError) setServerError('');
                    }}
                    onKeyDown={handlePasswordKeyState}
                    onKeyUp={handlePasswordKeyState}
                    onBlur={handlePasswordBlur}
                    placeholder="Masukkan password atau PIN"
                    disabled={loading || lockoutSeconds > 0}
                    className="login-field-input w-full h-11 rounded-lg border border-outline-variant bg-transparent dark:bg-[#0D0E12] px-3.5 pr-11 text-sm text-on-surface focus:border-signal-teal outline-none transition-colors disabled:opacity-50"
                  />
                  <button
                    id="btn-toggle-password"
                    type="button"
                    onClick={() => setShowPwd(v => !v)}
                    aria-pressed={showPwd}
                    aria-label={showPwd ? 'Sembunyikan password' : 'Tampilkan password'}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex items-center justify-center w-8 h-8 text-on-surface-variant hover:text-on-surface rounded-md transition-colors cursor-pointer"
                  >
                    {showPwd ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                  </button>
                </div>

                {passwordError && (
                  <p id="password-error" className="flex items-start gap-1.5 text-xs text-error">
                    <AlertCircle size={13} className="shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{passwordError}</span>
                  </p>
                )}
              </div>

              {/* Remember 30 days + Forgot PIN Row */}
              <div className="flex items-center justify-between gap-3 -my-1">
                <label
                  htmlFor="remember-me"
                  className="inline-flex items-center gap-2.5 min-h-[44px] cursor-pointer select-none text-xs font-medium text-on-surface-variant hover:text-on-surface transition-colors"
                >
                  <input
                    id="remember-me"
                    name="rememberMe"
                    type="checkbox"
                    checked={rememberMe}
                    onChange={e => setRememberMe(e.target.checked)}
                    disabled={loading || lockoutSeconds > 0}
                    className="login-checkbox"
                  />
                  <span>Ingat selama 30 hari</span>
                </label>

                <button
                  id="btn-login-help"
                  type="button"
                  onClick={() => setHelpOpen(true)}
                  className="text-xs font-medium text-primary dark:text-signal-teal hover:underline underline-offset-4 cursor-pointer min-h-[44px] inline-flex items-center"
                >
                  Lupa PIN?
                </button>
              </div>

              {/* Lockout Rate-Limit Banner (only when active) */}
              {lockoutSeconds > 0 && (
                <div
                  role="alert"
                  className="flex flex-col gap-2 rounded-lg px-3.5 py-2.5 text-xs bg-warning-container/80 text-on-warning-container border border-warning/30"
                >
                  <div className="flex items-center justify-between gap-2 font-medium">
                    <span>Terlalu banyak percobaan</span>
                    <span className="font-mono tabular-nums">{lockoutSeconds} detik</span>
                  </div>
                  <div
                    role="progressbar"
                    aria-valuenow={lockoutSeconds}
                    aria-valuemin={0}
                    aria-valuemax={lockoutTotal || lockoutSeconds}
                    aria-label="Sisa waktu kunci sementara"
                    className="h-1 w-full rounded-full bg-black/20 overflow-hidden"
                  >
                    <div
                      className="h-full bg-warning transition-[width] duration-700 ease-linear"
                      style={{ width: `${lockoutProgressPct}%` }}
                    />
                  </div>
                </div>
              )}

              {/* Server Error Alert (only when active) */}
              {serverError && lockoutSeconds <= 0 && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg px-3.5 py-2.5 text-xs bg-error-container text-on-error-container border border-error/25"
                >
                  <AlertCircle size={14} className="shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{serverError}</span>
                </div>
              )}

              {/* Primary Fahinex Teal CTA */}
              <button
                id="btn-login-submit"
                type="submit"
                disabled={loading || lockoutSeconds > 0}
                aria-busy={loading}
                className="mt-1 w-full h-11 bg-primary hover:bg-primary-hover text-on-primary font-semibold text-sm rounded-lg px-4 flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {lockoutSeconds > 0 ? (
                  <span className="font-mono tabular-nums">Tunggu {lockoutSeconds} detik</span>
                ) : loading ? (
                  <>
                    <progress aria-label="Memverifikasi akses" className="login-spinner" />
                    <span>Memverifikasi...</span>
                  </>
                ) : (
                  'Masuk'
                )}
              </button>
            </form>
          </div>
        </div>
      </main>

      {/* Right 50% — Full-Bleed Adaptive Editorial Avatar Panel (Zero Layout Shift) */}
      <aside
        aria-hidden="true"
        className="login-avatar-pane hidden lg:block lg:w-1/2 lg:h-dvh overflow-clip select-none"
      >
        <div className="grid grid-cols-1 grid-rows-1 w-full h-full">
          <img
            src="/images/login-avatar.jpg"
            alt=""
            width={1024}
            height={1024}
            fetchPriority="high"
            className="login-avatar-layer col-start-1 row-start-1 opacity-0 dark:opacity-100"
          />
          <img
            src="/images/login-avatar-light.png"
            alt=""
            width={1024}
            height={1024}
            fetchPriority="low"
            decoding="async"
            className="login-avatar-layer col-start-1 row-start-1 opacity-100 dark:opacity-0"
          />
        </div>
      </aside>

      {/* Single Polite Live Region for Post-Blur Field Validation */}
      <div className="visually-hidden" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>

      {/* Native Top-Layer Help Dialog */}
      <LoginHelpDialog
        open={helpOpen}
        onClose={() => setHelpOpen(false)}
        storeName={initialBranding.store_name}
      />
    </div>
  );
}
