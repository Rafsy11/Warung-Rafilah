'use client';

import React, { useState, useCallback, useEffect } from 'react';
import { Sun, Moon } from 'lucide-react';
import FahinexLogo from '@/components/brand/FahinexLogo';
import LoginAvatarIllustration from '@/components/auth/LoginAvatarIllustration';

export interface AuthSplitShellProps {
  children: React.ReactNode;
}

/**
 * Persistent 60/40 split-screen shell shared across `/login` and `/signup`.
 * Keeps the brand header, theme toggle state, and right-hand vector illustration
 * mounted across sibling auth route transitions with zero layout shift or flash.
 *
 * @param props.children Active auth page form stage or auth-scoped loading skeleton.
 * @returns Split-screen layout container for authentication routes.
 * @example
 * <AuthSplitShell>{children}</AuthSplitShell>
 */
export default function AuthSplitShell({ children }: AuthSplitShellProps) {
  const [isDark, setIsDark] = useState(true);

  useEffect(() => {
    const timer = setTimeout(() => {
      setIsDark(document.documentElement.classList.contains('dark'));
    }, 0);

    const handleStorage = (e: StorageEvent) => {
      if (e.key === 'theme') {
        const nextDark = e.newValue !== 'light';
        setIsDark(nextDark);
        document.documentElement.classList.toggle('dark', nextDark);
        document
          .querySelector('meta[name="color-scheme"]')
          ?.setAttribute('content', nextDark ? 'dark' : 'light');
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
    document
      .querySelector('meta[name="color-scheme"]')
      ?.setAttribute('content', nextDark ? 'dark' : 'light');
    try {
      localStorage.setItem('theme', nextDark ? 'dark' : 'light');
    } catch {
      // Ignore storage write restrictions
    }
  }, [isDark]);

  return (
    <div className="login-split-shell bg-white dark:bg-[#070709] text-on-background">
      {/* Left 60% on desktop — Persistent Header + Active Auth Form Stage */}
      <main className="login-form-column">
        <header className="px-6 pt-5 sm:px-10 sm:pt-6 shrink-0 flex items-center justify-between">
          <FahinexLogo variant="horizontal" tone="auto" size="sm" />
          <button
            id="btn-auth-theme-toggle"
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

        {children}
      </main>

      {/* Right 40% on desktop — Persistent Adaptive Editorial Vector Illustration */}
      <aside aria-hidden="true" className="login-avatar-pane select-none">
        <LoginAvatarIllustration className="login-avatar-svg" />
      </aside>
    </div>
  );
}
