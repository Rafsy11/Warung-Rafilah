export type EffectiveConnectionType = 'slow-2g' | '2g' | '3g' | '4g' | 'unknown';
export type DisplayMode = 'browser' | 'standalone' | 'fullscreen' | 'minimal-ui' | 'picture-in-picture';
export type PointerType = 'fine' | 'coarse' | 'none';
export type ColorGamut = 'rec2020' | 'p3' | 'srgb';
export type DynamicRange = 'high' | 'standard';
export type ContrastPreference = 'more' | 'less' | 'custom' | 'no-preference';
export type ThemePreference = 'dark' | 'light' | 'system';
export type ResolvedTheme = 'dark' | 'light';

export const DEFAULT_LOCALE = 'id-ID';
export const DEFAULT_TIMEZONE = 'Asia/Jakarta';
export const CRITICAL_BATTERY_LEVEL = 0.15;
export const LOW_CPU_CORES_THRESHOLD = 2;
export const LOW_MEMORY_GB_THRESHOLD = 2;
export const MIN_KEYBOARD_INSET_PX = 100;

export interface DeviceEnvironmentInput {
  online: boolean;
  effectiveType: EffectiveConnectionType;
  saveData: boolean;
  batteryLevel: number | null;
  batteryCharging: boolean | null;
  hardwareConcurrency: number | null;
  deviceMemory: number | null;
  displayMode: DisplayMode;
  pointer: PointerType;
  anyCoarsePointer: boolean;
  hover: boolean;
  colorGamut: ColorGamut;
  dynamicRange: DynamicRange;
  dpr: number;
  reducedMotion: boolean;
  reducedData: boolean;
  contrastPreference: ContrastPreference;
  forcedColors: boolean;
  locale: string;
  direction: 'ltr' | 'rtl';
  timeZone: string;
}

export interface DeviceEnvironmentSnapshot extends DeviceEnvironmentInput {
  isConstrainedNetwork: boolean;
  batteryCritical: boolean;
  lowPowerMode: boolean;
}

export interface KeyboardInsetParams {
  innerHeight: number;
  visualViewportHeight?: number | null;
  visualViewportOffsetTop?: number | null;
  virtualKeyboardHeight?: number | null;
}

export interface ResolvedThemeState {
  preference: ThemePreference;
  resolved: ResolvedTheme;
  colorSchemeMeta: 'dark' | 'light' | 'light dark';
}

interface NetworkInformationLike {
  effectiveType?: string;
  saveData?: boolean;
  addEventListener?: (type: string, listener: EventListener) => void;
  removeEventListener?: (type: string, listener: EventListener) => void;
}

export interface BatteryManagerLike {
  level: number;
  charging: boolean;
  addEventListener?: (type: string, listener: EventListener) => void;
  removeEventListener?: (type: string, listener: EventListener) => void;
}

interface VirtualKeyboardLike {
  boundingRect?: DOMRectReadOnly;
  overlaysContent?: boolean;
  addEventListener?: (type: string, listener: EventListener) => void;
  removeEventListener?: (type: string, listener: EventListener) => void;
}

export type ExtendedNavigator = Navigator & {
  connection?: NetworkInformationLike;
  deviceMemory?: number;
  standalone?: boolean;
  getBattery?: () => Promise<BatteryManagerLike>;
  virtualKeyboard?: VirtualKeyboardLike;
};

const VALID_EFFECTIVE_TYPES: ReadonlySet<string> = new Set(['slow-2g', '2g', '3g', '4g']);

function sanitizeEffectiveType(value: string | undefined): EffectiveConnectionType {
  if (value && VALID_EFFECTIVE_TYPES.has(value)) {
    return value as EffectiveConnectionType;
  }
  return 'unknown';
}

/**
 * Classifies raw browser, network, hardware, display, and preference signals
 * into a deterministic, SSR-safe device environment snapshot.
 *
 * @param input Partial runtime signals gathered from browser APIs or mocks.
 * @returns Normalized snapshot including `isConstrainedNetwork`, `batteryCritical`, and `lowPowerMode`.
 * @example
 * const env = classifyDeviceEnvironment({ effectiveType: '2g', saveData: true });
 * // env.isConstrainedNetwork === true, env.lowPowerMode === true
 */
