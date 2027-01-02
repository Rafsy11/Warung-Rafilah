import type { CartItem } from '@/types/pos';

export interface PricingTier {
  id: string;
  product_id: string;
  min_qty: number;
  tier_price: number;
  name: string;
  starts_at?: string | null;
  expires_at?: string | null;
}

/**
 * Checks whether a wholesale pricing tier is active at the given instant.
 * Missing `starts_at` / `expires_at` values mean permanent (no bound).
 *
 * @param tier - Wholesale pricing tier with optional validity timestamps.
 * @param now - Evaluation instant (defaults to current time).
 * @returns `true` when the tier applies at `now`.
 * @example
 * isPricingTierActive({ starts_at: null, expires_at: null }); // true
 */
export function isPricingTierActive(
  tier: { starts_at?: string | null; expires_at?: string | null },
  now: Date = new Date()
): boolean {
  const nowMs = now.getTime();
  if (tier.starts_at) {
    const startMs = new Date(tier.starts_at).getTime();
    if (Number.isFinite(startMs) && nowMs < startMs) return false;
  }
  if (tier.expires_at) {
    const endMs = new Date(tier.expires_at).getTime();
    if (Number.isFinite(endMs) && nowMs > endMs) return false;
  }
  return true;
}

export interface ProductStockSnapshot {
  directStock: number;
  autoConvertStock: number;
  maxStock: number;
}

export interface ScannedProductInput {
  id: string;
  barcode: string;
  name: string;
  price: number | string;
  stock?: number | string | null;
  stock_qty?: number | string | null;
  auto_convert_stock?: number | string | null;
  effective_stock?: number | string | null;
  pricing_tiers?: PricingTier[];
  active_discount?: CartItem['activeDiscount'] | null;
}

export type AddScannedResult =
  | {
      status: 'added' | 'incremented';
      cart: CartItem[];
      productName: string;
      availableStock: number;
      item: CartItem;
    }
  | {
      status: 'out_of_stock' | 'max_reached';
      cart: CartItem[];
      productName: string;
      availableStock: number;
      item?: CartItem;
    };

export type UpdateQtyResult =
  | {
      status: 'updated';
      cart: CartItem[];
      itemName: string;
      appliedQty: number;
    }
  | {
      status: 'clamped' | 'out_of_stock';
      cart: CartItem[];
      itemName: string;
      maxStock: number;
      appliedQty: number;
    }
  | {
      status: 'removed' | 'unchanged' | 'not_found';
      cart: CartItem[];
    };

export interface StockReconciliationAdjustment {
  itemId: string;
  name: string;
  previousQty: number;
  appliedQty: number;
  availableStock: number;
  outOfStock: boolean;
}

const PERCENT_DIVISOR = 100;

function toNonNegativeInt(value: number | string | null | undefined): number {
  if (value === null || value === undefined || value === '') return 0;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  return Math.floor(parsed);
}

/**
 * Checks whether a cart item is an ad-hoc manual (non-barcode) entry without catalog inventory tracking.
 *
 * @param item - Cart item to inspect.
 * @returns `true` for manual non-catalog items, otherwise `false`.
 * @example
 * isManualCartItem({ id: 'custom-171000', barcode: 'NOBC-1', name: 'Gorengan', qty: 1, price: 2000, subtotal: 2000 });
 */
export function isManualCartItem(item: Pick<CartItem, 'id'>): boolean {
  return item.id.startsWith('custom-');
}

/**
 * Normalizes direct retail stock and auto-convert parent packaging stock into a sellable integer cap.
 *
 * @param directStock - Raw retail `stock_qty` on the SKU.
 * @param autoConvertStock - Optional extra units convertible from an active parent pack.
 * @returns Normalized `{ directStock, autoConvertStock, maxStock }` snapshot.
 * @example
 * computeEffectiveStock(1, 12); // { directStock: 1, autoConvertStock: 12, maxStock: 13 }
 */
export function computeEffectiveStock(
  directStock: number | string | null | undefined,
  autoConvertStock?: number | string | null
): ProductStockSnapshot {
  const safeDirect = toNonNegativeInt(directStock);
  const safeAuto = toNonNegativeInt(autoConvertStock);
  return {
    directStock: safeDirect,
    autoConvertStock: safeAuto,
    maxStock: safeDirect + safeAuto,
  };
}

