'use client';

import { useEffect, useRef, useState } from 'react';

interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
  addEventListener?: (type: 'release', listener: () => void) => void;
  removeEventListener?: (type: 'release', listener: () => void) => void;
}

type WakeLockNavigator = {
  wakeLock?: {
    request: (type: 'screen') => Promise<WakeLockSentinelLike>;
  };
};

export interface UseScreenWakeLockResult {
  supported: boolean;
  active: boolean;
}

/**
 * Requests a Screen Wake Lock while `enabled` is true (e.g., during an active cashier shift)
 * and automatically re-acquires it when returning to the browser tab.
 * Degrades silently on browsers without Wake Lock API support (older Safari/WebViews).
 *
 * @param enabled - Whether the screen should remain awake right now.
 * @returns Current Wake Lock capability and active state.
 * @example
 * const { active } = useScreenWakeLock(Boolean(activeSession) && keepScreenAwake);
 */
export function useScreenWakeLock(enabled: boolean): UseScreenWakeLockResult {
  const [supported, setSupported] = useState(false);
  const [active, setActive] = useState(false);
  const sentinelRef = useRef<WakeLockSentinelLike | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof navigator === 'undefined') return;
    const nav = navigator as unknown as WakeLockNavigator;
    const hasWakeLock = Boolean(nav.wakeLock && typeof nav.wakeLock.request === 'function');

    let cancelled = false;

    const releaseSentinel = async () => {
      const current = sentinelRef.current;
      sentinelRef.current = null;
      if (current && !current.released) {
        try {
          await current.release();
        } catch {
          // Ignore release errors when browser already reclaimed wake lock
        }
      }
      if (!cancelled) {
        setActive(false);
      }
    };

    const requestSentinel = async () => {
      if (cancelled || !hasWakeLock || !enabled) {
        await releaseSentinel();
        return;
      }
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        return;
      }
      if (sentinelRef.current && !sentinelRef.current.released) {
        return;
      }
      try {
        const sentinel = await nav.wakeLock!.request('screen');
        if (cancelled) {
          await sentinel.release().catch(() => {});
          return;
        }
        sentinelRef.current = sentinel;
        setSupported(true);
        setActive(true);
        sentinel.addEventListener?.('release', () => {
          if (sentinelRef.current === sentinel) {
            sentinelRef.current = null;
          }
          if (!cancelled) {
            setActive(false);
          }
        });
      } catch {
        // Rejected by OS battery saver, policy, or background tab — degrade silently
        if (!cancelled) {
          setSupported(hasWakeLock);
          setActive(false);
        }
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void requestSentinel();
      }
    };

    const initTimer = window.setTimeout(() => {
      if (!cancelled) {
        setSupported(hasWakeLock);
      }
      void requestSentinel();
    }, 0);

    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      cancelled = true;
      window.clearTimeout(initTimer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      void releaseSentinel();
    };
  }, [enabled]);

  return { supported, active };
}
