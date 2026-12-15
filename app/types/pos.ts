/** Shared POS types — single source of truth for CartItem */
export interface CartItem {
  /** Product UUID from warung.products, or PPOB service code */
  id: string;
  barcode: string;
  name: string;
  qty: number;
  /** Sell price (warung) or customer charge (agent) */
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
  /** True when item belongs to Agent (PPOB) mode */
  isAgent?: boolean;
  /** Agent modal/cost price — used for ledger separation */
  modal_price?: number;
  /** AmarthaFin digital service details for unified checkout */
  digitalDetails?: {
    service_type: 'e_wallet_topup' | 'bill_payment' | 'qris_deposit' | 'cash_withdrawal' | 'transfer';
    customer_phone?: string;
    amount: number;
    admin_fee: number;
    agent_commission: number;
  };
  /** Effective maximum sellable integer quantity (direct stock + auto-convert parent stock). Undefined for manual/digital items. */
  maxStock?: number;
  /** Direct retail stock_qty on this SKU (floored non-negative integer). */
  directStock?: number;
  /** Additional sellable units available via active auto-convert parent packaging. */
  autoConvertStock?: number;
  activeDiscount?: {
    id: string;
    name: string;
    discount_type: 'product';
    value_type: 'fixed' | 'percentage';
    discount_value: number;
  };
}
