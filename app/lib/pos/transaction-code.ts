import { randomBytes } from 'node:crypto';
import { jakartaDate } from '@/lib/date';

const TRANSACTION_CODE_PREFIX = 'FX';
const TRANSACTION_RANDOM_BYTES = 3; // 6 uppercase hex characters (16.7M combinations/day/outlet)

/**
 * Generates a compact, single-line thermal-safe transaction code (`FX-YYMMDD-XXXXXX`, 16 chars)
 * anchored to Asia/Jakarta (WIB) date so 58mm (32-col) and 80mm (48-col) receipts never wrap.
 *
 * @param now - Optional timestamp for deterministic testing.
 * @returns Compact 16-character transaction code.
 * @example
 * generateTransactionCode(new Date('2026-12-17T10:00:00+07:00')); // 'FX-261217-A9F2C1'
 */
export function generateTransactionCode(now: Date = new Date()): string {
  const isoDate = jakartaDate(now); // YYYY-MM-DD in Asia/Jakarta
  const compactDate = isoDate.slice(2).replaceAll('-', ''); // YYMMDD
  const suffix = randomBytes(TRANSACTION_RANDOM_BYTES).toString('hex').toUpperCase();
  return `${TRANSACTION_CODE_PREFIX}-${compactDate}-${suffix}`;
}
