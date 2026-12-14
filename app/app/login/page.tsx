"use client";

import React, { useState, useCallback, useRef, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Eye, EyeOff, Loader2, AlertCircle, Sun, Moon, Check } from 'lucide-react';
import { clearMobileSnapshot } from '@/lib/mobile-snapshot';
import FahinexLogo from '@/components/brand/FahinexLogo';
import { useStoreSettings } from '@/components/providers/StoreSettingsProvider';

const HIGHLIGHTS = [
  'Offline-resilient POS & cetak thermal senyap',
  'Rekonsiliasi Tunai, QRIS, Split & Bon pelanggan',
  'Asisten operasional Velo terintegrasi untuk Owner',
] as const;

export default function LoginPage() {
  const router   = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const { settings, refreshSettings } = useStoreSettings();

  const [username, setUsername]             = useState('');
  const [password, setPassword]             = useState('');
  const [showPwd, setShowPwd]               = useState(false);
  const [loading, setLoading]               = useState(false);
  const [error, setError]                   = useState('');
  const [shake, setShake]                   = useState(false);
  const [lockoutSeconds, setLockoutSeconds] = useState(0);
  const [isDark, setIsDark]                 = useState(true);

  useEffect(() => {
    clearMobileSnapshot();
    const timer = setTimeout(() => {
      setIsDark(document.documentElement.classList.contains('dark'));
    }, 0);
    if (window.matchMedia('(pointer: fine)').matches) inputRef.current?.focus();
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
    } catch { /* ignore storage restrictions */ }
  }, [isDark]);

  useEffect(() => {
    if (lockoutSeconds <= 0) return;
    const timer = setInterval(() => {
      setLockoutSeconds(prev => {
        if (prev <= 1) {
          setError('');
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [lockoutSeconds]);

  const triggerShake = useCallback(() => {
    setShake(true);
    setTimeout(() => setShake(false), 500);
  }, []);

  const handleSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (loading || lockoutSeconds > 0) return;
      setError('');
      setLoading(true);

      try {
        const res = await fetch('/api/auth/login', {
          method:  'POST',
          headers: { 'Content-Type': 'application/json' },
          body:    JSON.stringify({ username: username.trim(), pin: password }),
        });

        const data = await res.json();

        if (!res.ok) {
          const retryAfter = res.headers.get('Retry-After');
          if (res.status === 429 && retryAfter) {
            setLockoutSeconds(parseInt(retryAfter, 10) || 60);
          }
          setError(data.error?.message || 'Login gagal.');
          triggerShake();
          return;
        }

        clearMobileSnapshot();
        void refreshSettings();
        const next = new URLSearchParams(window.location.search).get('next');
        const target = next && /^\/(?:mobile|pos\/reports)(?:[/?#]|$)/.test(next) ? next
          : window.matchMedia('(max-width: 639px)').matches ? '/mobile' : '/';
        router.push(target);
        router.refresh();
      } catch {
        setError('Koneksi bermasalah. Periksa server.');
        triggerShake();
      } finally {
        setLoading(false);
      }
    },
    [username, password, loading, lockoutSeconds, router, triggerShake, refreshSettings]
  );

  return (
    <div className="min-h-[100dvh] w-[100dvw] bg-background text-on-background flex flex-col lg:flex-row overflow-y-auto relative">

      {/* Theme Toggle */}
      <button
        type="button"
        onClick={toggleTheme}
        aria-label={isDark ? 'Gunakan mode terang' : 'Gunakan mode gelap'}
        title={isDark ? 'Mode Terang' : 'Mode Gelap'}
        className="fixed top-4 right-4 z-20 p-2.5 rounded-lg bg-surface-container-lowest border border-outline-variant text-on-surface-variant hover:text-on-surface hover:border-signal-teal transition-colors cursor-pointer"
      >
        {isDark ? <Sun size={18} /> : <Moon size={18} />}
      </button>

      {/* Left Brand Anchor Panel (Desktop >= 1024px) — Dominant Obsidian Black */}
      <aside className="hidden lg:flex lg:w-[42%] xl:w-[40%] bg-[#050507] text-white flex-col justify-between p-12 xl:p-14 shrink-0 border-r border-outline-variant relative">
        <div className="flex flex-col gap-10">
          <FahinexLogo variant="horizontal" tone="reversed" size="lg" />

          <div className="flex flex-col gap-4 max-w-md border-l-2 border-[#008080] pl-5">
            <h1 className="font-heading text-3xl xl:text-4xl font-bold tracking-[-0.02em] leading-[1.18] text-white">
              Operasional UMKM Modern, Cepat &amp; Terukur.
            </h1>
            <p className="text-sm leading-relaxed text-zinc-400">
              Point of Sale kasir, kontrol stok multi-satuan, laporan keuangan, dan asisten operasional terintegrasi dalam satu ruang kerja bersih.
            </p>
          </div>

          <ul className="flex flex-col gap-2.5 max-w-md">
            {HIGHLIGHTS.map((item) => (
              <li
                key={item}
                className="flex items-center gap-3 px-4 py-2.5 rounded-lg bg-[#101114] border border-[#262932] text-xs font-medium text-zinc-200"
              >
                <span className="w-5 h-5 rounded-md bg-[#0D2B2B] text-[#5EEAD4] flex items-center justify-center shrink-0">
                  <Check size={13} strokeWidth={2.5} />
                </span>
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>

        <footer className="text-xs font-mono text-zinc-500">
          Fahinex POS v2.4.0 · Merchant: {settings.store_name}
        </footer>
      </aside>

      {/* Right / Main Auth Canvas */}
      <main className="flex-1 flex flex-col items-center justify-center p-5 sm:p-8">
        <div
          className={`w-full max-w-[400px] transition-all ${
            shake ? 'animate-[shake_0.5s_ease-in-out]' : ''
          }`}
        >
          {/* Compact Brand Header (Mobile / Tablet < 1024px) */}
          <div className="flex flex-col items-center text-center mb-8 lg:hidden">
            <FahinexLogo variant="horizontal" tone="auto" size="md" clearSpace />
            <span className="text-xs font-medium text-on-surface-variant mt-1">
              {settings.store_name} · {settings.store_subtitle}
            </span>
          </div>

          {/* Flat Auth Card */}
          <section className="bg-surface-container-lowest rounded-2xl border border-outline-variant p-7 sm:p-9">
            <header className="mb-6">
              <h2 className="font-heading text-2xl font-bold tracking-[-0.015em] text-on-surface">
                Masuk ke Kasir
              </h2>
              <p className="text-sm text-on-surface-variant mt-1">
                {settings.store_name} · Masukkan username &amp; PIN akses
              </p>
            </header>

            <form onSubmit={handleSubmit} autoComplete="off" className="flex flex-col gap-5">
              {/* Username */}
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="username"
                  className="text-xs font-semibold text-on-surface"
                >
                  Username
                </label>
                <input
                  id="username"
                  ref={inputRef}
                  type="text"
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  maxLength={50}
                  name="pos_user_login"
                  value={username}
                  onChange={e => { setUsername(e.target.value); setError(''); }}
                  className="bg-surface-dim border border-outline-variant rounded-lg px-3.5 py-3 text-on-surface text-sm focus:bg-surface-container-lowest focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none transition-colors"
                  placeholder="Masukkan username"
                  disabled={loading || lockoutSeconds > 0}
                />
              </div>

              {/* Password / PIN */}
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="password"
                  className="text-xs font-semibold text-on-surface"
                >
                  Password / PIN
                </label>
                <div className="relative">
                  <input
                    id="password"
                    type={showPwd ? 'text' : 'password'}
                    autoComplete="new-password"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    maxLength={64}
                    name="pos_pin_login"
                    value={password}
                    onChange={e => { setPassword(e.target.value); setError(''); }}
                    className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3.5 py-3 pr-11 text-on-surface text-sm focus:bg-surface-container-lowest focus:border-primary focus:ring-2 focus:ring-primary/20 outline-none transition-colors"
                    placeholder="••••••••••"
                    disabled={loading || lockoutSeconds > 0}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPwd(v => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-on-surface-variant hover:text-on-surface transition-colors p-1.5 rounded-md cursor-pointer"
                    aria-label={showPwd ? 'Sembunyikan password' : 'Tampilkan password'}
                  >
                    {showPwd ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </div>

              {/* Error message */}
              {error && (
                <div
                  role="alert"
                  className="flex items-center gap-2.5 bg-error-container text-on-error-container border border-error/25 rounded-lg px-3.5 py-2.5 text-sm font-medium"
                >
                  <AlertCircle size={16} className="shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              {/* Primary Core Teal CTA */}
              <button
                type="submit"
                disabled={loading || lockoutSeconds > 0 || !username.trim() || !password}
                className="mt-1 min-h-[48px] bg-primary hover:bg-primary-hover text-on-primary font-semibold text-sm rounded-lg py-3 flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:bg-surface-container-high disabled:text-on-surface-variant disabled:cursor-not-allowed"
              >
                {lockoutSeconds > 0 ? (
                  `Terkunci (${lockoutSeconds} detik)`
                ) : loading ? (
                  <>
                    <Loader2 size={18} className="animate-spin" />
                    Memverifikasi...
                  </>
                ) : (
                  'Masuk ke POS'
                )}
              </button>
            </form>

            <p className="text-center text-on-surface-variant text-xs mt-6 pt-5 border-t border-outline-variant">
              Sistem Lokal Terenkripsi · Fahinex Platform
            </p>
          </section>

          <p className="text-center text-on-surface-variant text-[11px] font-mono mt-5 lg:hidden">
            Fahinex POS v2.4.0 · {settings.store_name}
          </p>
        </div>
      </main>

      <style>{`
        @keyframes shake {
          0%, 100% { transform: translateX(0); }
          20%       { transform: translateX(-8px); }
          40%       { transform: translateX(8px); }
          60%       { transform: translateX(-6px); }
          80%       { transform: translateX(6px); }
        }
      `}</style>
    </div>
  );
}
