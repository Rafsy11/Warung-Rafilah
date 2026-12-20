"use client";

import { useEffect, useRef, useState } from 'react';
import {
  getDesktopSystemProfile,
  isTauriDesktop,
  type DesktopSystemProfile,
} from '@/lib/desktop/tauri-bridge';
import {
  classifyDeviceEnvironment,
  computeKeyboardInsetPx,
  readBrowserEnvironment,
  type BatteryManagerLike,
  type DeviceEnvironmentSnapshot,
  type ExtendedNavigator,
} from '@/lib/device/environment';
import { useDeferredEffect } from '@/lib/useDeferredEffect';

const DESKTOP_LOW_SPEC_RAM_MB = 4096;
const DESKTOP_LOW_SPEC_CPU_CORES = 2;
const MB_PER_GB = 1024;

function mergeDesktopSystemProfile(
  snapshot: DeviceEnvironmentSnapshot,
  profile: DesktopSystemProfile | null
): DeviceEnvironmentSnapshot {
  if (!profile) return snapshot;
  const isLowSpec =
    profile.low_spec_mode_active ||
    (profile.total_ram_mb > 0 && profile.total_ram_mb <= DESKTOP_LOW_SPEC_RAM_MB) ||
    (profile.cpu_cores > 0 && profile.cpu_cores <= DESKTOP_LOW_SPEC_CPU_CORES);

  if (!isLowSpec) return snapshot;

  const deviceMemory =
    profile.total_ram_mb > 0
      ? Math.max(0.5, Math.round((profile.total_ram_mb / MB_PER_GB) * 10) / 10)
      : snapshot.deviceMemory;
  const hardwareConcurrency =
    profile.cpu_cores > 0 ? Math.round(profile.cpu_cores) : snapshot.hardwareConcurrency;

  return {
    ...snapshot,
    deviceMemory,
    hardwareConcurrency,
    lowPowerMode: true,
  };
}

export interface UseDeviceEnvironmentResult {
  environment: DeviceEnvironmentSnapshot;
  isPageVisible: boolean;
  keyboardInsetPx: number;
}

const DEFAULT_SNAPSHOT = classifyDeviceEnvironment();

/**
 * Observes live browser capabilities (network/save-data, battery, hardware tier,
 * virtual keyboard occlusion, display/accessibility media queries, visibility, and timezone)
 * and publishes lightweight CSS hooks (`data-save-data`, `data-low-power`, `--keyboard-inset-height`)
 * on `document.documentElement`.
 *
 * @returns Current `environment` snapshot, `isPageVisible`, and `keyboardInsetPx`.
 * @example
 * const { environment, isPageVisible } = useDeviceEnvironment();
 */
