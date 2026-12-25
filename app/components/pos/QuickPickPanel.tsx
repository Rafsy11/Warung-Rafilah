"use client";

import React, { useEffect, useMemo, useState } from 'react';
import { LayoutGrid, RefreshCw } from 'lucide-react';
import type { CartItem } from '@/types/pos';
import { resolveProductStock } from '@/lib/pos/cart-stock';
import { classifyStockLevel } from '@/lib/pos/stock-alerts';
import {
  refreshProductCache,
  subscribeProductCache,
  type CachedProduct,
} from '@/lib/cache/product-cache';

interface QuickPickPanelProps {
  onSelectProduct: (barcode: string) => void;
  onDecrementProduct?: (productId: string) => void;
  cartItems?: CartItem[];
}

const MAX_VISIBLE_CARDS = 24;

/**
 * Fast 1-click product grid for non-barcode / touch UMKM selling,
 * backed by the shared in-memory product cache (zero N+1 API calls).
 * On fine-pointer mouse devices, right-clicking an in-cart product tile decrements quantity by 1.
 */
export default function QuickPickPanel({
  onSelectProduct,
  onDecrementProduct,
  cartItems = [],
}: QuickPickPanelProps) {
  const [products, setProducts] = useState<CachedProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [category, setCategory] = useState<string>('Semua');

  const loadProducts = async (force = false) => {
    setLoading(true);
    try {
      const items = await refreshProductCache(force);
      setProducts(items);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const unsubscribe = subscribeProductCache(items => {
      setProducts(items);
    });
    const timer = setTimeout(() => {
      void loadProducts(false);
    }, 0);
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, []);

  const inCartById = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of cartItems) {
      map.set(item.id, (map.get(item.id) ?? 0) + item.qty);
    }
    return map;
  }, [cartItems]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const p of products) {
      if (p.category && p.category.trim()) {
        set.add(p.category.trim());
      }
    }
    return ['Semua', ...Array.from(set).sort((a, b) => a.localeCompare(b, 'id-ID')).slice(0, 8)];
  }, [products]);

  const filtered = useMemo(() => {
    const list = category === 'Semua'
      ? products
      : products.filter(p => (p.category || '').trim() === category);
    return list.slice(0, MAX_VISIBLE_CARDS);
  }, [products, category]);

  return (
    <section
      id="quick-pick-panel"
      aria-label="Katalog Produk Cepat"
      className="border-b border-outline-variant/40 bg-surface-container-lowest/70 px-3 py-2.5 flex flex-col gap-2 shrink-0"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
          {categories.map(cat => (
            <button
              key={cat}
              type="button"
              title={cat}
              aria-pressed={category === cat}
              onClick={() => setCategory(cat)}
              className={`chip-ellipsis-expand px-2.5 py-1 rounded-lg text-[0.6875rem] font-medium transition-colors cursor-pointer shrink-0 border ${
                category === cat
                  ? 'bg-surface-container-highest text-on-surface border-outline font-semibold'
                  : 'bg-surface-container-low text-on-surface-variant border-outline-variant hover:text-on-surface'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {onDecrementProduct && (
            <span className="pos-mouse-only text-[0.6875rem] text-on-surface-variant pr-1 hidden sm:inline">
              Klik kanan: −1
            </span>
          )}
          <button
            type="button"
            onClick={() => void loadProducts(true)}
            disabled={loading}
            title="Muat ulang katalog cepat"
            aria-label="Muat ulang katalog cepat"
            className="inline-flex items-center justify-center min-w-[var(--target-size)] min-h-[var(--target-size)] p-1.5 rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer shrink-0 disabled:opacity-40"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
          </button>
        </div>
      </div>

      {loading && products.length === 0 ? (
        <div className="py-4 text-center text-xs text-on-surface-variant flex items-center justify-center gap-2">
          <LayoutGrid size={14} className="text-on-surface-variant" aria-hidden="true" />
          <span>Memuat produk cepat...</span>
        </div>
      ) : filtered.length === 0 ? (
        <div className="py-3 text-center text-xs text-on-surface-variant">
          Belum ada produk di kategori ini.
        </div>
      ) : (
        <div className="quick-pick-grid max-h-56 overflow-y-auto pr-0.5">
          {filtered.map(product => {
            const stockInfo = resolveProductStock(product);
            const inCartQty = inCartById.get(product.id) ?? 0;
            const remaining = Math.max(0, stockInfo.maxStock - inCartQty);
            const outOfStock = stockInfo.maxStock <= 0;
            const atMax = !outOfStock && remaining <= 0;
            const priceUnset = Number(product.sell_price) <= 0;
            const unavailable = outOfStock || atMax || priceUnset;
            const stockAlert = classifyStockLevel(remaining, product.reorder_threshold);
            const canRightClickDecrement = Boolean(onDecrementProduct && inCartQty > 0);
            return (
              <button
                key={product.id}
                type="button"
                aria-disabled={unavailable}
                title={
                  priceUnset
                    ? `Harga jual ${product.name} belum diatur oleh Pemilik`
                    : outOfStock
                    ? `Stok ${product.name} habis`
                    : atMax
                    ? `Stok maksimal ${product.name} sudah di keranjang (${stockInfo.maxStock})${canRightClickDecrement ? ' · Klik kanan untuk kurangi 1' : ''}`
                    : `Tambah ${product.name}${canRightClickDecrement ? ' · Klik kanan untuk kurangi 1' : ''}`
                }
                onClick={() => onSelectProduct(product.barcode)}
                onContextMenu={e => {
                  if (!canRightClickDecrement || !onDecrementProduct) return;
                  e.preventDefault();
                  onDecrementProduct(product.id);
                }}
                className={`quick-pick-card group w-full min-w-0 h-auto overflow-hidden text-left p-2.5 rounded-lg bg-surface-container-low border border-outline-variant transition-colors flex flex-col items-stretch justify-between gap-2 ${
                  unavailable
                    ? 'opacity-65 cursor-not-allowed'
                    : 'hover:bg-surface-container-high hover:border-outline cursor-pointer'
                }`}
              >
                <div className="w-full min-w-0 flex items-start justify-between gap-1.5">
                  <span className="flex-1 min-w-0 text-xs font-medium text-on-surface leading-snug break-words line-clamp-2">
                    {product.name}
                  </span>
                  {inCartQty > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-surface-container-highest text-on-surface font-mono text-[0.6875rem] font-semibold shrink-0 tabular-nums">
                      {inCartQty}x
                    </span>
                  )}
                </div>
                <div className="w-full min-w-0 flex items-baseline justify-between gap-x-2 gap-y-0.5 flex-wrap">
                  <span className={`font-mono text-xs font-semibold tabular-nums shrink-0 ${priceUnset ? 'text-warning' : unavailable ? 'text-on-surface-variant' : 'text-on-surface'}`}>
                    {priceUnset ? 'Belum ada harga' : `Rp ${Number(product.sell_price).toLocaleString('id-ID')}`}
                  </span>
                  <span
                    className={`font-mono text-[0.6875rem] tabular-nums shrink-0 ${
                      outOfStock
                        ? 'text-error font-semibold'
                        : atMax || stockAlert === 'critical' || stockAlert === 'approaching'
                        ? 'text-warning font-semibold'
                        : 'text-on-surface-variant'
                    }`}
                  >
                    {outOfStock
                      ? 'Habis'
                      : atMax
                      ? `Maks (${stockInfo.maxStock})`
                      : stockAlert === 'critical'
                      ? `Kritis (${remaining})`
                      : stockAlert === 'approaching'
                      ? `Hampir min (${remaining})`
                      : `Sisa ${remaining}`}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
