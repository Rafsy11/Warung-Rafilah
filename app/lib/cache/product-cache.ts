import type { Discount } from '@/types/api';
import {
  idbClearCatalogAndDiscounts,
  idbLoadCatalog,
  idbSaveCatalog,
} from '@/lib/cache/offline-db';
import {
  isTauriDesktop,
  offlineCacheSnapshot,
  offlineSearchProducts,
  type LocalProductInput,
  type LocalScopeInput,
  type PricingTierDto,
  type ProductDiscountDto,
} from '@/lib/desktop/tauri-bridge';

export interface CachedProduct {
  id: string;
  barcode: string;
  name: string;
  sell_price: string;
  cost_price?: string;
  stock_qty: string;
  reorder_threshold?: number | string;
  auto_convert_stock?: number;
  effective_stock?: number;
  unit?: string;
  category?: string;
  has_image?: boolean;
  image_version?: string | null;
  pricing_tiers?: Array<{
    id?: string;
    product_id?: string;
    min_qty: number | string;
    tier_price: number | string;
    name: string;
    starts_at?: string | null;
    expires_at?: string | null;
  }>;
  active_discount?: {
    id: string;
    name: string;
    discount_type: 'global' | 'product' | 'category';
    value_type: 'fixed' | 'percentage';
    discount_value: number | string;
  } | null;
}

