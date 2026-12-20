import {
  idbClearCatalogAndDiscounts,
  idbLoadCatalog,
  idbSaveCatalog,
} from '@/lib/cache/offline-db';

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

interface ScopedProductCacheEntry {
  products: CachedProduct[];
  barcodeMap: Map<string, CachedProduct>;
  lastFetchedAt: number;
  inflightRefresh: Promise<CachedProduct[]> | null;
}

const DEFAULT_SCOPE_KEY = 'default';
const MAX_CACHED_SCOPES = 6;
const CACHE_TTL_MS = 3 * 60 * 1000; // 3 minutes TTL
const BOOTSTRAP_PROMOTE_TTL_MS = 5_000; // Promote cold-start default fetch to first resolved tenant:outlet scope
const FETCH_TIMEOUT_MS = 15_000;

let activeScopeKey = DEFAULT_SCOPE_KEY;
let clearGeneration = 0;
const scopeCaches = new Map<string, ScopedProductCacheEntry>();
const listeners = new Set<CacheListener>();

function buildScopeKey(tenantId?: string | null, outletId?: string | null): string {
  const t = typeof tenantId === 'string' ? tenantId.trim() : '';
  const o = typeof outletId === 'string' ? outletId.trim() : '';
  if (!t && !o) return DEFAULT_SCOPE_KEY;
  return `${t || DEFAULT_SCOPE_KEY}:${o || DEFAULT_SCOPE_KEY}`;
}

function getOrCreateEntry(scopeKey: string): ScopedProductCacheEntry {
  let entry = scopeCaches.get(scopeKey);
  if (!entry) {
    if (scopeCaches.size >= MAX_CACHED_SCOPES) {
      const oldestKey = scopeCaches.keys().next().value;
      if (oldestKey && oldestKey !== activeScopeKey) {
        scopeCaches.delete(oldestKey);
      }
    }
    entry = {
      products: [],
      barcodeMap: new Map<string, CachedProduct>(),
      lastFetchedAt: 0,
      inflightRefresh: null,
    };
    scopeCaches.set(scopeKey, entry);
  }
  return entry;
}

function notifyCacheListeners(items: CachedProduct[]): void {
  for (const listener of listeners) {
    listener(items);
  }
}

/**
 * Sets the active `${tenantId}:${outletId}` partition for the in-memory product cache.
 * Switching scopes immediately notifies listeners with the new partition's products
 * so products from another tenant or outlet are never exposed.
 *
 * @param tenantId - Active tenant UUID.
 * @param outletId - Active outlet UUID.
 * @example
 * setProductCacheScope(me.tenant_id, me.outlet_id);
 */
export function setProductCacheScope(
  tenantId?: string | null,
  outletId?: string | null
): void {
  const nextScope = buildScopeKey(tenantId, outletId);
  if (nextScope === activeScopeKey) return;
  const previousScope = activeScopeKey;
  activeScopeKey = nextScope;

  // Cold-start promotion: reuse a just-fetched/in-flight bootstrap snapshot from the same session cookie
  if (previousScope === DEFAULT_SCOPE_KEY && nextScope !== DEFAULT_SCOPE_KEY) {
    const defaultEntry = scopeCaches.get(DEFAULT_SCOPE_KEY);
    const existingTarget = scopeCaches.get(nextScope);
    const isFreshBootstrap =
      defaultEntry &&
      (defaultEntry.inflightRefresh !== null ||
        (defaultEntry.lastFetchedAt > 0 && Date.now() - defaultEntry.lastFetchedAt < BOOTSTRAP_PROMOTE_TTL_MS));
    if (isFreshBootstrap && !existingTarget) {
      scopeCaches.set(nextScope, defaultEntry);
      scopeCaches.delete(DEFAULT_SCOPE_KEY);
      if (defaultEntry.products.length > 0) {
        void idbSaveCatalog(nextScope, defaultEntry.products);
        notifyCacheListeners(defaultEntry.products);
      }
      return;
    }
  }

  const entry = scopeCaches.get(activeScopeKey);
  if (entry && entry.products.length > 0) {
    notifyCacheListeners(entry.products);
    return;
  }
  notifyCacheListeners([]);
  // Hydrate scoped offline IndexedDB snapshot immediately for cold-start / offline readiness
  void idbLoadCatalog(nextScope).then(persisted => {
    if (!persisted.length || activeScopeKey !== nextScope) return;
    const current = getOrCreateEntry(nextScope);
    if (current.products.length > 0) return;
    const map = new Map<string, CachedProduct>();
    for (const item of persisted) {
      if (item.barcode) map.set(item.barcode.trim(), item);
    }
    current.products = persisted;
    current.barcodeMap = map;
    notifyCacheListeners(current.products);
  });
}

