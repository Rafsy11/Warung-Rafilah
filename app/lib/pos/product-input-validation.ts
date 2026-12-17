const CONTROL_CHARS_RE = /[\x00-\x1F\x7F]/g;
const MIN_DOUBLED_BARCODE_LENGTH = 12;
const VALID_BARCODE_BODY_RE = /^[A-Za-z0-9._-]+$/;
const CURRENCY_PREFIX_RE = /^\s*rp\.?\s*/i;
const QUALITATIVE_CHAR_RE = /[^0-9.,\s]/;
const QUALITATIVE_INT_CHAR_RE = /[^0-9.,\s]/;

export const PRODUCT_CATEGORY_MAX_LENGTH = 50;

export const DEFAULT_PRODUCT_CATEGORIES = [
  'Umum',
  'Makanan',
  'Minuman',
  'Sembako',
  'Snack',
  'Bumbu Dapur',
  'Kebersihan',
  'Kebutuhan Rumah',
  'Kesehatan',
  'Rokok',
  'ATK',
  'Lainnya',
] as const;

export interface NumericSanitizeResult {
  digits: string;
  hadQualitativeChars: boolean;
  warning: string | null;
}

/**
 * Strips ASCII control characters and outer whitespace from barcode inputs.
 *
 * @param raw - Raw barcode string from keyboard or scanner.
 * @returns Cleaned barcode string.
 * @example
 * normalizeBarcodeInput('  899000100001\r\n'); // '899000100001'
 */
export function normalizeBarcodeInput(raw: string): string {
  if (!raw) return '';
  return raw.replace(CONTROL_CHARS_RE, '').trim();
}

/**
 * Detects an accidental doubled barcode scan where the exact same barcode string
 * was concatenated twice in a single input (e.g. `899000100001899000100001`).
 *
 * @param rawBarcode - Current barcode input value.
 * @returns The single deduplicated barcode if a doubled scan is detected, otherwise `null`.
 * @example
 * detectDoubledBarcodeScan('899000100001899000100001'); // '899000100001'
 */
export function detectDoubledBarcodeScan(rawBarcode: string): string | null {
  const cleaned = normalizeBarcodeInput(rawBarcode);
  if (cleaned.length < MIN_DOUBLED_BARCODE_LENGTH || cleaned.length % 2 !== 0) {
    return null;
  }
  const half = cleaned.length / 2;
  const firstHalf = cleaned.slice(0, half);
  const secondHalf = cleaned.slice(half);
  if (firstHalf !== secondHalf) return null;
  if (!VALID_BARCODE_BODY_RE.test(firstHalf)) return null;
  // Avoid false positives on trivial repeated single-digit placeholders like "000000000000".
  if (new Set(firstHalf).size < 2) return null;
  return firstHalf;
}

/**
 * Checks whether a barcode already exists in the given product list using
 * case-insensitive trimmed matching, optionally excluding the product being edited.
 *
 * @param rawBarcode - Candidate barcode string.
 * @param products - Product list to check against.
 * @param excludeProductId - Optional product ID to ignore during edit flows.
 * @returns Conflicting product record or `null` when unique.
 * @example
 * findDuplicateBarcodeProduct(' 899001 ', products, editingId);
 */
export function findDuplicateBarcodeProduct<
  T extends { id: string; barcode?: string | null; name: string },
>(
  rawBarcode: string,
  products: readonly T[],
  excludeProductId?: string | null
): T | null {
  const needle = normalizeBarcodeInput(rawBarcode).toLowerCase();
  if (!needle) return null;
  return (
    products.find(product => {
      if (excludeProductId && product.id === excludeProductId) return false;
      const existing = normalizeBarcodeInput(product.barcode ?? '').toLowerCase();
      return existing.length > 0 && existing === needle;
    }) ?? null
  );
}

/**
 * Extracts valid numeric digits while flagging qualitative text or invalid symbols
 * (e.g. `"lima ribu"`, `"5rb"`, `"abc"`) instead of silently discarding them.
 *
 * @param raw - Raw text entered or pasted by the user.
 * @param options - Optional formatting context (`kind`: `'currency'` or `'quantity'`).
 * @returns Extracted digit string, flag, and localized inline warning when qualitative text is present.
 * @example
 * sanitizeNumericFieldInput('5rb', { kind: 'currency' });
 * // { digits: '5', hadQualitativeChars: true, warning: 'Masukkan nominal dalam angka saja...' }
 */
export function sanitizeNumericFieldInput(
  raw: string,
  options?: { kind?: 'currency' | 'quantity' }
): NumericSanitizeResult {
  const kind = options?.kind ?? 'currency';
  const withoutCurrency = kind === 'currency' ? raw.replace(CURRENCY_PREFIX_RE, '') : raw;
  const checkRe = kind === 'currency' ? QUALITATIVE_CHAR_RE : QUALITATIVE_INT_CHAR_RE;
  const hadQualitativeChars = checkRe.test(withoutCurrency);
  const digits = raw.replace(/[^0-9]/g, '');

  if (!hadQualitativeChars) {
    return { digits, hadQualitativeChars: false, warning: null };
  }

  const warning =
    kind === 'currency'
      ? 'Masukkan nominal dalam angka saja (contoh: 5000). Huruf atau teks tidak diterima.'
      : 'Masukkan jumlah dalam angka saja (contoh: 10). Huruf atau teks tidak diterima.';

  return { digits, hadQualitativeChars: true, warning };
}

/**
 * Normalizes a stored category value for human-readable UI display.
 *
 * @param category - Stored category name (may be `'general'`, empty, or custom).
 * @returns Clean display label, mapping `'general'` and empty values to `'Umum'`.
 * @example
 * normalizeCategoryDisplay('general'); // 'Umum'
 */
export function normalizeCategoryDisplay(category?: string | null): string {
  const trimmed = (category ?? '').trim();
  if (!trimmed || trimmed.toLowerCase() === 'general') return 'Umum';
  return trimmed;
}

/**
 * Merges standard UMKM category presets with unique custom categories already present
 * in the store catalog, deduplicated case-insensitively.
 *
 * @param products - Products whose `category` field should be collected.
 * @param extraCategories - Optional additional categories to include.
 * @returns Ordered, deduplicated array of category labels.
 * @example
 * mergeCategoryOptions([{ category: 'Frozen Food' }, { category: 'general' }]);
 */
export function mergeCategoryOptions(
  products: readonly { category?: string | null }[],
  extraCategories: readonly string[] = []
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  const pushUnique = (raw?: string | null) => {
    const label = normalizeCategoryDisplay(raw);
    const key = label.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(label);
    }
  };

  for (const preset of DEFAULT_PRODUCT_CATEGORIES) {
    pushUnique(preset);
  }
  for (const extra of extraCategories) {
    if (extra && extra.trim()) pushUnique(extra);
  }
  const customFromStore: string[] = [];
  for (const product of products) {
    const label = normalizeCategoryDisplay(product.category);
    const key = label.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      customFromStore.push(label);
    }
  }
  customFromStore.sort((a, b) => a.localeCompare(b, 'id-ID'));

  return [...result, ...customFromStore];
}
