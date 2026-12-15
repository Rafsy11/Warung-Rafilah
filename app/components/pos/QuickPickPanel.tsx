"use client";

import React, { useEffect, useMemo, useState } from 'react';
import { LayoutGrid, RefreshCw, Plus } from 'lucide-react';
import type { CartItem } from '@/types/pos';
import { resolveProductStock } from '@/lib/pos/cart-stock';
import {
  refreshProductCache,
  subscribeProductCache,
  type CachedProduct,
} from '@/lib/cache/product-cache';

interface QuickPickPanelProps {
  onSelectProduct: (barcode: string) => void;
  cartItems?: CartItem[];
}

const MAX_VISIBLE_CARDS = 24;

/**
 * Fast 1-click product grid for non-barcode / touch UMKM selling,
 * backed by the shared in-memory product cache (zero N+1 API calls).
 */
export default function QuickPickPanel({ onSelectProduct, cartItems = [] }: QuickPickPanelProps) {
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
      if (!item.isAgent) {
        map.set(item.id, (map.get(item.id) ?? 0) + item.qty);
      }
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
              aria-pressed={category === cat}
              onClick={() => setCategory(cat)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 border ${
                category === cat
                  ? 'bg-primary-container text-on-primary-container border-signal-teal/40'
                  : 'bg-surface-container-low text-on-surface-variant border-outline-variant hover:text-on-surface'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => void loadProducts(true)}
          disabled={loading}
          title="Muat ulang katalog cepat"
          aria-label="Muat ulang katalog cepat"
          className="p-1.5 rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer shrink-0 disabled:opacity-40"
        >
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
        </button>
      </div>

      {loading && products.length === 0 ? (
        <div className="py-4 text-center text-xs text-on-surface-variant flex items-center justify-center gap-2">
          <LayoutGrid size={14} className="animate-pulse text-primary" aria-hidden="true" />
          <span>Memuat produk cepat...</span>
        </div>
      ) : filtered.length === 0 ? (
        <div className="py-3 text-center text-xs text-on-surface-variant">
          Belum ada produk di kategori ini.
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-1.5 max-h-40 overflow-y-auto pr-0.5">
          {filtered.map(product => {
            const stockInfo = resolveProductStock(product);
            const inCartQty = inCartById.get(product.id) ?? 0;
            const remaining = Math.max(0, stockInfo.maxStock - inCartQty);
            const outOfStock = stockInfo.maxStock <= 0;
            const atMax = !outOfStock && remaining <= 0;
            const unavailable = outOfStock || atMax;
            return (
              <button
                key={product.id}
                type="button"
                aria-disabled={unavailable}
                title={
                  outOfStock
                    ? `Stok ${product.name} habis`
                    : atMax
                    ? `Stok maksimal ${product.name} sudah di keranjang (${stockInfo.maxStock})`
                    : `Tambah ${product.name}`
                }
                onClick={() => onSelectProduct(product.barcode)}
                className={`group text-left p-2 rounded-lg bg-surface-container-low border border-outline-variant transition-colors flex flex-col justify-between gap-1 ${
                  unavailable
                    ? 'opacity-45 cursor-not-allowed'
                    : 'hover:bg-surface-container-high hover:border-signal-teal/50 cursor-pointer'
                }`}
              >
                <div className="flex items-start justify-between gap-1">
                  <span className="text-xs font-semibold text-on-surface leading-tight line-clamp-2">
                    {product.name}
                  </span>
                  {inCartQty > 0 ? (
                    <span className="px-1.5 py-0.5 rounded bg-primary/15 text-primary font-mono text-[10px] font-bold shrink-0">
                      {inCartQty}x
                    </span>
                  ) : (
                    <Plus size={12} className="text-primary opacity-70 group-hover:opacity-100 shrink-0 mt-0.5" aria-hidden="true" />
                  )}
                </div>
                <div className="flex items-center justify-between gap-1 pt-0.5">
                  <span className="font-mono text-[11px] font-bold text-primary">
                    Rp {Number(product.sell_price).toLocaleString('id-ID')}
                  </span>
                  <span
                    className={`font-mono text-[10px] ${
                      outOfStock
                        ? 'text-error font-bold'
                        : atMax
                        ? 'text-warning font-bold'
                        : 'text-on-surface-variant'
                    }`}
                  >
                    {outOfStock
                      ? 'Habis'
                      : atMax
                      ? `Maks (${stockInfo.maxStock})`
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
