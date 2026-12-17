export interface CachedProduct {
  id: string;
  barcode: string;
  name: string;
  sell_price: string;
  cost_price?: string;
  stock_qty: string;
  auto_convert_stock?: number;
  effective_stock?: number;
  unit?: string;
  category?: string;
}

type CacheListener = (products: CachedProduct[]) => void;

let cachedProducts: CachedProduct[] = [];
let barcodeMap = new Map<string, CachedProduct>();
let lastFetchedAt = 0;
let inflightRefresh: Promise<CachedProduct[]> | null = null;
const listeners = new Set<CacheListener>();
const CACHE_TTL_MS = 3 * 60 * 1000; // 3 minutes TTL
const FETCH_TIMEOUT_MS = 15_000;

function notifyCacheListeners(items: CachedProduct[]): void {
  for (const listener of listeners) {
    listener(items);
  }
}

/**
 * Subscribes a UI component to product cache refreshes (e.g., after checkout or quick-add).
 *
 * @param listener - Callback receiving the latest cached products list.
 * @returns Unsubscribe cleanup function.
 * @example
 * const unsub = subscribeProductCache(setProducts);
 */
export function subscribeProductCache(listener: CacheListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Fetch and populate product cache from API with in-flight promise deduplication.
 *
 * @param force - Bypass TTL cache and start a fresh fetch (still coalesces concurrent forced refreshes).
 * @returns Latest array of cached products.
 * @example
 * const products = await refreshProductCache();
 */
export async function refreshProductCache(force = false): Promise<CachedProduct[]> {
  const now = Date.now();
  if (!force && cachedProducts.length > 0 && now - lastFetchedAt < CACHE_TTL_MS) {
    return cachedProducts;
  }

  if (inflightRefresh) {
    return inflightRefresh;
  }

  inflightRefresh = (async () => {
    try {
      const res = await fetch('/api/products?limit=1000', {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!res.ok) return cachedProducts;

      const data = await res.json();
      const items: CachedProduct[] = data.items || [];

      const newBarcodeMap = new Map<string, CachedProduct>();
      for (const item of items) {
        if (item.barcode) {
          newBarcodeMap.set(item.barcode.trim(), item);
        }
      }

      cachedProducts = items;
      barcodeMap = newBarcodeMap;
      lastFetchedAt = Date.now();
      notifyCacheListeners(cachedProducts);
      return cachedProducts;
    } catch (err) {
      console.warn('Failed to refresh local product cache:', err);
      return cachedProducts;
    } finally {
      inflightRefresh = null;
    }
  })();

  return inflightRefresh;
}

/**
 * Fast client-side product search
 */
export function searchProductsLocal(query: string, limit = 5): CachedProduct[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];

  const exactBarcode = barcodeMap.get(query.trim());
  if (exactBarcode) {
    return [exactBarcode];
  }

  const matches: CachedProduct[] = [];
  for (const item of cachedProducts) {
    const nameMatch = item.name ? item.name.toLowerCase().includes(q) : false;
    const barcodeMatch = item.barcode ? item.barcode.toLowerCase().includes(q) : false;
    if (nameMatch || barcodeMatch) {
      matches.push(item);
      if (matches.length >= limit) break;
    }
  }

  return matches;
}

/**
 * Fast barcode lookup
 */
export function getProductByBarcodeLocal(barcode: string): CachedProduct | undefined {
  return barcodeMap.get(barcode.trim());
}
