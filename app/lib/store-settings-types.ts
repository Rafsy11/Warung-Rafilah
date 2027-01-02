export type PrintMode = 'browser' | 'cups' | 'bluetooth';
export type ReceiptPaperWidth = 58 | 80;
export type PosLayoutMode = 'retail' | 'catalog';

export type IdleLockMinutes = 0 | 15 | 20 | 30;

export interface StoreSettings {
  tenant_name: string;
  store_name: string;
  store_subtitle: string;
  store_address: string;
  store_phone: string;
  qris_nmid: string;
  qris_image_data: string;
  receipt_footer: string;
  print_mode: PrintMode;
  receipt_paper_width: ReceiptPaperWidth;
  pos_layout_mode: PosLayoutMode;
  auto_print_receipt: boolean;
  split_payment_enabled: boolean;
  transfer_payment_enabled: boolean;
  session_duration_hours: number;
  remember_me_enabled: boolean;
  onboarding_dismissed: boolean;
  tax_enabled: boolean;
  tax_label: string;
  tax_rate_pct: number;
  tax_inclusive: boolean;
  store_npwp: string;
  shift_closing_time: string | null;
  shift_early_close_threshold_minutes: number;
  shift_min_duration_minutes: number;
  idle_lock_minutes: IdleLockMinutes;
  updated_at?: string;
}

export interface PublicStoreBranding {
  store_name: string;
  store_subtitle: string;
  session_duration_hours?: number;
  remember_me_enabled?: boolean;
}

export const VALID_PRINT_MODES: readonly PrintMode[] = ['browser', 'cups', 'bluetooth'] as const;
export const VALID_RECEIPT_PAPER_WIDTHS: readonly ReceiptPaperWidth[] = [58, 80] as const;
export const VALID_POS_LAYOUT_MODES: readonly PosLayoutMode[] = ['retail', 'catalog'] as const;
export const MIN_STORE_SESSION_HOURS = 1;
export const MAX_STORE_SESSION_HOURS = 72;
export const DEFAULT_STORE_SESSION_HOURS = 24;
export const SESSION_DURATION_PRESET_HOURS: readonly number[] = [4, 8, 12, 16, 24] as const;
export const MAX_QRIS_IMAGE_DATA_LENGTH = 350_000;
const SAFE_IMAGE_DATA_URL_REGEX = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

import { hasMatchingImageMagicBytes, type AllowedImageSubtype } from '@/lib/pos/validate-proof-image';
import {
  DEFAULT_TAX_LABEL,
  DEFAULT_TAX_RATE_PCT,
  MAX_STORE_NPWP_LENGTH,
  MAX_TAX_LABEL_LENGTH,
  MAX_TAX_RATE_PCT,
  MIN_TAX_RATE_PCT,
  normalizeTaxRatePct,
} from '@/lib/pos/tax';

export const VALID_IDLE_LOCK_MINUTES: readonly IdleLockMinutes[] = [0, 15, 20, 30] as const;
export const DEFAULT_SHIFT_EARLY_CLOSE_MINUTES = 30;
export const MAX_SHIFT_EARLY_CLOSE_MINUTES = 240;
export const MAX_SHIFT_MIN_DURATION_MINUTES = 1440;
const SHIFT_CLOSING_TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

export const DEFAULT_STORE_SETTINGS: StoreSettings = {
  tenant_name: 'Toko Saya',
  store_name: 'Toko Saya',
  store_subtitle: 'Sistem Kasir & Operasional',
  store_address: '',
  store_phone: '',
  qris_nmid: '',
  qris_image_data: '',
  receipt_footer: 'Terima kasih telah berbelanja!',
  print_mode: 'browser',
  receipt_paper_width: 58,
  pos_layout_mode: 'retail',
  auto_print_receipt: false,
  split_payment_enabled: true,
  transfer_payment_enabled: false,
  session_duration_hours: DEFAULT_STORE_SESSION_HOURS,
  remember_me_enabled: true,
  onboarding_dismissed: false,
  tax_enabled: false,
  tax_label: DEFAULT_TAX_LABEL,
  tax_rate_pct: DEFAULT_TAX_RATE_PCT,
  tax_inclusive: true,
  store_npwp: '',
  shift_closing_time: null,
  shift_early_close_threshold_minutes: DEFAULT_SHIFT_EARLY_CLOSE_MINUTES,
  shift_min_duration_minutes: 0,
  idle_lock_minutes: 0,
};

