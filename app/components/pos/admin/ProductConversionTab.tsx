"use client";

import { useDeferredEffect } from '@/lib/useDeferredEffect';
import type { ConversionMap } from '@/types/api';
import React, { useState, useCallback, useMemo, useRef, useEffect } from 'react';
import { RefreshCw, Scale, X, Plus, AlertCircle, Loader2, Trash2, ChevronDown, Search } from 'lucide-react';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import { sanitizeNumericFieldInput } from '@/lib/pos/product-input-validation';
import { Product } from '../AdminWorkspace';

interface ProductConversionTabProps {
  products: Product[];
  fetchProducts: (query?: string) => Promise<void>;
  onToast: (msg: string, type: 'success' | 'error') => void;
}

const LOCAL_SUGGESTION_LIMIT = 12;
const REMOTE_SEARCH_DEBOUNCE_MS = 300;

interface ProductSearchComboboxProps {
  id: string;
  label: string;
  placeholder: string;
  products: Product[];
  selectedProduct: Product | null;
  disabled?: boolean;
  compact?: boolean;
  onSelect: (product: Product) => void;
  onClear: () => void;
}

function ProductSearchCombobox({
  id,
  label,
  placeholder,
  products,
  selectedProduct,
  disabled = false,
  compact = false,
  onSelect,
  onClear,
}: ProductSearchComboboxProps) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState(0);
  const [remoteItems, setRemoteItems] = useState<Product[]>([]);
  const [searchingRemote, setSearchingRemote] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const localMatches = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = !q
      ? products
      : products.filter(
          p =>
            p.name.toLowerCase().includes(q) ||
            (p.barcode || '').toLowerCase().includes(q)
        );
    return list.slice(0, LOCAL_SUGGESTION_LIMIT);
  }, [products, query]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!open || trimmed.length < 2) {
      return;
    }
    const timer = setTimeout(async () => {
      setSearchingRemote(true);
      try {
        const res = await fetch(`/api/products?search=${encodeURIComponent(trimmed)}&limit=10`);
        if (res.ok) {
          const data = await res.json();
          setRemoteItems(Array.isArray(data.items) ? data.items : []);
        }
      } catch {
        // Keep local matches if remote search fails
      } finally {
        setSearchingRemote(false);
      }
    }, REMOTE_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query, open]);

  const suggestions = useMemo(() => {
    const merged: Product[] = [];
    const seen = new Set<string>();
    for (const item of [...localMatches, ...remoteItems]) {
      if (!item?.id || seen.has(item.id)) continue;
      seen.add(item.id);
      merged.push(item);
      if (merged.length >= LOCAL_SUGGESTION_LIMIT) break;
    }
    return merged;
  }, [localMatches, remoteItems]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const choose = (prod: Product) => {
    onSelect(prod);
    setQuery('');
    setOpen(false);
    setRemoteItems([]);
    setHighlightedIdx(0);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        setHighlightedIdx(0);
      } else if (suggestions.length > 0) {
        setHighlightedIdx(prev => (prev + 1) % suggestions.length);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (open && suggestions.length > 0) {
        setHighlightedIdx(prev => (prev - 1 + suggestions.length) % suggestions.length);
      }
    } else if (e.key === 'Enter' && open && suggestions.length > 0) {
      e.preventDefault();
      const target = suggestions[Math.min(highlightedIdx, suggestions.length - 1)];
      if (target) choose(target);
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  return (
    <div ref={containerRef} className="flex flex-col gap-1.5 relative text-left">
      <label htmlFor={id} className="text-xs font-medium text-on-surface-variant">
        {label}
      </label>

      {selectedProduct ? (
        <div
          className={`flex justify-between items-center gap-2 border border-outline-variant rounded-lg ${
            compact ? 'bg-surface-container px-2.5 py-2 text-xs' : 'bg-surface-dim p-3'
          }`}
        >
          <div className="flex flex-col min-w-0">
            <span
              className={`font-semibold text-on-surface truncate ${compact ? 'text-xs' : 'text-sm'}`}
              title={selectedProduct.name}
            >
              {selectedProduct.name}
            </span>
            {!compact && (
              <span className="text-xs text-on-surface-variant font-mono tabular-nums">
                {selectedProduct.barcode} · Stok: {Number(selectedProduct.stock_qty)} {selectedProduct.unit}
              </span>
            )}
          </div>
          <button
            type="button"
            disabled={disabled}
            onClick={onClear}
            aria-label={`Hapus pilihan ${label}`}
            className="p-1 hover:bg-surface-container-high rounded text-on-surface-variant hover:text-error transition-colors cursor-pointer shrink-0 disabled:opacity-40"
          >
            <X size={compact ? 14 : 15} />
          </button>
        </div>
      ) : (
        <div className="relative">
          <Search
            size={14}
            className="absolute left-2.5 top-1/2 -translate-y-1/2 text-on-surface-variant pointer-events-none"
            aria-hidden="true"
          />
          <input
            id={id}
            name={id}
            type="text"
            role="combobox"
            aria-expanded={open}
            aria-autocomplete="list"
            aria-controls={`${id}-listbox`}
            disabled={disabled}
            placeholder={placeholder}
            value={query}
            onFocus={() => setOpen(true)}
            onChange={e => {
              setQuery(e.target.value);
              setOpen(true);
              setHighlightedIdx(0);
            }}
            onKeyDown={handleKeyDown}
            className={`w-full border border-outline-variant rounded-lg pl-8 pr-8 text-on-surface focus:border-primary outline-none transition-colors ${
              compact ? 'bg-surface-container py-2 text-xs' : 'bg-surface-dim py-2 text-sm'
            }`}
          />
          <button
            type="button"
            tabIndex={-1}
            disabled={disabled}
            aria-label={`Tampilkan daftar ${label}`}
            onMouseDown={e => e.preventDefault()}
            onClick={() => setOpen(prev => !prev)}
            className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded text-on-surface-variant hover:text-on-surface cursor-pointer"
          >
            <ChevronDown
              size={14}
              className={`transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
          </button>

          {open && (
            <div
              id={`${id}-listbox`}
              role="listbox"
              aria-label={`Daftar pilihan ${label}`}
              className="absolute top-full left-0 right-0 z-50 bg-surface-container-lowest border border-outline-variant rounded-lg mt-1 py-1 max-h-56 overflow-y-auto shadow-lg"
            >
              {suggestions.length === 0 ? (
                <div className="px-3 py-2.5 text-xs text-on-surface-variant flex items-center gap-2">
                  {searchingRemote ? (
                    <>
                      <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                      <span>Mencari produk...</span>
                    </>
                  ) : (
                    <span>Produk tidak ditemukan. Coba kata kunci atau barcode lain.</span>
                  )}
                </div>
              ) : (
                suggestions.map((p, idx) => (
                  <button
                    key={p.id}
                    type="button"
                    role="option"
                    aria-selected={idx === highlightedIdx}
                    onMouseDown={e => e.preventDefault()}
                    onMouseEnter={() => setHighlightedIdx(idx)}
                    onClick={() => choose(p)}
                    className={`w-full flex justify-between items-center gap-2 px-3 py-2 text-left text-xs transition-colors cursor-pointer ${
                      idx === highlightedIdx
                        ? 'bg-primary-container text-on-primary-container'
                        : 'hover:bg-surface-container-high text-on-surface'
                    }`}
                  >
                    <div className="flex flex-col min-w-0">
                      <span className="font-semibold truncate" title={p.name}>
                        {p.name}
                      </span>
                      <span className="text-[0.6875rem] opacity-75 font-mono truncate">
                        {p.barcode}
                      </span>
                    </div>
                    <span className="font-mono text-[0.6875rem] opacity-80 shrink-0 whitespace-nowrap tabular-nums">
                      Stok: {Number(p.stock_qty)} {p.unit}
                    </span>
                  </button>
                ))
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Manual & automatic unit-conversion tab (e.g. Bungkus → Batangan / Dus → Pcs).
 * Uses immediate local combobox dropdowns backed by `products` plus server fallback.
 */
export default function ProductConversionTab({
  products,
  fetchProducts,
  onToast,
}: ProductConversionTabProps) {
  const [saving, setSaving] = useState(false);
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const [deletingMap, setDeletingMap] = useState(false);

  // Manual Conversion states
  const [selectedSourceProduct, setSelectedSourceProduct] = useState<Product | null>(null);
  const [selectedDestProduct, setSelectedDestProduct] = useState<Product | null>(null);
  const [convertSourceQty, setConvertSourceQty] = useState('1');
  const [convertRatio, setConvertRatio] = useState('');
  const [convertNote, setConvertNote] = useState('');
  const [convertError, setConvertError] = useState('');

  // Auto-Conversion Maps state
  const [conversionMaps, setConversionMaps] = useState<ConversionMap[]>([]);
  const [loadingConversionMaps, setLoadingConversionMaps] = useState(false);
  const [mapError, setMapError] = useState('');

  // Map creation fields
  const [mapSourceProduct, setMapSourceProduct] = useState<Product | null>(null);
  const [mapDestProduct, setMapDestProduct] = useState<Product | null>(null);
  const [mapRatio, setMapRatio] = useState('');
  const [mapAutoConvert, setMapAutoConvert] = useState(true);

  // Quick split quantities
  const [quickConvertQtys, setQuickConvertQtys] = useState<Record<string, string>>({});

  const fetchConversionMaps = useCallback(async () => {
    setLoadingConversionMaps(true);
    try {
      const res = await fetch('/api/products/conversion-map');
      if (res.ok) {
        const data = await res.json();
        setConversionMaps(data.items || []);
      } else {
        onToast('Gagal memuat peta konversi.', 'error');
      }
    } catch {
      onToast('Koneksi bermasalah saat memuat peta konversi.', 'error');
    } finally {
      setLoadingConversionMaps(false);
    }
  }, [onToast]);

  useDeferredEffect(() => {
    void fetchConversionMaps();
  }, [fetchConversionMaps]);

  // Auto-fill destination product and ratio if source product is already mapped
  useDeferredEffect(() => {
    if (selectedSourceProduct && conversionMaps.length > 0) {
      const match = conversionMaps.find(m => m.source_product_id === selectedSourceProduct.id);
      if (match) {
        setSelectedDestProduct({
          id: match.dest_product_id,
          name: match.dest_name,
          barcode: match.dest_barcode,
          unit: match.dest_unit,
          stock_qty: match.dest_stock,
          category: '',
          cost_price: '0',
          sell_price: '0',
          reorder_threshold: '0',
        });
        setConvertRatio(String(match.conversion_ratio));
      }
    }
  }, [selectedSourceProduct, conversionMaps]);

  const handleSubmitConversion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSourceProduct || !selectedDestProduct) {
      setConvertError('Harap pilih produk asal dan produk tujuan dari daftar.');
      return;
    }
    const sourceQtyNum = Number(convertSourceQty);
    const ratioNum = Number(convertRatio);
    if (!Number.isFinite(sourceQtyNum) || sourceQtyNum <= 0) {
      setConvertError('Jumlah produk asal harus lebih besar dari 0.');
      return;
    }
    if (!Number.isFinite(ratioNum) || ratioNum <= 0) {
      setConvertError('Rasio konversi harus lebih besar dari 0.');
      return;
    }
    if (Number(selectedSourceProduct.stock_qty) < sourceQtyNum) {
      setConvertError(`Stok produk asal tidak mencukupi (Tersedia: ${selectedSourceProduct.stock_qty}).`);
      return;
    }

    setSaving(true);
    setConvertError('');

    try {
      const res = await fetch('/api/products/convert-stock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceProductId: selectedSourceProduct.id,
          destProductId: selectedDestProduct.id,
          sourceQty: sourceQtyNum,
          ratio: ratioNum,
          note: convertNote.trim() || undefined,
        }),
      });

      if (res.ok) {
        onToast(
          `Berhasil mengonversi ${sourceQtyNum} ${selectedSourceProduct.name} menjadi ${sourceQtyNum * ratioNum} ${selectedDestProduct.name}.`,
          'success'
        );
        setSelectedSourceProduct(null);
        setSelectedDestProduct(null);
        setConvertSourceQty('1');
        setConvertRatio('');
        setConvertNote('');
        void fetchProducts();
        void fetchConversionMaps();
      } else {
        const err = await res.json();
        setConvertError(err.error?.message || 'Gagal memproses konversi.');
      }
    } catch {
      setConvertError('Koneksi database bermasalah.');
    } finally {
      setSaving(false);
    }
  };

  const handleSubmitConversionMap = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mapSourceProduct || !mapDestProduct || !mapRatio) {
      setMapError('Pilih produk kemasan besar, satuan eceran, dan isi rasio konversi.');
      return;
    }
    const ratioNum = Number(mapRatio);
    if (!Number.isFinite(ratioNum) || ratioNum <= 0) {
      setMapError('Rasio konversi harus berupa angka positif.');
      return;
    }
    setSaving(true);
    setMapError('');

    try {
      const res = await fetch('/api/products/conversion-map', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source_product_id: mapSourceProduct.id,
          dest_product_id: mapDestProduct.id,
          conversion_ratio: ratioNum,
          auto_convert: mapAutoConvert,
        }),
      });

      if (res.ok) {
        onToast('Peta konversi berhasil disimpan.', 'success');
        setMapSourceProduct(null);
        setMapDestProduct(null);
        setMapRatio('');
        setMapAutoConvert(true);
        void fetchConversionMaps();
      } else {
        const err = await res.json();
        setMapError(err.error?.message || err.error || 'Gagal menyimpan peta konversi.');
      }
    } catch {
      setMapError('Koneksi database bermasalah.');
    } finally {
      setSaving(false);
    }
  };

  const handleQuickConvert = async (map: ConversionMap) => {
    const qtyStr = quickConvertQtys[map.id] || '1';
    const sourceQtyNum = Number(qtyStr);
    const ratioNum = Number(map.conversion_ratio);

    if (!Number.isFinite(sourceQtyNum) || sourceQtyNum <= 0) {
      onToast('Jumlah harus lebih besar dari 0.', 'error');
      return;
    }
    if (Number(map.source_stock) < sourceQtyNum) {
      onToast(`Stok ${map.source_name} tidak mencukupi (Tersedia: ${map.source_stock}).`, 'error');
      return;
    }

    setSaving(true);
    try {
      const res = await fetch('/api/products/convert-stock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceProductId: map.source_product_id,
          destProductId: map.dest_product_id,
          sourceQty: sourceQtyNum,
          ratio: ratioNum,
          note: 'Konversi cepat dari tabel peta',
        }),
      });

      if (res.ok) {
        onToast(
          `Berhasil mengonversi ${sourceQtyNum} ${map.source_name} menjadi ${sourceQtyNum * ratioNum} ${map.dest_name}.`,
          'success'
        );
        setQuickConvertQtys(prev => ({ ...prev, [map.id]: '1' }));
        void fetchProducts();
        void fetchConversionMaps();
      } else {
        const err = await res.json();
        onToast(err.error?.message || 'Gagal memproses konversi.', 'error');
      }
    } catch {
      onToast('Koneksi database bermasalah.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const confirmDeleteConversionMap = async () => {
    if (!deleteTargetId) return;
    setDeletingMap(true);
    try {
      const res = await fetch('/api/products/conversion-map', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: deleteTargetId }),
      });
      if (res.ok) {
        onToast('Peta konversi berhasil dihapus.', 'success');
        void fetchConversionMaps();
      } else {
        onToast('Gagal menghapus peta konversi.', 'error');
      }
    } catch {
      onToast('Koneksi bermasalah saat menghapus.', 'error');
    } finally {
      setDeletingMap(false);
      setDeleteTargetId(null);
    }
  };

  const manualReady = Boolean(selectedSourceProduct && selectedDestProduct && convertSourceQty && convertRatio);
  const mapReady = Boolean(mapSourceProduct && mapDestProduct && mapRatio);

  return (
    <section
      id="product-conversion-tab-container"
      className="flex-1 min-w-0 flex flex-col xl:flex-row gap-3.5 overflow-y-auto xl:overflow-hidden h-full w-full"
    >
      {/* LEFT: Manual Conversion */}
      <div className="w-full xl:w-[400px] bg-surface-container-lowest rounded-xl border border-outline-variant p-4 sm:p-5 flex flex-col shrink-0 overflow-visible xl:overflow-y-auto">
        <div className="flex items-center gap-2 mb-4 shrink-0 border-b border-outline-variant pb-3">
          <RefreshCw size={16} className="text-on-surface-variant" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-on-surface">
            Konversi Manual (Bungkus ke Eceran)
          </h3>
        </div>

        <form onSubmit={handleSubmitConversion} className="flex flex-col gap-4 overflow-visible relative z-20">
          <ProductSearchCombobox
            id="conv-source-search"
            label="Produk asal (bungkus / dus) *"
            placeholder="Klik atau ketik nama / barcode..."
            products={products}
            selectedProduct={selectedSourceProduct}
            disabled={saving}
            onSelect={p => {
              setSelectedSourceProduct(p);
              setConvertError('');
            }}
            onClear={() => setSelectedSourceProduct(null)}
          />

          <ProductSearchCombobox
            id="conv-dest-search"
            label="Produk tujuan (batangan / satuan) *"
            placeholder="Klik atau ketik nama / barcode..."
            products={products}
            selectedProduct={selectedDestProduct}
            disabled={saving}
            onSelect={p => {
              setSelectedDestProduct(p);
              setConvertError('');
            }}
            onClear={() => setSelectedDestProduct(null)}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="conv-source-qty" className="text-xs font-medium text-on-surface-variant">
                Jumlah bungkus *
              </label>
              <input
                id="conv-source-qty"
                name="conversion_source_qty"
                type="text"
                inputMode="numeric"
                value={convertSourceQty}
                onChange={e =>
                  setConvertSourceQty(sanitizeNumericFieldInput(e.target.value, { kind: 'quantity' }).digits)
                }
                className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-on-surface text-sm font-mono focus:border-primary outline-none transition-colors"
                required
                disabled={saving}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="conv-ratio" className="text-xs font-medium text-on-surface-variant">
                Rasio (isi per kemasan) *
              </label>
              <input
                id="conv-ratio"
                name="conversion_ratio"
                type="text"
                inputMode="numeric"
                placeholder="Misal: 12"
                value={convertRatio}
                onChange={e =>
                  setConvertRatio(sanitizeNumericFieldInput(e.target.value, { kind: 'quantity' }).digits)
                }
                className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-on-surface text-sm font-mono focus:border-primary outline-none transition-colors"
                required
                disabled={saving}
              />
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="conv-note" className="text-xs font-medium text-on-surface-variant">
              Catatan opsional
            </label>
            <input
              id="conv-note"
              name="conversion_note"
              type="text"
              placeholder="Misal: Buka bungkus baru"
              value={convertNote}
              onChange={e => setConvertNote(e.target.value)}
              className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-on-surface text-sm focus:border-primary outline-none transition-colors"
              disabled={saving}
            />
          </div>

          {selectedSourceProduct && selectedDestProduct && convertSourceQty && convertRatio && (
            <div className="bg-surface-container-low border border-outline-variant rounded-lg p-3 flex flex-col gap-1 text-xs">
              <span className="font-semibold text-on-surface">Pratinjau konversi</span>
              <p className="text-on-surface-variant">
                Mengurangi <strong className="text-error tabular-nums">{convertSourceQty} {selectedSourceProduct.unit}</strong> dari {selectedSourceProduct.name}
              </p>
              <p className="text-on-surface-variant">
                Menambah <strong className="text-success tabular-nums">{(Number(convertSourceQty) * Number(convertRatio)) || 0} {selectedDestProduct.unit}</strong> ke {selectedDestProduct.name}
              </p>
            </div>
          )}

          {convertError && (
            <div role="alert" className="flex items-center gap-2 bg-error-container text-on-error-container border border-error/25 rounded-lg p-3 text-xs font-medium">
              <AlertCircle size={15} className="shrink-0" aria-hidden="true" />
              <span>{convertError}</span>
            </div>
          )}

          {!manualReady && (
            <p className="text-[0.6875rem] text-on-surface-variant leading-snug">
              Pilih produk asal &amp; tujuan dari daftar dropdown lalu isi rasio untuk mengaktifkan tombol proses.
            </p>
          )}

          <button
            type="submit"
            disabled={saving || !manualReady}
            className="bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold rounded-lg py-2.5 flex items-center justify-center gap-2 transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer w-full"
          >
            {saving ? <Loader2 size={16} className="animate-spin" /> : 'Proses Konversi'}
          </button>
        </form>
      </div>

      {/* RIGHT: Auto-Conversion Maps */}
      <div className="flex-1 min-h-[28rem] xl:min-h-0 flex flex-col bg-surface-container rounded-xl border border-outline-variant p-4 sm:p-5 overflow-visible xl:overflow-hidden">
        <div className="flex items-center gap-2 mb-4 shrink-0 border-b border-outline-variant pb-3">
          <Scale size={16} className="text-on-surface-variant" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-on-surface">
            Peta Konversi Otomatis
          </h3>
        </div>

        {/* Create Map Form */}
        <form
          onSubmit={handleSubmitConversionMap}
          className="bg-surface-dim border border-outline-variant rounded-xl p-4 mb-4 flex flex-col gap-3 shrink-0 overflow-visible relative z-20"
        >
          <span className="font-semibold text-xs text-on-surface">Hubungkan produk &amp; pecah otomatis</span>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <ProductSearchCombobox
              id="map-source-search"
              label="Produk kemasan besar *"
              placeholder="Misal: Rokok Bungkus"
              products={products}
              selectedProduct={mapSourceProduct}
              disabled={saving}
              compact
              onSelect={p => {
                setMapSourceProduct(p);
                setMapError('');
              }}
              onClear={() => setMapSourceProduct(null)}
            />

            <ProductSearchCombobox
              id="map-dest-search"
              label="Produk satuan eceran *"
              placeholder="Misal: Rokok Batangan"
              products={products}
              selectedProduct={mapDestProduct}
              disabled={saving}
              compact
              onSelect={p => {
                setMapDestProduct(p);
                setMapError('');
              }}
              onClear={() => setMapDestProduct(null)}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <div className="flex flex-col gap-1.5 sm:col-span-2 text-left">
              <label htmlFor="map-conversion-ratio" className="text-xs font-medium text-on-surface-variant">
                Rasio konversi (1 kemasan = N satuan) *
              </label>
              <input
                id="map-conversion-ratio"
                name="map_conversion_ratio"
                type="text"
                inputMode="numeric"
                placeholder="Misal: 12"
                value={mapRatio}
                onChange={e =>
                  setMapRatio(sanitizeNumericFieldInput(e.target.value, { kind: 'quantity' }).digits)
                }
                className="bg-surface-container border border-outline-variant rounded-lg px-3 py-2 text-xs font-mono text-on-surface focus:border-primary outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={saving || !mapReady}
              className="bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-on-surface text-xs font-semibold rounded-lg py-2 flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Plus size={14} aria-hidden="true" /> Hubungkan
            </button>
          </div>

          {mapError && (
            <div role="alert" className="text-xs text-error font-medium flex items-center gap-1.5">
              <AlertCircle size={13} aria-hidden="true" /> {mapError}
            </div>
          )}
        </form>

        {/* Maps List Table */}
        <div tabIndex={0} role="region" aria-label="Daftar pemetaan konversi produk" className="flex-1 min-h-[12rem] responsive-table-region border border-outline-variant rounded-lg bg-surface-dim">
          {loadingConversionMaps ? (
            <div className="flex items-center justify-center py-12 text-on-surface-variant text-xs">
              <Loader2 size={15} className="animate-spin mr-1.5" aria-hidden="true" /> Memuat...
            </div>
          ) : conversionMaps.length === 0 ? (
            <div className="text-center py-12 text-on-surface-variant text-xs">
              Belum ada peta konversi otomatis yang terdaftar.
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-surface-container border-b border-outline-variant text-xs font-medium text-on-surface-variant sticky top-0 z-10">
                  <th className="p-2.5 pl-4">Produk kemasan</th>
                  <th className="p-2.5">Rasio</th>
                  <th className="p-2.5">Produk eceran</th>
                  <th className="p-2.5 text-center">Otomatis</th>
                  <th className="p-2.5 text-center">Konversi cepat</th>
                  <th className="p-2.5 text-center w-16">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant/40">
                {conversionMaps.map(m => (
                  <tr key={m.id} className="hover:bg-surface-container-high/50 transition-colors">
                    <td className="p-2.5 pl-4">
                      <div className="max-w-[14rem] truncate font-semibold text-on-surface text-xs" title={m.source_name}>
                        {m.source_name}
                      </div>
                      <div className="text-[0.6875rem] text-on-surface-variant font-mono tabular-nums whitespace-nowrap">
                        Stok: <strong className="text-on-surface">{Number(m.source_stock)}</strong> {m.source_unit}
                      </div>
                    </td>
                    <td className="p-2.5 font-mono text-xs font-semibold text-on-surface tabular-nums whitespace-nowrap">
                      1 → {m.conversion_ratio}
                    </td>
                    <td className="p-2.5">
                      <div className="max-w-[14rem] truncate font-semibold text-on-surface text-xs" title={m.dest_name}>
                        {m.dest_name}
                      </div>
                      <div className="text-[0.6875rem] text-on-surface-variant font-mono tabular-nums whitespace-nowrap">
                        Stok: <strong className="text-on-surface">{Number(m.dest_stock)}</strong> {m.dest_unit}
                      </div>
                    </td>
                    <td className="p-2.5 text-center">
                      <span className="bg-success-container text-on-success-container border border-success/25 px-2 py-0.5 rounded text-[0.6875rem] font-medium leading-none">
                        Aktif
                      </span>
                    </td>
                    <td className="p-2.5">
                      <div className="flex items-center justify-center gap-1.5">
                        <input
                          id={`quick-convert-qty-${m.id}`}
                          name={`quick_convert_qty_${m.id}`}
                          type="number"
                          min="1"
                          aria-label={`Jumlah pecah ${m.source_name}`}
                          value={quickConvertQtys[m.id] || '1'}
                          onChange={e => setQuickConvertQtys(prev => ({ ...prev, [m.id]: e.target.value }))}
                          className="w-14 bg-surface-container border border-outline-variant rounded-md px-1.5 py-1 text-center font-medium font-mono text-xs text-on-surface focus:border-primary outline-none"
                          title="Jumlah bungkus yang ingin dikonversi"
                        />
                        <button
                          type="button"
                          onClick={() => handleQuickConvert(m)}
                          disabled={saving}
                          className="bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-on-surface rounded-md px-2.5 py-1 font-medium text-xs flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                          title="Konversi instan"
                        >
                          <RefreshCw size={11} className={saving ? 'animate-spin' : ''} aria-hidden="true" />
                          Pecah
                        </button>
                      </div>
                    </td>
                    <td className="p-2.5 text-center">
                      <button
                        type="button"
                        onClick={() => setDeleteTargetId(m.id)}
                        aria-label={`Hapus peta konversi ${m.source_name}`}
                        className="p-1.5 hover:bg-error-container hover:text-on-error-container rounded-md text-on-surface-variant transition-colors cursor-pointer"
                        title="Hapus peta konversi"
                      >
                        <Trash2 size={13} aria-hidden="true" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <ConfirmDialog
        id="conversion-confirm-dialog"
        open={Boolean(deleteTargetId)}
        title="Hapus Peta Konversi?"
        description="Hubungan konversi otomatis ini akan dihapus permanen. Produk asal dan tujuan tetap aman."
        confirmLabel="Hapus Peta"
        tone="danger"
        busy={deletingMap}
        onConfirm={confirmDeleteConversionMap}
        onCancel={() => setDeleteTargetId(null)}
      />
    </section>
  );
}
