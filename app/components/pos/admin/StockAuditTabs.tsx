"use client";

import React, { useState, useEffect, useCallback } from 'react';
import { Scale, History, X, AlertCircle, Loader2, ArrowRight, RefreshCw, Search, ChevronLeft, ChevronRight, Image as ImageIcon } from 'lucide-react';
import type { Product } from '../AdminWorkspace';
import type { ShrinkageSummary } from '@/types/api';
import { useDeferredEffect } from '@/lib/useDeferredEffect';
import ModalDialog from '@/components/ui/ModalDialog';

const SEARCH_DEBOUNCE_MS = 300;
const MIN_SEARCH_CHARS = 2;
const RECENT_ADJUSTMENTS_LIMIT = 6;
const RESTOCK_QUICK_CHIPS = [1, 5, 10, 24] as const;
const SHRINKAGE_QUICK_CHIPS = [1, 2, 5, 10] as const;
const ADJUSTMENT_QUICK_CHIPS = [-5, -1, 1, 5] as const;

type MovementTypeOption = 'restock' | 'adjustment' | 'damaged' | 'expired' | 'stolen';

function formatMovementLabel(type: string): string {
  switch (type) {
    case 'sale': return 'Penjualan';
    case 'restock': return 'Restok';
    case 'damaged': return 'Rusak';
    case 'expired': return 'Kedaluwarsa';
    case 'stolen': return 'Hilang';
    case 'void_return': return 'Batal';
    default: return 'Penyesuaian';
  }
}

