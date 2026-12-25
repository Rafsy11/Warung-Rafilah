'use client';

import React, { createContext, useContext, useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { Sun, Moon } from 'lucide-react';
import FahinexLogo from '@/components/brand/FahinexLogo';
import LoginAvatarIllustration from '@/components/auth/LoginAvatarIllustration';

const SKELETON_ANNOUNCE_DELAY_MS = 100;

export type AuthRouteSegment = 'login' | 'signup' | 'forgot-password' | 'reset-password';

const AUTH_ROUTE_PATHS: Record<string, AuthRouteSegment> = {
  '/login': 'login',
  '/signup': 'signup',
  '/forgot-password': 'forgot-password',
  '/reset-password': 'reset-password',
};

/**
 * Resolves a same-origin href or pathname to its known `(auth)` route segment,
 * ignoring query strings and hash fragments.
 *
 * @param href Raw link `href` attribute or current pathname.
 * @returns Matching auth route segment, or `null` for external/non-auth routes.
 * @example
 * resolveAuthRouteSegment('/signup?ref=hero'); // 'signup'
 */
export function resolveAuthRouteSegment(href: string | null): AuthRouteSegment | null {
  if (!href) return null;
  try {
    const parsed = new URL(href, 'http://local.auth');
    if (parsed.origin !== 'http://local.auth') return null;
    return AUTH_ROUTE_PATHS[parsed.pathname] ?? null;
  } catch {
    return null;
  }
}

export interface AuthLoadingStatusContextValue {
  announceLoading: (message: string) => void;
  clearLoading: () => void;
  pendingRoute: AuthRouteSegment | null;
}

const NOOP_LOADING_STATUS: AuthLoadingStatusContextValue = {
  announceLoading: () => {},
  clearLoading: () => {},
  pendingRoute: null,
};

const AuthLoadingStatusContext = createContext<AuthLoadingStatusContextValue>(NOOP_LOADING_STATUS);

/**
 * Accesses the persistent polite live-region announcer mounted inside `AuthSplitShell`.
 * Falls back to safe no-ops when rendered outside the auth shell (e.g., isolated tests).
 *
 * @returns Helpers to schedule and clear loading status announcements.
 * @example
 * const { announceLoading, clearLoading } = useAuthLoadingAnnouncer();
 */
export function useAuthLoadingAnnouncer(): AuthLoadingStatusContextValue {
  return useContext(AuthLoadingStatusContext);
}

export interface AuthSplitShellProps {
  children: React.ReactNode;
}

/**
 * Persistent 60/40 split-screen shell shared across `/login`, `/signup`,
 * `/forgot-password`, and `/reset-password`. Keeps the brand header, theme toggle state,
 * persistent loading live region, and right-hand vector illustration mounted across
 * sibling auth route transitions with zero layout shift or flash.
 *
 * @param props.children Active auth page form stage or route-specific loading skeleton.
 * @returns Split-screen layout container for authentication routes.
 * @example
 * <AuthSplitShell>{children}</AuthSplitShell>
 */
export default function AuthSplitShell({ children }: AuthSplitShellProps) {
  const pathname = usePathname();
  const [isDark, setIsDark] = useState(true);
  const [loadingAnnouncement, setLoadingAnnouncement] = useState('');
  const [pendingNav, setPendingNav] = useState<{ target: AuthRouteSegment; fromPathname: string } | null>(null);
  const announceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastAnnouncementRef = useRef('');

  const pendingRoute = pendingNav && pendingNav.fromPathname === pathname ? pendingNav.target : null;

  const handleAuthLinkClickCapture = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      const anchor = (e.target as HTMLElement | null)?.closest('a[href]');
      if (!anchor) return;
      const targetSegment = resolveAuthRouteSegment(anchor.getAttribute('href'));
      if (targetSegment) {
        setPendingNav({ target: targetSegment, fromPathname: pathname });
      }
    },
    [pathname]
  );

  const announceLoading = useCallback((message: string) => {
    if (announceTimerRef.current) clearTimeout(announceTimerRef.current);
    announceTimerRef.current = setTimeout(() => {
      // Append NBSP on repeated messages so VoiceOver announces repeat transitions.
      const next = message === lastAnnouncementRef.current ? `${message}\u00A0` : message;
      lastAnnouncementRef.current = next;
      setLoadingAnnouncement(next);
    }, SKELETON_ANNOUNCE_DELAY_MS);
  }, []);

  const clearLoading = useCallback(() => {
    if (announceTimerRef.current) {
      clearTimeout(announceTimerRef.current);
      announceTimerRef.current = null;
    }
    setLoadingAnnouncement('');
  }, []);

  const loadingStatusValue = useMemo(
    () => ({ announceLoading, clearLoading, pendingRoute }),
    [announceLoading, clearLoading, pendingRoute]
  );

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
      if (announceTimerRef.current) clearTimeout(announceTimerRef.current);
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
      <main className="login-form-column" onClickCapture={handleAuthLinkClickCapture}>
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

        <p className="visually-hidden" role="status" aria-live="polite" aria-atomic="true">
          {loadingAnnouncement}
        </p>

        <AuthLoadingStatusContext.Provider value={loadingStatusValue}>
          {children}
        </AuthLoadingStatusContext.Provider>
      </main>

      {/* Right 40% on desktop — Persistent Adaptive Editorial Vector Illustration */}
      <aside aria-hidden="true" className="login-avatar-pane select-none">
        <LoginAvatarIllustration className="login-avatar-svg" />
      </aside>
    </div>
  );
}
