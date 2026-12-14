"use client";

import React, { useEffect, useMemo, useState } from 'react';
import { LayoutGrid, RefreshCw, Plus } from 'lucide-react';
import { refreshProductCache, type CachedProduct } from '@/lib/cache/product-cache';

interface QuickPickPanelProps {
  onSelectProduct: (barcode: string) => void;
}

const MAX_VISIBLE_CARDS = 24;

/**
 * Fast 1-click product grid for non-barcode / touch UMKM selling,
 * backed by the shared in-memory product cache (zero N+1 API calls).
 */
export default function QuickPickPanel({ onSelectProduct }: QuickPickPanelProps) {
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
    const timer = setTimeout(() => {
      void loadProducts(false);
    }, 0);
    return () => clearTimeout(timer);
  }, []);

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
            const stock = Number(product.stock_qty);
            const outOfStock = Number.isFinite(stock) && stock <= 0;
            return (
              <button
                key={product.id}
                type="button"
                disabled={outOfStock}
                onClick={() => onSelectProduct(product.barcode)}
                className="group text-left p-2 rounded-lg bg-surface-container-low hover:bg-surface-container-high border border-outline-variant hover:border-signal-teal/50 transition-colors cursor-pointer flex flex-col justify-between gap-1 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <div className="flex items-start justify-between gap-1">
                  <span className="text-xs font-semibold text-on-surface leading-tight line-clamp-2">
                    {product.name}
                  </span>
                  <Plus size={12} className="text-primary opacity-70 group-hover:opacity-100 shrink-0 mt-0.5" aria-hidden="true" />
                </div>
                <div className="flex items-center justify-between gap-1 pt-0.5">
                  <span className="font-mono text-[11px] font-bold text-primary">
                    Rp {Number(product.sell_price).toLocaleString('id-ID')}
                  </span>
                  <span className={`font-mono text-[10px] ${outOfStock ? 'text-error font-bold' : 'text-on-surface-variant'}`}>
                    Stok {stock}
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