export function classifyDeviceEnvironment(
  input: Partial<DeviceEnvironmentInput> = {}
): DeviceEnvironmentSnapshot {
  const online = input.online ?? true;
  const effectiveType = sanitizeEffectiveType(input.effectiveType);
  const saveData = Boolean(input.saveData);
  const reducedData = Boolean(input.reducedData);
  const batteryLevel =
    typeof input.batteryLevel === 'number' && Number.isFinite(input.batteryLevel)
      ? Math.max(0, Math.min(1, input.batteryLevel))
      : null;
  const batteryCharging = typeof input.batteryCharging === 'boolean' ? input.batteryCharging : null;
  const hardwareConcurrency =
    typeof input.hardwareConcurrency === 'number' && input.hardwareConcurrency > 0
      ? Math.round(input.hardwareConcurrency)
      : null;
  const deviceMemory =
    typeof input.deviceMemory === 'number' && input.deviceMemory > 0 ? input.deviceMemory : null;

  const isConstrainedNetwork =
    saveData || reducedData || effectiveType === 'slow-2g' || effectiveType === '2g';

  const batteryCritical =
    batteryLevel !== null && batteryLevel <= CRITICAL_BATTERY_LEVEL && batteryCharging === false;

  const isLowTierHardware =
    (hardwareConcurrency !== null && hardwareConcurrency <= LOW_CPU_CORES_THRESHOLD) ||
    (deviceMemory !== null && deviceMemory <= LOW_MEMORY_GB_THRESHOLD);

  const lowPowerMode = batteryCritical || saveData || reducedData || isLowTierHardware;

  return {
    online,
    effectiveType,
    saveData,
    batteryLevel,
    batteryCharging,
    hardwareConcurrency,
    deviceMemory,
    displayMode: input.displayMode ?? 'browser',
    pointer: input.pointer ?? 'fine',
    anyCoarsePointer: Boolean(input.anyCoarsePointer),
    hover: input.hover ?? true,
    colorGamut: input.colorGamut ?? 'srgb',
    dynamicRange: input.dynamicRange ?? 'standard',
    dpr: typeof input.dpr === 'number' && input.dpr > 0 ? input.dpr : 1,
    reducedMotion: Boolean(input.reducedMotion),
    reducedData,
    contrastPreference: input.contrastPreference ?? 'no-preference',
    forcedColors: Boolean(input.forcedColors),
    locale: input.locale && input.locale.trim() ? input.locale.trim() : DEFAULT_LOCALE,
    direction: input.direction === 'rtl' ? 'rtl' : 'ltr',
    timeZone: input.timeZone && input.timeZone.trim() ? input.timeZone.trim() : DEFAULT_TIMEZONE,
    isConstrainedNetwork,
    batteryCritical,
    lowPowerMode,
  };
}

/**
 * Computes on-screen virtual keyboard occlusion height in CSS pixels while
 * filtering out minor mobile address-bar height deltas (< 100px).
 *
 * @param params Viewport and VirtualKeyboard geometry dimensions.
 * @returns Non-negative keyboard inset height in pixels.
 * @example
 * computeKeyboardInsetPx({ innerHeight: 844, visualViewportHeight: 540, visualViewportOffsetTop: 0 }); // 304
 */
export function computeKeyboardInsetPx(params: KeyboardInsetParams): number {
  const vkHeight = params.virtualKeyboardHeight;
  if (typeof vkHeight === 'number' && Number.isFinite(vkHeight) && vkHeight >= MIN_KEYBOARD_INSET_PX) {
    return Math.round(vkHeight);
  }

  const { innerHeight, visualViewportHeight, visualViewportOffsetTop = 0 } = params;
  if (
    !Number.isFinite(innerHeight) ||
    typeof visualViewportHeight !== 'number' ||
    !Number.isFinite(visualViewportHeight) ||
    innerHeight <= 0 ||
    visualViewportHeight <= 0
  ) {
    return 0;
  }

  const offset = typeof visualViewportOffsetTop === 'number' && Number.isFinite(visualViewportOffsetTop)
    ? Math.max(0, visualViewportOffsetTop)
    : 0;
  const delta = Math.round(innerHeight - visualViewportHeight - offset);
  return delta >= MIN_KEYBOARD_INSET_PX ? delta : 0;
}

/**
 * Resolves the active Fahinex theme following Opsi A: Obsidian Dark by default
 * when unset, explicit Light/Dark when pinned, or live OS `prefers-color-scheme`
 * when `'system'` is selected.
 *
 * @param saved Raw `localStorage.getItem('theme')` value.
 * @param systemPrefersDark Whether `(prefers-color-scheme: dark)` currently matches.
 * @returns Normalized preference, resolved theme, and `<meta name="color-scheme">` value.
 * @example
 * resolveThemePreference('system', false); // { preference: 'system', resolved: 'light', colorSchemeMeta: 'light dark' }
 */
