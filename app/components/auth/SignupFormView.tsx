"use client";

import React, { useState, useCallback, useRef, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Eye, EyeOff, AlertCircle, Sun, Moon } from 'lucide-react';
import FahinexLogo from '@/components/brand/FahinexLogo';
import { useStoreSettings } from '@/components/providers/StoreSettingsProvider';
import LoginAvatarIllustration from '@/components/auth/LoginAvatarIllustration';

const MIN_NAME_LENGTH = 2;
const MAX_FULL_NAME_LENGTH = 100;
const MAX_STORE_NAME_LENGTH = 120;
const MAX_EMAIL_LENGTH = 254;
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 64;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PASSWORD_COMPLEXITY_PATTERN = /^(?=.*[A-Za-z])(?=.*\d).+$/;
const SHAKE_DURATION_MS = 450;
const LIVE_ANNOUNCE_DELAY_MS = 450;

function getFullNameError(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return 'Nama lengkap wajib diisi.';
  if (trimmed.length < MIN_NAME_LENGTH) return `Nama lengkap minimal ${MIN_NAME_LENGTH} karakter.`;
  return '';
}

function getStoreNameError(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return 'Nama usaha wajib diisi.';
  if (trimmed.length < MIN_NAME_LENGTH) return `Nama usaha minimal ${MIN_NAME_LENGTH} karakter.`;
  return '';
}

function getEmailError(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return 'Alamat email wajib diisi.';
  if (!EMAIL_PATTERN.test(trimmed)) return 'Masukkan email yang valid (contoh: nama@usaha.com).';
  return '';
}

function getPasswordError(value: string): string {
  if (!value) return 'Password wajib diisi.';
  if (value.length < MIN_PASSWORD_LENGTH) {
    return `Password minimal ${MIN_PASSWORD_LENGTH} karakter.`;
  }
  if (!PASSWORD_COMPLEXITY_PATTERN.test(value)) {
    return 'Gunakan kombinasi minimal 1 huruf dan 1 angka.';
  }
  return '';
}

/**
 * Self-service SaaS merchant sign-up screen matching the 60/40 Obsidian + Fahinex Teal
 * login geometry with full browser autofill, post-interaction validation, format hints
 * above inputs, single new-password entry with visibility toggle, and accessible ARIA feedback.
 */