export function useDeviceEnvironment(): UseDeviceEnvironmentResult {
  const [environment, setEnvironment] = useState<DeviceEnvironmentSnapshot>(DEFAULT_SNAPSHOT);
  const [isPageVisible, setIsPageVisible] = useState(true);
  const [keyboardInsetPx, setKeyboardInsetPx] = useState(0);
  const batteryRef = useRef<{ level: number | null; charging: boolean | null }>({
    level: null,
    charging: null,
  });
  const desktopProfileRef = useRef<DesktopSystemProfile | null>(null);

  useDeferredEffect(() => {
    const initial = mergeDesktopSystemProfile(
      readBrowserEnvironment(batteryRef.current),
      desktopProfileRef.current
    );
    setEnvironment(initial);
    setIsPageVisible(typeof document === 'undefined' ? true : document.visibilityState !== 'hidden');
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    const root = document.documentElement;
    const nav = navigator as ExtendedNavigator;

    const syncEnvironment = () => {
      const next = mergeDesktopSystemProfile(
        readBrowserEnvironment(batteryRef.current),
        desktopProfileRef.current
      );
      setEnvironment(next);
      if (next.isConstrainedNetwork) {
        root.setAttribute('data-save-data', 'true');
      } else {
        root.removeAttribute('data-save-data');
      }
      if (next.lowPowerMode) {
        root.setAttribute('data-low-power', 'true');
      } else {
        root.removeAttribute('data-low-power');
      }
    };

    const syncKeyboardInset = () => {
      const inset = computeKeyboardInsetPx({
        innerHeight: window.innerHeight,
        visualViewportHeight: window.visualViewport?.height ?? null,
        visualViewportOffsetTop: window.visualViewport?.offsetTop ?? 0,
        virtualKeyboardHeight: nav.virtualKeyboard?.boundingRect?.height ?? null,
      });
      setKeyboardInsetPx(inset);
      root.style.setProperty('--keyboard-inset-height', `${inset}px`);
    };

    const handleVisibility = () => {
      setIsPageVisible(document.visibilityState !== 'hidden');
    };

    // Sync CSS hooks immediately for runtime attributes without triggering synchronous state set
    const initialSnap = readBrowserEnvironment(batteryRef.current);
    if (initialSnap.isConstrainedNetwork) root.setAttribute('data-save-data', 'true');
    if (initialSnap.lowPowerMode) root.setAttribute('data-low-power', 'true');

    window.addEventListener('online', syncEnvironment);
    window.addEventListener('offline', syncEnvironment);
    document.addEventListener('visibilitychange', handleVisibility);

    const conn = nav.connection;
    conn?.addEventListener?.('change', syncEnvironment);

    const mediaQueries = [
      '(prefers-reduced-motion: reduce)',
      '(prefers-contrast: more)',
      '(forced-colors: active)',
      '(display-mode: standalone)',
      '(pointer: coarse)',
    ]
      .map(query => {
        try {
          return window.matchMedia(query);
        } catch {
          return null;
        }
      })
      .filter((mq): mq is MediaQueryList => mq !== null);

    mediaQueries.forEach(mq => mq.addEventListener('change', syncEnvironment));

    const vv = window.visualViewport;
    vv?.addEventListener('resize', syncKeyboardInset);
    vv?.addEventListener('scroll', syncKeyboardInset);
    const vk = nav.virtualKeyboard;
    vk?.addEventListener?.('geometrychange', syncKeyboardInset);

    let activeBattery: BatteryManagerLike | null = null;
    let cancelled = false;
    const handleBatteryChange = () => {
      if (!activeBattery || cancelled) return;
      batteryRef.current = {
        level: activeBattery.level,
        charging: activeBattery.charging,
      };
      syncEnvironment();
    };

    if (typeof nav.getBattery === 'function') {
      nav
        .getBattery()
        .then(manager => {
          if (cancelled) return;
          activeBattery = manager;
          batteryRef.current = { level: manager.level, charging: manager.charging };
          syncEnvironment();
          manager.addEventListener?.('levelchange', handleBatteryChange);
          manager.addEventListener?.('chargingchange', handleBatteryChange);
        })
        .catch(() => {
          // Battery API blocked by Permissions-Policy or unsupported — degrade silently
        });
    }

    if (isTauriDesktop()) {
      root.setAttribute('data-desktop-runtime', 'tauri');
      void getDesktopSystemProfile()
        .then(profile => {
          if (cancelled) return;
          desktopProfileRef.current = profile;
          syncEnvironment();
        })
        .catch(() => {
          // Native profile probe failed — keep browser-derived snapshot
        });
    }

    return () => {
      cancelled = true;
      window.removeEventListener('online', syncEnvironment);
      window.removeEventListener('offline', syncEnvironment);
      document.removeEventListener('visibilitychange', handleVisibility);
      conn?.removeEventListener?.('change', syncEnvironment);
      mediaQueries.forEach(mq => mq.removeEventListener('change', syncEnvironment));
      vv?.removeEventListener('resize', syncKeyboardInset);
      vv?.removeEventListener('scroll', syncKeyboardInset);
      vk?.removeEventListener?.('geometrychange', syncKeyboardInset);
      activeBattery?.removeEventListener?.('levelchange', handleBatteryChange);
      activeBattery?.removeEventListener?.('chargingchange', handleBatteryChange);
      root.style.setProperty('--keyboard-inset-height', '0px');
    };
  }, []);

  return { environment, isPageVisible, keyboardInsetPx };
}
