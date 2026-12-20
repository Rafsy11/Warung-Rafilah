import {
  VALID_PRINT_MODES,
  VALID_RECEIPT_PAPER_WIDTHS,
  type PrintMode,
  type ReceiptPaperWidth,
  type StoreSettings,
} from '@/lib/store-settings-types';

export type PrintModeOverride = 'inherit' | PrintMode | 'native_desktop';
export type EffectivePrintMode = PrintMode | 'native_desktop';
export type EffectivePrintSettings = Omit<StoreSettings, 'print_mode'> & {
  print_mode: EffectivePrintMode;
};
export type PaperWidthOverride = 'inherit' | ReceiptPaperWidth;
export type CameraPlatform = 'ios' | 'android' | 'desktop';

export interface DevicePreferencesScope {
  tenantId?: string | null;
  outletId?: string | null;
}

export interface DevicePrintPreferences {
  print_mode_override: PrintModeOverride;
  paper_width_override: PaperWidthOverride;
  keep_screen_awake: boolean;
}

export const DEFAULT_DEVICE_PREFERENCES: DevicePrintPreferences = {
  print_mode_override: 'inherit',
  paper_width_override: 'inherit',
  keep_screen_awake: true,
};

export const DEVICE_PREFS_CHANGED_EVENT = 'fahinex:device-prefs-changed';
const DEFAULT_SCOPE_SEGMENT = 'default';

function sanitizeSegment(value: string | null | undefined): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  return trimmed || DEFAULT_SCOPE_SEGMENT;
}

/**
 * Builds a tenant- and outlet-scoped localStorage key for per-device hardware preferences
 * so a desktop PC (CUPS 80mm) and tablet (Bluetooth/Browser 58mm) in the same outlet
 * never overwrite each other's local printer settings.
 *
 * @param scope - Active tenant and outlet identifiers.
 * @returns Partitioned localStorage key string.
 * @example
 * buildDevicePrefsStorageKey({ tenantId: 't1', outletId: 'o1' });
 * // 'fahinex-device-prefs:t1:o1'
 */
export function buildDevicePrefsStorageKey(scope?: DevicePreferencesScope): string {
  const tenantSeg = sanitizeSegment(scope?.tenantId);
  const outletSeg = sanitizeSegment(scope?.outletId);
  return `fahinex-device-prefs:${tenantSeg}:${outletSeg}`;
}

/**
 * Validates and normalizes raw persisted per-device hardware preferences.
 *
 * @param raw - Unknown parsed JSON payload.
 * @returns Normalized `DevicePrintPreferences` with safe defaults.
 * @example
 * normalizeDevicePreferences({ print_mode_override: 'bluetooth', paper_width_override: 80 });
 */
export function normalizeDevicePreferences(raw: unknown): DevicePrintPreferences {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_DEVICE_PREFERENCES };
  }

  const input = raw as Record<string, unknown>;

  const rawPrintMode = input.print_mode_override;
  const printModeOverride: PrintModeOverride =
    rawPrintMode === 'inherit' || rawPrintMode === 'native_desktop'
      ? rawPrintMode
      : typeof rawPrintMode === 'string' && VALID_PRINT_MODES.includes(rawPrintMode as PrintMode)
        ? (rawPrintMode as PrintMode)
        : DEFAULT_DEVICE_PREFERENCES.print_mode_override;

  const rawPaperWidth = input.paper_width_override;
  const parsedPaperWidth = rawPaperWidth === 'inherit' ? 'inherit' : Number(rawPaperWidth);
  const paperWidthOverride: PaperWidthOverride =
    parsedPaperWidth === 'inherit'
      ? 'inherit'
      : VALID_RECEIPT_PAPER_WIDTHS.includes(parsedPaperWidth as ReceiptPaperWidth)
        ? (parsedPaperWidth as ReceiptPaperWidth)
        : DEFAULT_DEVICE_PREFERENCES.paper_width_override;

  const keepScreenAwake =
    typeof input.keep_screen_awake === 'boolean'
      ? input.keep_screen_awake
      : DEFAULT_DEVICE_PREFERENCES.keep_screen_awake;

  return {
    print_mode_override: printModeOverride,
    paper_width_override: paperWidthOverride,
    keep_screen_awake: keepScreenAwake,
  };
}