export function resolveThemePreference(
  saved: string | null | undefined,
  systemPrefersDark: boolean
): ResolvedThemeState {
  if (saved === 'light') {
    return { preference: 'light', resolved: 'light', colorSchemeMeta: 'light' };
  }
  if (saved === 'system') {
    return {
      preference: 'system',
      resolved: systemPrefersDark ? 'dark' : 'light',
      colorSchemeMeta: 'light dark',
    };
  }
  return { preference: 'dark', resolved: 'dark', colorSchemeMeta: 'dark' };
}

function safeMatchMedia(query: string): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  try {
    return window.matchMedia(query).matches;
  } catch {
    return false;
  }
}

function detectDisplayMode(nav: ExtendedNavigator): DisplayMode {
  if (safeMatchMedia('(display-mode: fullscreen)')) return 'fullscreen';
  if (safeMatchMedia('(display-mode: standalone)') || Boolean(nav.standalone)) return 'standalone';
  if (safeMatchMedia('(display-mode: minimal-ui)')) return 'minimal-ui';
  if (safeMatchMedia('(display-mode: picture-in-picture)')) return 'picture-in-picture';
  return 'browser';
}

function detectPointer(): PointerType {
  if (safeMatchMedia('(pointer: coarse)')) return 'coarse';
  if (safeMatchMedia('(pointer: none)')) return 'none';
  return 'fine';
}

function detectColorGamut(): ColorGamut {
  if (safeMatchMedia('(color-gamut: rec2020)')) return 'rec2020';
  if (safeMatchMedia('(color-gamut: p3)')) return 'p3';
  return 'srgb';
}

function detectContrastPreference(): ContrastPreference {
  if (safeMatchMedia('(prefers-contrast: more)')) return 'more';
  if (safeMatchMedia('(prefers-contrast: less)')) return 'less';
  if (safeMatchMedia('(prefers-contrast: custom)')) return 'custom';
  return 'no-preference';
}

function detectTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || DEFAULT_TIMEZONE;
  } catch {
    return DEFAULT_TIMEZONE;
  }
}

/**
 * Safely inspects browser APIs (network, hardware, display, media queries, locale/timezone)
 * and returns a normalized environment snapshot. Safe to call during SSR.
 *
 * @param battery Optional battery override from `navigator.getBattery()`.
 * @returns Complete `DeviceEnvironmentSnapshot`.
 * @example
 * const snapshot = readBrowserEnvironment();
 */
export function readBrowserEnvironment(
  battery?: { level: number | null; charging: boolean | null }
): DeviceEnvironmentSnapshot {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return classifyDeviceEnvironment();
  }

  const nav = navigator as ExtendedNavigator;
  const conn = nav.connection;
  const dirAttr = typeof document !== 'undefined' ? document.documentElement.dir : '';

  return classifyDeviceEnvironment({
    online: typeof nav.onLine === 'boolean' ? nav.onLine : true,
    effectiveType: sanitizeEffectiveType(conn?.effectiveType),
    saveData: Boolean(conn?.saveData),
    batteryLevel: battery?.level ?? null,
    batteryCharging: battery?.charging ?? null,
    hardwareConcurrency: typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : null,
    deviceMemory: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null,
    displayMode: detectDisplayMode(nav),
    pointer: detectPointer(),
    anyCoarsePointer: safeMatchMedia('(any-pointer: coarse)'),
    hover: safeMatchMedia('(hover: hover)'),
    colorGamut: detectColorGamut(),
    dynamicRange: safeMatchMedia('(dynamic-range: high)') ? 'high' : 'standard',
    dpr: typeof window.devicePixelRatio === 'number' ? window.devicePixelRatio : 1,
    reducedMotion: safeMatchMedia('(prefers-reduced-motion: reduce)'),
    reducedData: safeMatchMedia('(prefers-reduced-data: reduce)'),
    contrastPreference: detectContrastPreference(),
    forcedColors: safeMatchMedia('(forced-colors: active)'),
    locale: nav.language || DEFAULT_LOCALE,
    direction: dirAttr === 'rtl' ? 'rtl' : 'ltr',
    timeZone: detectTimeZone(),
  });
}
