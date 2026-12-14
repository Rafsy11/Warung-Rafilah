"use client";

import React, { useState, useEffect, useCallback } from 'react';
import { Scale, History, X, AlertCircle, Loader2 } from 'lucide-react';
import type { Product } from '../AdminWorkspace';
import type { ShrinkageSummary } from '@/types/api';
import { useDeferredEffect } from '@/lib/useDeferredEffect';

const SEARCH_DEBOUNCE_MS = 300;
const MIN_SEARCH_CHARS = 2;

interface StockMovement {
  id: string;
  movement_type: string;
  qty_change: string;
  reference_id: string | null;
  note: string | null;
  created_at: string;
  product_name: string;
  product_barcode: string;
  cost_price?: string;
  user_name: string | null;
}

interface StockAdjustTabProps {
  onToast: (msg: string, type: 'success' | 'error' | 'info') => void;
  onStockAdjusted?: () => void;
}

/**
 * Manual stock restock, adjustment, and shrinkage (damaged/expired/stolen) form.
 *
 * @param props.onToast Toast notification handler
 * @param props.onStockAdjusted Optional callback fired after a successful stock update
 * @example <StockAdjustTab onToast={showToast} onStockAdjusted={fetchProducts} />
 */
export function StockAdjustTab({ onToast, onStockAdjusted }: StockAdjustTabProps) {
  const [adjustSearch, setAdjustSearch] = useState('');
  const [adjustSuggestions, setAdjustSuggestions] = useState<Product[]>([]);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [adjustQty, setAdjustQty] = useState('');
  const [adjustType, setAdjustType] = useState<'restock' | 'adjustment' | 'damaged' | 'expired' | 'stolen'>('restock');
  const [adjustNote, setAdjustNote] = useState('');
  const [adjustError, setAdjustError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (adjustSearch.trim().length < MIN_SEARCH_CHARS) {
      const timer = setTimeout(() => {
        setAdjustSuggestions([]);
      }, 0);
      return () => clearTimeout(timer);
    }
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/products?search=${encodeURIComponent(adjustSearch)}&limit=5`);
        if (res.ok) {
          const data = await res.json();
          setAdjustSuggestions(data.items || []);
        }
      } catch {
        // silent autocomplete error
      }
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [adjustSearch]);

  const handleSelectAdjustProduct = (prod: Product) => {
    setSelectedProduct(prod);
    setAdjustSearch('');
    setAdjustSuggestions([]);
    setAdjustError('');
  };

  const handleSubmitAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProduct) {
      setAdjustError('Harap pilih produk terlebih dahulu.');
      return;
    }
    const qtyNum = Number(adjustQty);
    if (qtyNum === 0 || Number.isNaN(qtyNum)) {
      setAdjustError('Jumlah penyesuaian tidak boleh nol.');
      return;
    }

    setSaving(true);
    setAdjustError('');

    try {
      const res = await fetch('/api/products/adjust-stock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId: selectedProduct.id,
          movementType: adjustType,
          qtyChange: qtyNum,
          note: adjustNote.trim(),
        }),
      });

      if (res.ok) {
        onToast(`✓ Penyesuaian stok produk "${selectedProduct.name}" berhasil disimpan.`, 'success');
        setSelectedProduct(null);
        setAdjustQty('');
        setAdjustNote('');
        onStockAdjusted?.();
      } else {
        const err = await res.json();
        setAdjustError(err.error?.message || 'Gagal menyesuaikan stok.');
      }
    } catch {
      setAdjustError('Koneksi database bermasalah.');
    } finally {
      setSaving(false);
    }
  };

  const isShrinkageType = ['damaged', 'expired', 'stolen'].includes(adjustType);

  return (
    <div className="flex-1 bg-surface-container rounded-xl border border-outline-variant p-5 overflow-y-auto max-w-xl mx-auto w-full">
      <div className="flex items-center gap-2 mb-4 border-b border-outline-variant pb-2">
        <Scale size={20} className="text-secondary" />
        <h2 className="font-headline-sm text-headline-sm text-on-surface font-bold">
          Penyesuaian &amp; Restock Produk
        </h2>
      </div>

      <form onSubmit={handleSubmitAdjustment} className="flex flex-col gap-3.5">
        <div className="flex flex-col gap-1.5 relative">
          <label className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider">
            Cari Produk *
          </label>
          {selectedProduct ? (
            <div className="flex justify-between items-center bg-surface-dim border border-outline-variant rounded-lg p-2.5">
              <div className="flex flex-col">
                <span className="font-semibold text-on-surface text-sm">{selectedProduct.name}</span>
                <span className="text-xs text-on-surface-variant font-mono">{selectedProduct.barcode} | Stok: {Number(selectedProduct.stock_qty)} {selectedProduct.unit}</span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedProduct(null)}
                aria-label="Hapus pilihan produk"
                className="p-1 hover:bg-surface-container-high rounded text-on-surface-variant transition-colors cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
          ) : (
            <>
              <input
                type="text"
                placeholder="Ketik minimal 2 karakter untuk mencari produk..."
                value={adjustSearch}
                onChange={e => setAdjustSearch(e.target.value)}
                className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-on-surface font-label-md text-label-md focus:border-secondary focus:ring-1 focus:ring-secondary outline-none transition-colors"
              />
              {adjustSuggestions.length > 0 && (
                <div className="absolute top-full left-0 right-0 z-50 bg-surface-container-highest border border-outline-variant rounded-lg shadow-xl mt-1 py-1 max-h-48 overflow-y-auto">
                  {adjustSuggestions.map(p => (
                    <div
                      key={p.id}
                      onClick={() => handleSelectAdjustProduct(p)}
                      className="flex justify-between items-center px-4 py-2 cursor-pointer hover:bg-surface-container-high font-label-md text-label-md transition-colors"
                    >
                      <div className="flex flex-col text-left">
                        <span className="font-semibold">{p.name}</span>
                        <span className="text-[11px] opacity-60 font-mono">{p.barcode}</span>
                      </div>
                      <span className="text-right font-semibold">Stok: {Number(p.stock_qty)} {p.unit}</span>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <label className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider">
            Tipe Penyesuaian *
          </label>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => setAdjustType('restock')}
              className={`border rounded-lg py-2 font-label-md text-label-md font-bold transition-all cursor-pointer ${
                adjustType === 'restock'
                  ? 'bg-success-container border-success text-on-success-container'
                  : 'bg-surface-dim border-outline-variant text-on-surface-variant hover:bg-surface-container-high'
              }`}
            >
              Restock (+)
            </button>
            <button
              type="button"
              onClick={() => setAdjustType('adjustment')}
              className={`border rounded-lg py-2 font-label-md text-label-md font-bold transition-all cursor-pointer ${
                adjustType === 'adjustment'
                  ? 'bg-secondary-container border-secondary text-on-secondary-container shadow-sm'
                  : 'bg-surface-dim border-outline-variant text-on-surface-variant hover:bg-surface-container-high'
              }`}
            >
              Penyesuaian (+/-)
            </button>
            <button
              type="button"
              onClick={() => setAdjustType('damaged')}
              className={`border rounded-lg py-2 font-label-md text-label-md font-bold transition-all cursor-pointer ${
                adjustType === 'damaged'
                  ? 'bg-error-container/20 border-error text-error shadow-sm'
                  : 'bg-surface-dim border-outline-variant text-on-surface-variant hover:bg-surface-container-high'
              }`}
            >
              Barang Rusak (-)
            </button>
            <button
              type="button"
              onClick={() => setAdjustType('expired')}
              className={`border rounded-lg py-2 font-label-md text-label-md font-bold transition-all cursor-pointer ${
                adjustType === 'expired'
                  ? 'bg-warning-container border-warning text-on-warning-container'
                  : 'bg-surface-dim border-outline-variant text-on-surface-variant hover:bg-surface-container-high'
              }`}
            >
              Kedaluwarsa (-)
            </button>
            <button
              type="button"
              onClick={() => setAdjustType('stolen')}
              className={`border rounded-lg py-2 font-label-md text-label-md font-bold transition-all cursor-pointer ${
                adjustType === 'stolen'
                  ? 'bg-error-container border-error text-on-error-container'
                  : 'bg-surface-dim border-outline-variant text-on-surface-variant hover:bg-surface-container-high'
              }`}
            >
              Hilang / Dicuri (-)
            </button>
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <label className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider">
            Jumlah Perubahan Stok *
          </label>
          <input
            type="number"
            placeholder={isShrinkageType ? 'Misal: 5' : adjustType === 'restock' ? 'Misal: 10' : 'Misal: -2 atau 5'}
            value={adjustQty}
            onChange={e => setAdjustQty(e.target.value)}
            className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-on-surface font-label-md text-label-md focus:border-secondary focus:ring-1 focus:ring-secondary outline-none transition-colors"
            required
            disabled={saving}
          />
          <span className="text-[11px] text-on-surface-variant/75 font-mono">
            {isShrinkageType
              ? 'Nilai akan otomatis disimpan sebagai pengurang stok.'
              : 'Gunakan tanda minus (-) untuk mengurangi stok.'}
          </span>
        </div>

        <div className="flex flex-col gap-1.5">
          <label className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider">
            Catatan Penyesuaian
          </label>
          <textarea
            placeholder="Keterangan tambahan (misal: Barang rusak, retur distributor, dll.)"
            value={adjustNote}
            onChange={e => setAdjustNote(e.target.value)}
            className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-on-surface font-body-md text-body-md focus:border-secondary focus:ring-1 focus:ring-secondary outline-none transition-colors h-16 resize-none"
            disabled={saving}
          />
        </div>

        {adjustError && (
          <div role="alert" className="flex items-center gap-2 bg-error-container text-on-error-container rounded-lg p-2.5 font-body-md text-body-md">
            <AlertCircle size={16} className="shrink-0" />
            <span>{adjustError}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={saving || !selectedProduct || !adjustQty}
          className="bg-secondary-container hover:bg-secondary-container/80 text-on-secondary-container font-label-lg text-label-lg font-bold rounded-xl py-2.5 flex items-center justify-center gap-2 transition-all active:scale-[0.98] shadow-md border border-secondary/30 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
        >
          {saving ? (
            <>
              <Loader2 size={18} className="animate-spin" /> Menyimpan...
            </>
          ) : (
            'SIMPAN PENYESUAIAN STOK'
          )}
        </button>
      </form>
    </div>
  );
}

interface StockHistoryTabProps {
  onToast: (msg: string, type: 'success' | 'error' | 'info') => void;
}

/**
 * Stock movement audit log and shrinkage loss summary cards.
 *
 * @param props.onToast Toast notification handler
 * @example <StockHistoryTab onToast={showToast} />
 */
export function StockHistoryTab({ onToast }: StockHistoryTabProps) {
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [loadingMovements, setLoadingMovements] = useState(false);
  const [shrinkageSummary, setShrinkageSummary] = useState<ShrinkageSummary[]>([]);
  const [loadingShrinkage, setLoadingShrinkage] = useState(false);

  const fetchMovements = useCallback(async () => {
    setLoadingMovements(true);
    try {
      const res = await fetch('/api/products/stock-movements');
      if (res.ok) {
        const data = await res.json();
        setMovements(data.items || []);
      } else {
        onToast('Gagal memuat riwayat stok.', 'error');
      }
    } catch {
      onToast('Koneksi database bermasalah.', 'error');
    } finally {
      setLoadingMovements(false);
    }
  }, [onToast]);

  const fetchShrinkageSummary = useCallback(async () => {
    setLoadingShrinkage(true);
    try {
      const res = await fetch('/api/products/shrinkage-summary');
      if (res.ok) {
        const data = await res.json();
        setShrinkageSummary(data.summary || []);
      }
    } catch {
      // non-fatal summary failure
    } finally {
      setLoadingShrinkage(false);
    }
  }, []);

  useDeferredEffect(() => {
    fetchMovements();
    fetchShrinkageSummary();
  }, [fetchMovements, fetchShrinkageSummary]);

  return (
    <div className="flex-1 flex flex-col bg-surface-container rounded-xl border border-outline-variant p-4 overflow-hidden">
      <div className="flex justify-between items-center mb-4 shrink-0">
        <div className="flex items-center gap-2">
          <History size={20} className="text-secondary" />
          <h2 className="font-headline-sm text-headline-sm text-on-surface font-bold">
            Riwayat Mutasi Stok
          </h2>
        </div>
        <button
          type="button"
          onClick={() => {
            fetchMovements();
            fetchShrinkageSummary();
          }}
          disabled={loadingMovements || loadingShrinkage}
          className="bg-surface-container-highest border border-outline-variant text-on-surface font-label-md text-label-md rounded-lg px-4 py-2 hover:bg-surface-container-high transition-colors disabled:opacity-40 cursor-pointer"
        >
          {loadingMovements || loadingShrinkage ? 'Loading...' : 'Refresh'}
        </button>
      </div>

      {/* Shrinkage Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-4 shrink-0">
        {(['damaged', 'expired', 'stolen'] as const).map(type => {
          const item = shrinkageSummary.find(s => s.movement_type === type) || {
            total_qty: 0,
            total_loss: 0,
          };
          const label = type === 'damaged' ? 'Barang Rusak' : type === 'expired' ? 'Kedaluwarsa' : 'Hilang / Dicuri';
          const colorClass = type === 'expired' ? 'text-warning' : 'text-error';
          const bgClass = type === 'expired'
            ? 'bg-warning-container border-warning/25'
            : 'bg-error-container border-error/25';

          return (
            <div key={type} className={`border rounded-xl p-3 flex flex-col gap-1 shadow-inner ${bgClass}`}>
              <span className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider">{label}</span>
              <div className="flex justify-between items-baseline mt-1">
                <span className="font-mono text-xs opacity-75">{Number(item.total_qty).toLocaleString('id-ID')} unit</span>
                <span className={`font-display-price text-base font-bold ${colorClass}`}>
                  Rp {Number(item.total_loss).toLocaleString('id-ID')}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      <div tabIndex={0} role="region" aria-label="Tabel riwayat mutasi stok" className="flex-1 responsive-table-region border border-outline-variant/30 rounded-lg bg-surface-dim">
        {loadingMovements ? (
          <div className="flex items-center justify-center h-48 text-on-surface-variant">
            <Loader2 size={24} className="animate-spin mr-2" /> Memuat riwayat mutasi...
          </div>
        ) : movements.length === 0 ? (
          <div className="flex items-center justify-center h-48 text-on-surface-variant">
            Belum ada catatan mutasi stok.
          </div>
        ) : (
          <table className="w-full text-left border-collapse font-label-md text-label-md">
            <thead>
              <tr className="bg-surface-container border-b border-outline-variant font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider sticky top-0 z-10">
                <th className="p-3 pl-4">Waktu</th>
                <th className="p-3">Barcode</th>
                <th className="p-3">Nama Produk</th>
                <th className="p-3 text-center">Tipe</th>
                <th className="p-3 text-center">Perubahan</th>
                <th className="p-3">Pencatat</th>
                <th className="p-3">Catatan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-outline-variant/20">
              {movements.map(m => (
                <tr key={m.id} className="hover:bg-surface-container-high/40 transition-colors">
                  <td className="p-3 pl-4 text-on-surface-variant text-[11px] font-mono leading-none">
                    {new Date(m.created_at).toLocaleDateString('id-ID')}<br />
                    <span className="opacity-55 text-[9px]">{new Date(m.created_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}</span>
                  </td>
                  <td className="p-3 font-mono text-[11px] opacity-75">{m.product_barcode}</td>
                  <td className="p-3 font-semibold text-on-surface">{m.product_name}</td>
                  <td className="p-3 text-center">
                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                      m.movement_type === 'sale'
                        ? 'bg-primary-container/20 text-primary border border-primary/25'
                        : m.movement_type === 'restock'
                          ? 'bg-success-container text-on-success-container border border-success/25'
                          : m.movement_type === 'damaged'
                            ? 'bg-error-container/20 text-error border border-error/20'
                            : m.movement_type === 'expired'
                              ? 'bg-warning-container text-on-warning-container border border-warning/25'
                              : m.movement_type === 'stolen'
                                ? 'bg-error-container text-on-error-container border border-error/25'
                                : 'bg-surface-container-highest text-on-surface-variant border border-outline-variant'
                    }`}>
                      {m.movement_type === 'sale' ? 'Sale' :
                       m.movement_type === 'restock' ? 'Restock' :
                       m.movement_type === 'damaged' ? 'Rusak' :
                       m.movement_type === 'expired' ? 'Expired' :
                       m.movement_type === 'stolen' ? 'Dicuri' : 'Adj'}
                    </span>
                  </td>
                  <td className="p-3 text-center">
                    <div className="flex flex-col items-center">
                      <span className={`font-bold font-mono ${Number(m.qty_change) > 0 ? 'text-emerald-400' : 'text-error'}`}>
                        {Number(m.qty_change) > 0 ? `+${Number(m.qty_change)}` : Number(m.qty_change)}
                      </span>
                      {['damaged', 'expired', 'stolen'].includes(m.movement_type) && m.cost_price && (
                        <span className="text-[9px] text-error/80 font-semibold leading-none mt-0.5">
                          Rugi: Rp {(Math.abs(Number(m.qty_change)) * Number(m.cost_price)).toLocaleString('id-ID')}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="p-3 text-on-surface-variant">{m.user_name || 'Kasir'}</td>
                  <td className="p-3 text-on-surface-variant max-w-[200px] truncate" title={m.note || ''}>
                    {m.note || '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
