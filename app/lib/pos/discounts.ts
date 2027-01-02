/**
 * Shared POS Discount helpers (`QA2-02`):
 * - Dynamic evaluation & best-match auto-selection of `global` promos
 * - Uniform Indonesian type labels & badge formatting for Individu, Kategori, and Global promos
 */

import type { Discount } from '@/types/api';

export type DiscountScopeType = 'global' | 'product' | 'category';

export interface EligibleGlobalDiscount {
  discount: Discount;
  amount: number;
}

/**
 * Checks whether a discount rule is active at the given timestamp.
 *
 * @param discount - Discount rule metadata.
 * @param now - Evaluation instant (defaults to current time).
 * @returns `true` if `is_active !== false` and within `[starts_at, expires_at]`.
 */
export function isDiscountCurrentlyActive(
  discount: Pick<Discount, 'is_active' | 'starts_at' | 'expires_at'>,
  now: Date = new Date()
): boolean {
  if (discount.is_active === false) return false;
  const nowMs = now.getTime();
  if (discount.starts_at) {
    const startMs = new Date(discount.starts_at).getTime();
    if (Number.isFinite(startMs) && nowMs < startMs) return false;
  }
  if (discount.expires_at) {
    const endMs = new Date(discount.expires_at).getTime();
    if (Number.isFinite(endMs) && nowMs > endMs) return false;
  }
  return true;
}

/**
 * Computes the monetary discount amount for an order-level `global` promo against a cart subtotal.
 *
 * @param discount - Global discount definition.
 * @param subtotal - Current cart subtotal in Rupiah.
 * @returns Discount amount rounded to whole Rupiah, or `0` when ineligible.
 */
export function computeGlobalDiscountAmount(
  discount: Pick<Discount, 'discount_type' | 'value_type' | 'discount_value' | 'min_purchase_amount' | 'is_active' | 'starts_at' | 'expires_at'>,
  subtotal: number,
  now: Date = new Date()
): number {
  if (discount.discount_type !== 'global') return 0;
  if (!isDiscountCurrentlyActive(discount, now)) return 0;
  const safeSubtotal = Math.max(0, Math.round(Number(subtotal) || 0));
  const minPurchase = Math.max(0, Number(discount.min_purchase_amount) || 0);
  if (safeSubtotal <= 0 || safeSubtotal < minPurchase) return 0;

  const val = Math.max(0, Number(discount.discount_value) || 0);
  if (val <= 0) return 0;

  const raw =
    discount.value_type === 'percentage'
      ? (safeSubtotal * Math.min(100, val)) / 100
      : val;
  return Math.max(0, Math.min(safeSubtotal, Math.round(raw)));
}

/**
 * Returns all currently eligible global discounts sorted from largest rupiah savings to smallest.
 *
 * @param discounts - Active discount catalog.
 * @param subtotal - Current cart subtotal in Rupiah.
 * @returns Eligible global promos with dynamically computed Rupiah savings.
 */
export function computeEligibleGlobalDiscounts(
  discounts: readonly Discount[],
  subtotal: number,
  now: Date = new Date()
): EligibleGlobalDiscount[] {
  const results: EligibleGlobalDiscount[] = [];
  for (const d of discounts) {
    const amount = computeGlobalDiscountAmount(d, subtotal, now);
    if (amount > 0) {
      results.push({ discount: d, amount });
    }
  }
  results.sort((a, b) => b.amount - a.amount || a.discount.name.localeCompare(b.discount.name, 'id'));
  return results;
}

/**
 * Picks the single best eligible global discount for auto-application at checkout.
 *
 * @param discounts - Active discount catalog.
 * @param subtotal - Current cart subtotal in Rupiah.
 * @returns Best eligible promo and computed Rupiah discount, or `null` if none qualify.
 */
export function selectBestGlobalDiscount(
  discounts: readonly Discount[],
  subtotal: number,
  now: Date = new Date()
): EligibleGlobalDiscount | null {
  const eligible = computeEligibleGlobalDiscounts(discounts, subtotal, now);
  return eligible[0] ?? null;
}

/**
 * Maps internal discount scope code to standardized Indonesian UI label.
 *
 * @param type - `'product' | 'category' | 'global'`.
 * @returns `'Individu'`, `'Kategori'`, or `'Global'`.
 */
export function formatDiscountTypeLabel(type: string | null | undefined): 'Individu' | 'Kategori' | 'Global' {
  if (type === 'global') return 'Global';
  if (type === 'category') return 'Kategori';
  return 'Individu';
}

/**
 * Formats the short monetary/percentage value string of a discount (e.g. `-10%` or `-Rp 5.000`).
 */
export function formatDiscountValueShort(
  discount: Pick<Discount, 'value_type' | 'discount_value'>
): string {
  const val = Number(discount.discount_value) || 0;
  return discount.value_type === 'percentage'
    ? `-${val}%`
    : `-Rp ${Math.round(val).toLocaleString('id-ID')}`;
}

/**
 * Formats a uniform catalog/cart discount badge string containing scope label, promo name, and value.
 *
 * @param discount - Discount metadata.
 * @returns Badge text such as `Kategori · Promo Minuman (-5%)`.
 * @example
 * formatDiscountBadgeText({ name: 'Hemat Beras', discount_type: 'product', value_type: 'fixed', discount_value: 3000 });
 * // 'Individu · Hemat Beras (-Rp 3.000)'
 */
export function formatDiscountBadgeText(
  discount: Pick<Discount, 'name' | 'discount_type' | 'value_type' | 'discount_value'> & {
    min_purchase_amount?: number | null;
  }
): string {
  const typeLabel = formatDiscountTypeLabel(discount.discount_type);
  const valShort = formatDiscountValueShort(discount);
  const cleanName = discount.name.trim();
  const minAmt = Math.max(0, Number(discount.min_purchase_amount) || 0);
  if (discount.discount_type === 'global' && minAmt > 0) {
    return `${typeLabel} · ${cleanName} (${valShort}, min Rp ${Math.round(minAmt).toLocaleString('id-ID')})`;
  }
  return `${typeLabel} · ${cleanName} (${valShort})`;
}
