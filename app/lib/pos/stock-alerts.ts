export type StockAlertLevel = 'out' | 'critical' | 'approaching' | 'ok';

export interface StockAlertBadgeMeta {
  level: StockAlertLevel;
  label: string;
  shortLabel: string;
  className: string;
}

const DEFAULT_REORDER_THRESHOLD = 5;
const APPROACHING_MIN_BUFFER = 2;
const APPROACHING_RATIO = 1.3;

/**
 * Normalizes a nullable/string reorder threshold into a non-negative finite number.
 *
 * @param rawThreshold - Raw reorder threshold from API or DB.
 * @returns Normalized reorder threshold (`>= 0`).
 * @example
 * normalizeReorderThreshold('5'); // 5
 */
export function normalizeReorderThreshold(rawThreshold: number | string | null | undefined): number {
  if (rawThreshold === null || rawThreshold === undefined || rawThreshold === '') {
    return DEFAULT_REORDER_THRESHOLD;
  }
  const num = Number(rawThreshold);
  if (!Number.isFinite(num) || num < 0) return 0;
  return num;
}

/**
 * Computes the inclusive upper bound where stock is considered "approaching minimum".
 *
 * @param reorderThreshold - Configured minimum stock threshold for a SKU.
 * @returns Upper bound integer (`0` when threshold alerting is disabled).
 * @example
 * getApproachingUpperBound(5); // 7
 * getApproachingUpperBound(20); // 26
 */
export function getApproachingUpperBound(reorderThreshold: number): number {
  if (!Number.isFinite(reorderThreshold) || reorderThreshold <= 0) return 0;
  return Math.max(
    reorderThreshold + APPROACHING_MIN_BUFFER,
    Math.ceil(reorderThreshold * APPROACHING_RATIO)
  );
}

/**
 * Classifies current stock level against the SKU's reorder threshold.
 *
 * @param stockQty - Available/current stock quantity.
 * @param reorderThreshold - Minimum reorder threshold (`0` disables threshold alerts).
 * @returns Alert tier: `'out'`, `'critical'`, `'approaching'`, or `'ok'`.
 * @example
 * classifyStockLevel(0, 5); // 'out'
 * classifyStockLevel(5, 5); // 'critical'
 * classifyStockLevel(7, 5); // 'approaching'
 * classifyStockLevel(8, 5); // 'ok'
 */
export function classifyStockLevel(
  stockQty: number | string,
  reorderThreshold: number | string | null | undefined
): StockAlertLevel {
  const stock = Number(stockQty);
  if (!Number.isFinite(stock) || stock <= 0) return 'out';

  const threshold = normalizeReorderThreshold(reorderThreshold);
  if (threshold > 0 && stock <= threshold) return 'critical';
  if (threshold > 0 && stock <= getApproachingUpperBound(threshold)) return 'approaching';
  return 'ok';
}

/**
 * Returns accessible UI badge labels and Tailwind semantic token classes for a stock tier.
 *
 * @param level - Alert tier returned by {@link classifyStockLevel}.
 * @returns Display metadata for badges/pills.
 * @example
 * getStockAlertBadgeMeta('approaching').label; // 'Mendekati Min.'
 */
export function getStockAlertBadgeMeta(level: StockAlertLevel): StockAlertBadgeMeta {
  switch (level) {
    case 'out':
      return {
        level,
        label: 'Habis',
        shortLabel: 'Habis',
        className: 'bg-error-container text-on-error-container border-error/30',
      };
    case 'critical':
      return {
        level,
        label: 'Stok Kritis',
        shortLabel: 'Kritis',
        className: 'bg-warning-container text-on-warning-container border-warning/35',
      };
    case 'approaching':
      return {
        level,
        label: 'Mendekati Min.',
        shortLabel: 'Hampir min.',
        className: 'bg-surface-container-high text-warning border-warning/30',
      };
    default:
      return {
        level: 'ok',
        label: 'Tersedia',
        shortLabel: 'Aman',
        className: 'bg-success-container text-on-success-container border-success/25',
      };
  }
}