/**
 * Resolves a consistent stock snapshot from either `/api/products/lookup` or `/api/products` records.
 *
 * @param input - Product stock fields from API or local cache.
 * @returns Normalized `{ directStock, autoConvertStock, maxStock }` snapshot.
 * @example
 * resolveProductStock({ stock_qty: '1.00', auto_convert_stock: 0, effective_stock: 1 });
 */
export function resolveProductStock(input: {
  stock?: number | string | null;
  stock_qty?: number | string | null;
  auto_convert_stock?: number | string | null;
  effective_stock?: number | string | null;
}): ProductStockSnapshot {
  const base = computeEffectiveStock(input.stock ?? input.stock_qty, input.auto_convert_stock);
  if (input.effective_stock !== undefined && input.effective_stock !== null && input.effective_stock !== '') {
    return {
      ...base,
      maxStock: toNonNegativeInt(input.effective_stock),
    };
  }
  return base;
}

/**
 * Resolves the highest matching wholesale pricing tier for a given quantity.
 *
 * @param qty - Target cart quantity.
 * @param basePrice - Regular single-unit selling price.
 * @param tiers - Optional product pricing tiers.
 * @returns Active unit price and matched tier name (if any).
 * @example
 * getTierPrice(5, 3000, [{ id: '1', product_id: 'p', min_qty: 3, tier_price: 2500, name: 'Grosir 3+' }]);
 */
export function getTierPrice(
  qty: number,
  basePrice: number,
  tiers?: { min_qty: number; tier_price: number; name: string; starts_at?: string | null; expires_at?: string | null }[],
  now: Date = new Date()
): { price: number; name: string | undefined } {
  if (!tiers || tiers.length === 0) return { price: basePrice, name: undefined };
  let activePrice = basePrice;
  let activeName: string | undefined = undefined;
  let maxMinQty = -1;
  for (const tier of tiers) {
    if (!isPricingTierActive(tier, now)) continue;
    const minQty = Number(tier.min_qty);
    if (qty >= minQty && minQty > maxMinQty) {
      maxMinQty = minQty;
      activePrice = Number(tier.tier_price);
      activeName = tier.name;
    }
  }
  return { price: activePrice, name: activeName };
}

/**
 * Computes the final rounded unit price after applying tier pricing and active product discount.
 *
 * @param qty - Target cart quantity.
 * @param basePrice - Base unit sell price.
 * @param tiers - Optional wholesale pricing tiers.
 * @param activeDiscount - Optional active product-level discount.
 * @returns Rounded unit price and applied tier label.
 * @example
 * computeUnitPrice(2, 10000, [], { id: 'd1', name: 'Promo', discount_type: 'product', value_type: 'percentage', discount_value: 10 });
 */
export function computeUnitPrice(
  qty: number,
  basePrice: number,
  tiers?: { min_qty: number; tier_price: number; name: string; starts_at?: string | null; expires_at?: string | null }[],
  activeDiscount?: CartItem['activeDiscount']
): { unitPrice: number; appliedTierName: string | undefined } {
  const { price: tierPrice, name: appliedTierName } = getTierPrice(qty, basePrice, tiers);
  let finalPrice = tierPrice;

  if (activeDiscount && activeDiscount.discount_type !== 'global') {
    if (activeDiscount.value_type === 'percentage') {
      finalPrice = Math.max(0, tierPrice * (1 - Number(activeDiscount.discount_value) / PERCENT_DIVISOR));
    } else {
      finalPrice = Math.max(0, tierPrice - Number(activeDiscount.discount_value));
    }
  }

  return {
    unitPrice: Math.round(finalPrice),
    appliedTierName,
  };
}

/**
 * Adds or increments a catalog product in the cart while strictly enforcing effective sellable stock.
 *
 * @param cart - Current cart items.
 * @param product - Lookup payload returned by `/api/products/lookup`.
 * @returns Discriminated result indicating whether the item was added, incremented, capped, or out of stock.
 * @example
 * addScannedProductToCart([], { id: 'p1', barcode: '899', name: 'Kopi', price: 3000, stock: 1 });
 */