function getMovementBadgeClass(type: string): string {
  switch (type) {
    case 'sale':
      return 'bg-surface-container-high text-on-surface border-outline-variant';
    case 'restock':
      return 'bg-success-container text-on-success-container border-success/25';
    case 'damaged':
    case 'stolen':
      return 'bg-error-container text-on-error-container border-error/25';
    case 'expired':
      return 'bg-warning-container text-on-warning-container border-warning/25';
    default:
      return 'bg-surface-container-high text-on-surface-variant border-outline-variant';
  }
}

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
  has_proof_image?: boolean;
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
  const [adjustType, setAdjustType] = useState<MovementTypeOption>('restock');
  const [adjustNote, setAdjustNote] = useState('');
  const [adjustError, setAdjustError] = useState('');
  const [saving, setSaving] = useState(false);

  const [recentAdjustments, setRecentAdjustments] = useState<StockMovement[]>([]);
  const [loadingRecent, setLoadingRecent] = useState(false);

  const fetchRecentAdjustments = useCallback(async () => {
    setLoadingRecent(true);
    try {
      const res = await fetch('/api/products/stock-movements');
      if (res.ok) {
        const data = await res.json();
        const items: StockMovement[] = (data.items || []).filter(
          (m: StockMovement) => m.movement_type !== 'sale'
        );
        setRecentAdjustments(items.slice(0, RECENT_ADJUSTMENTS_LIMIT));
      }
    } catch {
      // non-fatal sidebar history fetch
    } finally {
      setLoadingRecent(false);
    }
  }, []);

  useDeferredEffect(() => {
    void fetchRecentAdjustments();
  }, [fetchRecentAdjustments]);

  useEffect(() => {
    if (adjustSearch.trim().length < MIN_SEARCH_CHARS) {
      const timer = setTimeout(() => {
        setAdjustSuggestions([]);
      }, 0);
      return () => clearTimeout(timer);
    }
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/products?search=${encodeURIComponent(adjustSearch)}&limit=8`);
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

  const isShrinkageType = ['damaged', 'expired', 'stolen'].includes(adjustType);
  const parsedQty = adjustQty.trim() === '' ? Number.NaN : Number(adjustQty);
  const hasValidQty = Number.isFinite(parsedQty) && parsedQty !== 0;
  const effectiveDelta = hasValidQty
    ? isShrinkageType
      ? -Math.abs(parsedQty)
      : adjustType === 'restock'
        ? Math.abs(parsedQty)
        : parsedQty
    : 0;
  const currentStock = selectedProduct ? Number(selectedProduct.stock_qty) || 0 : 0;
  const projectedStock = currentStock + effectiveDelta;
  const isUnderflow = Boolean(selectedProduct && hasValidQty && projectedStock < 0);
  const unitCost = selectedProduct ? Number(selectedProduct.cost_price) || 0 : 0;
  const inventoryValueDelta = effectiveDelta * unitCost;

  const quickChips = isShrinkageType
    ? SHRINKAGE_QUICK_CHIPS
    : adjustType === 'restock'
      ? RESTOCK_QUICK_CHIPS
      : ADJUSTMENT_QUICK_CHIPS;

  const handleSubmitAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProduct) {
      setAdjustError('Harap pilih produk terlebih dahulu.');
      return;
    }
    if (!hasValidQty) {
      setAdjustError('Jumlah penyesuaian tidak boleh nol.');
      return;
    }
    if (adjustType === 'restock' && parsedQty < 0) {
      setAdjustError('Jumlah restok harus lebih besar dari 0.');
      return;
    }
    if (projectedStock < 0) {
      setAdjustError(`Stok tidak mencukupi. Stok saat ini ${currentStock} ${selectedProduct.unit}.`);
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
          qtyChange: adjustType === 'restock' ? Math.abs(parsedQty) : parsedQty,
          note: adjustNote.trim(),
        }),
      });

      if (res.ok) {
        onToast(`Penyesuaian stok produk "${selectedProduct.name}" berhasil disimpan.`, 'success');
        setSelectedProduct(null);
        setAdjustQty('');
        setAdjustNote('');
        onStockAdjusted?.();
        void fetchRecentAdjustments();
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

  return (
    <div id="stock-adjust-workspace" className="flex-1 min-w-0 overflow-y-auto h-full w-full">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* LEFT COLUMN (7/12): Adjustment Form */}
        <div className="xl:col-span-7 bg-surface-container rounded-xl border border-outline-variant p-5">
          <div className="flex items-start justify-between gap-3 mb-5 border-b border-outline-variant pb-3.5">
            <div className="flex items-center gap-2.5">
              <Scale size={18} className="text-on-surface-variant shrink-0" aria-hidden="true" />
              <div>
                <h2 className="text-base font-heading font-semibold text-on-surface">
                  Penyesuaian &amp; Restok Produk
                </h2>
                <p className="text-xs text-on-surface-variant mt-0.5">
                  Catat penambahan stok masuk, koreksi opname, atau barang rusak/kedaluwarsa secara tercatat.
                </p>
              </div>
            </div>
          </div>

          <form onSubmit={handleSubmitAdjustment} className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5 relative">
              <label htmlFor="stock-adjust-product-search" className="text-xs font-medium text-on-surface-variant">
                Cari produk *
              </label>
              {selectedProduct ? (
                <div className="flex justify-between items-center bg-surface-dim border border-outline-variant rounded-lg px-3.5 py-2.5 gap-3">
                  <div className="flex flex-col min-w-0">
                    <span className="font-semibold text-on-surface text-sm truncate" title={selectedProduct.name}>{selectedProduct.name}</span>
                    <span className="text-xs text-on-surface-variant font-mono tabular-nums">
                      {selectedProduct.barcode} · Stok saat ini: {currentStock.toLocaleString('id-ID')} {selectedProduct.unit} · Modal: Rp {unitCost.toLocaleString('id-ID')}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedProduct(null)}
                    aria-label="Hapus pilihan produk"
                    className="p-1.5 hover:bg-surface-container-high rounded-md text-on-surface-variant transition-colors cursor-pointer shrink-0"
                  >
                    <X size={15} />
                  </button>
                </div>
              ) : (
                <>
                  <input
                    id="stock-adjust-product-search"
                    type="text"
                    placeholder="Ketik minimal 2 karakter nama barang atau barcode..."
                    value={adjustSearch}
                    onChange={e => setAdjustSearch(e.target.value)}
                    className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3 py-2.5 text-on-surface text-sm focus:border-primary outline-none transition-colors placeholder:text-on-surface-variant/50"
                  />
                  {adjustSuggestions.length > 0 && (
                    <div className="absolute top-full left-0 right-0 z-50 bg-surface-container-lowest border border-outline-variant rounded-lg mt-1 py-1 max-h-56 overflow-y-auto">
                      {adjustSuggestions.map(p => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => handleSelectAdjustProduct(p)}
                          className="w-full flex justify-between items-center px-3.5 py-2.5 cursor-pointer hover:bg-surface-container-high text-xs transition-colors text-left gap-3"
                        >
                          <div className="flex flex-col min-w-0">
                            <span className="font-semibold text-on-surface truncate" title={p.name}>{p.name}</span>
                            <span className="text-[0.6875rem] text-on-surface-variant font-mono">{p.barcode}</span>
                          </div>
                          <span className="text-right font-mono font-medium text-on-surface-variant tabular-nums shrink-0">
                            Stok: {Number(p.stock_qty).toLocaleString('id-ID')} {p.unit}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-on-surface-variant">
                Tipe penyesuaian *
              </span>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:flex lg:flex-wrap gap-2">
                {([
                  { id: 'restock', label: 'Restok (+)' },
                  { id: 'adjustment', label: 'Opname (+/-)' },
                  { id: 'damaged', label: 'Rusak (-)' },
                  { id: 'expired', label: 'Kedaluwarsa (-)' },
                  { id: 'stolen', label: 'Hilang (-)' },
                ] as const).map(opt => (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={adjustType === opt.id}
                    onClick={() => {
                      setAdjustType(opt.id);
                      setAdjustError('');
                    }}
                    className={`border rounded-lg py-2 px-3 text-xs whitespace-nowrap transition-colors cursor-pointer text-center ${
                      adjustType === opt.id
                        ? 'bg-surface-container-highest border-outline text-on-surface font-semibold'
                        : 'bg-surface-dim border-outline-variant text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface font-medium'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="stock-adjust-qty" className="text-xs font-medium text-on-surface-variant">
                Jumlah perubahan stok *
              </label>
              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <input
                  id="stock-adjust-qty"
                  type="number"
                  step="any"
                  min={adjustType === 'restock' || isShrinkageType ? 0 : undefined}
                  placeholder={isShrinkageType ? 'Misal: 5' : adjustType === 'restock' ? 'Misal: 12' : 'Misal: -2 atau 5'}
                  value={adjustQty}
                  onChange={e => {
                    setAdjustQty(e.target.value);
                    setAdjustError('');
                  }}
                  className="flex-1 bg-surface-dim border border-outline-variant rounded-lg px-3 py-2.5 text-on-surface text-sm font-mono tabular-nums focus:border-primary outline-none transition-colors placeholder:text-on-surface-variant/50"
                  required
                  disabled={saving}
                />
                <div className="flex items-center gap-1.5 flex-wrap">
                  {quickChips.map(chip => (
                    <button
                      key={chip}
                      type="button"
                      disabled={saving}
                      onClick={() => {
                        setAdjustQty(String(chip));
                        setAdjustError('');
                      }}
                      className={`px-2.5 py-2 rounded-lg text-xs font-mono border transition-colors cursor-pointer ${
                        adjustQty === String(chip)
                          ? 'bg-surface-container-highest border-outline text-on-surface font-semibold'
                          : 'bg-surface-dim border-outline-variant text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface'
                      }`}
                    >
                      {chip > 0 && adjustType !== 'damaged' && adjustType !== 'expired' && adjustType !== 'stolen'
                        ? `+${chip}`
                        : chip}
                    </button>
                  ))}
                </div>
              </div>
              <span className="text-xs text-on-surface-variant">
                {isShrinkageType
                  ? 'Nilai akan otomatis dicatat sebagai pengurang stok dan beban kerugian penyusutan.'
                  : adjustType === 'restock'
                    ? 'Masukkan jumlah unit baru yang diterima ke rak atau gudang.'
                    : 'Gunakan tanda minus (-) untuk mengurangi atau angka positif untuk menambah stok opname.'}
              </span>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="stock-adjust-note" className="text-xs font-medium text-on-surface-variant">
                Catatan penyesuaian
              </label>
              <textarea
                id="stock-adjust-note"
                placeholder="Keterangan tambahan (misal: Faktur kulakan distributor, kemasan bocor, hasil cek opname)"
                value={adjustNote}
                onChange={e => setAdjustNote(e.target.value)}
                className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2.5 text-on-surface text-sm focus:border-primary outline-none transition-colors h-20 resize-y placeholder:text-on-surface-variant/50"
                disabled={saving}
              />
            </div>

            {(adjustError || isUnderflow) && (
              <div role="alert" className="flex items-center gap-2 bg-error-container text-on-error-container border border-error/25 rounded-lg p-3 text-xs font-medium">
                <AlertCircle size={15} className="shrink-0" aria-hidden="true" />
                <span>
                  {adjustError || `Stok tidak mencukupi. Maksimal pengurangan adalah ${currentStock} ${selectedProduct?.unit}.`}
                </span>
              </div>
            )}

            <div className="flex justify-end pt-1">
              <button
                type="submit"
                disabled={saving || !selectedProduct || !hasValidQty || isUnderflow}
                className="w-full sm:w-auto sm:min-w-[200px] px-5 bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold rounded-lg py-2.5 flex items-center justify-center gap-2 transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                {saving ? (
                  <>
                    <Loader2 size={15} className="animate-spin" aria-hidden="true" /> Menyimpan...
                  </>
                ) : (
                  'Simpan Penyesuaian'
                )}
              </button>
            </div>
          </form>
        </div>

        {/* RIGHT COLUMN (5/12): Live Stock Impact Preview + Recent Manual Adjustments */}
        <div className="xl:col-span-5 flex flex-col gap-4">
          {/* Card 1: Live Impact Preview */}
          <div className="bg-surface-container rounded-xl border border-outline-variant p-5 flex flex-col gap-3.5">
            <div className="flex items-center justify-between gap-2 border-b border-outline-variant pb-3">
              <h3 className="text-sm font-semibold text-on-surface">Pratinjau Dampak Stok</h3>
              <span className={`px-2 py-0.5 rounded text-[0.6875rem] font-medium border ${getMovementBadgeClass(adjustType)}`}>
                {formatMovementLabel(adjustType)}
              </span>
            </div>

            {selectedProduct ? (
              <>
                <div className="flex flex-col gap-0.5 min-w-0">
                  <span className="text-sm font-semibold text-on-surface line-clamp-2 break-words" title={selectedProduct.name}>{selectedProduct.name}</span>
                  <span className="text-xs font-mono text-on-surface-variant break-all">{selectedProduct.barcode}</span>
                </div>

                <div className="grid grid-cols-3 bg-surface-dim border border-outline-variant rounded-lg divide-x divide-outline-variant">
                  <div className="p-3 flex flex-col gap-1">
                    <span className="text-[0.6875rem] text-on-surface-variant">Stok saat ini</span>
                    <span className="font-mono text-base font-bold text-on-surface tabular-nums">
                      {currentStock.toLocaleString('id-ID')}
                    </span>
                    <span className="text-[0.6875rem] text-on-surface-variant">{selectedProduct.unit}</span>
                  </div>
                  <div className="p-3 flex flex-col gap-1">
                    <span className="text-[0.6875rem] text-on-surface-variant">Perubahan</span>
                    <span
                      className={`font-mono text-base font-bold tabular-nums ${
                        !hasValidQty
                          ? 'text-on-surface-variant'
                          : effectiveDelta > 0
                            ? 'text-success'
                            : 'text-error'
                      }`}
                    >
                      {!hasValidQty
                        ? '0'
                        : effectiveDelta > 0
                          ? `+${effectiveDelta.toLocaleString('id-ID')}`
                          : effectiveDelta.toLocaleString('id-ID')}
                    </span>
                    <span className="text-[0.6875rem] text-on-surface-variant">{selectedProduct.unit}</span>
                  </div>
                  <div className="p-3 flex flex-col gap-1">
                    <span className="text-[0.6875rem] text-on-surface-variant">Proyeksi akhir</span>
                    <span
                      className={`font-mono text-base font-bold tabular-nums flex items-center gap-1 ${
                        isUnderflow ? 'text-error' : 'text-on-surface'
                      }`}
                    >
                      <ArrowRight size={13} className="text-on-surface-variant shrink-0" aria-hidden="true" />
                      {projectedStock.toLocaleString('id-ID')}
                    </span>
                    <span className="text-[0.6875rem] text-on-surface-variant">{selectedProduct.unit}</span>
                  </div>
                </div>

                <div className="flex items-center justify-between text-xs pt-1 border-t border-outline-variant/60">
                  <span className="text-on-surface-variant">
                    {isShrinkageType ? 'Estimasi beban penyusutan' : 'Estimasi perubahan nilai stok'}
                  </span>
                  <span
                    className={`font-mono font-semibold tabular-nums ${
                      !hasValidQty
                        ? 'text-on-surface-variant'
                        : inventoryValueDelta < 0
                          ? 'text-error'
                          : 'text-success'
                    }`}
                  >
                    {inventoryValueDelta > 0 ? '+' : inventoryValueDelta < 0 ? '- ' : ''}
                    Rp {Math.abs(Math.round(inventoryValueDelta)).toLocaleString('id-ID')}
                  </span>
                </div>
              </>
            ) : (
              <div className="bg-surface-dim border border-outline-variant rounded-lg p-3.5 text-xs text-on-surface-variant flex flex-col gap-2 leading-relaxed">
                <p className="font-medium text-on-surface">Pilih produk di sebelah kiri untuk melihat kalkulasi stok langsung.</p>
                <ul className="space-y-1 list-disc list-inside">
                  <li><strong className="text-on-surface font-medium">Restok (+)</strong> menambah stok dan memperbarui valuasi aset persediaan.</li>
                  <li><strong className="text-on-surface font-medium">Opname (+/-)</strong> menyamakan stok sistem dengan stok fisik rak.</li>
                  <li><strong className="text-on-surface font-medium">Rusak / Kedaluwarsa / Hilang</strong> otomatis masuk beban penyusutan di Laba Rugi.</li>
                </ul>
              </div>
            )}
          </div>

          {/* Card 2: Recent Manual Adjustments */}
          <div className="bg-surface-container rounded-xl border border-outline-variant p-5 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2 border-b border-outline-variant pb-3">
              <div className="flex items-center gap-2">
                <History size={15} className="text-on-surface-variant" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-on-surface">Penyesuaian Terakhir</h3>
              </div>
              <button
                type="button"
                onClick={() => void fetchRecentAdjustments()}
                disabled={loadingRecent}
                aria-label="Muat ulang penyesuaian terakhir"
                className="p-1.5 rounded-md bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-on-surface-variant hover:text-on-surface transition-colors cursor-pointer disabled:opacity-40"
              >
                <RefreshCw size={13} className={loadingRecent ? 'animate-spin' : ''} aria-hidden="true" />
              </button>
            </div>

            {loadingRecent && recentAdjustments.length === 0 ? (
              <div className="flex items-center justify-center py-8 text-xs text-on-surface-variant gap-2">
                <Loader2 size={15} className="animate-spin" aria-hidden="true" />
                <span>Memuat mutasi terakhir...</span>
              </div>
            ) : recentAdjustments.length === 0 ? (
              <div className="py-6 text-center text-xs text-on-surface-variant bg-surface-dim border border-outline-variant rounded-lg">
                Belum ada riwayat penyesuaian stok manual.
              </div>
            ) : (
              <div className="divide-y divide-outline-variant/50 border border-outline-variant rounded-lg bg-surface-dim overflow-hidden">
                {recentAdjustments.map(m => (
                  <div key={m.id} className="px-3 py-2.5 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-on-surface truncate" title={m.product_name}>{m.product_name}</div>
                      <div className="flex items-center gap-1.5 mt-0.5 text-[0.6875rem] text-on-surface-variant">
                        <span className={`px-1.5 py-0.5 rounded border text-[0.6875rem] font-medium ${getMovementBadgeClass(m.movement_type)}`}>
                          {formatMovementLabel(m.movement_type)}
                        </span>
                        <span className="font-mono tabular-nums">
                          {new Date(m.created_at).toLocaleDateString('id-ID')} {new Date(m.created_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>
                    </div>
                    <span
                      className={`font-mono font-semibold tabular-nums shrink-0 ${
                        Number(m.qty_change) > 0 ? 'text-success' : 'text-error'
                      }`}
                    >
                      {Number(m.qty_change) > 0 ? `+${Number(m.qty_change)}` : Number(m.qty_change)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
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
const HISTORY_PAGE_SIZE = 50;

export function StockHistoryTab({ onToast }: StockHistoryTabProps) {
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [loadingMovements, setLoadingMovements] = useState(false);
  const [totalMovements, setTotalMovements] = useState(0);
  const [offset, setOffset] = useState(0);
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [shrinkageSummary, setShrinkageSummary] = useState<ShrinkageSummary[]>([]);
  const [loadingShrinkage, setLoadingShrinkage] = useState(false);
  const [proofModalOpen, setProofModalOpen] = useState(false);
  const [loadingProof, setLoadingProof] = useState(false);
  const [proofError, setProofError] = useState('');
  const [proofPreview, setProofPreview] = useState<{
    product_name: string;
    product_barcode: string;
    qty_change: number;
    note: string | null;
    user_name: string | null;
    created_at: string;
    proof_image_data: string;
  } | null>(null);

  const handleOpenProof = useCallback(async (movementId: string) => {
    setProofModalOpen(true);
    setLoadingProof(true);
    setProofError('');
    setProofPreview(null);
    try {
      const res = await fetch(`/api/products/stock-movements/${movementId}/proof`, {
        cache: 'no-store',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setProofError(data?.error?.message || 'Gagal memuat foto bukti penerimaan.');
        return;
      }
      setProofPreview(data);
    } catch {
      setProofError('Koneksi bermasalah saat memuat foto bukti.');
    } finally {
      setLoadingProof(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setOffset(0);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const fetchMovements = useCallback(async (nextOffset = 0, nextType = 'all', nextSearch = '') => {
    setLoadingMovements(true);
    try {
      const qs = new URLSearchParams({
        limit: String(HISTORY_PAGE_SIZE),
        offset: String(nextOffset),
      });
      if (nextType && nextType !== 'all') qs.set('type', nextType);
      if (nextSearch) qs.set('search', nextSearch);

      const res = await fetch(`/api/products/stock-movements?${qs.toString()}`);
      if (res.ok) {
        const data = await res.json();
        const items: StockMovement[] = Array.isArray(data.items) ? data.items : [];
        setMovements(items);
        setTotalMovements(typeof data.total === 'number' ? data.total : items.length);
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
    void fetchMovements(offset, typeFilter, debouncedSearch);
  }, [fetchMovements, offset, typeFilter, debouncedSearch]);

  useDeferredEffect(() => {
    void fetchShrinkageSummary();
  }, [fetchShrinkageSummary]);

  const totalPages = Math.max(1, Math.ceil(totalMovements / HISTORY_PAGE_SIZE));
  const currentPage = Math.floor(offset / HISTORY_PAGE_SIZE) + 1;
  const displayFrom = totalMovements === 0 ? 0 : offset + 1;
  const displayTo = Math.min(offset + movements.length, totalMovements);

  return (
    <div className="flex-1 min-w-0 flex flex-col bg-surface-container rounded-xl border border-outline-variant p-3.5 sm:p-4 lg:overflow-hidden">
      <div className="flex justify-between items-center mb-3 sm:mb-4 shrink-0 gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <History size={18} className="text-on-surface-variant shrink-0" aria-hidden="true" />
          <h2 className="text-base sm:text-lg font-heading font-semibold text-on-surface truncate">
            Riwayat Mutasi Stok
          </h2>
        </div>
        <button
          type="button"
          onClick={() => {
            void fetchMovements(offset, typeFilter, debouncedSearch);
            void fetchShrinkageSummary();
          }}
          disabled={loadingMovements || loadingShrinkage}
          className="bg-surface-container-high border border-outline-variant text-on-surface text-xs font-semibold rounded-lg px-3.5 py-2 hover:bg-surface-container-highest transition-colors disabled:opacity-40 cursor-pointer shrink-0 whitespace-nowrap"
        >
          {loadingMovements || loadingShrinkage ? 'Memuat...' : 'Muat Ulang'}
        </button>
      </div>

      {/* Shrinkage Summary Strip (Flat Stripe-style) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 bg-surface-container-low border border-outline-variant rounded-xl divide-y sm:divide-y-0 sm:divide-x divide-outline-variant mb-3 shrink-0 print-surface">
        {(['damaged', 'expired', 'stolen'] as const).map(type => {
          const item = shrinkageSummary.find(s => s.movement_type === type) || {
            total_qty: 0,
            total_loss: 0,
          };
          const label = type === 'damaged' ? 'Barang rusak' : type === 'expired' ? 'Kedaluwarsa' : 'Hilang / dicuri';
          const hasLoss = Number(item.total_loss) > 0;
          const colorClass = !hasLoss ? 'text-on-surface' : type === 'expired' ? 'text-warning' : 'text-error';

          return (
            <div key={type} className="px-3.5 py-2.5 sm:px-4 sm:py-3 flex flex-col gap-1">
              <span className="text-xs font-medium text-on-surface-variant">{label}</span>
              <div className="flex justify-between items-baseline mt-0.5 gap-2">
                <span className="font-mono text-xs text-on-surface-variant tabular-nums">{Number(item.total_qty).toLocaleString('id-ID')} unit</span>
                <span className={`font-mono text-base font-bold tabular-nums ${colorClass}`}>
                  Rp {Number(item.total_loss).toLocaleString('id-ID')}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Search & Movement Type Filter Toolbar */}
      <div className="flex flex-wrap items-center gap-2 mb-3 shrink-0">
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant pointer-events-none" aria-hidden="true" />
          <input
            id="stock-history-search"
            name="stock_history_search"
            type="text"
            value={searchInput}
            onChange={e => setSearchInput(e.target.value)}
            placeholder="Cari produk, barcode, ref, atau catatan..."
            aria-label="Cari riwayat mutasi stok"
            className="w-full bg-surface-dim border border-outline-variant rounded-lg pl-8 pr-3 py-1.5 text-xs text-on-surface focus:border-primary outline-none"
          />
        </div>
        <select
          aria-label="Filter tipe mutasi stok"
          value={typeFilter}
          onChange={e => {
            setTypeFilter(e.target.value);
            setOffset(0);
          }}
          className="bg-surface-dim border border-outline-variant rounded-lg px-2.5 py-1.5 text-xs text-on-surface focus:border-primary outline-none"
        >
          <option value="all">Semua Tipe</option>
          <option value="sale">Penjualan</option>
          <option value="restock">Restok</option>
          <option value="adjustment">Penyesuaian</option>
          <option value="void_return">Batal / Void</option>
          <option value="damaged">Rusak</option>
          <option value="expired">Kedaluwarsa</option>
          <option value="stolen">Hilang</option>
        </select>
        <span className="text-[0.6875rem] text-on-surface-variant ml-auto tabular-nums">
          Total: {totalMovements.toLocaleString('id-ID')} mutasi
        </span>
      </div>

      <div className="lg:flex-1 lg:min-h-0 border border-outline-variant rounded-lg bg-surface-dim lg:overflow-hidden flex flex-col">
        {loadingMovements ? (
          <div className="flex items-center justify-center h-48 text-on-surface-variant text-xs">
            <Loader2 size={20} className="animate-spin mr-2" aria-hidden="true" /> Memuat riwayat mutasi...
          </div>
        ) : movements.length === 0 ? (
          <div className="flex items-center justify-center h-48 text-on-surface-variant text-sm">
            Belum ada catatan mutasi stok.
          </div>
        ) : (
          <>
            {/* Mobile Stacked Cards (<768px) */}
            <div className="md:hidden flex flex-col divide-y divide-outline-variant/40">
              {movements.map(m => (
                <article key={m.id} className="fahinex-deferred-row p-3.5 flex flex-col gap-2 bg-surface-container-low/40">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-sm text-on-surface leading-snug line-clamp-2 break-words" title={m.product_name}>{m.product_name}</div>
                      <div className="font-mono text-[0.6875rem] text-on-surface-variant mt-0.5 tabular-nums">
                        {m.product_barcode} · {new Date(m.created_at).toLocaleDateString('id-ID')}{' '}
                        {new Date(m.created_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                      </div>
                    </div>
                    <span className={`font-semibold font-mono text-sm tabular-nums shrink-0 ${Number(m.qty_change) > 0 ? 'text-success' : 'text-error'}`}>
                      {Number(m.qty_change) > 0 ? `+${Number(m.qty_change)}` : Number(m.qty_change)}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className={`px-2 py-0.5 rounded text-[0.6875rem] font-medium border ${
                      m.movement_type === 'sale'
                        ? 'bg-surface-container-high text-on-surface border-outline-variant'
                        : m.movement_type === 'restock'
                          ? 'bg-success-container text-on-success-container border-success/25'
                          : m.movement_type === 'damaged'
                            ? 'bg-error-container text-on-error-container border-error/25'
                            : m.movement_type === 'expired'
                              ? 'bg-warning-container text-on-warning-container border-warning/25'
                              : m.movement_type === 'stolen'
                                ? 'bg-error-container text-on-error-container border-error/25'
                                : 'bg-surface-container-high text-on-surface-variant border-outline-variant'
                    }`}>
                      {m.movement_type === 'sale' ? 'Penjualan' :
                       m.movement_type === 'restock' ? 'Restok' :
                       m.movement_type === 'damaged' ? 'Rusak' :
                       m.movement_type === 'expired' ? 'Kedaluwarsa' :
                       m.movement_type === 'stolen' ? 'Hilang' :
                       m.movement_type === 'void_return' ? 'Batal' : 'Penyesuaian'}
                    </span>
                    <span className="text-on-surface-variant max-w-[10rem] truncate" title={m.user_name || 'Kasir'}>Oleh: {m.user_name || 'Kasir'}</span>
                  </div>
                  {m.note && (
                    <p className="text-xs text-on-surface-variant break-words border-t border-outline-variant/30 pt-1.5">
                      {m.note}
                    </p>
                  )}
                  {m.has_proof_image && (
                    <button
                      type="button"
                      onClick={() => void handleOpenProof(m.id)}
                      className="self-start inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-outline-variant bg-surface-container hover:bg-surface-container-high text-primary dark:text-signal-teal text-xs font-semibold cursor-pointer"
                    >
                      <ImageIcon size={13} aria-hidden="true" />
                      <span>Lihat Bukti</span>
                    </button>
                  )}
                </article>
              ))}
            </div>

            {/* Tablet & Desktop Table (>=768px) */}
            <div tabIndex={0} role="region" aria-label="Tabel riwayat mutasi stok" className="hidden md:block flex-1 responsive-table-region h-full">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-surface-container text-xs font-medium text-on-surface-variant">
                    <th className="py-2.5 pl-3.5 pr-2 whitespace-nowrap">Waktu</th>
                    <th className="py-2.5 px-2 whitespace-nowrap">Barcode</th>
                    <th className="py-2.5 px-2 min-w-[9rem]">Nama produk</th>
                    <th className="py-2.5 px-2 text-center whitespace-nowrap">Tipe</th>
                    <th className="py-2.5 px-2 text-center whitespace-nowrap">Perubahan</th>
                    <th className="py-2.5 px-2 whitespace-nowrap">Pencatat</th>
                    <th className="py-2.5 pl-2 pr-3.5 max-w-[14rem]">Catatan</th>
                    <th className="py-2.5 pr-3.5 text-center whitespace-nowrap">Bukti</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-outline-variant/40">
                  {movements.map(m => (
                    <tr key={m.id} className="fahinex-deferred-row hover:bg-surface-container-high/50 transition-colors">
                      <td className="p-3 pl-4 text-on-surface-variant text-[0.6875rem] font-mono leading-snug tabular-nums whitespace-nowrap">
                        <div>{new Date(m.created_at).toLocaleDateString('id-ID')}</div>
                        <div>{new Date(m.created_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}</div>
                      </td>
                      <td className="p-3 font-mono text-[0.6875rem] text-on-surface-variant whitespace-nowrap">{m.product_barcode}</td>
                      <td className="p-3 font-semibold text-on-surface text-xs">
                        <div className="max-w-[16rem] truncate" title={m.product_name}>{m.product_name}</div>
                      </td>
                      <td className="p-3 text-center whitespace-nowrap">
                        <span className={`px-2 py-0.5 rounded text-[0.6875rem] font-medium border ${
                          m.movement_type === 'sale'
                            ? 'bg-surface-container-high text-on-surface border-outline-variant'
                            : m.movement_type === 'restock'
                              ? 'bg-success-container text-on-success-container border-success/25'
                              : m.movement_type === 'damaged'
                                ? 'bg-error-container text-on-error-container border-error/25'
                                : m.movement_type === 'expired'
                                  ? 'bg-warning-container text-on-warning-container border-warning/25'
                                  : m.movement_type === 'stolen'
                                    ? 'bg-error-container text-on-error-container border-error/25'
                                    : 'bg-surface-container-high text-on-surface-variant border-outline-variant'
                        }`}>
                          {m.movement_type === 'sale' ? 'Penjualan' :
                           m.movement_type === 'restock' ? 'Restok' :
                           m.movement_type === 'damaged' ? 'Rusak' :
                           m.movement_type === 'expired' ? 'Kedaluwarsa' :
                           m.movement_type === 'stolen' ? 'Hilang' :
                           m.movement_type === 'void_return' ? 'Batal' : 'Penyesuaian'}
                        </span>
                      </td>
                      <td className="p-3 text-center whitespace-nowrap">
                        <div className="flex flex-col items-center">
                          <span className={`font-semibold font-mono tabular-nums ${Number(m.qty_change) > 0 ? 'text-success' : 'text-error'}`}>
                            {Number(m.qty_change) > 0 ? `+${Number(m.qty_change)}` : Number(m.qty_change)}
                          </span>
                          {['damaged', 'expired', 'stolen'].includes(m.movement_type) && m.cost_price && (
                            <span className="text-[0.6875rem] text-error font-medium leading-tight mt-0.5 tabular-nums">
                              Rugi: Rp {(Math.abs(Number(m.qty_change)) * Number(m.cost_price)).toLocaleString('id-ID')}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="p-3 text-on-surface-variant">
                        <div className="max-w-[11rem] truncate" title={m.user_name || 'Kasir'}>{m.user_name || 'Kasir'}</div>
                      </td>
                      <td className="p-3 text-on-surface-variant max-w-[14rem] whitespace-normal break-words" title={m.note || ''}>
                        {m.note || '—'}
                      </td>
                      <td className="p-3 pr-3.5 text-center whitespace-nowrap">
                        {m.has_proof_image ? (
                          <button
                            type="button"
                            onClick={() => void handleOpenProof(m.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-outline-variant bg-surface-container hover:bg-surface-container-high text-primary dark:text-signal-teal text-[0.6875rem] font-semibold cursor-pointer"
                          >
                            <ImageIcon size={12} aria-hidden="true" />
                            <span>Lihat Bukti</span>
                          </button>
                        ) : (
                          <span className="text-on-surface-variant/50">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* Pagination Bar */}
      {totalMovements > HISTORY_PAGE_SIZE && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 shrink-0 text-xs text-on-surface-variant">
          <span className="tabular-nums">
            Menampilkan {displayFrom.toLocaleString('id-ID')}–{displayTo.toLocaleString('id-ID')} dari {totalMovements.toLocaleString('id-ID')} mutasi
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={loadingMovements || offset <= 0}
              onClick={() => setOffset(o => Math.max(0, o - HISTORY_PAGE_SIZE))}
              className="px-2.5 py-1.5 rounded-lg border border-outline-variant bg-surface-container-low hover:bg-surface-container-high text-on-surface inline-flex items-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <ChevronLeft size={13} aria-hidden="true" />
              <span>Sebelumnya</span>
            </button>
            <span className="font-mono px-2 tabular-nums">
              {currentPage}/{totalPages}
            </span>
            <button
              type="button"
              disabled={loadingMovements || offset + HISTORY_PAGE_SIZE >= totalMovements}
              onClick={() => setOffset(o => o + HISTORY_PAGE_SIZE)}
              className="px-2.5 py-1.5 rounded-lg border border-outline-variant bg-surface-container-low hover:bg-surface-container-high text-on-surface inline-flex items-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <span>Berikutnya</span>
              <ChevronRight size={13} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
      {/* Proof of Receipt Photo Preview Modal */}
      <ModalDialog
        id="stock-proof-preview-dialog"
        open={proofModalOpen}
        onClose={() => setProofModalOpen(false)}
        title="Bukti Penerimaan Barang"
        subtitle={proofPreview ? `${proofPreview.product_name} (${proofPreview.product_barcode})` : undefined}
        icon={<ImageIcon size={18} className="text-signal-teal" aria-hidden="true" />}
        maxWidth="36rem"
        footer={
          <button
            type="button"
            onClick={() => setProofModalOpen(false)}
            className="px-4 py-2 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-on-surface text-xs font-semibold cursor-pointer"
          >
            Tutup
          </button>
        }
      >
        {loadingProof ? (
          <div className="py-12 flex items-center justify-center gap-2 text-xs text-on-surface-variant">
            <Loader2 size={18} className="animate-spin" aria-hidden="true" />
            <span>Memuat foto bukti...</span>
          </div>
        ) : proofError ? (
          <div role="alert" className="p-3 rounded-lg border border-error/30 bg-error-container text-on-error-container text-xs flex items-center gap-2">
            <AlertCircle size={15} className="shrink-0" aria-hidden="true" />
            <span>{proofError}</span>
          </div>
        ) : proofPreview ? (
          <div className="flex flex-col gap-3">
            <div className="rounded-xl overflow-hidden border border-outline-variant bg-surface-dim flex items-center justify-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={proofPreview.proof_image_data}
                alt={`Foto bukti penerimaan ${proofPreview.product_name}`}
                className="w-full max-h-[60dvh] object-contain"
              />
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs text-on-surface-variant bg-surface-container-low rounded-lg border border-outline-variant p-3">
              <div>
                <div className="text-[0.6875rem]">Perubahan Stok</div>
                <div className="font-mono font-semibold text-success tabular-nums">
                  {proofPreview.qty_change > 0 ? `+${proofPreview.qty_change}` : proofPreview.qty_change}
                </div>
              </div>
              <div>
                <div className="text-[0.6875rem]">Dicatat Oleh</div>
                <div className="font-semibold text-on-surface truncate">
                  {proofPreview.user_name || 'Staf Gudang'}
                </div>
              </div>
              <div className="col-span-2">
                <div className="text-[0.6875rem]">Waktu &amp; Catatan</div>
                <div className="text-on-surface break-words">
                  {new Date(proofPreview.created_at).toLocaleString('id-ID')}
                  {proofPreview.note ? ` · ${proofPreview.note}` : ''}
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </ModalDialog>
    </div>
  );
}
