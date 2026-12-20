import { NextResponse } from 'next/server';
import { jakartaDate } from '@/lib/date';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Creates a standardized API error response following `{ error: { code, message, details? } }`.
 *
 * @param code - Machine-readable snake_case error code.
 * @param message - Human-readable localized error message.
 * @param status - HTTP status code.
 * @param details - Optional structured validation or diagnostic metadata.
 * @returns NextResponse with JSON error envelope.
 * @example
 * return apiError('invalid_uuid', 'Format ID produk tidak valid.', 400);
 */
export function apiError(
  code: string,
  message: string,
  status: number,
  details?: Record<string, unknown>
) {
  return NextResponse.json(
    {
      error: details ? { code, message, details } : { code, message },
    },
    { status }
  );
}

/**
 * Validates and normalizes a UUID path or query parameter.
 *
 * @param value - Raw string input.
 * @returns Lowercased UUID string or `null` if invalid.
 * @example
 * const id = parseUuidParam(params.id);
 */
export function parseUuidParam(value: string | null | undefined): string | null {
  if (!value || typeof value !== 'string') return null;
  const trimmed = value.trim();
  return UUID_REGEX.test(trimmed) ? trimmed.toLowerCase() : null;
}

/**
 * Validates a `YYYY-MM-DD` calendar date string and ensures it represents a real date.
 *
 * @param value - Raw date string.
 * @returns Validated `YYYY-MM-DD` string or `null` if invalid.
 * @example
 * const date = parseIsoDateParam(searchParams.get('date'));
 */
export function parseIsoDateParam(value: string | null | undefined): string | null {
  if (!value || typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!ISO_DATE_REGEX.test(trimmed)) return null;
  const [year, month, day] = trimmed.split('-').map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return trimmed;
}

/**
 * Parses and clamps an integer query parameter, distinguishing missing from malformed inputs.
 *
 * @param raw - Raw query parameter value.
 * @param options - Bounds and default fallback.
 * @returns Validated integer or `{ error }` when malformed.
 * @example
 * const parsed = parseIntQueryParam(sp.get('limit'), { min: 1, max: 500, fallback: 100 });
 */
export function parseIntQueryParam(
  raw: string | null,
  options: { min: number; max: number; fallback: number }
): { value: number } | { error: string } {
  if (raw === null || raw.trim() === '') {
    return { value: options.fallback };
  }
  if (!/^-?\d+$/.test(raw.trim())) {
    return { error: `Parameter harus berupa bilangan bulat antara ${options.min} dan ${options.max}.` };
  }
  const n = Number.parseInt(raw.trim(), 10);
  if (!Number.isSafeInteger(n) || n < options.min || n > options.max) {
    return { error: `Parameter harus berada di antara ${options.min} dan ${options.max}.` };
  }
  return { value: n };
}

/**
 * Escapes `%`, `_`, and `\` so user input is matched literally in SQL `ILIKE` expressions.
 *
 * @param input - Raw search keyword.
 * @returns Escaped string safe for `ILIKE $1 ESCAPE '\'`.
 * @example
 * const pattern = `%${escapeLikePattern(q)}%`;
 */
export function escapeLikePattern(input: string): string {
  return input
    .replace(/\\/g, '\\\\')
    .replace(/%/g, '\\%')
    .replace(/_/g, '\\_');
}

/**
 * Strips ASCII control characters (`0x00`-`0x1F`, `0x7F`) to prevent ESC/POS command injection
 * when writing text fields to thermal receipt printers.
 *
 * @param text - Untrusted text field (item name, cashier name, receipt footer).
 * @param maxLength - Maximum output length (default 120).
 * @returns Safe printable string with control characters removed.
 * @example
 * const safeName = sanitizeEscPosText(item.name);
 */
export function sanitizeEscPosText(text: string | null | undefined, maxLength = 120): string {
  if (!text || typeof text !== 'string') return '';
  // Replace newlines/tabs with single space and strip all remaining C0/DEL control bytes (including 0x1B ESC, 0x1D GS).
  return text
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\x00-\x1F\x7F]/g, '')
    .trim()
    .slice(0, maxLength);
}

/**
 * Converts a `YYYY-MM-DD` WIB (UTC+07:00) calendar range into SARGable ISO timestamptz bounds
 * `[startIso, endExclusiveIso)` so PostgreSQL B-tree indexes on `created_at` remain usable.
 *
 * @param startDate - Inclusive start date (`YYYY-MM-DD`).
 * @param endDate - Inclusive end date (`YYYY-MM-DD`), defaults to `startDate`.
 * @returns Tuple `[startTimestamptz, endExclusiveTimestamptz]`.
 * @example
 * const [startIso, endIso] = wibDateRangeBounds('2026-05-01', '2026-05-31');
 */
export function wibDateRangeBounds(startDate: string, endDate: string = startDate): [string, string] {
  const [ey, em, ed] = endDate.split('-').map(Number);
  const nextDayUtc = new Date(Date.UTC(ey, em - 1, ed + 1));
  const nextDateStr = [
    nextDayUtc.getUTCFullYear(),
    String(nextDayUtc.getUTCMonth() + 1).padStart(2, '0'),
    String(nextDayUtc.getUTCDate()).padStart(2, '0'),
  ].join('-');
  return [`${startDate}T00:00:00+07:00`, `${nextDateStr}T00:00:00+07:00`];
}

/**
 * Rejects ISO calendar dates (`YYYY-MM-DD`) that fall after the current WIB business date.
 *
 * @param isoDate - Validated `YYYY-MM-DD` string.
 * @param fieldLabel - Localized descriptor for error reporting (e.g. `'mulai'`, `'akhir'`).
 * @returns HTTP 400 `NextResponse` if the date is in the future, otherwise `null`.
 * @example
 * const futureErr = rejectFutureIsoDate(endDate, 'akhir');
 * if (futureErr) return futureErr;
 */
export function rejectFutureIsoDate(isoDate: string, fieldLabel = 'laporan'): NextResponse | null {
  const today = jakartaDate();
  if (isoDate > today) {
    return apiError(
      'future_date_not_allowed',
      `Tanggal ${fieldLabel} (${isoDate}) tidak boleh melebihi hari ini (${today}).`,
      400,
      { maxDate: today, receivedDate: isoDate }
    );
  }
  return null;
}

const PG_SCHEMA_MISMATCH_CODES = new Set(['42P01', '42703']);

/**
 * Maps PostgreSQL undefined-table (`42P01`) and undefined-column (`42703`) errors to an actionable
 * HTTP 503 `schema_not_ready` response instead of an opaque 500 error.
 *
 * @param err - Caught error from a database query.
 * @param migrationHint - Optional migration reference label (default `'032'`).
 * @returns HTTP 503 `NextResponse` when schema is behind code, otherwise `null`.
 * @example
 * const schemaErr = schemaNotReadyResponse(err);
 * if (schemaErr) return schemaErr;
 */
export function schemaNotReadyResponse(
  err: unknown,
  migrationHint = '032'
): NextResponse | null {
  const code =
    err && typeof err === 'object' && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';
  if (!PG_SCHEMA_MISMATCH_CODES.has(code)) return null;
  return apiError(
    'schema_not_ready',
    `Database belum dimigrasi (${migrationHint}). Jalankan npm run migrate.`,
    503
  );
}