export const STORE_SETTINGS_LIMITS = {
  tenant_name: 120,
  store_name: 120,
  store_subtitle: 160,
  store_address: 300,
  store_phone: 40,
  qris_nmid: 64,
  receipt_footer: 200,
  tax_label: MAX_TAX_LABEL_LENGTH,
  store_npwp: MAX_STORE_NPWP_LENGTH,
} as const;

export type StoreSettingsPatch = Partial<Omit<StoreSettings, 'updated_at'>>;

export interface StoreSettingsValidationResult {
  valid: boolean;
  patch: StoreSettingsPatch;
  error?: string;
}

function cleanText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, maxLen);
}

/**
 * Validates and sanitizes an incoming store-settings PATCH payload.
 *
 * @param raw - Unknown JSON body from client request.
 * @returns Validation outcome containing normalized fields or an error message.
 * @example
 * sanitizeStoreSettingsPatch({ store_name: 'Toko Makmur', split_payment_enabled: true, receipt_paper_width: 80 });
 */
export function sanitizeStoreSettingsPatch(raw: unknown): StoreSettingsValidationResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, patch: {}, error: 'Payload pengaturan toko tidak valid.' };
  }

  const input = raw as Record<string, unknown>;
  const patch: StoreSettingsPatch = {};

  if ('tenant_name' in input) {
    const cleaned = cleanText(input.tenant_name, STORE_SETTINGS_LIMITS.tenant_name);
    if (cleaned.length < 2) {
      return { valid: false, patch: {}, error: 'Nama usaha / toko minimal 2 karakter.' };
    }
    patch.tenant_name = cleaned;
  }

  if ('store_name' in input) {
    const cleaned = cleanText(input.store_name, STORE_SETTINGS_LIMITS.store_name);
    if (cleaned.length < 2) {
      return { valid: false, patch: {}, error: 'Nama toko / cabang minimal 2 karakter.' };
    }
    patch.store_name = cleaned;
  }

  if ('store_subtitle' in input) {
    patch.store_subtitle = cleanText(input.store_subtitle, STORE_SETTINGS_LIMITS.store_subtitle) || DEFAULT_STORE_SETTINGS.store_subtitle;
  }

  if ('store_address' in input) {
    patch.store_address = cleanText(input.store_address, STORE_SETTINGS_LIMITS.store_address);
  }

  if ('store_phone' in input) {
    patch.store_phone = cleanText(input.store_phone, STORE_SETTINGS_LIMITS.store_phone);
  }

  if ('qris_nmid' in input) {
    patch.qris_nmid = cleanText(input.qris_nmid, STORE_SETTINGS_LIMITS.qris_nmid);
  }

  if ('qris_image_data' in input) {
    if (typeof input.qris_image_data !== 'string') {
      return { valid: false, patch: {}, error: 'Format gambar QRIS tidak valid.' };
    }
    const trimmed = input.qris_image_data.trim();
    if (trimmed !== '') {
      if (trimmed.length > MAX_QRIS_IMAGE_DATA_LENGTH) {
        return { valid: false, patch: {}, error: 'Ukuran gambar QRIS terlalu besar (maksimal ~250 KB).' };
      }
      const imgMatch = SAFE_IMAGE_DATA_URL_REGEX.exec(trimmed);
      if (!imgMatch) {
        return { valid: false, patch: {}, error: 'Gambar QRIS harus berformat PNG, JPG, atau WebP.' };
      }
      const commaIdx = trimmed.indexOf(',');
      const subtype = (trimmed.slice('data:image/'.length, trimmed.indexOf(';')) as AllowedImageSubtype);
      if (!hasMatchingImageMagicBytes(trimmed.slice(commaIdx + 1), subtype)) {
        return { valid: false, patch: {}, error: 'Isi file gambar QRIS tidak cocok dengan format PNG, JPG, atau WebP.' };
      }
    }
    patch.qris_image_data = trimmed;
  }

  if ('receipt_footer' in input) {
    patch.receipt_footer = cleanText(input.receipt_footer, STORE_SETTINGS_LIMITS.receipt_footer) || DEFAULT_STORE_SETTINGS.receipt_footer;
  }

  if ('print_mode' in input) {
    if (typeof input.print_mode !== 'string' || !VALID_PRINT_MODES.includes(input.print_mode as PrintMode)) {
      return { valid: false, patch: {}, error: 'Mode printer harus browser, cups, atau bluetooth.' };
    }
    patch.print_mode = input.print_mode as PrintMode;
  }

  if ('receipt_paper_width' in input) {
    const parsedWidth = Number(input.receipt_paper_width);
    if (!Number.isInteger(parsedWidth) || !VALID_RECEIPT_PAPER_WIDTHS.includes(parsedWidth as ReceiptPaperWidth)) {
      return { valid: false, patch: {}, error: 'Lebar kertas struk harus 58 atau 80 mm.' };
    }
    patch.receipt_paper_width = parsedWidth as ReceiptPaperWidth;
  }

  if ('pos_layout_mode' in input) {
    if (
      typeof input.pos_layout_mode !== 'string' ||
      !VALID_POS_LAYOUT_MODES.includes(input.pos_layout_mode as PosLayoutMode)
    ) {
      return { valid: false, patch: {}, error: 'Mode tampilan kasir harus retail atau catalog.' };
    }
    patch.pos_layout_mode = input.pos_layout_mode as PosLayoutMode;
  }

  if ('auto_print_receipt' in input) {
    if (typeof input.auto_print_receipt !== 'boolean') {
      return { valid: false, patch: {}, error: 'Format auto_print_receipt harus boolean.' };
    }
    patch.auto_print_receipt = input.auto_print_receipt;
  }

  if ('split_payment_enabled' in input) {
    if (typeof input.split_payment_enabled !== 'boolean') {
      return { valid: false, patch: {}, error: 'Format split_payment_enabled harus boolean.' };
    }
    patch.split_payment_enabled = input.split_payment_enabled;
  }

  if ('transfer_payment_enabled' in input) {
    if (typeof input.transfer_payment_enabled !== 'boolean') {
      return { valid: false, patch: {}, error: 'Format transfer_payment_enabled harus boolean.' };
    }
    patch.transfer_payment_enabled = input.transfer_payment_enabled;
  }

  if ('session_duration_hours' in input) {
    const parsedHours = Number(input.session_duration_hours);
    if (
      !Number.isInteger(parsedHours) ||
      parsedHours < MIN_STORE_SESSION_HOURS ||
      parsedHours > MAX_STORE_SESSION_HOURS
    ) {
      return {
        valid: false,
        patch: {},
        error: `Durasi sesi login harus bilangan bulat antara ${MIN_STORE_SESSION_HOURS} hingga ${MAX_STORE_SESSION_HOURS} jam.`,
      };
    }
    patch.session_duration_hours = parsedHours;
  }

  if ('remember_me_enabled' in input) {
    if (typeof input.remember_me_enabled !== 'boolean') {
      return { valid: false, patch: {}, error: 'Format remember_me_enabled harus boolean.' };
    }
    patch.remember_me_enabled = input.remember_me_enabled;
  }

  if ('onboarding_dismissed' in input) {
    if (typeof input.onboarding_dismissed !== 'boolean') {
      return { valid: false, patch: {}, error: 'Format onboarding_dismissed harus boolean.' };
    }
    patch.onboarding_dismissed = input.onboarding_dismissed;
  }

  if ('tax_enabled' in input) {
    if (typeof input.tax_enabled !== 'boolean') {
      return { valid: false, patch: {}, error: 'Format tax_enabled harus boolean.' };
    }
    patch.tax_enabled = input.tax_enabled;
  }

  if ('tax_label' in input) {
    const cleaned = cleanText(input.tax_label, STORE_SETTINGS_LIMITS.tax_label);
    patch.tax_label = cleaned || DEFAULT_TAX_LABEL;
  }

  if ('tax_rate_pct' in input) {
    const parsedRate = Number(input.tax_rate_pct);
    if (!Number.isFinite(parsedRate) || parsedRate < MIN_TAX_RATE_PCT || parsedRate > MAX_TAX_RATE_PCT) {
      return {
        valid: false,
        patch: {},
        error: `Tarif pajak harus antara ${MIN_TAX_RATE_PCT}% hingga ${MAX_TAX_RATE_PCT}%.`,
      };
    }
    patch.tax_rate_pct = normalizeTaxRatePct(parsedRate);
  }

  if ('tax_inclusive' in input) {
    if (typeof input.tax_inclusive !== 'boolean') {
      return { valid: false, patch: {}, error: 'Format tax_inclusive harus boolean.' };
    }
    patch.tax_inclusive = input.tax_inclusive;
  }

  if ('store_npwp' in input) {
    patch.store_npwp = cleanText(input.store_npwp, STORE_SETTINGS_LIMITS.store_npwp);
  }

  if ('shift_closing_time' in input) {
    if (input.shift_closing_time === null || input.shift_closing_time === '') {
      patch.shift_closing_time = null;
    } else if (typeof input.shift_closing_time === 'string') {
      const trimmed = input.shift_closing_time.trim();
      if (!trimmed) {
        patch.shift_closing_time = null;
      } else if (!SHIFT_CLOSING_TIME_REGEX.test(trimmed)) {
        return {
          valid: false,
          patch: {},
          error: 'Format jam tutup jadwal harus HH:MM (contoh: 21:00).',
        };
      } else {
        patch.shift_closing_time = trimmed;
      }
    } else {
      return { valid: false, patch: {}, error: 'Format jam tutup jadwal tidak valid.' };
    }
  }

  if ('shift_early_close_threshold_minutes' in input) {
    const parsed = Number(input.shift_early_close_threshold_minutes);
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > MAX_SHIFT_EARLY_CLOSE_MINUTES) {
      return {
        valid: false,
        patch: {},
        error: `Toleransi tutup shift lebih awal harus bilangan bulat 0–${MAX_SHIFT_EARLY_CLOSE_MINUTES} menit.`,
      };
    }
    patch.shift_early_close_threshold_minutes = parsed;
  }

  if ('shift_min_duration_minutes' in input) {
    const parsed = Number(input.shift_min_duration_minutes);
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > MAX_SHIFT_MIN_DURATION_MINUTES) {
      return {
        valid: false,
        patch: {},
        error: `Durasi minimal shift harus bilangan bulat 0–${MAX_SHIFT_MIN_DURATION_MINUTES} menit.`,
      };
    }
    patch.shift_min_duration_minutes = parsed;
  }

  if ('idle_lock_minutes' in input) {
    const parsed = Number(input.idle_lock_minutes);
    if (!Number.isInteger(parsed) || !VALID_IDLE_LOCK_MINUTES.includes(parsed as IdleLockMinutes)) {
      return {
        valid: false,
        patch: {},
        error: 'Durasi auto-lock layar kasir harus 0 (nonaktif), 15, 20, atau 30 menit.',
      };
    }
    patch.idle_lock_minutes = parsed as IdleLockMinutes;
  }

  if (Object.keys(patch).length === 0) {
    return { valid: false, patch: {}, error: 'Tidak ada perubahan yang dikirim.' };
  }

  return { valid: true, patch };
}