/**
 * Reads per-device hardware overrides from `localStorage`. Safe to call during SSR.
 *
 * @param scope - Active tenant and outlet identifiers.
 * @returns Normalized `DevicePrintPreferences`.
 * @example
 * const prefs = readDevicePreferences({ tenantId: user.tenantId, outletId: user.outletId });
 */
export function readDevicePreferences(scope?: DevicePreferencesScope): DevicePrintPreferences {
  if (typeof window === 'undefined') {
    return { ...DEFAULT_DEVICE_PREFERENCES };
  }
  try {
    const raw = window.localStorage.getItem(buildDevicePrefsStorageKey(scope));
    if (!raw) return { ...DEFAULT_DEVICE_PREFERENCES };
    return normalizeDevicePreferences(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_DEVICE_PREFERENCES };
  }
}

/**
 * Merges and persists per-device hardware overrides to `localStorage` and broadcasts
 * a same-tab update event so active POS screens refresh immediately.
 *
 * @param scope - Active tenant and outlet identifiers.
 * @param patch - Partial preference fields to update.
 * @returns The resulting normalized `DevicePrintPreferences`.
 * @example
 * writeDevicePreferences({ tenantId: 't1', outletId: 'o1' }, { paper_width_override: 80 });
 */
export function writeDevicePreferences(
  scope: DevicePreferencesScope | undefined,
  patch: Partial<DevicePrintPreferences>
): DevicePrintPreferences {
  const current = readDevicePreferences(scope);
  const next = normalizeDevicePreferences({ ...current, ...patch });

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(buildDevicePrefsStorageKey(scope), JSON.stringify(next));
      window.dispatchEvent(new CustomEvent(DEVICE_PREFS_CHANGED_EVENT, { detail: next }));
    } catch {
      // Ignore storage quota or private-mode write restrictions
    }
  }

  return next;
}

/**
 * Combines outlet-wide `StoreSettings` with local per-device printer overrides.
 *
 * @param storeSettings - Outlet default settings loaded from server.
 * @param devicePrefs - Local device hardware overrides.
 * @returns Effective `StoreSettings` to pass to receipt printing helpers.
 * @example
 * const effective = resolveEffectivePrintSettings(settings, devicePrefs);
 */
export function resolveEffectivePrintSettings(
  storeSettings: StoreSettings,
  devicePrefs: DevicePrintPreferences
): EffectivePrintSettings {
  return {
    ...storeSettings,
    print_mode:
      devicePrefs.print_mode_override !== 'inherit'
        ? devicePrefs.print_mode_override
        : storeSettings.print_mode,
    receipt_paper_width:
      devicePrefs.paper_width_override !== 'inherit'
        ? devicePrefs.paper_width_override
        : storeSettings.receipt_paper_width,
  };
}

/**
 * Checks whether the current browser runtime exposes the Web Bluetooth API.
 *
 * @returns `true` if `navigator.bluetooth` is available.
 * @example
 * const canUseBluetooth = supportsWebBluetooth();
 */
export function supportsWebBluetooth(): boolean {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & { bluetooth?: unknown };
  return Boolean(nav.bluetooth);
}

/**
 * Detects the broad device OS family to display accurate camera permission instructions.
 *
 * @param userAgent - Optional User-Agent string override for deterministic testing.
 * @returns `'ios'`, `'android'`, or `'desktop'`.
 * @example
 * detectCameraPlatform(); // 'ios' | 'android' | 'desktop'
 */
export function detectCameraPlatform(userAgent?: string): CameraPlatform {
  const ua =
    typeof userAgent === 'string'
      ? userAgent
      : typeof navigator !== 'undefined'
        ? navigator.userAgent || ''
        : '';

  if (/iPhone|iPad|iPod/i.test(ua)) {
    return 'ios';
  }
  if (
    typeof navigator !== 'undefined' &&
    !userAgent &&
    navigator.platform === 'MacIntel' &&
    typeof navigator.maxTouchPoints === 'number' &&
    navigator.maxTouchPoints > 1
  ) {
    return 'ios';
  }
  if (/Android/i.test(ua)) {
    return 'android';
  }
  return 'desktop';
}