export default function SignupFormView() {
  const router = useRouter();
  const fullNameRef = useRef<HTMLInputElement>(null);
  const storeNameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const announceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { refreshSettings } = useStoreSettings();

  const [fullName, setFullName] = useState('');
  const [storeName, setStoreName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [loading, setLoading] = useState(false);
  const [serverError, setServerError] = useState('');
  const [shake, setShake] = useState(false);
  const [isDark, setIsDark] = useState(true);
  const [submitted, setSubmitted] = useState(false);
  const [touched, setTouched] = useState({
    fullName: false,
    storeName: false,
    email: false,
    password: false,
  });
  const [liveAnnouncement, setLiveAnnouncement] = useState('');

  const fullNameError = touched.fullName || submitted ? getFullNameError(fullName) : '';
  const storeNameError = touched.storeName || submitted ? getStoreNameError(storeName) : '';
  const emailError = touched.email || submitted ? getEmailError(email) : '';
  const passwordError = touched.password || submitted ? getPasswordError(password) : '';

  const announcePolite = useCallback((message: string) => {
    if (announceTimerRef.current) clearTimeout(announceTimerRef.current);
    setLiveAnnouncement('');
    if (!message) return;
    announceTimerRef.current = setTimeout(() => {
      setLiveAnnouncement(message);
    }, LIVE_ANNOUNCE_DELAY_MS);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      setIsDark(document.documentElement.classList.contains('dark'));
    }, 0);

    if (window.matchMedia('(pointer: fine)').matches) {
      fullNameRef.current?.focus();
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
      // Ignore storage restrictions
    }
  }, [isDark]);

  const triggerShake = useCallback(() => {
    setShake(false);
    requestAnimationFrame(() => {
      setShake(true);
      setTimeout(() => setShake(false), SHAKE_DURATION_MS);
    });
  }, []);

  const handleSubmit = useCallback(
    async (e: React.FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      if (loading) return;

      setSubmitted(true);
      setTouched({ fullName: true, storeName: true, email: true, password: true });
      setServerError('');

      const nextFullNameErr = getFullNameError(fullName);
      const nextStoreNameErr = getStoreNameError(storeName);
      const nextEmailErr = getEmailError(email);
      const nextPasswordErr = getPasswordError(password);

      if (nextFullNameErr) {
        fullNameRef.current?.focus();
        triggerShake();
        return;
      }
      if (nextStoreNameErr) {
        storeNameRef.current?.focus();
        triggerShake();
        return;
      }
      if (nextEmailErr) {
        emailRef.current?.focus();
        triggerShake();
        return;
      }
      if (nextPasswordErr) {
        passwordRef.current?.focus();
        triggerShake();
        return;
      }

      setLoading(true);
      try {
        const res = await fetch('/api/auth/signup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fullName: fullName.trim(),
            storeName: storeName.trim(),
            email: email.trim().toLowerCase(),
            password,
          }),
        });

        let data: { error?: { message?: string } | string } = {};
        try {
          data = await res.json();
        } catch {
          // Non-JSON response handled below
        }

        if (!res.ok) {
          const message =
            typeof data.error === 'string'
              ? data.error
              : data.error?.message || 'Gagal membuat akun usaha. Periksa data Anda.';
          setServerError(message);
          triggerShake();
          if (res.status === 409) {
            emailRef.current?.focus();
            emailRef.current?.select();
          }
          return;
        }

        void refreshSettings(true);
        router.push('/');
        router.refresh();
      } catch {
        setServerError('Koneksi ke server terputus. Periksa jaringan.');
        triggerShake();
      } finally {
        setLoading(false);
      }
    },
    [fullName, storeName, email, password, loading, router, triggerShake, refreshSettings]
  );

  return (
    <div className="login-split-shell bg-white dark:bg-[#070709] text-on-background">
      {/* Left 60% on desktop — Clean Sign-Up Form */}
      <main className="login-form-column">
        <header className="px-6 pt-6 sm:px-10 sm:pt-8 shrink-0 flex items-center justify-between">
          <FahinexLogo variant="horizontal" tone="auto" size="sm" />
          <button
            id="btn-signup-theme-toggle"
            type="button"
            onClick={toggleTheme}
            aria-label={isDark ? 'Gunakan mode terang' : 'Gunakan mode gelap'}
            aria-pressed={!isDark}
            title={isDark ? 'Mode Terang' : 'Mode Gelap'}
            className="inline-flex items-center justify-center min-w-[max(2.25rem,var(--target-size))] min-h-[max(2.25rem,var(--target-size))] rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high/60 transition-colors cursor-pointer"
          >
            {isDark ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
          </button>
        </header>

        <div className="login-form-stage">
          <div className={`login-form-inner ${shake ? 'login-shake' : ''}`}>
            <h1
              id="signup-heading"
              className="login-heading-fluid font-heading font-bold text-on-surface"
            >
              Mulai usaha Anda
            </h1>
            <p className="text-sm sm:text-base text-on-surface-variant mt-2">
              Buat ruang kasir Fahinex POS baru — uji coba 14 hari tanpa kartu kredit.
            </p>

            <form onSubmit={handleSubmit} noValidate className="login-form-stack">
              {/* Full Name (single Unicode-safe input) */}
              <div className="flex flex-col gap-1.5">
                <label htmlFor="signup-full-name" className="text-sm font-medium text-on-surface">
                  Nama lengkap pemilik
                </label>
                <input
                  ref={fullNameRef}
                  id="signup-full-name"
                  name="name"
                  type="text"
                  autoComplete="name"
                  enterKeyHint="next"
                  required
                  minLength={MIN_NAME_LENGTH}
                  maxLength={MAX_FULL_NAME_LENGTH}
                  aria-invalid={fullNameError ? 'true' : 'false'}
                  aria-describedby={fullNameError ? 'signup-full-name-error' : undefined}
                  value={fullName}
                  onChange={e => {
                    setFullName(e.target.value);
                    if (serverError) setServerError('');
                  }}
                  onBlur={() => {
                    if (!fullName && !submitted) return;
                    setTouched(prev => ({ ...prev, fullName: true }));
                    const err = getFullNameError(fullName);
                    if (err) announcePolite(`Nama lengkap: ${err}`);
                  }}
                  placeholder="Contoh: Budi Santoso"
                  disabled={loading}
                  className="login-field-input w-full h-12 rounded-lg border border-outline-variant bg-transparent dark:bg-[#0D0E12] px-4 text-sm sm:text-base text-on-surface focus:border-signal-teal outline-none transition-colors disabled:opacity-50"
                />
                {fullNameError && (
                  <p id="signup-full-name-error" className="flex items-start gap-1.5 text-xs text-error">
                    <AlertCircle size={13} className="shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{fullNameError}</span>
                  </p>
                )}
              </div>

              {/* Store Name */}
              <div className="flex flex-col gap-1.5">
                <label htmlFor="signup-store-name" className="text-sm font-medium text-on-surface">
                  Nama usaha / toko
                </label>
                <input
                  ref={storeNameRef}
                  id="signup-store-name"
                  name="organization"
                  type="text"
                  autoComplete="organization"
                  enterKeyHint="next"
                  required
                  minLength={MIN_NAME_LENGTH}
                  maxLength={MAX_STORE_NAME_LENGTH}
                  aria-invalid={storeNameError ? 'true' : 'false'}
                  aria-describedby={storeNameError ? 'signup-store-name-error' : undefined}
                  value={storeName}
                  onChange={e => {
                    setStoreName(e.target.value);
                    if (serverError) setServerError('');
                  }}
                  onBlur={() => {
                    if (!storeName && !submitted) return;
                    setTouched(prev => ({ ...prev, storeName: true }));
                    const err = getStoreNameError(storeName);
                    if (err) announcePolite(`Nama usaha: ${err}`);
                  }}
                  placeholder="Contoh: Kopi Senja Nusantara"
                  disabled={loading}
                  className="login-field-input w-full h-12 rounded-lg border border-outline-variant bg-transparent dark:bg-[#0D0E12] px-4 text-sm sm:text-base text-on-surface focus:border-signal-teal outline-none transition-colors disabled:opacity-50"
                />
                {storeNameError && (
                  <p id="signup-store-name-error" className="flex items-start gap-1.5 text-xs text-error">
                    <AlertCircle size={13} className="shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{storeNameError}</span>
                  </p>
                )}
              </div>

              {/* Email (hint placed above input so autofill popover never obscures it) */}
              <div className="flex flex-col gap-1.5">
                <label htmlFor="signup-email" className="text-sm font-medium text-on-surface">
                  Alamat email
                </label>
                <span id="signup-email-hint" className="text-xs text-on-surface-variant">
                  Digunakan untuk masuk ke akun pemilik (contoh: nama@usaha.com).
                </span>
                <input
                  ref={emailRef}
                  id="signup-email"
                  name="email"
                  type="email"
                  autoComplete="username"
                  enterKeyHint="next"
                  spellCheck={false}
                  required
                  maxLength={MAX_EMAIL_LENGTH}
                  aria-invalid={emailError ? 'true' : 'false'}
                  aria-describedby={emailError ? 'signup-email-hint signup-email-error' : 'signup-email-hint'}
                  value={email}
                  onChange={e => {
                    setEmail(e.target.value);
                    if (serverError) setServerError('');
                  }}
                  onBlur={() => {
                    if (!email && !submitted) return;
                    setTouched(prev => ({ ...prev, email: true }));
                    const err = getEmailError(email);
                    if (err) announcePolite(`Alamat email: ${err}`);
                  }}
                  placeholder="nama@usaha.com"
                  disabled={loading}
                  className="login-field-input w-full h-12 rounded-lg border border-outline-variant bg-transparent dark:bg-[#0D0E12] px-4 text-sm sm:text-base text-on-surface focus:border-signal-teal outline-none transition-colors disabled:opacity-50"
                />
                {emailError && (
                  <p id="signup-email-error" className="flex items-start gap-1.5 text-xs text-error">
                    <AlertCircle size={13} className="shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{emailError}</span>
                  </p>
                )}
              </div>

              {/* New Password (single field, paste allowed, rules above input) */}
              <div className="flex flex-col gap-1.5">
                <label htmlFor="signup-password" className="text-sm font-medium text-on-surface">
                  Password baru
                </label>
                <span id="signup-password-hint" className="text-xs text-on-surface-variant">
                  Minimal 8 karakter dengan kombinasi huruf dan angka.
                </span>
                <div className="relative">
                  <input
                    ref={passwordRef}
                    id="signup-password"
                    name="new-password"
                    type={showPwd ? 'text' : 'password'}
                    autoComplete="new-password"
                    enterKeyHint="done"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    required
                    minLength={MIN_PASSWORD_LENGTH}
                    maxLength={MAX_PASSWORD_LENGTH}
                    pattern="(?=.*[A-Za-z])(?=.*\d).{8,64}"
                    aria-invalid={passwordError ? 'true' : 'false'}
                    aria-describedby={
                      passwordError ? 'signup-password-hint signup-password-error' : 'signup-password-hint'
                    }
                    value={password}
                    onChange={e => {
                      setPassword(e.target.value);
                      if (serverError) setServerError('');
                    }}
                    onBlur={() => {
                      if (!password && !submitted) return;
                      setTouched(prev => ({ ...prev, password: true }));
                      const err = getPasswordError(password);
                      if (err) announcePolite(`Password baru: ${err}`);
                    }}
                    placeholder="Buat password akun Anda"
                    disabled={loading}
                    className="login-field-input w-full h-12 rounded-lg border border-outline-variant bg-transparent dark:bg-[#0D0E12] px-4 pr-12 text-sm sm:text-base text-on-surface focus:border-signal-teal outline-none transition-colors disabled:opacity-50"
                  />
                  <button
                    id="btn-signup-toggle-password"
                    type="button"
                    onClick={() => setShowPwd(v => !v)}
                    aria-pressed={showPwd}
                    aria-label={showPwd ? 'Sembunyikan password' : 'Tampilkan password'}
                    className="absolute right-1 top-1/2 -translate-y-1/2 inline-flex items-center justify-center min-w-[max(2.25rem,var(--target-size))] min-h-[max(2.25rem,var(--target-size))] text-on-surface-variant hover:text-on-surface rounded-md transition-colors cursor-pointer"
                  >
                    {showPwd ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
                  </button>
                </div>
                {passwordError && (
                  <p id="signup-password-error" className="flex items-start gap-1.5 text-xs text-error">
                    <AlertCircle size={13} className="shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{passwordError}</span>
                  </p>
                )}
              </div>

              {serverError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg px-3.5 py-2.5 text-xs bg-error-container text-on-error-container border border-error/25"
                >
                  <AlertCircle size={14} className="shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{serverError}</span>
                </div>
              )}

              <button
                id="btn-signup-submit"
                type="submit"
                disabled={loading}
                aria-busy={loading}
                className="mt-1 w-full h-12 bg-primary hover:bg-primary-hover text-on-primary font-semibold text-sm sm:text-base rounded-lg px-4 flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {loading ? (
                  <>
                    <progress aria-label="Membuat akun usaha" className="login-spinner" />
                    <span>Membuat akun...</span>
                  </>
                ) : (
                  'Buat Akun Usaha'
                )}
              </button>

              <p className="text-center text-sm text-on-surface-variant pt-1">
                Sudah punya akun?{' '}
                <Link
                  href="/login"
                  className="font-medium text-primary dark:text-signal-teal hover:underline underline-offset-4"
                >
                  Masuk
                </Link>
              </p>
            </form>
          </div>
        </div>
      </main>

      {/* Right 40% on desktop — Balanced Adaptive Vector Illustration */}
      <aside aria-hidden="true" className="login-avatar-pane select-none">
        <LoginAvatarIllustration className="login-avatar-svg" />
      </aside>

      <div className="visually-hidden" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>
    </div>
  );
}