/**
 * Normalizes a database row or partial API object into a complete StoreSettings object.
 *
 * @param row - Partial database or API record.
 * @returns Full StoreSettings with defaults applied for missing fields.
 * @example
 * normalizeStoreSettings({ store_name: 'Kopi Senja', receipt_paper_width: 80 });
 */
export function normalizeStoreSettings(row: Partial<StoreSettings> | null | undefined): StoreSettings {
  if (!row) return { ...DEFAULT_STORE_SETTINGS };
  const rawPrintMode = row.print_mode;
  const printMode: PrintMode =
    typeof rawPrintMode === 'string' && VALID_PRINT_MODES.includes(rawPrintMode as PrintMode)
      ? (rawPrintMode as PrintMode)
      : DEFAULT_STORE_SETTINGS.print_mode;

  const rawWidth = Number(row.receipt_paper_width);
  const paperWidth: ReceiptPaperWidth = VALID_RECEIPT_PAPER_WIDTHS.includes(rawWidth as ReceiptPaperWidth)
    ? (rawWidth as ReceiptPaperWidth)
    : DEFAULT_STORE_SETTINGS.receipt_paper_width;

  const rawLayout = row.pos_layout_mode;
  const posLayoutMode: PosLayoutMode =
    typeof rawLayout === 'string' && VALID_POS_LAYOUT_MODES.includes(rawLayout as PosLayoutMode)
      ? (rawLayout as PosLayoutMode)
      : DEFAULT_STORE_SETTINGS.pos_layout_mode;

  const rawSessionHours = Number(row.session_duration_hours);
  const sessionDurationHours =
    Number.isInteger(rawSessionHours) &&
    rawSessionHours >= MIN_STORE_SESSION_HOURS &&
    rawSessionHours <= MAX_STORE_SESSION_HOURS
      ? rawSessionHours
      : DEFAULT_STORE_SESSION_HOURS;

  const rawEarlyClose = Number(row.shift_early_close_threshold_minutes);
  const earlyCloseThreshold =
    Number.isInteger(rawEarlyClose) && rawEarlyClose >= 0 && rawEarlyClose <= MAX_SHIFT_EARLY_CLOSE_MINUTES
      ? rawEarlyClose
      : DEFAULT_SHIFT_EARLY_CLOSE_MINUTES;

  const rawMinDuration = Number(row.shift_min_duration_minutes);
  const shiftMinDuration =
    Number.isInteger(rawMinDuration) && rawMinDuration >= 0 && rawMinDuration <= MAX_SHIFT_MIN_DURATION_MINUTES
      ? rawMinDuration
      : 0;

  const rawIdleLock = Number(row.idle_lock_minutes);
  const idleLockMinutes: IdleLockMinutes =
    Number.isInteger(rawIdleLock) && VALID_IDLE_LOCK_MINUTES.includes(rawIdleLock as IdleLockMinutes)
      ? (rawIdleLock as IdleLockMinutes)
      : 0;

  const rawClosingTime = typeof row.shift_closing_time === 'string' ? row.shift_closing_time.trim() : '';
  const shiftClosingTime = SHIFT_CLOSING_TIME_REGEX.test(rawClosingTime) ? rawClosingTime : null;

  const normalizedStoreName =
    typeof row.store_name === 'string' && row.store_name.trim()
      ? row.store_name.trim()
      : DEFAULT_STORE_SETTINGS.store_name;

  return {
    tenant_name:
      typeof row.tenant_name === 'string' && row.tenant_name.trim()
        ? row.tenant_name.trim()
        : normalizedStoreName,
    store_name: normalizedStoreName,
    store_subtitle: typeof row.store_subtitle === 'string' && row.store_subtitle.trim() ? row.store_subtitle.trim() : DEFAULT_STORE_SETTINGS.store_subtitle,
    store_address: typeof row.store_address === 'string' ? row.store_address.trim() : '',
    store_phone: typeof row.store_phone === 'string' ? row.store_phone.trim() : '',
    qris_nmid: typeof row.qris_nmid === 'string' ? row.qris_nmid.trim() : '',
    qris_image_data: typeof row.qris_image_data === 'string' ? row.qris_image_data.trim() : '',
    receipt_footer: typeof row.receipt_footer === 'string' && row.receipt_footer.trim() ? row.receipt_footer.trim() : DEFAULT_STORE_SETTINGS.receipt_footer,
    print_mode: printMode,
    receipt_paper_width: paperWidth,
    pos_layout_mode: posLayoutMode,
    auto_print_receipt: Boolean(row.auto_print_receipt),
    split_payment_enabled: Boolean(row.split_payment_enabled),
    transfer_payment_enabled: Boolean(row.transfer_payment_enabled),
    session_duration_hours: sessionDurationHours,
    remember_me_enabled: row.remember_me_enabled !== false,
    onboarding_dismissed: Boolean(row.onboarding_dismissed),
    tax_enabled: Boolean(row.tax_enabled),
    tax_label:
      typeof row.tax_label === 'string' && row.tax_label.trim()
        ? row.tax_label.trim().slice(0, STORE_SETTINGS_LIMITS.tax_label)
        : DEFAULT_TAX_LABEL,
    tax_rate_pct:
      row.tax_rate_pct !== undefined && row.tax_rate_pct !== null && Number.isFinite(Number(row.tax_rate_pct))
        ? normalizeTaxRatePct(row.tax_rate_pct)
        : DEFAULT_TAX_RATE_PCT,
    tax_inclusive: row.tax_inclusive !== false,
    store_npwp: typeof row.store_npwp === 'string' ? row.store_npwp.trim().slice(0, STORE_SETTINGS_LIMITS.store_npwp) : '',
    shift_closing_time: shiftClosingTime,
    shift_early_close_threshold_minutes: earlyCloseThreshold,
    shift_min_duration_minutes: shiftMinDuration,
    idle_lock_minutes: idleLockMinutes,
    updated_at: typeof row.updated_at === 'string' ? row.updated_at : undefined,
  };
}

/**
 * Produces a filesystem-safe filename slug from a store name.
 *
 * @param storeName - Store display name.
 * @returns Safe ASCII slug suitable for CSV/export filenames.
 * @example
 * slugifyStoreName('Toko Berkah Jaya!') // 'Toko_Berkah_Jaya'
 */
export function slugifyStoreName(storeName: string): string {
  const cleaned = storeName
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return cleaned || 'Fahinex_POS';
}
