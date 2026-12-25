"use client";

import { useDeferredEffect } from '@/lib/useDeferredEffect';
import type { ConversionMap } from '@/types/api';
import React, { useState, useCallback } from 'react';
import { RefreshCw, Scale, X, Plus, AlertCircle, Loader2, Trash2 } from 'lucide-react';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import { Product } from '../AdminWorkspace';

interface ProductConversionTabProps {
  products: Product[];
  fetchProducts: (query?: string) => Promise<void>;
  onToast: (msg: string, type: 'success' | 'error') => void;
}

export default function ProductConversionTab({
  fetchProducts,
  onToast
}: ProductConversionTabProps) {
  const [saving, setSaving] = useState(false);
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const [deletingMap, setDeletingMap] = useState(false);

  // Manual Conversion states
  const [sourceSearch, setSourceSearch] = useState('');
  const [sourceSuggestions, setSourceSuggestions] = useState<Product[]>([]);
  const [selectedSourceProduct, setSelectedSourceProduct] = useState<Product | null>(null);

  const [destSearch, setDestSearch] = useState('');
  const [destSuggestions, setDestSuggestions] = useState<Product[]>([]);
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

  // Map search fields
  const [mapSourceSearch, setMapSourceSearch] = useState('');
  const [mapSourceSuggestions, setMapSourceSuggestions] = useState<Product[]>([]);
  const [mapDestSearch, setMapDestSearch] = useState('');
  const [mapDestSuggestions, setMapDestSuggestions] = useState<Product[]>([]);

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

  // Load maps on mount
  useDeferredEffect(() => {
    fetchConversionMaps();
  }, [fetchConversionMaps]);

  // Lookups for manual conversion source
  useDeferredEffect(() => {
    if (sourceSearch.trim().length < 2) {
      setSourceSuggestions([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/products?search=${encodeURIComponent(sourceSearch)}&limit=5`);
        if (res.ok) {
          const data = await res.json();
          setSourceSuggestions(data.items || []);
        }
      } catch (err) {
        console.error(err);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [sourceSearch]);

  // Lookups for manual conversion destination
  useDeferredEffect(() => {
    if (destSearch.trim().length < 2) {
      setDestSuggestions([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/products?search=${encodeURIComponent(destSearch)}&limit=5`);
        if (res.ok) {
          const data = await res.json();
          setDestSuggestions(data.items || []);
        }
      } catch (err) {
        console.error(err);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [destSearch]);

  // Lookups for mapping creation source
  useDeferredEffect(() => {
    if (mapSourceSearch.trim().length < 2) {
      setMapSourceSuggestions([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/products?search=${encodeURIComponent(mapSourceSearch)}&limit=5`);
        if (res.ok) {
          const data = await res.json();
          setMapSourceSuggestions(data.items || []);
        }
      } catch (err) {
        console.error(err);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [mapSourceSearch]);

  // Lookups for mapping creation destination
  useDeferredEffect(() => {
    if (mapDestSearch.trim().length < 2) {
      setMapDestSuggestions([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/products?search=${encodeURIComponent(mapDestSearch)}&limit=5`);
        if (res.ok) {
          const data = await res.json();
          setMapDestSuggestions(data.items || []);
        }
      } catch (err) {
        console.error(err);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [mapDestSearch]);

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
          category: '', cost_price: '0', sell_price: '0', reorder_threshold: '0',
        });
        setConvertRatio(match.conversion_ratio.toString());
      }
    }
  }, [selectedSourceProduct, conversionMaps]);

  const handleSubmitConversion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSourceProduct || !selectedDestProduct) {
      setConvertError('Harap pilih produk asal dan produk tujuan.');
      return;
    }
    const sourceQtyNum = Number(convertSourceQty);
    const ratioNum = Number(convertRatio);
    if (isNaN(sourceQtyNum) || sourceQtyNum <= 0) {
      setConvertError('Jumlah produk asal harus lebih besar dari 0.');
      return;
    }
    if (isNaN(ratioNum) || ratioNum <= 0) {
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
        onToast(`Berhasil mengonversi ${sourceQtyNum} ${selectedSourceProduct.name} menjadi ${sourceQtyNum * ratioNum} ${selectedDestProduct.name}.`, 'success');
        setSelectedSourceProduct(null);
        setSelectedDestProduct(null);
        setConvertSourceQty('1');
        setConvertRatio('');
        setConvertNote('');
        fetchProducts();
        fetchConversionMaps();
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
      setMapError('Harap lengkapi semua kolom wajib.');
      return;
    }
    const ratioNum = Number(mapRatio);
    if (isNaN(ratioNum) || ratioNum <= 0) {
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
        fetchConversionMaps();
      } else {
        const err = await res.json();
        setMapError(err.error || 'Gagal menyimpan peta konversi.');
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

    if (isNaN(sourceQtyNum) || sourceQtyNum <= 0) {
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
        onToast(`Berhasil mengonversi ${sourceQtyNum} ${map.source_name} menjadi ${sourceQtyNum * ratioNum} ${map.dest_name}.`, 'success');
        setQuickConvertQtys(prev => ({ ...prev, [map.id]: '1' }));
        fetchProducts();
        fetchConversionMaps();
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

  const handleDeleteConversionMap = (id: string) => {
    setDeleteTargetId(id);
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
        fetchConversionMaps();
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

  return (
    <section id="product-conversion-tab-container" className="flex-1 min-w-0 flex flex-col xl:flex-row gap-3.5 overflow-y-auto xl:overflow-hidden h-full w-full">
      {/* LEFT: Manual Conversion */}
      <div className="w-full xl:w-[400px] bg-surface-container-lowest rounded-xl border border-outline-variant p-4 sm:p-5 flex flex-col shrink-0 overflow-y-auto">
        <div className="flex items-center gap-2 mb-4 shrink-0 border-b border-outline-variant pb-3">
          <RefreshCw size={16} className="text-on-surface-variant" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-on-surface">
            Konversi Manual (Bungkus ke Eceran)
          </h3>
        </div>

        <form onSubmit={handleSubmitConversion} className="flex flex-col gap-4">
          {/* Source Product Search */}
          <div className="flex flex-col gap-1.5 relative">
            <label htmlFor="conv-source-search" className="text-xs font-medium text-on-surface-variant">
              Produk asal (bungkus / dus) *
            </label>
            {selectedSourceProduct ? (
              <div className="flex justify-between items-center gap-2 bg-surface-dim border border-outline-variant rounded-lg p-3">
                <div className="flex flex-col min-w-0">
                  <span className="font-semibold text-on-surface text-sm truncate" title={selectedSourceProduct.name}>{selectedSourceProduct.name}</span>
                  <span className="text-xs text-on-surface-variant font-mono tabular-nums">
                    {selectedSourceProduct.barcode} · Stok: {Number(selectedSourceProduct.stock_qty)} {selectedSourceProduct.unit}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedSourceProduct(null)}
                  aria-label="Hapus pilihan produk asal"
                  className="p-1 hover:bg-surface-container-high rounded text-on-surface-variant transition-colors cursor-pointer shrink-0"
                >
                  <X size={15} />
                </button>
              </div>
            ) : (
              <>
                <input
                  id="conv-source-search"
                  name="conversion_source_search"
                  type="text"
                  placeholder="Cari produk asal..."
                  value={sourceSearch}
                  onChange={e => setSourceSearch(e.target.value)}
                  className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-on-surface text-sm focus:border-primary outline-none transition-colors"
                />
                {sourceSuggestions.length > 0 && (
                  <div className="absolute top-full left-0 right-0 z-50 bg-surface-container-lowest border border-outline-variant rounded-lg mt-1 py-1 max-h-48 overflow-y-auto">
                    {sourceSuggestions.map(p => (
                      <div
                        key={p.id}
                        onClick={() => {
                          setSelectedSourceProduct(p);
                          setSourceSearch('');
                          setSourceSuggestions([]);
                          setConvertError('');
                        }}
                        className="flex justify-between items-center gap-2 px-3.5 py-2 cursor-pointer hover:bg-surface-container-high text-xs transition-colors"
                      >
                        <div className="flex flex-col text-left min-w-0">
                          <span className="font-semibold text-on-surface truncate" title={p.name}>{p.name}</span>
                          <span className="text-[0.6875rem] text-on-surface-variant font-mono">{p.barcode}</span>
                        </div>
                        <span className="text-right font-medium text-on-surface-variant tabular-nums shrink-0 whitespace-nowrap">Stok: {Number(p.stock_qty)} {p.unit}</span>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Destination Product Search */}
          <div className="flex flex-col gap-1.5 relative">
            <label htmlFor="conv-dest-search" className="text-xs font-medium text-on-surface-variant">
              Produk tujuan (batangan / satuan) *
            </label>
            {selectedDestProduct ? (
              <div className="flex justify-between items-center gap-2 bg-surface-dim border border-outline-variant rounded-lg p-3">
                <div className="flex flex-col min-w-0">
                  <span className="font-semibold text-on-surface text-sm truncate" title={selectedDestProduct.name}>{selectedDestProduct.name}</span>
                  <span className="text-xs text-on-surface-variant font-mono tabular-nums">
                    {selectedDestProduct.barcode} · Stok: {Number(selectedDestProduct.stock_qty)} {selectedDestProduct.unit}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedDestProduct(null)}
                  aria-label="Hapus pilihan produk tujuan"
                  className="p-1 hover:bg-surface-container-high rounded text-on-surface-variant transition-colors cursor-pointer shrink-0"
                >
                  <X size={15} />
                </button>
              </div>
            ) : (
              <>
                <input
                  id="conv-dest-search"
                  name="conversion_dest_search"
                  type="text"
                  placeholder="Cari produk tujuan..."
                  value={destSearch}
                  onChange={e => setDestSearch(e.target.value)}
                  className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-on-surface text-sm focus:border-primary outline-none transition-colors"
                />
                {destSuggestions.length > 0 && (
                  <div className="absolute top-full left-0 right-0 z-50 bg-surface-container-lowest border border-outline-variant rounded-lg mt-1 py-1 max-h-48 overflow-y-auto">
                    {destSuggestions.map(p => (
                      <div
                        key={p.id}
                        onClick={() => {
                          setSelectedDestProduct(p);
                          setDestSearch('');
                          setDestSuggestions([]);
                          setConvertError('');
                        }}
                        className="flex justify-between items-center gap-2 px-3.5 py-2 cursor-pointer hover:bg-surface-container-high text-xs transition-colors"
                      >
                        <div className="flex flex-col text-left min-w-0">
                          <span className="font-semibold text-on-surface truncate" title={p.name}>{p.name}</span>
                          <span className="text-[0.6875rem] text-on-surface-variant font-mono">{p.barcode}</span>
                        </div>
                        <span className="text-right font-medium text-on-surface-variant tabular-nums shrink-0 whitespace-nowrap">Stok: {Number(p.stock_qty)} {p.unit}</span>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Conversion Values */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="conv-source-qty" className="text-xs font-medium text-on-surface-variant">Jumlah bungkus *</label>
              <input
                id="conv-source-qty"
                name="conversion_source_qty"
                type="number"
                min="1"
                value={convertSourceQty}
                onChange={e => setConvertSourceQty(e.target.value)}
                className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-on-surface text-sm font-mono focus:border-primary outline-none transition-colors"
                required
                disabled={saving}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="conv-ratio" className="text-xs font-medium text-on-surface-variant">Rasio (isi per kemasan) *</label>
              <input
                id="conv-ratio"
                name="conversion_ratio"
                type="number"
                min="1"
                placeholder="Misal: 12"
                value={convertRatio}
                onChange={e => setConvertRatio(e.target.value)}
                className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-on-surface text-sm font-mono focus:border-primary outline-none transition-colors"
                required
                disabled={saving}
              />
            </div>
          </div>

          {/* Notes */}
          <div className="flex flex-col gap-1.5">
            <label htmlFor="conv-note" className="text-xs font-medium text-on-surface-variant">Catatan opsional</label>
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

          {/* Preview */}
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

          <button
            type="submit"
            disabled={saving || !selectedSourceProduct || !selectedDestProduct || !convertSourceQty || !convertRatio}
            className="bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold rounded-lg py-2.5 flex items-center justify-center gap-2 transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer w-full"
          >
            {saving ? <Loader2 size={16} className="animate-spin" /> : 'Proses Konversi'}
          </button>
        </form>
      </div>

      {/* RIGHT: Auto-Conversion Maps */}
      <div className="flex-1 flex flex-col bg-surface-container rounded-xl border border-outline-variant p-4 sm:p-5 overflow-hidden">
        <div className="flex items-center gap-2 mb-4 shrink-0 border-b border-outline-variant pb-3">
          <Scale size={16} className="text-on-surface-variant" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-on-surface">
            Peta Konversi Otomatis
          </h3>
        </div>

        {/* Create Map Form */}
        <form onSubmit={handleSubmitConversionMap} className="bg-surface-dim border border-outline-variant rounded-xl p-4 mb-4 flex flex-col gap-3 shrink-0">
          <span className="font-semibold text-xs text-on-surface">Hubungkan produk &amp; pecah otomatis</span>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* Source Product */}
            <div className="flex flex-col gap-1.5 relative text-left">
              <label htmlFor="map-source-search" className="text-xs font-medium text-on-surface-variant">Produk kemasan besar *</label>
              {mapSourceProduct ? (
                <div className="flex justify-between items-center gap-2 bg-surface-container border border-outline-variant rounded-lg px-2.5 py-2 text-xs">
                  <span className="font-semibold text-on-surface min-w-0 truncate" title={mapSourceProduct.name}>{mapSourceProduct.name}</span>
                  <button type="button" onClick={() => setMapSourceProduct(null)} aria-label="Hapus produk kemasan besar" className="text-on-surface-variant hover:text-error shrink-0 cursor-pointer"><X size={14} /></button>
                </div>
              ) : (
                <>
                  <input
                    id="map-source-search"
                    name="map_source_search"
                    type="text"
                    placeholder="Misal: Rokok Bungkus"
                    value={mapSourceSearch}
                    onChange={e => setMapSourceSearch(e.target.value)}
                    className="bg-surface-container border border-outline-variant rounded-lg px-3 py-2 text-xs text-on-surface focus:border-primary outline-none w-full"
                  />
                  {mapSourceSuggestions.length > 0 && (
                    <div className="absolute top-full left-0 right-0 z-50 bg-surface-container-lowest border border-outline-variant rounded-lg mt-1 py-1 max-h-36 overflow-y-auto">
                      {mapSourceSuggestions.map(p => (
                        <div
                          key={p.id}
                          onClick={() => {
                            setMapSourceProduct(p);
                            setMapSourceSearch('');
                            setMapSourceSuggestions([]);
                            setMapError('');
                          }}
                          className="px-3 py-1.5 cursor-pointer hover:bg-surface-container-high text-xs transition-colors flex justify-between gap-2"
                        >
                          <span className="font-medium text-on-surface min-w-0 truncate" title={p.name}>{p.name}</span>
                          <span className="text-on-surface-variant font-mono shrink-0 tabular-nums">Stok: {Number(p.stock_qty)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Dest Product */}
            <div className="flex flex-col gap-1.5 relative text-left">
              <label htmlFor="map-dest-search" className="text-xs font-medium text-on-surface-variant">Produk satuan eceran *</label>
              {mapDestProduct ? (
                <div className="flex justify-between items-center gap-2 bg-surface-container border border-outline-variant rounded-lg px-2.5 py-2 text-xs">
                  <span className="font-semibold text-on-surface min-w-0 truncate" title={mapDestProduct.name}>{mapDestProduct.name}</span>
                  <button type="button" onClick={() => setMapDestProduct(null)} aria-label="Hapus produk satuan eceran" className="text-on-surface-variant hover:text-error shrink-0 cursor-pointer"><X size={14} /></button>
                </div>
              ) : (
                <>
                  <input
                    id="map-dest-search"
                    name="map_dest_search"
                    type="text"
                    placeholder="Misal: Rokok Batangan"
                    value={mapDestSearch}
                    onChange={e => setMapDestSearch(e.target.value)}
                    className="bg-surface-container border border-outline-variant rounded-lg px-3 py-2 text-xs text-on-surface focus:border-primary outline-none w-full"
                  />
                  {mapDestSuggestions.length > 0 && (
                    <div className="absolute top-full left-0 right-0 z-50 bg-surface-container-lowest border border-outline-variant rounded-lg mt-1 py-1 max-h-36 overflow-y-auto">
                      {mapDestSuggestions.map(p => (
                        <div
                          key={p.id}
                          onClick={() => {
                            setMapDestProduct(p);
                            setMapDestSearch('');
                            setMapDestSuggestions([]);
                            setMapError('');
                          }}
                          className="px-3 py-1.5 cursor-pointer hover:bg-surface-container-high text-xs transition-colors flex justify-between gap-2"
                        >
                          <span className="font-medium text-on-surface min-w-0 truncate" title={p.name}>{p.name}</span>
                          <span className="text-on-surface-variant font-mono shrink-0 tabular-nums">Stok: {Number(p.stock_qty)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <div className="flex flex-col gap-1.5 sm:col-span-2 text-left">
              <label htmlFor="map-conversion-ratio" className="text-xs font-medium text-on-surface-variant">Rasio konversi (1 kemasan = N satuan) *</label>
              <input
                id="map-conversion-ratio"
                name="map_conversion_ratio"
                type="number"
                min="1"
                placeholder="Misal: 12"
                value={mapRatio}
                onChange={e => setMapRatio(e.target.value)}
                className="bg-surface-container border border-outline-variant rounded-lg px-3 py-2 text-xs font-mono text-on-surface focus:border-primary outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={saving || !mapSourceProduct || !mapDestProduct || !mapRatio}
              className="bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-on-surface text-xs font-semibold rounded-lg py-2 flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-40"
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
        <div tabIndex={0} role="region" aria-label="Daftar pemetaan konversi produk" className="flex-1 responsive-table-region border border-outline-variant rounded-lg bg-surface-dim">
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
                      <div className="max-w-[14rem] truncate font-semibold text-on-surface text-xs" title={m.source_name}>{m.source_name}</div>
                      <div className="text-[0.6875rem] text-on-surface-variant font-mono tabular-nums whitespace-nowrap">Stok: <strong className="text-on-surface">{Number(m.source_stock)}</strong> {m.source_unit}</div>
                    </td>
                    <td className="p-2.5 font-mono text-xs font-semibold text-on-surface tabular-nums whitespace-nowrap">
                      1 → {m.conversion_ratio}
                    </td>
                    <td className="p-2.5">
                      <div className="max-w-[14rem] truncate font-semibold text-on-surface text-xs" title={m.dest_name}>{m.dest_name}</div>
                      <div className="text-[0.6875rem] text-on-surface-variant font-mono tabular-nums whitespace-nowrap">Stok: <strong className="text-on-surface">{Number(m.dest_stock)}</strong> {m.dest_unit}</div>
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
                        onClick={() => handleDeleteConversionMap(m.id)}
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
