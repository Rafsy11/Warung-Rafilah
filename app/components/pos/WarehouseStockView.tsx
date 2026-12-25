"use client";

import React, { useCallback, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Boxes,
  Clock,
  Loader2,
  PackageCheck,
  PackageX,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { useDeferredEffect } from '@/lib/useDeferredEffect';
import ExpiryAlertModal, { type ExpiringProductItem } from '@/components/pos/ExpiryAlertModal';

interface WarehouseProduct {
  id: string;
  barcode: string;
  name: string;
  category: string;
  unit: string;
  stock_qty: number | string;
  reorder_threshold: number | string;
  effective_stock?: number;
  nearest_expiry_date?: string | null;
}

type StockStatusFilter = 'all' | 'low' | 'out' | 'expiring';

const EXPIRING_SOON_DAYS = 7;
const MS_PER_DAY = 86_400_000;

function getStockStatusMeta(item: WarehouseProduct): {
  kind: 'out' | 'low' | 'ok';
  label: string;
  className: string;
} {
  const stock = Number(item.stock_qty ?? 0);
  const reorder = Number(item.reorder_threshold ?? 5);
  if (stock <= 0) {
    return {
      kind: 'out',
      label: 'Habis',
      className: 'bg-error-container text-on-error-container border-error/30',
    };
  }
  if (stock <= reorder) {
    return {
      kind: 'low',
      label: 'Stok Kritis',
      className: 'bg-warning-container text-on-warning-container border-warning/30',
    };
  }
  return {
    kind: 'ok',
    label: 'Tersedia',
    className: 'bg-success-container text-on-success-container border-success/25',
  };
}

function getDaysUntilExpiry(expiryDate?: string | null): number | null {
  if (!expiryDate) return null;
  const target = new Date(`${expiryDate.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(target.getTime())) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((target.getTime() - today.getTime()) / MS_PER_DAY);
}

interface WarehouseStockViewProps {
  outletName?: string;
}

/**
 * Dedicated strictly read-only stock monitoring view for the `warehouse` (Staf Gudang) role.
 * Displays SKU stock levels, reorder alerts, and expiry status without prices, HPP, or write actions.
 *
 * @param props.outletName Optional active branch name shown in header context.
 * @example <WarehouseStockView outletName="Cabang Makhau For All" />
 */
export default function WarehouseStockView({ outletName }: WarehouseStockViewProps) {
  const [products, setProducts] = useState<WarehouseProduct[]>([]);
  const [expiringItems, setExpiringItems] = useState<ExpiringProductItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('Semua');
  const [statusFilter, setStatusFilter] = useState<StockStatusFilter>('all');
  const [expiryModalOpen, setExpiryModalOpen] = useState(false);

  const loadInventory = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [prodRes, expRes] = await Promise.all([
        fetch('/api/products?limit=1000', { cache: 'no-store' }),
        fetch(`/api/products/expiring-soon?days=${EXPIRING_SOON_DAYS}`, { cache: 'no-store' }),
      ]);
      if (!prodRes.ok) {
        setError('Gagal memuat status stok gudang. Coba muat ulang.');
        return;
      }
      const prodData = await prodRes.json();
      setProducts(Array.isArray(prodData.items) ? prodData.items : []);

      if (expRes.ok) {
        const expData = await expRes.json();
        setExpiringItems(Array.isArray(expData.items) ? expData.items : []);
      }
    } catch {
      setError('Koneksi ke server terputus. Periksa jaringan.');
    } finally {
      setLoading(false);
    }
  }, []);

  useDeferredEffect(() => {
    void loadInventory();
  }, [loadInventory]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const p of products) {
      const c = p.category?.trim();
      if (c) set.add(c);
    }
    return ['Semua', ...Array.from(set).sort((a, b) => a.localeCompare(b, 'id-ID'))];
  }, [products]);

  const stats = useMemo(() => {
    let low = 0;
    let out = 0;
    let expiring = 0;
    for (const p of products) {
      const stock = Number(p.stock_qty ?? 0);
      const reorder = Number(p.reorder_threshold ?? 5);
      if (stock <= 0) out++;
      else if (stock <= reorder) low++;
      const days = getDaysUntilExpiry(p.nearest_expiry_date);
      if (days !== null && days <= EXPIRING_SOON_DAYS) expiring++;
    }
    return { total: products.length, low, out, expiring };
  }, [products]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products.filter(p => {
      if (categoryFilter !== 'Semua' && (p.category || '').trim() !== categoryFilter) {
        return false;
      }
      const stock = Number(p.stock_qty ?? 0);
      const reorder = Number(p.reorder_threshold ?? 5);
      if (statusFilter === 'out' && stock > 0) return false;
      if (statusFilter === 'low' && (stock <= 0 || stock > reorder)) return false;
      if (statusFilter === 'expiring') {
        const days = getDaysUntilExpiry(p.nearest_expiry_date);
        if (days === null || days > EXPIRING_SOON_DAYS) return false;
      }
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.barcode.toLowerCase().includes(q) ||
        (p.category || '').toLowerCase().includes(q)
      );
    });
  }, [products, searchQuery, categoryFilter, statusFilter]);

  return (
    <section
      id="warehouse-stock-view"
      aria-labelledby="warehouse-heading"
      className="flex-1 flex flex-col bg-surface-container rounded-xl border border-outline-variant p-4 sm:p-5 overflow-hidden h-full w-full min-w-0"
    >
      <header className="flex flex-wrap items-center justify-between gap-3 pb-3.5 mb-3.5 border-b border-outline-variant shrink-0">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 id="warehouse-heading" className="font-heading text-base sm:text-lg font-semibold text-on-surface">
              Pantauan Stok Gudang
            </h2>
            <span className="px-2 py-0.5 rounded-md bg-surface-container-high border border-outline-variant text-[0.6875rem] font-medium text-on-surface-variant">
              Hanya Lihat
            </span>
          </div>
          <p className="text-xs text-on-surface-variant mt-0.5 leading-snug" title={outletName ? `Cabang: ${outletName}` : undefined}>
            {outletName ? (
              <>
                <span className="inline-block max-w-[14rem] truncate align-bottom" title={outletName}>
                  Cabang: {outletName}
                </span>{' '}
                ·{' '}
              </>
            ) : null}
            Pantau jumlah stok, barang menipis, habis, dan mendekati kedaluwarsa secara real-time.
          </p>
        </div>

        <button
          id="btn-warehouse-refresh"
          type="button"
          onClick={() => void loadInventory()}
          disabled={loading}
          className="px-3 py-2 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-on-surface text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
          <span>Muat Ulang Stok</span>
        </button>
      </header>

      {/* Read-Only KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 mb-3.5 shrink-0">
        <button
          type="button"
          onClick={() => setStatusFilter('all')}
          className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
            statusFilter === 'all'
              ? 'bg-surface-container-high border-outline'
              : 'bg-surface-container-low border-outline-variant hover:bg-surface-container-high/60'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-on-surface-variant">
            <span>Total SKU</span>
            <Boxes size={14} aria-hidden="true" />
          </div>
          <p className="font-mono font-bold text-xl text-on-surface mt-1 tabular-nums">
            {loading ? '—' : stats.total}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter(prev => (prev === 'low' ? 'all' : 'low'))}
          className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
            statusFilter === 'low'
              ? 'bg-warning-container/60 border-warning/40'
              : 'bg-surface-container-low border-outline-variant hover:bg-surface-container-high/60'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-on-surface-variant">
            <span>Stok Kritis</span>
            <AlertTriangle size={14} className={stats.low > 0 ? 'text-warning' : ''} aria-hidden="true" />
          </div>
          <p className={`font-mono font-bold text-xl mt-1 tabular-nums ${stats.low > 0 ? 'text-warning' : 'text-on-surface'}`}>
            {loading ? '—' : stats.low}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter(prev => (prev === 'out' ? 'all' : 'out'))}
          className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
            statusFilter === 'out'
              ? 'bg-error-container/60 border-error/40'
              : 'bg-surface-container-low border-outline-variant hover:bg-surface-container-high/60'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-on-surface-variant">
            <span>Stok Habis</span>
            <PackageX size={14} className={stats.out > 0 ? 'text-error' : ''} aria-hidden="true" />
          </div>
          <p className={`font-mono font-bold text-xl mt-1 tabular-nums ${stats.out > 0 ? 'text-error' : 'text-on-surface'}`}>
            {loading ? '—' : stats.out}
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            if (expiringItems.length > 0) {
              setExpiryModalOpen(true);
            } else {
              setStatusFilter(prev => (prev === 'expiring' ? 'all' : 'expiring'));
            }
          }}
          className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
            statusFilter === 'expiring'
              ? 'bg-error-container/60 border-error/40'
              : 'bg-surface-container-low border-outline-variant hover:bg-surface-container-high/60'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-on-surface-variant">
            <span>Hampir Exp. (≤7h)</span>
            <Clock size={14} className={stats.expiring > 0 ? 'text-error' : ''} aria-hidden="true" />
          </div>
          <p className={`font-mono font-bold text-xl mt-1 tabular-nums ${stats.expiring > 0 ? 'text-error' : 'text-on-surface'}`}>
            {loading ? '—' : stats.expiring}
          </p>
        </button>
      </div>

      {/* Filter & Search Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 mb-3.5 shrink-0">
        <div className="relative flex-1 min-w-0">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant pointer-events-none" aria-hidden="true" />
          <input
            id="warehouse-search-input"
            type="search"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder="Cari nama barang, kategori, atau barcode..."
            aria-label="Cari barang di gudang"
            className="w-full min-h-[40px] bg-surface-dim border border-outline-variant rounded-lg pl-9 pr-9 py-2 text-sm text-on-surface focus:border-primary outline-none placeholder:text-on-surface-variant/70"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Bersihkan pencarian"
              className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-on-surface-variant hover:text-on-surface cursor-pointer"
            >
              <X size={14} aria-hidden="true" />
            </button>
          )}
        </div>

        <select
          aria-label="Filter kategori produk"
          value={categoryFilter}
          onChange={e => setCategoryFilter(e.target.value)}
          className="min-h-[40px] bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-xs font-medium text-on-surface focus:border-primary outline-none"
        >
          {categories.map(cat => (
            <option key={cat} value={cat}>
              Kategori: {cat}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter status stok"
          value={statusFilter}
          onChange={e => setStatusFilter(e.target.value as StockStatusFilter)}
          className="min-h-[40px] bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-xs font-medium text-on-surface focus:border-primary outline-none"
        >
          <option value="all">Semua Status</option>
          <option value="low">Stok Kritis</option>
          <option value="out">Stok Habis</option>
          <option value="expiring">Hampir Kedaluwarsa</option>
        </select>
      </div>

      {error && (
        <div role="alert" className="mb-3 p-3 rounded-xl bg-error-container text-on-error-container border border-error/25 text-xs font-medium shrink-0">
          {error}
        </div>
      )}

      {/* Inventory Table & Responsive Mobile Cards */}
      <div className="flex-1 overflow-y-auto border border-outline-variant rounded-xl bg-surface-dim">
        {loading && products.length === 0 ? (
          <div className="flex items-center justify-center h-48 text-on-surface-variant gap-2 text-xs">
            <Loader2 size={18} className="animate-spin" aria-hidden="true" />
            <span>Memuat status stok gudang...</span>
          </div>
        ) : filteredProducts.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-48 text-on-surface-variant gap-2 p-6 text-center">
            <PackageCheck size={22} aria-hidden="true" />
            <p className="text-sm font-medium text-on-surface">Tidak ada produk yang cocok dengan filter.</p>
          </div>
        ) : (
          <>
            {/* Mobile Cards */}
            <div className="flex flex-col divide-y divide-outline-variant/40 md:hidden">
              {filteredProducts.map(prod => {
                const status = getStockStatusMeta(prod);
                const daysExp = getDaysUntilExpiry(prod.nearest_expiry_date);
                return (
                  <div key={prod.id} className="p-3.5 flex flex-col gap-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-on-surface break-words line-clamp-2" title={prod.name}>{prod.name}</p>
                        <p className="text-[0.6875rem] font-mono text-on-surface-variant truncate" title={`${prod.barcode} · ${prod.category || 'Umum'}`}>
                          {prod.barcode} · {prod.category || 'Umum'}
                        </p>
                      </div>
                      <span className={`px-2 py-0.5 rounded-full text-[0.6875rem] font-semibold border shrink-0 ${status.className}`}>
                        {status.label}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-xs text-on-surface-variant">
                      <span className="font-mono font-semibold text-on-surface tabular-nums">
                        Stok: {Number(prod.stock_qty)} {prod.unit}
                      </span>
                      <span className="font-mono tabular-nums">
                        Batas min: {Number(prod.reorder_threshold ?? 5)}
                      </span>
                    </div>
                    {prod.nearest_expiry_date && (
                      <p className={`text-[0.6875rem] font-medium ${daysExp !== null && daysExp <= EXPIRING_SOON_DAYS ? 'text-error' : 'text-on-surface-variant'}`}>
                        Kedaluwarsa: {new Date(prod.nearest_expiry_date).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Desktop Table */}
            <div tabIndex={0} role="region" aria-label="Tabel status stok gudang" className="hidden md:block responsive-table-region h-full">
              <table className="w-full text-left border-collapse text-xs sm:text-sm min-w-[640px]">
                <thead>
                  <tr className="bg-surface-container border-b border-outline-variant text-xs font-medium text-on-surface-variant sticky top-0 z-10">
                    <th className="p-3 pl-4">Barcode</th>
                    <th className="p-3">Nama barang</th>
                    <th className="p-3">Kategori</th>
                    <th className="p-3 text-right">Jumlah stok</th>
                    <th className="p-3 text-right">Batas min.</th>
                    <th className="p-3 text-center">Status</th>
                    <th className="p-3 pr-4">Kedaluwarsa</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-outline-variant/40 text-on-surface">
                  {filteredProducts.map(prod => {
                    const status = getStockStatusMeta(prod);
                    const daysExp = getDaysUntilExpiry(prod.nearest_expiry_date);
                    return (
                      <tr key={prod.id} className="fahinex-deferred-row hover:bg-surface-container-high/50 transition-colors">
                        <td className="p-3 pl-4 font-mono text-xs text-on-surface-variant">
                          <div className="max-w-[9rem] truncate" title={prod.barcode}>{prod.barcode}</div>
                        </td>
                        <td className="p-3 font-semibold">
                          <div className="max-w-[16rem] truncate" title={prod.name}>{prod.name}</div>
                        </td>
                        <td className="p-3 text-xs text-on-surface-variant">
                          <div className="max-w-[9rem] truncate" title={prod.category || 'Umum'}>{prod.category || 'Umum'}</div>
                        </td>
                        <td className="p-3 text-right font-mono font-semibold tabular-nums">
                          {Number(prod.stock_qty)} {prod.unit}
                        </td>
                        <td className="p-3 text-right font-mono text-xs text-on-surface-variant tabular-nums">
                          {Number(prod.reorder_threshold ?? 5)} {prod.unit}
                        </td>
                        <td className="p-3 text-center">
                          <span className={`inline-flex px-2.5 py-0.5 rounded-full text-[0.6875rem] font-semibold border ${status.className}`}>
                            {status.label}
                          </span>
                        </td>
                        <td className="p-3 pr-4 text-xs">
                          {prod.nearest_expiry_date ? (
                            <span className={daysExp !== null && daysExp <= EXPIRING_SOON_DAYS ? 'text-error font-semibold' : 'text-on-surface-variant'}>
                              {new Date(prod.nearest_expiry_date).toLocaleDateString('id-ID', {
                                day: 'numeric',
                                month: 'short',
                                year: 'numeric',
                              })}
                            </span>
                          ) : (
                            <span className="text-on-surface-variant/60">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      <ExpiryAlertModal
        open={expiryModalOpen && expiringItems.length > 0}
        items={expiringItems}
        isOwner={false}
        onClose={() => setExpiryModalOpen(false)}
        onDismissForToday={() => setExpiryModalOpen(false)}
      />
    </section>
  );
}
