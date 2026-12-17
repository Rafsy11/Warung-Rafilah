'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_STORE_SETTINGS,
  normalizeStoreSettings,
  type StoreSettings,
  type StoreSettingsPatch,
} from '@/lib/store-settings-types';

const STORAGE_SYNC_KEY = 'fahinex-store-settings-updated';
const VISIBILITY_REFRESH_COOLDOWN_MS = 30_000;

interface StoreSettingsContextValue {
  settings: StoreSettings;
  loading: boolean;
  refreshSettings: (forceAuthenticated?: boolean) => Promise<void>;
  updateSettings: (patch: StoreSettingsPatch) => Promise<{ ok: boolean; error?: string; settings?: StoreSettings }>;
}

const StoreSettingsContext = createContext<StoreSettingsContextValue>({
  settings: DEFAULT_STORE_SETTINGS,
  loading: false,
  refreshSettings: async () => {},
  updateSettings: async () => ({ ok: false, error: 'Provider belum aktif.' }),
});

/**
 * Hook to access and update dynamic store profile & operational preferences.
 *
 * @returns Current StoreSettings, loading flag, refreshSettings, and updateSettings helper.
 * @example
 * const { settings, updateSettings } = useStoreSettings();
 */
export function useStoreSettings(): StoreSettingsContextValue {
  return useContext(StoreSettingsContext);
}

/**
 * Application-wide provider that synchronizes dynamic store settings across screens and browser tabs.
 */
export function StoreSettingsProvider({ children }: { children: React.ReactNode }) {
  const [settings, setSettings] = useState<StoreSettings>(DEFAULT_STORE_SETTINGS);
  const [loading, setLoading] = useState(true);
  const lastRefreshAtRef = useRef<number>(0);

  const refreshSettings = useCallback(async (forceAuthenticated = false) => {
    lastRefreshAtRef.current = Date.now();
    try {
      const currentPathname = typeof window !== 'undefined' ? window.location.pathname : '';
      if (!forceAuthenticated && currentPathname === '/signup') {
        return;
      }

      const isPublicLoginRoute = !forceAuthenticated && currentPathname === '/login';

      if (isPublicLoginRoute) {
        const pubRes = await fetch('/api/store-settings/public', { cache: 'no-store' });
        if (pubRes.ok) {
          const pubData = (await pubRes.json()) as Partial<StoreSettings>;
          setSettings(prev => normalizeStoreSettings({ ...prev, ...pubData }));
        }
        return;
      }

      const res = await fetch('/api/store-settings', { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as Partial<StoreSettings>;
        setSettings(normalizeStoreSettings(data));
        return;
      }
      if (res.status === 401) {
        const pubRes = await fetch('/api/store-settings/public', { cache: 'no-store' });
        if (pubRes.ok) {
          const pubData = (await pubRes.json()) as Partial<StoreSettings>;
          setSettings(prev => normalizeStoreSettings({ ...prev, ...pubData }));
        }
      }
    } catch {
      // Keep last known settings on offline/transient failures
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void refreshSettings();
    }, 0);

    const handleStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_SYNC_KEY) {
        void refreshSettings();
      }
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (document.documentElement.getAttribute('data-save-data') === 'true') return;
      if (Date.now() - lastRefreshAtRef.current < VISIBILITY_REFRESH_COOLDOWN_MS) return;
      void refreshSettings();
    };
    window.addEventListener('storage', handleStorage);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      clearTimeout(timer);
      window.removeEventListener('storage', handleStorage);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [refreshSettings]);

  const updateSettings = useCallback(async (patch: StoreSettingsPatch) => {
    try {
      const res = await fetch('/api/store-settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (!res.ok) {
        return { ok: false, error: typeof data?.error === 'string' ? data.error : data?.error?.message || 'Gagal menyimpan pengaturan.' };
      }
      const normalized = normalizeStoreSettings(data as Partial<StoreSettings>);
      setSettings(normalized);
      try {
        localStorage.setItem(STORAGE_SYNC_KEY, String(Date.now()));
      } catch {
        // Ignore storage write restrictions
      }
      return { ok: true, settings: normalized };
    } catch {
      return { ok: false, error: 'Koneksi bermasalah. Gagal menyimpan pengaturan.' };
    }
  }, []);

  const contextValue = useMemo(
    () => ({ settings, loading, refreshSettings, updateSettings }),
    [settings, loading, refreshSettings, updateSettings]
  );

  return (
    <StoreSettingsContext.Provider value={contextValue}>
      {children}
    </StoreSettingsContext.Provider>
  );
}