export interface DesktopScopeMeta {
  tenantId?: string | null;
  outletId?: string | null;
  tenantName?: string | null;
  outletName?: string | null;
  userId?: string | null;
  username?: string | null;
  fullName?: string | null;
  userRole?: string | null;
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
const CATALOG_PAGE_SIZE = 500;
const MAX_WEB_CATALOG_PAGES = 20; // Up to 10,000 SKUs in browser memory

let activeScopeKey = DEFAULT_SCOPE_KEY;
let clearGeneration = 0;
const scopeCaches = new Map<string, ScopedProductCacheEntry>();
const listeners = new Set<CacheListener>();
const desktopScopeMeta = new Map<string, DesktopScopeMeta>();
const desktopDiscountsByScope = new Map<string, Discount[]>();
let desktopStoreSettingsJson: string | null = null;

function buildScopeKey(tenantId?: string | null, outletId?: string | null): string {
  const t = typeof tenantId === 'string' ? tenantId.trim() : '';
  const o = typeof outletId === 'string' ? outletId.trim() : '';
  if (!t && !o) return DEFAULT_SCOPE_KEY;
  return `${t || DEFAULT_SCOPE_KEY}:${o || DEFAULT_SCOPE_KEY}`;
}

function toLocalProducts(items: CachedProduct[]): LocalProductInput[] {
  return items.map(item => {
    const directStock = Math.max(0, Math.floor(Number(item.stock_qty || 0)));
    const autoConvert = Math.max(0, Math.floor(Number(item.auto_convert_stock ?? 0)));
    const effectiveStock =
      item.effective_stock !== undefined && item.effective_stock !== null
        ? Math.max(0, Math.floor(Number(item.effective_stock)))
        : directStock + autoConvert;

    const pricingTiers: PricingTierDto[] = Array.isArray(item.pricing_tiers)
      ? item.pricing_tiers.map(t => ({
          id: t.id ? String(t.id) : undefined,
          product_id: t.product_id ? String(t.product_id) : undefined,
          min_qty: Number(t.min_qty),
          tier_price: Number(t.tier_price),
          name: String(t.name || ''),
          starts_at: t.starts_at ?? null,
          expires_at: t.expires_at ?? null,
        }))
      : [];

    const activeDiscount: ProductDiscountDto | null = item.active_discount
      ? {
          id: String(item.active_discount.id),
          name: String(item.active_discount.name),
          discount_type:
            item.active_discount.discount_type === 'global'
              ? 'global'
              : item.active_discount.discount_type === 'category'
                ? 'category'
                : 'product',
          value_type: item.active_discount.value_type,
          discount_value: Number(item.active_discount.discount_value),
        }
      : null;

    return {
      id: item.id,
      barcode: item.barcode || '',
      name: item.name,
      category: item.category || '',
      unit: item.unit || '',
      sell_price: String(item.sell_price),
      stock_qty: String(item.stock_qty ?? '0'),
      auto_convert_stock: autoConvert,
      effective_stock: effectiveStock,
      pricing_tiers: pricingTiers,
      active_discount: activeDiscount,
      image_version: typeof item.image_version === 'string' && item.image_version ? item.image_version : null,
    };
  });
}

async function mirrorDesktopSnapshot(
  scopeKey: string,
  products: CachedProduct[],
  catalogMeta?: { expectedTotal: number | null; incomplete: boolean }
): Promise<void> {
  if (!isTauriDesktop() || !scopeKey || scopeKey === DEFAULT_SCOPE_KEY) {
    return;
  }
  if (catalogMeta?.incomplete) {
    // Avoid overwriting a complete Rust SQLite catalog with a truncated browser snapshot
    return;
  }
  const [splitTenant, splitOutlet] = scopeKey.split(':');
  const meta = desktopScopeMeta.get(scopeKey);
  const scope: LocalScopeInput = {
    scope_key: scopeKey,
    tenant_id: meta?.tenantId?.trim() || splitTenant || DEFAULT_SCOPE_KEY,
    outlet_id: meta?.outletId?.trim() || splitOutlet || DEFAULT_SCOPE_KEY,
    tenant_name: meta?.tenantName?.trim() || '',
    outlet_name: meta?.outletName?.trim() || '',
    user_id: meta?.userId?.trim() || '',
    username: meta?.username?.trim() || '',
    full_name: meta?.fullName?.trim() || '',
    user_role: meta?.userRole?.trim() || 'cashier',
    last_synced_at: new Date().toISOString(),
    catalog_expected_total: catalogMeta?.expectedTotal ?? products.length,
    catalog_incomplete: false,
  };

  try {
    // Emergency cash register mode: never mirror customer PII, loyalty, or auto-promos offline.
    await offlineCacheSnapshot(
      scope,
      toLocalProducts(products),
      [],
      desktopStoreSettingsJson
    );
  } catch (err) {
    console.warn('Failed to mirror offline snapshot into Rust SQLite WAL:', err);
  }
}

/**
 * Registers non-sensitive scope metadata (tenant/outlet/operator names) for Rust SQLite WAL mirroring.
 *
 * @param meta - Active authenticated scope display metadata.
 * @example
 * setDesktopScopeContext({ tenantId: 't1', outletId: 'o1', outletName: 'Cabang Pusat', userRole: 'cashier' });
 */
export function setDesktopScopeContext(meta: DesktopScopeMeta): void {
  const scopeKey = buildScopeKey(meta.tenantId, meta.outletId);
  if (scopeKey === DEFAULT_SCOPE_KEY) return;
  const prev = desktopScopeMeta.get(scopeKey);
  desktopScopeMeta.set(scopeKey, { ...prev, ...meta });
}

/**
 * Tracks online discounts in memory without mirroring auto-promos into offline SQLite WAL.
 *
 * @param scopeKey - Partition key (`tenantId:outletId`).
 * @param discounts - Active discounts for the online scope.
 * @example
 * setDesktopDiscountsSnapshot('t1:o1', items);
 */
export function setDesktopDiscountsSnapshot(scopeKey: string, discounts: Discount[]): void {
  desktopDiscountsByScope.set(scopeKey, discounts);
}

/**
 * Updates serialized store settings for offline receipt headers and mirrors to Rust SQLite WAL in Tauri.
 *
 * @param settings - Current StoreSettings object.
 * @example
 * setDesktopStoreSettingsSnapshot(storeSettings);
 */
export function setDesktopStoreSettingsSnapshot(settings: unknown): void {
  try {
    desktopStoreSettingsJson = settings ? JSON.stringify(settings) : null;
  } catch {
    desktopStoreSettingsJson = null;
  }
  const entry = scopeCaches.get(activeScopeKey);
  if (isTauriDesktop() && entry && entry.products.length > 0) {
    void mirrorDesktopSnapshot(activeScopeKey, entry.products);
  }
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
        void mirrorDesktopSnapshot(nextScope, defaultEntry.products);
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
      const items: CachedProduct[] = [];
      const seenIds = new Set<string>();
      let cursor: string | null = null;
      let expectedTotal: number | null = null;
      let catalogIncomplete = false;

      for (let page = 0; page < MAX_WEB_CATALOG_PAGES; page += 1) {
        const qs = new URLSearchParams({ sort: 'id', limit: String(CATALOG_PAGE_SIZE) });
        if (cursor) qs.set('after_id', cursor);
        const res = await fetch(`/api/products?${qs.toString()}`, {
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        });
        if (!res.ok) {
          if (page === 0) return entry.products;
          // Preserve previously cached complete snapshot if mid-pagination fails
          console.warn(`Product catalog page ${page + 1} failed with HTTP ${res.status}`);
          return entry.products;
        }

        const data = await res.json();
        const pageItems: CachedProduct[] = Array.isArray(data?.items) ? data.items : [];
        if (expectedTotal === null && typeof data?.total === 'number' && Number.isFinite(data.total)) {
          expectedTotal = data.total;
        }

        let newlyAdded = 0;
        for (const item of pageItems) {
          if (!item?.id || seenIds.has(item.id)) continue;
          seenIds.add(item.id);
          items.push(item);
          newlyAdded += 1;
        }

        const hasMore = Boolean(data?.has_more);
        const nextCursor = typeof data?.next_cursor === 'string' && data.next_cursor ? data.next_cursor : null;
        if (!hasMore || pageItems.length === 0) {
          break;
        }
        if (!nextCursor || nextCursor === cursor || newlyAdded === 0) {
          catalogIncomplete = true;
          break;
        }
        cursor = nextCursor;
        if (page === MAX_WEB_CATALOG_PAGES - 1) {
          catalogIncomplete = true;
        }
      }

      if (expectedTotal !== null && items.length < expectedTotal) {
        catalogIncomplete = true;
      }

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
      void mirrorDesktopSnapshot(resolvedScope, items, {
        expectedTotal,
        incomplete: catalogIncomplete,
      });
      if (activeScopeKey === resolvedScope) {
        notifyCacheListeners(entry.products);
      }
      return entry.products;
    } catch (err) {
      console.warn('Failed to refresh local product cache:', err);
      if (entry.products.length === 0) {
        let persisted = await idbLoadCatalog(activeScopeKey);
        if (persisted.length === 0 && isTauriDesktop() && activeScopeKey !== DEFAULT_SCOPE_KEY) {
          try {
            const rustItems = await offlineSearchProducts(activeScopeKey, '', 1000);
            persisted = rustItems.map(r => ({
              id: r.id,
              barcode: r.barcode,
              name: r.name,
              sell_price: r.sell_price,
              stock_qty: r.stock_qty,
              reorder_threshold: undefined,
              auto_convert_stock: r.auto_convert_stock,
              effective_stock: r.effective_stock,
              unit: r.unit,
              category: r.category,
              has_image: Boolean(r.image_version),
              image_version: r.image_version ?? null,
              pricing_tiers: r.pricing_tiers,
              active_discount: r.active_discount,
            }));
          } catch {
            // Fall back cleanly
          }
        }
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