export function addScannedProductToCart(cart: CartItem[], product: ScannedProductInput): AddScannedResult {
  const stock = resolveProductStock(product);
  const existingIndex = cart.findIndex(item => item.id === product.id);
  const basePrice = Number(product.price);
  const pricingTiers = product.pricing_tiers ?? [];
  const activeDiscount = product.active_discount ?? undefined;

  if (stock.maxStock <= 0) {
    if (existingIndex >= 0) {
      const updatedCart = cart.map((item, idx) =>
        idx === existingIndex
          ? {
              ...item,
              maxStock: 0,
              directStock: stock.directStock,
              autoConvertStock: stock.autoConvertStock,
            }
          : item
      );
      return {
        status: 'out_of_stock',
        cart: updatedCart,
        productName: product.name,
        availableStock: 0,
        item: updatedCart[existingIndex],
      };
    }

    return {
      status: 'out_of_stock',
      cart,
      productName: product.name,
      availableStock: 0,
    };
  }

  if (existingIndex >= 0) {
    const existing = cart[existingIndex];
    const resolvedBasePrice = Number.isFinite(basePrice) && basePrice >= 0 ? basePrice : (existing.basePrice ?? existing.price);
    const resolvedTiers = product.pricing_tiers ?? existing.pricingTiers ?? [];
    const resolvedDiscount = product.active_discount !== undefined ? (product.active_discount ?? undefined) : existing.activeDiscount;

    if (existing.qty >= stock.maxStock) {
      const clampedQty = stock.maxStock;
      const { unitPrice, appliedTierName } = computeUnitPrice(clampedQty, resolvedBasePrice, resolvedTiers, resolvedDiscount);
      const updatedItem: CartItem = {
        ...existing,
        qty: clampedQty,
        price: unitPrice,
        subtotal: clampedQty * unitPrice,
        basePrice: resolvedBasePrice,
        appliedTierName,
        pricingTiers: resolvedTiers,
        activeDiscount: resolvedDiscount,
        maxStock: stock.maxStock,
        directStock: stock.directStock,
        autoConvertStock: stock.autoConvertStock,
      };
      const updatedCart = cart.map((item, idx) => (idx === existingIndex ? updatedItem : item));
      return {
        status: 'max_reached',
        cart: updatedCart,
        productName: product.name,
        availableStock: stock.maxStock,
        item: updatedItem,
      };
    }

    const nextQty = existing.qty + 1;
    const { unitPrice, appliedTierName } = computeUnitPrice(nextQty, resolvedBasePrice, resolvedTiers, resolvedDiscount);
    const updatedItem: CartItem = {
      ...existing,
      qty: nextQty,
      price: unitPrice,
      subtotal: nextQty * unitPrice,
      basePrice: resolvedBasePrice,
      appliedTierName,
      pricingTiers: resolvedTiers,
      activeDiscount: resolvedDiscount,
      maxStock: stock.maxStock,
      directStock: stock.directStock,
      autoConvertStock: stock.autoConvertStock,
    };
    const updatedCart = cart.map((item, idx) => (idx === existingIndex ? updatedItem : item));
    return {
      status: 'incremented',
      cart: updatedCart,
      productName: product.name,
      availableStock: stock.maxStock,
      item: updatedItem,
    };
  }

  const { unitPrice, appliedTierName } = computeUnitPrice(1, basePrice, pricingTiers, activeDiscount);
  const newItem: CartItem = {
    id: product.id,
    barcode: product.barcode,
    name: product.name,
    qty: 1,
    price: unitPrice,
    subtotal: unitPrice,
    basePrice,
    appliedTierName,
    pricingTiers,
    activeDiscount,
    maxStock: stock.maxStock,
    directStock: stock.directStock,
    autoConvertStock: stock.autoConvertStock,
  };

  return {
    status: 'added',
    cart: [...cart, newItem],
    productName: product.name,
    availableStock: stock.maxStock,
    item: newItem,
  };
}

/**
 * Updates a cart item's quantity, clamping catalog items to `maxStock` while leaving manual items uncapped.
 *
 * @param cart - Current cart items.
 * @param itemId - Target `CartItem.id`.
 * @param requestedQty - Desired integer quantity (`<= 0` removes the item).
 * @returns Discriminated result describing the applied mutation or clamp.
 * @example
 * updateCartQuantity([{ id: 'p1', barcode: '899', name: 'Kopi', qty: 1, price: 3000, subtotal: 3000, maxStock: 1 }], 'p1', 2);
 */
