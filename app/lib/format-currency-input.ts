/**
 * Shared Rupiah currency input formatting, parsing, and fixed-step utilities.
 * Keeps formatted Indonesian thousand-dot inputs (`500.000`) free of native
 * `<input type="number">` ±1 spinners.
 */

export const CREDIT_LIMIT_DEFAULT_IDR = 500_000;
export const CREDIT_LIMIT_STEP_IDR = 50_000;
export const CREDIT_LIMIT_LARGE_STEP_IDR = 100_000;

export const CREDIT_LIMIT_PRESETS_IDR = [
  { label: 'Rp 250 rb', value: 250_000 },
  { label: 'Rp 500 rb', value: 500_000 },
  { label: 'Rp 1 jt', value: 1_000_000 },
  { label: 'Rp 2 jt', value: 2_000_000 },
] as const;

/**
 * Strips all non-digit characters from a raw text input string.
 *
 * @param raw Raw user input (e.g. `"500.000"` or `"Rp 1.250.000"`)
 * @returns Digits-only string (e.g. `"500000"`), or `""` when empty
 * @example stripNonDigits("Rp 500.000") // "500000"
 */
export function stripNonDigits(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits === '') return '';
  return digits.replace(/^0+(?=\d)/, '');
}

/**
 * Parses a raw currency string into a non-negative integer Rupiah amount.
 *
 * @param raw Formatted or plain numeric string
 * @returns Non-negative integer value (`0` if empty/invalid)
 * @example parseCurrencyDigits("1.500.000") // 1500000
 */
export function parseCurrencyDigits(raw: string): number {
  const digits = stripNonDigits(raw);
  if (!digits) return 0;
  const parsed = Number.parseInt(digits, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

/**
 * Formats a Rupiah digit string or number with Indonesian thousand separators (`.`).
 * Preserves an empty string so placeholders remain visible when cleared.
 *
 * @param value Numeric value or raw digit string
 * @returns Formatted string (e.g. `"500.000"`), or `""` when empty
 * @example formatCurrencyInput("500000") // "500.000"
 */
export function formatCurrencyInput(value: number | string): string {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) return '0';
    return Math.round(value).toLocaleString('id-ID');
  }
  const digits = stripNonDigits(value);
  if (digits === '') return '';
  return Number.parseInt(digits, 10).toLocaleString('id-ID');
}

/**
 * Steps a Rupiah value up or down to the next clean multiple of `step`
 * (never incrementing by 1 Rupiah), clamped at `minValue` (`0` by default).
 *
 * @param current Current numeric amount in IDR
 * @param direction `1` to increase, `-1` to decrease
 * @param step Step increment in IDR (defaults to `CREDIT_LIMIT_STEP_IDR`)
 * @param minValue Lower clamp bound (defaults to `0`)
 * @returns Next stepped integer amount
 * @example stepCurrencyAmount(500_000, 1) // 550000
 */
export function stepCurrencyAmount(
  current: number,
  direction: 1 | -1,
  step: number = CREDIT_LIMIT_STEP_IDR,
  minValue: number = 0
): number {
  const safeStep = step > 0 ? step : CREDIT_LIMIT_STEP_IDR;
  const safeCurrent = Number.isFinite(current) && current > minValue ? current : minValue;
  if (direction > 0) {
    return Math.floor(safeCurrent / safeStep) * safeStep + safeStep;
  }
  return Math.max(minValue, Math.ceil(safeCurrent / safeStep) * safeStep - safeStep);
}
