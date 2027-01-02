/** Shared POS types — single source of truth for CartItem */
export interface CartItem {
  /** Product UUID from warung.products, or manual custom-* item key */
  id: string;
  barcode: string;
  name: string;
  qty: number;
  /** Unit sell price */
  price: number;
  subtotal: number;
  basePrice?: number;
  appliedTierName?: string;
  pricingTiers?: {
    id: string;
    product_id: string;
    min_qty: number;
    tier_price: number;
    name: string;
  }[];
  /** Effective maximum sellable integer quantity (direct stock + auto-convert parent stock). Undefined for manual items. */
  maxStock?: number;
  /** Direct retail stock_qty on this SKU (floored non-negative integer). */
  directStock?: number;
  /** Additional sellable units available via active auto-convert parent packaging. */
  autoConvertStock?: number;
  activeDiscount?: {
    id: string;
    name: string;
    discount_type: 'global' | 'product' | 'category';
    value_type: 'fixed' | 'percentage';
    discount_value: number;
  };
}