/**
 * Returns the active cache partition key (for diagnostics and testing).
 *
 * @returns Active `${tenantId}:${outletId}` or `'default'` key.
 * @example
 * getActiveProductCacheScope();
 */
export function getActiveProductCacheScope(): string {
  return activeScopeKey;
}

/**
 * Clears all tenant/outlet partitions from the in-memory product cache (e.g., on logout).
 *
 * @example
 * clearProductCache();
 */
export function clearProductCache(): void {
  clearGeneration += 1;
  scopeCaches.clear();
  activeScopeKey = DEFAULT_SCOPE_KEY;
  notifyCacheListeners([]);
  void idbClearCatalogAndDiscounts();
}

/**
 * Subscribes a UI component to product cache refreshes (e.g., after checkout or quick-add).
 *
 * @param listener - Callback receiving the latest cached products list for the active scope.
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
 * Fetch and populate the active tenant/outlet product cache from API with in-flight deduplication.
 *
 * @param force - Bypass TTL cache and start a fresh fetch (still coalesces concurrent forced refreshes).
 * @returns Latest array of cached products for the active scope.
 * @example
 * const products = await refreshProductCache();
 */
export async function refreshProductCache(force = false): Promise<CachedProduct[]> {
  const scopeAtStart = activeScopeKey;
  const generationAtStart = clearGeneration;
  const entry = getOrCreateEntry(scopeAtStart);
  const now = Date.now();

  if (!force && entry.lastFetchedAt > 0 && now - entry.lastFetchedAt < CACHE_TTL_MS) {
    return entry.products;
  }

  if (entry.inflightRefresh) {
    return entry.inflightRefresh;
  }

  entry.inflightRefresh = (async () => {
    try {
      const res = await fetch('/api/products?limit=1000', {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!res.ok) return entry.products;

      const data = await res.json();
      const items: CachedProduct[] = data.items || [];

      const newBarcodeMap = new Map<string, CachedProduct>();
      for (const item of items) {
        if (item.barcode) {
          newBarcodeMap.set(item.barcode.trim(), item);
        }
      }

      // Discard stale fetch result if cache was cleared or switched before response settled
      const resolvedScope =
        scopeCaches.get(scopeAtStart) === entry
          ? scopeAtStart
          : scopeAtStart === DEFAULT_SCOPE_KEY && scopeCaches.get(activeScopeKey) === entry
          ? activeScopeKey
          : null;
      if (generationAtStart !== clearGeneration || !resolvedScope) {
        return [];
      }

      entry.products = items;
      entry.barcodeMap = newBarcodeMap;
      entry.lastFetchedAt = Date.now();
      void idbSaveCatalog(resolvedScope, items);
      if (activeScopeKey === resolvedScope) {
        notifyCacheListeners(entry.products);
      }
      return entry.products;
    } catch (err) {
      console.warn('Failed to refresh local product cache:', err);
      if (entry.products.length === 0) {
        const persisted = await idbLoadCatalog(activeScopeKey);
        if (persisted.length > 0 && generationAtStart === clearGeneration && scopeCaches.get(activeScopeKey) === entry) {
          const fallbackMap = new Map<string, CachedProduct>();
          for (const item of persisted) {
            if (item.barcode) fallbackMap.set(item.barcode.trim(), item);
          }
          entry.products = persisted;
          entry.barcodeMap = fallbackMap;
          notifyCacheListeners(entry.products);
        }
      }
      return entry.products;
    } finally {
      entry.inflightRefresh = null;
    }
  })();

  return entry.inflightRefresh;
}

/**
 * Fast client-side product search restricted strictly to the active tenant/outlet scope.
 */
export function searchProductsLocal(query: string, limit = 5): CachedProduct[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];

  const entry = scopeCaches.get(activeScopeKey);
  if (!entry) return [];

  const exactBarcode = entry.barcodeMap.get(query.trim());
  if (exactBarcode) {
    return [exactBarcode];
  }

  const matches: CachedProduct[] = [];
  for (const item of entry.products) {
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
 * Fast barcode lookup restricted strictly to the active tenant/outlet scope.
 */
export function getProductByBarcodeLocal(barcode: string): CachedProduct | undefined {
  const entry = scopeCaches.get(activeScopeKey);
  return entry?.barcodeMap.get(barcode.trim());
}

/**
 * Returns cached products for the active tenant/outlet scope (optionally truncated to `limit`).
 *
 * @param limit - Optional maximum number of products to return.
 * @returns Snapshot array of cached products in the active scope.
 * @example
 * const allProducts = getAllCachedProducts(15);
 */
export function getAllCachedProducts(limit?: number): CachedProduct[] {
  const entry = scopeCaches.get(activeScopeKey);
  if (!entry || entry.products.length === 0) return [];
  return typeof limit === 'number' ? entry.products.slice(0, limit) : [...entry.products];
}