export function updateCartQuantity(
  cart: CartItem[],
  itemId: string,
  requestedQty: number
): UpdateQtyResult {
  const targetIndex = cart.findIndex(item => item.id === itemId);
  if (targetIndex < 0) {
    return { status: 'not_found', cart };
  }

  if (!Number.isFinite(requestedQty)) {
    return { status: 'unchanged', cart };
  }

  const normalizedQty = Math.floor(requestedQty);
  if (normalizedQty <= 0) {
    return {
      status: 'removed',
      cart: cart.filter(item => item.id !== itemId),
    };
  }

  const target = cart[targetIndex];
  const hasStockCap = typeof target.maxStock === 'number' && Number.isFinite(target.maxStock) && !isManualCartItem(target);
  if (hasStockCap) {
    const cap = Math.max(0, Math.floor(target.maxStock as number));
    if (cap <= 0) {
      return {
        status: 'out_of_stock',
        cart,
        itemName: target.name,
        maxStock: 0,
        appliedQty: target.qty,
      };
    }

    if (normalizedQty > cap) {
      const originalPrice = target.basePrice ?? target.price;
      const { unitPrice, appliedTierName } = computeUnitPrice(cap, originalPrice, target.pricingTiers, target.activeDiscount);
      const clampedCart = cart.map((item, idx) =>
        idx === targetIndex
          ? {
              ...item,
              qty: cap,
              price: unitPrice,
              subtotal: cap * unitPrice,
              basePrice: originalPrice,
              appliedTierName,
              maxStock: cap,
            }
          : item
      );
      return {
        status: 'clamped',
        cart: clampedCart,
        itemName: target.name,
        maxStock: cap,
        appliedQty: cap,
      };
    }
  }

  const originalPrice = target.basePrice ?? target.price;
  const { unitPrice, appliedTierName } = computeUnitPrice(normalizedQty, originalPrice, target.pricingTiers, target.activeDiscount);
  const updatedCart = cart.map((item, idx) =>
    idx === targetIndex
      ? {
          ...item,
          qty: normalizedQty,
          price: unitPrice,
          subtotal: normalizedQty * unitPrice,
          basePrice: originalPrice,
          appliedTierName,
        }
      : item
  );

  return {
    status: 'updated',
    cart: updatedCart,
    itemName: target.name,
    appliedQty: normalizedQty,
  };
}

/**
 * Hydrates missing or stale stock limits on restored drafts, held carts, or 409 checkout conflicts,
 * clamping over-stock quantities and reporting any adjustments for cashier notification.
 *
 * @param cart - Cart items to reconcile.
 * @param stockById - Map from product UUID to fresh `ProductStockSnapshot`.
 * @returns Reconciled cart and list of stock adjustments made.
 * @example
 * reconcileCartWithStock(draftCart, new Map([['p1', { directStock: 1, autoConvertStock: 0, maxStock: 1 }]]));
 */
export function reconcileCartWithStock(
  cart: CartItem[],
  stockById: Map<string, ProductStockSnapshot>
): { cart: CartItem[]; adjustments: StockReconciliationAdjustment[] } {
  const adjustments: StockReconciliationAdjustment[] = [];
  let changed = false;

  const nextCart = cart.map(item => {
    if (isManualCartItem(item)) return item;
    const fresh = stockById.get(item.id);
    if (!fresh) return item;

    const metadataChanged =
      item.maxStock !== fresh.maxStock ||
      item.directStock !== fresh.directStock ||
      item.autoConvertStock !== fresh.autoConvertStock;

    if (fresh.maxStock <= 0) {
      changed = true;
      adjustments.push({
        itemId: item.id,
        name: item.name,
        previousQty: item.qty,
        appliedQty: item.qty,
        availableStock: 0,
        outOfStock: true,
      });
      return {
        ...item,
        maxStock: 0,
        directStock: fresh.directStock,
        autoConvertStock: fresh.autoConvertStock,
      };
    }

    if (item.qty > fresh.maxStock) {
      changed = true;
      const originalPrice = item.basePrice ?? item.price;
      const { unitPrice, appliedTierName } = computeUnitPrice(
        fresh.maxStock,
        originalPrice,
        item.pricingTiers,
        item.activeDiscount
      );
      adjustments.push({
        itemId: item.id,
        name: item.name,
        previousQty: item.qty,
        appliedQty: fresh.maxStock,
        availableStock: fresh.maxStock,
        outOfStock: false,
      });
      return {
        ...item,
        qty: fresh.maxStock,
        price: unitPrice,
        subtotal: fresh.maxStock * unitPrice,
        basePrice: originalPrice,
        appliedTierName,
        maxStock: fresh.maxStock,
        directStock: fresh.directStock,
        autoConvertStock: fresh.autoConvertStock,
      };
    }

    if (metadataChanged) {
      changed = true;
      return {
        ...item,
        maxStock: fresh.maxStock,
        directStock: fresh.directStock,
        autoConvertStock: fresh.autoConvertStock,
      };
    }

    return item;
  });

  return { cart: changed ? nextCart : cart, adjustments };
}
