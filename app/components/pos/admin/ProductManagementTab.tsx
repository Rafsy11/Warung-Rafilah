"use client";

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Package, Trash2, Plus, Search, Loader2, Tag, Edit2, AlertCircle, Save, TrendingDown, CalendarX2, Camera, Upload, Download, FileSpreadsheet } from 'lucide-react';
import CameraScannerModal from '../CameraScannerModal';
import ModalDialog from '@/components/ui/ModalDialog';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import { useStoreSettings } from '@/components/providers/StoreSettingsProvider';
import { slugifyStoreName } from '@/lib/store-settings-types';
import {
  exportProductsToCsv,
  parseProductsCsv,
  PRODUCTS_CSV_TEMPLATE,
  type CsvParseError,
  type CsvProductRow,
} from '@/lib/products/csv';
import { Product } from '../AdminWorkspace';


interface ProductManagementTabProps {
  products: Product[];
  totalProductsCount?: number;
  loading: boolean;
  fetchProducts: (query?: string) => Promise<void>;
  onToast: (msg: string, type: 'success' | 'error') => void;
  handleOpenTiersModal: (prod: Product) => void;
  scannedBarcode?: { code: string; timestamp: number } | null;
}

export default function ProductManagementTab({
  products,
  totalProductsCount,
  loading,
  fetchProducts,
  onToast,
  handleOpenTiersModal,
  scannedBarcode
}: ProductManagementTabProps) {
  const { settings: storeSettings } = useStoreSettings();
  const csvFileInputRef = useRef<HTMLInputElement>(null);
  const [nowDate] = useState(() => new Date());
  const [sevenDaysLater] = useState(() => new Date(Date.now() + 7 * 24 * 60 * 60 * 1000));

  const [saving, setSaving] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedProductIds, setSelectedProductIds] = useState<string[]>([]);
  const [cameraScanTarget, setCameraScanTarget] = useState<'search' | 'form' | null>(null);
  const [csvModalOpen, setCsvModalOpen] = useState(false);
  const [csvRows, setCsvRows] = useState<CsvProductRow[]>([]);
  const [csvErrors, setCsvErrors] = useState<CsvParseError[]>([]);
  const [csvFileName, setCsvFileName] = useState('');
  const [importingCsv, setImportingCsv] = useState(false);
  const [confirmState, setConfirmState] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);


  // Computed stats from existing products data — no extra fetch needed
  const stats = useMemo(() => {
    const total = totalProductsCount !== undefined && totalProductsCount > 0 ? totalProductsCount : products.length;
    const lowStock = products.filter(p => Number(p.stock_qty) <= Number(p.reorder_threshold)).length;
    const expiringSoon = products.filter(p => {
      if (!p.nearest_expiry_date) return false;
      const exp = new Date(p.nearest_expiry_date);
      return exp <= sevenDaysLater && exp >= nowDate;
    }).length;
    return { total, lowStock, expiringSoon };
  }, [products, totalProductsCount, nowDate, sevenDaysLater]);


  const [showForm, setShowForm] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);

  // Field states (Product)
  const [barcode, setBarcode] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState('general');
  const [unit, setUnit] = useState('pcs');
  const [costPrice, setCostPrice] = useState('');
  const [sellPrice, setSellPrice] = useState('');
  const [stockQty, setStockQty] = useState('');
  const [reorderThreshold, setReorderThreshold] = useState('5');
  const [formError, setFormError] = useState('');

  // Consignment form states
  const [isConsignment, setIsConsignment] = useState(false);
  const [consignmentSupplierName, setConsignmentSupplierName] = useState('');
  const [consignmentCostShare, setConsignmentCostShare] = useState('');

  // Expiry date state
  const [nearestExpiryDate, setNearestExpiryDate] = useState('');

  const handleOpenAddForm = () => {
    setEditingProduct(null);
    setBarcode('');
    setName('');
    setCategory('general');
    setUnit('pcs');
    setCostPrice('');
    setSellPrice('');
    setStockQty('');
    setReorderThreshold('5');
    setIsConsignment(false);
    setConsignmentSupplierName('');
    setConsignmentCostShare('');
    setNearestExpiryDate('');
    setFormError('');
    setShowForm(true);
  };

  const handleOpenEditForm = (prod: Product) => {
    setEditingProduct(prod);
    setBarcode(prod.barcode);
    setName(prod.name);
    setCategory(prod.category);
    setUnit(prod.unit);
    setCostPrice(prod.cost_price ? Math.round(Number(prod.cost_price)).toString() : '');
    setSellPrice(prod.sell_price ? Math.round(Number(prod.sell_price)).toString() : '');
    setStockQty(prod.stock_qty ? Math.round(Number(prod.stock_qty)).toString() : '');
    setReorderThreshold(prod.reorder_threshold ? Math.round(Number(prod.reorder_threshold)).toString() : '5');
    setIsConsignment(!!prod.is_consignment);
    setConsignmentSupplierName(prod.consignment_supplier_name || '');
    setConsignmentCostShare(prod.consignment_cost_share ? prod.consignment_cost_share.toString() : '');
    setNearestExpiryDate(prod.nearest_expiry_date ? prod.nearest_expiry_date.substring(0, 10) : '');
    setFormError('');
    setShowForm(true);
  };

  // Listen to scanner events
  useEffect(() => {
    if (!scannedBarcode) return;
    const existing = products.find(p => p.barcode === scannedBarcode.code);
    const timer = setTimeout(() => {
      if (existing) {
        handleOpenEditForm(existing);
        onToast(`✓ Menscan produk terdaftar: ${existing.name}`, 'success');
      } else {
        handleOpenAddForm();
        setBarcode(scannedBarcode.code);
        onToast(`✓ Barcode baru terdeteksi: ${scannedBarcode.code}`, 'success');
      }
    }, 150);
    return () => clearTimeout(timer);
  }, [scannedBarcode, products]);

  const handleExportProductsCsv = () => {
    if (products.length === 0) {
      onToast('Belum ada produk untuk diekspor.', 'error');
      return;
    }
    const csv = exportProductsToCsv(products);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Katalog_${slugifyStoreName(storeSettings.store_name)}_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    onToast(`Berhasil mengekspor ${products.length} produk ke CSV.`, 'success');
  };

  const handleDownloadCsvTemplate = () => {
    const blob = new Blob([PRODUCTS_CSV_TEMPLATE], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'Template_Produk_Fahinex.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleCsvFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setCsvFileName(file.name);
    try {
      const text = await file.text();
      const parsed = parseProductsCsv(text);
      setCsvRows(parsed.rows);
      setCsvErrors(parsed.errors);
    } catch {
      setCsvRows([]);
      setCsvErrors([{ line: 1, reason: 'Gagal membaca file CSV.' }]);
    }
  };

  const handleCommitCsvImport = async () => {
    if (csvRows.length === 0 || importingCsv) return;
    setImportingCsv(true);
    try {
      const res = await fetch('/api/products/import-csv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rows: csvRows }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onToast(data.error || 'Gagal mengimpor CSV produk.', 'error');
        return;
      }
      onToast(
        `Impor CSV selesai: ${data.created || 0} baru, ${data.updated || 0} diperbarui.`,
        'success'
      );
      setCsvModalOpen(false);
      setCsvRows([]);
      setCsvErrors([]);
      setCsvFileName('');
      await fetchProducts(searchQuery);
    } catch {
      onToast('Koneksi bermasalah saat impor CSV.', 'error');
    } finally {
      setImportingCsv(false);
    }
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    fetchProducts(searchQuery);
  };

  const handleToggleSelectAllProducts = () => {
    if (selectedProductIds.length === products.length) {
      setSelectedProductIds([]);
    } else {
      setSelectedProductIds(products.map(p => p.id));
    }
  };

  const handleToggleProductSelection = (id: string) => {
    setSelectedProductIds(prev =>
      prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
    );
  };

  const handleDeleteProduct = (id: string, prodName: string) => {
    setConfirmState({
      title: 'Nonaktifkan Produk?',
      description: `Produk "${prodName}" akan diarsipkan dan stoknya diset ke 0.`,
      confirmLabel: 'Nonaktifkan',
      onConfirm: async () => {
        try {
          const res = await fetch(`/api/products/${id}`, { method: 'DELETE' });
          if (res.ok) {
            onToast(`✓ Produk "${prodName}" berhasil dinonaktifkan.`, 'success');
            fetchProducts(searchQuery);
          } else {
            onToast('Gagal menonaktifkan produk.', 'error');
          }
        } catch {
          onToast('Koneksi database bermasalah.', 'error');
        }
      },
    });
  };

  const handleBulkDeleteProducts = () => {
    if (selectedProductIds.length === 0) return;
    const count = selectedProductIds.length;
    setConfirmState({
      title: `Nonaktifkan ${count} Produk?`,
      description: `${count} produk terpilih akan dinonaktifkan dan diarsipkan dari daftar aktif.`,
      confirmLabel: 'Nonaktifkan Semua',
      onConfirm: async () => {
        setSaving(true);
        let successCount = 0;
        try {
          for (const id of selectedProductIds) {
            const res = await fetch(`/api/products/${id}`, { method: 'DELETE' });
            if (res.ok) successCount++;
          }
          onToast(`✓ Berhasil menonaktifkan ${successCount} produk.`, 'success');
          setSelectedProductIds([]);
          fetchProducts(searchQuery);
        } catch {
          onToast('Terjadi kendala jaringan saat memproses bulk delete.', 'error');
        } finally {
          setSaving(false);
        }
      },
    });
  };

  const handleInlineRestock = async (prod: Product, qty: number) => {
    setSaving(true);
    try {
      const res = await fetch('/api/products/adjust-stock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId: prod.id,
          qtyChange: qty,
          movementType: 'restock',
          note: 'Restock cepat dari tabel Produk',
        }),
      });

      if (res.ok) {
        onToast(`✓ Berhasil menambahkan +${qty} stok untuk ${prod.name}.`, 'success');
        fetchProducts(searchQuery);
      } else {
        const err = await res.json();
        onToast(err.error?.message || 'Gagal menambahkan stok.', 'error');
      }
    } catch {
      onToast('Koneksi database bermasalah.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!barcode || !name || !sellPrice || !stockQty) {
      setFormError('Harap lengkapi semua kolom wajib (*).');
      return;
    }

    const sellPriceNum = Number(sellPrice);
    const costPriceNum = costPrice ? Number(costPrice) : 0;
    const stockQtyNum = Number(stockQty);
    const reorderThresholdNum = reorderThreshold ? Number(reorderThreshold) : 5;

    if (isNaN(sellPriceNum) || sellPriceNum <= 0) {
      setFormError('Harga jual harus berupa angka positif.');
      return;
    }
    if (isNaN(costPriceNum) || costPriceNum < 0) {
      setFormError('Harga modal tidak boleh negatif.');
      return;
    }
    if (isNaN(stockQtyNum) || stockQtyNum < 0) {
      setFormError('Jumlah stok tidak boleh negatif.');
      return;
    }
    if (isNaN(reorderThresholdNum) || reorderThresholdNum < 0) {
      setFormError('Batas minimum stok tidak boleh negatif.');
      return;
    }

    if (isConsignment && (!consignmentSupplierName || !consignmentCostShare)) {
      setFormError('Untuk produk konsinyasi, harap lengkapi nama penitip dan setoran.');
      return;
    }

    const supplierCostShareNum = consignmentCostShare ? Number(consignmentCostShare) : null;

    setSaving(true);
    setFormError('');

    try {
      const url = editingProduct ? `/api/products/${editingProduct.id}` : '/api/products';
      const method = editingProduct ? 'PUT' : 'POST';

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          barcode,
          name,
          category,
          unit,
          cost_price: costPriceNum,
          sell_price: sellPriceNum,
          stock_qty: stockQtyNum,
          reorder_threshold: reorderThresholdNum,
          is_consignment: isConsignment,
          consignment_supplier_name: isConsignment ? consignmentSupplierName : null,
          consignment_cost_share: isConsignment ? supplierCostShareNum : null,
          nearest_expiry_date: nearestExpiryDate ? nearestExpiryDate.substring(0, 10) : null,
        }),
      });

      if (res.ok) {
        onToast(editingProduct ? '✓ Produk berhasil diperbarui.' : '✓ Produk berhasil ditambahkan.', 'success');
        setShowForm(false);
        setEditingProduct(null);
        fetchProducts(searchQuery);
      } else {
        const errData = await res.json().catch(() => null);
        const errMsg = 
          typeof errData?.error === 'string' 
            ? errData.error 
            : (errData?.error?.message || errData?.message || 'Gagal menyimpan produk.');
        setFormError(errMsg);
      }
    } catch (caught) {
      const err = caught instanceof Error ? caught : new Error(String(caught));
      console.error('Save product error:', err);
      setFormError(err?.message || 'Gagal terhubung ke server.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      {/* ── Full-Width Product Table ─────────────────────────────────────── */}
      <div className="flex-1 min-w-0 flex flex-col bg-surface-container-lowest rounded-xl border border-outline-variant p-3.5 sm:p-4 overflow-hidden">
        <div className="flex flex-wrap justify-between items-center gap-2.5 mb-4 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Package size={20} className="text-secondary shrink-0" />
            <h2 className="font-heading text-base sm:text-lg text-on-surface font-bold">
              Daftar Produk &amp; Stok
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {selectedProductIds.length > 0 && (
              <button
                type="button"
                onClick={handleBulkDeleteProducts}
                disabled={saving}
                className="bg-error-container hover:bg-error-container/85 text-on-error-container text-xs font-semibold rounded-lg px-3.5 py-2 flex items-center gap-1.5 transition-colors border border-error/25 cursor-pointer"
              >
                <Trash2 size={15} />
                Hapus Terpilih ({selectedProductIds.length})
              </button>
            )}
            <button
              id="btn-export-products-csv"
              type="button"
              onClick={handleExportProductsCsv}
              className="bg-surface-container-high hover:bg-surface-container-highest text-on-surface text-xs font-semibold rounded-lg px-3 py-2 flex items-center gap-1.5 transition-colors border border-outline-variant cursor-pointer"
              title="Ekspor katalog produk ke CSV"
            >
              <Download size={14} aria-hidden="true" />
              <span className="hidden sm:inline">Ekspor CSV</span>
            </button>
            <button
              id="btn-import-products-csv"
              type="button"
              onClick={() => {
                setCsvRows([]);
                setCsvErrors([]);
                setCsvFileName('');
                setCsvModalOpen(true);
              }}
              className="bg-surface-container-high hover:bg-surface-container-highest text-on-surface text-xs font-semibold rounded-lg px-3 py-2 flex items-center gap-1.5 transition-colors border border-outline-variant cursor-pointer"
              title="Impor massal produk dari CSV"
            >
              <Upload size={14} aria-hidden="true" />
              <span className="hidden sm:inline">Impor CSV</span>
            </button>
            <button
              id="btn-open-add-product-modal"
              type="button"
              onClick={handleOpenAddForm}
              className="bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold rounded-lg px-4 py-2 flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Plus size={16} />
              Tambah Produk
            </button>
          </div>
        </div>

        {/* ── Product Stats Cards ─────────────────────────────────────── */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-3 mb-4 shrink-0">

          {/* Total SKU */}
          <div
            id="stat-total-produk"
            className="flex items-center gap-3 bg-primary-container/20 border border-primary/15 rounded-xl px-4 py-3 transition-all hover:bg-primary-container/30"
          >
            <div className="p-2 rounded-lg bg-primary-container shrink-0">
              <Package size={16} className="text-on-primary-container" />
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-semibold text-on-surface-variant uppercase tracking-widest leading-none mb-1">Total SKU</p>
              <p className="font-bold text-xl text-on-surface leading-none tabular-nums">
                {loading ? <span className="inline-block w-8 h-5 bg-outline-variant/40 rounded animate-pulse" /> : stats.total}
              </p>
            </div>
          </div>

          {/* Stok Kritis */}
          <div
            id="stat-stok-kritis"
            className={`flex items-center gap-3 rounded-xl px-4 py-3 border transition-all ${
              stats.lowStock > 0
                ? 'bg-amber-500/10 border-amber-500/25 hover:bg-amber-500/15'
                : 'bg-surface-container-low border-outline-variant/40 hover:bg-surface-container'
            }`}
          >
            <div className={`p-2 rounded-lg shrink-0 ${stats.lowStock > 0 ? 'bg-amber-500/20' : 'bg-surface-container-highest'}`}>
              <TrendingDown size={16} className={stats.lowStock > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-on-surface-variant'} />
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-semibold text-on-surface-variant uppercase tracking-widest leading-none mb-1">Stok Kritis</p>
              <p className={`font-bold text-xl leading-none tabular-nums ${stats.lowStock > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-on-surface'}`}>
                {loading ? <span className="inline-block w-8 h-5 bg-outline-variant/40 rounded animate-pulse" /> : stats.lowStock}
              </p>
            </div>
          </div>

          {/* Hampir Kadaluarsa */}
          <div
            id="stat-hampir-exp"
            className={`flex items-center gap-3 rounded-xl px-4 py-3 border transition-all ${
              stats.expiringSoon > 0
                ? 'bg-error-container/20 border-error/25 hover:bg-error-container/30'
                : 'bg-surface-container-low border-outline-variant/40 hover:bg-surface-container'
            }`}
          >
            <div className={`p-2 rounded-lg shrink-0 ${stats.expiringSoon > 0 ? 'bg-error-container' : 'bg-surface-container-highest'}`}>
              <CalendarX2 size={16} className={stats.expiringSoon > 0 ? 'text-on-error-container' : 'text-on-surface-variant'} />
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-semibold text-on-surface-variant uppercase tracking-widest leading-none mb-1">Hampir Exp</p>
              <p className={`font-bold text-xl leading-none tabular-nums ${stats.expiringSoon > 0 ? 'text-error' : 'text-on-surface'}`}>
                {loading ? <span className="inline-block w-8 h-5 bg-outline-variant/40 rounded animate-pulse" /> : stats.expiringSoon}
              </p>
            </div>
          </div>
        </div>

        {/* Search Bar */}

        <form onSubmit={handleSearchSubmit} className="flex gap-2 mb-4 shrink-0">
          <div className="relative flex-1">
            <input
              id="admin-product-search-input"
              type="text"
              placeholder="Cari produk berdasarkan nama / barcode..."
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 pl-10 pr-10 text-on-surface font-label-md text-label-md focus:border-secondary focus:ring-1 focus:ring-secondary outline-none transition-colors placeholder:text-on-surface-variant/40"
            />
            <Search size={18} className="absolute left-3 top-2.5 text-on-surface-variant/60" />
            <button
              type="button"
              onClick={() => setCameraScanTarget('search')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-on-surface-variant hover:text-secondary transition-colors cursor-pointer md:hidden"
              title="Scan Barcode via Kamera HP untuk Cari Produk"
              aria-label="Scan Barcode Kamera Admin"
            >
              <Camera size={18} />
            </button>
          </div>
          <button
            type="submit"
            className="bg-surface-container-highest border border-outline-variant text-on-surface font-label-md text-label-md rounded-lg px-5 hover:bg-surface-container-high transition-colors cursor-pointer"
          >
            Cari
          </button>
        </form>


        {/* Product Table */}
        <div className="flex-1 min-h-0 overflow-y-auto border border-outline-variant rounded-lg bg-surface-dim">
          {loading ? (
            <div className="flex items-center justify-center h-48 text-on-surface-variant">
              <Loader2 size={24} className="animate-spin mr-2" /> Loading data produk...
            </div>
          ) : products.length === 0 ? (
            <div className="flex items-center justify-center h-48 text-on-surface-variant">
              Belum ada produk atau hasil pencarian nihil.
            </div>
          ) : (
            <>

              {/* ── Mobile Product List Cards (<640px) ── */}
              <div className="sm:hidden flex flex-col divide-y divide-outline-variant/20">
                {products.map(prod => (
                  <div key={prod.id} className="p-3.5 flex flex-col gap-2.5 bg-surface-container-low/40">
                    <div className="flex justify-between items-start">
                      <div className="flex flex-col min-w-0 pr-2">
                        <span className="font-bold text-sm text-on-surface leading-tight">{prod.name}</span>
                        <span className="font-mono text-[11px] text-on-surface-variant/70 mt-0.5">
                          {prod.barcode} • <span className="text-secondary font-semibold">{prod.category || 'Umum'}</span>
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          onClick={() => handleOpenEditForm(prod)}
                          className="p-2 rounded-lg bg-surface-container-high text-on-surface hover:text-secondary transition-colors cursor-pointer"
                        >
                          <Edit2 size={16} />
                        </button>
                        <button
                          onClick={() => handleDeleteProduct(prod.id, prod.name)}
                          className="p-2 rounded-lg bg-error-container/30 text-error hover:bg-error-container transition-colors cursor-pointer"
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    </div>
                    <div className="flex justify-between items-center text-xs font-mono pt-1.5 border-t border-outline-variant/20 flex-wrap gap-2">
                      <span className="text-on-surface-variant">Modal: <strong>Rp {Number(prod.cost_price).toLocaleString('id-ID')}</strong></span>
                      <span className="text-primary font-bold text-sm">Jual: Rp {Number(prod.sell_price).toLocaleString('id-ID')}</span>
                      {prod.latest_price_change && (() => {
                        const lpc = prod.latest_price_change;
                        const diff = lpc.new_sell_price - lpc.old_sell_price;
                        if (diff === 0) return null;
                        const pct = ((diff / lpc.old_sell_price) * 100).toFixed(0);
                        const isUp = diff > 0;
                        return (
                          <span className={`text-[9px] px-1 py-0.5 rounded leading-none font-bold border ${
                            isUp ? 'bg-error-container text-on-error-container border-error/25' : 'bg-success-container text-on-success-container border-success/25'
                          }`}>
                            {isUp ? '↑' : '↓'}{pct}%
                          </span>
                        );
                      })()}
                      <span className={`px-2 py-0.5 rounded font-bold text-xs ${
                        Number(prod.stock_qty) <= Number(prod.reorder_threshold)
                          ? 'bg-amber-500/20 text-amber-500 border border-amber-500/30'
                          : 'bg-surface-container-high text-on-surface border border-outline-variant/40'
                      }`}>
                        Stok: {prod.stock_qty} {prod.unit}
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              {/* ── Desktop Product Table (>=640px) ── */}
              <div tabIndex={0} role="region" aria-label="Tabel daftar produk dan stok" className="hidden sm:block responsive-table-region h-full">
                <table className="w-full text-left border-collapse min-w-[680px]">
                  <thead>
                    <tr className="bg-surface-container border-b border-outline-variant font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider sticky top-0 z-10">
                      <th className="p-3 pl-4 text-center w-12">
                        <input
                          type="checkbox"
                          checked={products.length > 0 && selectedProductIds.length === products.length}
                          onChange={handleToggleSelectAllProducts}
                          className="w-4 h-4 accent-secondary rounded border-outline-variant cursor-pointer"
                        />
                      </th>
                      <th className="p-3">Barcode</th>
                      <th className="p-3">Nama Barang</th>
                      <th className="p-3">Kategori</th>
                      <th className="p-3 text-right">Modal</th>
                      <th className="p-3 text-right">Harga Jual</th>
                      <th className="p-3 text-center">Stok</th>
                      <th className="p-3 text-center">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="font-body-md text-body-md text-on-surface divide-y divide-outline-variant/20">
                    {products.map(prod => (
                      <tr key={prod.id} className={`hover:bg-surface-container-high/40 transition-colors ${selectedProductIds.includes(prod.id) ? 'bg-secondary-container/10' : ''}`}>
                        <td className="p-3 text-center w-12">
                          <input
                            type="checkbox"
                            checked={selectedProductIds.includes(prod.id)}
                            onChange={() => handleToggleProductSelection(prod.id)}
                            className="w-4 h-4 accent-secondary rounded border-outline-variant cursor-pointer"
                          />
                        </td>

                    <td className="p-3 font-mono text-[11px] opacity-75">{prod.barcode}</td>
                    <td className="p-3 font-semibold">
                      <div className="flex flex-col gap-0.5 text-left">
                        <span>{prod.name}</span>
                        {prod.is_consignment && (
                          <span className="text-[10px] bg-warning-container text-on-warning-container border border-warning/25 px-1.5 py-0.5 rounded w-fit leading-none font-bold uppercase tracking-wide">
                            Titipan: {prod.consignment_supplier_name}
                          </span>
                        )}
                        {prod.nearest_expiry_date && (
                          <span className={`text-[10px] px-1.5 py-0.5 rounded w-fit leading-none font-bold uppercase tracking-wide border mt-0.5 ${
                            new Date(prod.nearest_expiry_date) <= nowDate
                              ? 'bg-error-container text-on-error-container border-error/25'
                              : new Date(prod.nearest_expiry_date) <= sevenDaysLater
                              ? 'bg-warning-container text-on-warning-container border-warning/25'
                              : 'bg-surface-container-highest text-on-surface-variant/70 border-outline-variant/30'
                          }`}>
                            Exp: {new Date(prod.nearest_expiry_date).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="p-3 capitalize opacity-70">{prod.category}</td>
                    <td className="p-3 text-right font-mono text-on-surface-variant">
                      Rp {Number(prod.cost_price || 0).toLocaleString('id-ID')}
                    </td>
                    <td className="p-3 text-right font-mono">
                      <div className="flex flex-col items-end">
                        <span className="font-semibold text-on-surface">Rp {Number(prod.sell_price).toLocaleString('id-ID')}</span>
                        {prod.latest_price_change && (() => {
                          const lpc = prod.latest_price_change;
                          const diff = lpc.new_sell_price - lpc.old_sell_price;
                          if (diff === 0) return null;
                          const pct = ((diff / lpc.old_sell_price) * 100).toFixed(0);
                          const isUp = diff > 0;
                          const ago = (() => {
                            const ms = Date.now() - new Date(lpc.changed_at).getTime();
                            const m = Math.floor(ms / 60000);
                            if (m < 60) return `${m}m lalu`;
                            const h = Math.floor(m / 60);
                            if (h < 24) return `${h}j lalu`;
                            const d = Math.floor(h / 24);
                            return `${d}h lalu`;
                          })();
                          return (
                            <span
                              className={`text-[9px] mt-1 px-1.5 py-0.5 rounded leading-none font-bold border ${
                                isUp
                                  ? 'bg-error-container text-on-error-container border-error/25'
                                  : 'bg-success-container text-on-success-container border-success/25'
                              }`}
                              title={`Rp ${Number(lpc.old_sell_price).toLocaleString('id-ID')} → Rp ${Number(lpc.new_sell_price).toLocaleString('id-ID')} (${lpc.source})`}
                            >
                              {isUp ? '↑' : '↓'} {isUp ? '+' : ''}{pct}% · {ago}
                            </span>
                          );
                        })()}
                        {prod.pricing_tiers && prod.pricing_tiers.length > 0 && (
                          <div className="flex flex-col items-end gap-0.5 mt-1 max-w-[150px]">
                            {prod.pricing_tiers.map((t) => (
                              <span key={t.id} className="text-[9px] bg-success-container text-on-success-container border border-success/25 px-1 py-0.5 rounded leading-none shrink-0" title={`${t.name} (Min Qty: ${Number(t.min_qty)})`}>
                                {t.name}: Rp {Number(t.tier_price).toLocaleString('id-ID')} (≥{Number(t.min_qty)})
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </td>
                    <td className="p-3 text-center">
                      <div className="flex flex-col items-center gap-1.5">
                        <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                          Number(prod.stock_qty) <= Number(prod.reorder_threshold || 5)
                            ? 'bg-error-container text-on-error-container animate-pulse'
                            : 'bg-secondary-container/50 text-on-secondary-container'
                        }`}>
                          {Number(prod.stock_qty)} {prod.unit}
                        </span>
                        <input
                          type="number"
                          min="1"
                          placeholder="+Stok"
                          onKeyDown={async (e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              const inputVal = (e.target as HTMLInputElement).value;
                              const qtyNum = Number(inputVal);
                              if (qtyNum > 0) {
                                await handleInlineRestock(prod, qtyNum);
                                (e.target as HTMLInputElement).value = '';
                              }
                            }
                          }}
                          className="w-12 bg-surface-container-highest border border-outline-variant/60 rounded px-1.5 py-0.5 text-center font-bold font-mono text-[9px] text-on-surface focus:border-primary outline-none"
                          title="Masukkan jumlah & tekan Enter untuk restock cepat"
                        />
                      </div>
                    </td>
                    <td className="p-3 text-center">
                      <div className="flex items-center justify-center gap-1">
                        <button
                          onClick={() => handleOpenTiersModal(prod)}
                          className="p-1.5 hover:bg-success-container hover:text-on-success-container rounded text-on-surface-variant transition-colors cursor-pointer"
                          title="Kelola Harga Grosir"
                        >
                          <Tag size={14} />
                        </button>
                        <button
                          onClick={() => handleOpenEditForm(prod)}
                          className="p-1.5 hover:bg-secondary-container hover:text-on-secondary-container rounded text-on-surface-variant transition-colors cursor-pointer"
                          title="Edit Produk"
                        >
                          <Edit2 size={14} />
                        </button>
                        <button
                          onClick={() => handleDeleteProduct(prod.id, prod.name)}
                          className="p-1.5 hover:bg-error-container hover:text-on-error-container rounded text-on-surface-variant transition-colors cursor-pointer"
                          title="Nonaktifkan Produk"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  </div>


      {/* ── Native Top-Layer Modal Box: Add / Edit Product ─────────────────── */}
      <ModalDialog
        id="product-form-modal"
        open={showForm}
        onClose={() => {
          if (saving) return;
          setShowForm(false);
          setEditingProduct(null);
        }}
        dismissible={!saving}
        title={editingProduct ? 'Edit Produk' : 'Tambah Produk Baru'}
        subtitle={
          editingProduct
            ? `Mengubah detail SKU ${editingProduct.barcode}`
            : 'Tambahkan item baru ke katalog kasir dan inventori'
        }
        icon={<Package size={18} />}
        maxWidth="38rem"
        footer={
          <>
            <button
              type="button"
              onClick={() => {
                if (saving) return;
                setShowForm(false);
                setEditingProduct(null);
              }}
              disabled={saving}
              className="px-4 py-2.5 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-on-surface text-xs font-semibold transition-colors cursor-pointer disabled:opacity-40"
            >
              Batal
            </button>
            <button
              type="submit"
              form="product-modal-form"
              disabled={saving}
              className="px-5 py-2.5 rounded-lg bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {saving ? (
                <>
                  <Loader2 size={15} className="animate-spin" /> Menyimpan...
                </>
              ) : (
                <>
                  <Save size={15} /> {editingProduct ? 'Simpan Perubahan' : 'Simpan Produk'}
                </>
              )}
            </button>
          </>
        }
      >
        <form id="product-modal-form" onSubmit={handleSubmitForm} className="flex flex-col gap-4">
          {/* Row 1: Barcode & Name */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="product-modal-barcode" className="text-xs font-semibold text-on-surface-variant">
                Barcode / PLU *
              </label>
              <div className="relative flex items-center">
                <input
                  id="product-modal-barcode"
                  type="text"
                  autoFocus={!editingProduct}
                  value={barcode}
                  onChange={e => setBarcode(e.target.value)}
                  placeholder="Contoh: 89912345"
                  className="w-full bg-surface-dim border border-outline-variant rounded-lg pl-3 pr-11 py-2.5 text-on-surface text-sm focus:border-signal-teal focus:ring-1 focus:ring-signal-teal outline-none transition-colors font-mono"
                  required
                  disabled={saving || editingProduct !== null}
                />
                {!editingProduct && (
                  <button
                    type="button"
                    onClick={() => setCameraScanTarget('form')}
                    className="absolute right-1.5 p-1.5 bg-surface-container-high hover:bg-primary hover:text-on-primary text-on-surface-variant rounded-md transition-colors cursor-pointer"
                    title="Scan Barcode Kemasan via Kamera"
                    aria-label="Scan Barcode via Kamera"
                  >
                    <Camera size={16} />
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="product-modal-name" className="text-xs font-semibold text-on-surface-variant">
                Nama Barang *
              </label>
              <input
                id="product-modal-name"
                type="text"
                autoFocus={Boolean(editingProduct)}
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="Nama produk lengkap"
                className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3 py-2.5 text-on-surface text-sm focus:border-signal-teal focus:ring-1 focus:ring-signal-teal outline-none transition-colors"
                required
                disabled={saving}
              />
            </div>
          </div>

          {/* Row 2: Category & Unit */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="product-modal-category" className="text-xs font-semibold text-on-surface-variant">
                Kategori
              </label>
              <select
                id="product-modal-category"
                value={category}
                onChange={e => setCategory(e.target.value)}
                className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3 py-2.5 text-on-surface text-sm focus:border-signal-teal focus:ring-1 focus:ring-signal-teal outline-none transition-colors"
                disabled={saving}
              >
                <option value="general">Umum</option>
                <option value="Makanan">Makanan</option>
                <option value="Minuman">Minuman</option>
                <option value="Sembako">Sembako</option>
                <option value="Rokok">Rokok</option>
              </select>
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="product-modal-unit" className="text-xs font-semibold text-on-surface-variant">
                Satuan
              </label>
              <input
                id="product-modal-unit"
                type="text"
                value={unit}
                onChange={e => setUnit(e.target.value)}
                placeholder="pcs"
                className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3 py-2.5 text-on-surface text-sm focus:border-signal-teal focus:ring-1 focus:ring-signal-teal outline-none transition-colors"
                disabled={saving}
              />
            </div>
          </div>

          {/* Row 3: Cost & Sell Price */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="product-modal-cost" className="text-xs font-semibold text-on-surface-variant">
                Harga Modal (Rp)
              </label>
              <input
                id="product-modal-cost"
                type="text"
                inputMode="numeric"
                value={costPrice ? Number(costPrice.replace(/[^0-9]/g, '')).toLocaleString('id-ID') : ''}
                onChange={e => setCostPrice(e.target.value.replace(/[^0-9]/g, ''))}
                placeholder="0"
                className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3 py-2.5 text-on-surface text-sm font-mono focus:border-signal-teal focus:ring-1 focus:ring-signal-teal outline-none transition-colors"
                disabled={saving}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="product-modal-sell" className="text-xs font-semibold text-on-surface-variant">
                Harga Jual (Rp) *
              </label>
              <input
                id="product-modal-sell"
                type="text"
                inputMode="numeric"
                value={sellPrice ? Number(sellPrice.replace(/[^0-9]/g, '')).toLocaleString('id-ID') : ''}
                onChange={e => setSellPrice(e.target.value.replace(/[^0-9]/g, ''))}
                placeholder="0"
                className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3 py-2.5 text-on-surface text-sm font-mono focus:border-signal-teal focus:ring-1 focus:ring-signal-teal outline-none transition-colors"
                required
                disabled={saving}
              />
            </div>
          </div>

          {/* Row 4: Stock Qty & Reorder Limit */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="product-modal-stock" className="text-xs font-semibold text-on-surface-variant">
                Stok Saat Ini *
              </label>
              <input
                id="product-modal-stock"
                type="text"
                inputMode="numeric"
                value={stockQty ? Number(stockQty.replace(/[^0-9]/g, '')).toLocaleString('id-ID') : ''}
                onChange={e => setStockQty(e.target.value.replace(/[^0-9]/g, ''))}
                placeholder="0"
                className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3 py-2.5 text-on-surface text-sm font-mono focus:border-signal-teal focus:ring-1 focus:ring-signal-teal outline-none transition-colors"
                required
                disabled={saving}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="product-modal-reorder" className="text-xs font-semibold text-on-surface-variant">
                Batas Min Stok
              </label>
              <input
                id="product-modal-reorder"
                type="text"
                inputMode="numeric"
                value={reorderThreshold ? Number(reorderThreshold.replace(/[^0-9]/g, '')).toLocaleString('id-ID') : ''}
                onChange={e => setReorderThreshold(e.target.value.replace(/[^0-9]/g, ''))}
                placeholder="5"
                className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3 py-2.5 text-on-surface text-sm font-mono focus:border-signal-teal focus:ring-1 focus:ring-signal-teal outline-none transition-colors"
                disabled={saving}
              />
            </div>
          </div>

          {/* Row 5: Expiry Date */}
          <div className="flex flex-col gap-1.5">
            <label htmlFor="product-modal-expiry" className="text-xs font-semibold text-on-surface-variant">
              Tanggal Kedaluwarsa Terdekat
            </label>
            <input
              id="product-modal-expiry"
              type="date"
              value={nearestExpiryDate}
              onChange={e => setNearestExpiryDate(e.target.value)}
              className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3 py-2.5 text-on-surface text-sm focus:border-signal-teal focus:ring-1 focus:ring-signal-teal outline-none transition-colors"
              disabled={saving}
            />
          </div>

          {/* Consignment Section */}
          <div className="flex flex-col gap-3 p-3.5 bg-surface-container-low rounded-xl border border-outline-variant">
            <label htmlFor="isConsignment" className="inline-flex items-center gap-2.5 text-sm font-semibold text-on-surface cursor-pointer select-none">
              <input
                type="checkbox"
                id="isConsignment"
                checked={isConsignment}
                onChange={e => setIsConsignment(e.target.checked)}
                className="w-4 h-4 rounded border-outline-variant cursor-pointer"
                disabled={saving}
              />
              <span>Produk Konsinyasi (Barang Titipan)</span>
            </label>

            {isConsignment && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="product-modal-supplier" className="text-xs font-semibold text-on-surface-variant">
                    Nama Penitip *
                  </label>
                  <input
                    id="product-modal-supplier"
                    type="text"
                    value={consignmentSupplierName}
                    onChange={e => setConsignmentSupplierName(e.target.value)}
                    placeholder="Contoh: Bu Joko"
                    required={isConsignment}
                    className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3 py-2.5 text-on-surface text-sm focus:border-signal-teal outline-none transition-colors"
                    disabled={saving}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="product-modal-cost-share" className="text-xs font-semibold text-on-surface-variant">
                    Setoran Ke Supplier (Rp) *
                  </label>
                  <input
                    id="product-modal-cost-share"
                    type="number"
                    inputMode="numeric"
                    value={consignmentCostShare}
                    onChange={e => setConsignmentCostShare(e.target.value)}
                    placeholder="0"
                    min="0"
                    required={isConsignment}
                    className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3 py-2.5 text-on-surface text-sm font-mono focus:border-signal-teal outline-none transition-colors [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
                    disabled={saving}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Error Message */}
          {formError && (
            <div role="alert" className="flex items-center gap-2 bg-error-container text-on-error-container border border-error/25 rounded-lg p-3 text-xs font-medium">
              <AlertCircle size={16} className="shrink-0" />
              <span>{formError}</span>
            </div>
          )}
        </form>
      </ModalDialog>

      {/* CSV Bulk Product Import Modal */}
      <ModalDialog
        id="product-csv-import-dialog"
        open={csvModalOpen}
        onClose={() => { if (!importingCsv) setCsvModalOpen(false); }}
        dismissible={!importingCsv}
        title="Impor Katalog Produk (CSV)"
        subtitle="Tambah atau perbarui hingga 500 produk sekaligus berdasarkan barcode"
        icon={<FileSpreadsheet size={18} aria-hidden="true" />}
        maxWidth="38rem"
        footer={
          <>
            <button
              type="button"
              disabled={importingCsv}
              onClick={() => setCsvModalOpen(false)}
              className="px-4 py-2.5 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-on-surface text-xs font-semibold cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={importingCsv || csvRows.length === 0}
              onClick={() => void handleCommitCsvImport()}
              className="px-5 py-2.5 rounded-lg bg-primary hover:bg-primary-hover text-on-primary text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {importingCsv ? (
                <>
                  <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                  <span>Mengimpor...</span>
                </>
              ) : (
                <>
                  <Upload size={14} aria-hidden="true" />
                  <span>Impor {csvRows.length > 0 ? `${csvRows.length} Produk` : 'CSV'}</span>
                </>
              )}
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-surface-dim border border-outline-variant">
            <div className="text-xs text-on-surface-variant">
              Kolom wajib: <code className="font-mono text-on-surface">barcode, name, sell_price</code> (opsional: <code className="font-mono">category, unit, cost_price, stock_qty, reorder_threshold</code>).
            </div>
            <button
              type="button"
              onClick={handleDownloadCsvTemplate}
              className="px-3 py-1.5 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-xs font-semibold text-primary inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <Download size={13} aria-hidden="true" />
              <span>Unduh Template</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <input
              ref={csvFileInputRef}
              type="file"
              accept=".csv,text/csv"
              onChange={handleCsvFileSelect}
              className="hidden"
              aria-label="Pilih file CSV katalog produk"
            />
            <button
              type="button"
              disabled={importingCsv}
              onClick={() => csvFileInputRef.current?.click()}
              className="px-4 py-2.5 rounded-lg bg-primary-container hover:bg-primary text-on-primary-container hover:text-on-primary border border-signal-teal/30 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Upload size={14} aria-hidden="true" />
              <span>Pilih File CSV</span>
            </button>
            {csvFileName && (
              <span className="text-xs font-mono text-on-surface-variant truncate max-w-[260px]">
                {csvFileName} ({csvRows.length} baris valid)
              </span>
            )}
          </div>

          {csvErrors.length > 0 && (
            <div role="alert" className="rounded-xl border border-error/25 bg-error-container p-3 text-xs text-on-error-container flex flex-col gap-1 max-h-32 overflow-y-auto">
              <div className="font-bold flex items-center gap-1.5">
                <AlertCircle size={14} aria-hidden="true" />
                <span>{csvErrors.length} peringatan/kesalahan ditemukan:</span>
              </div>
              {csvErrors.slice(0, 8).map((err, i) => (
                <div key={i}>• Baris {err.line}: {err.reason}</div>
              ))}
            </div>
          )}

          {csvRows.length > 0 && (
            <div tabIndex={0} role="region" aria-label="Pratinjau produk CSV" className="responsive-table-region border border-outline-variant rounded-xl bg-surface-dim max-h-56">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-surface-container border-b border-outline-variant text-[10px] text-on-surface-variant uppercase sticky top-0">
                    <th className="p-2 pl-3">Barcode</th>
                    <th className="p-2">Nama</th>
                    <th className="p-2 text-right">Modal</th>
                    <th className="p-2 text-right">Jual</th>
                    <th className="p-2 text-center pr-3">Stok</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-outline-variant/20">
                  {csvRows.slice(0, 15).map((r, idx) => (
                    <tr key={`${r.barcode}-${idx}`}>
                      <td className="p-2 pl-3 font-mono text-[11px] text-on-surface-variant">{r.barcode}</td>
                      <td className="p-2 font-semibold text-on-surface">{r.name}</td>
                      <td className="p-2 text-right font-mono">Rp {r.cost_price.toLocaleString('id-ID')}</td>
                      <td className="p-2 text-right font-mono font-bold text-primary">Rp {r.sell_price.toLocaleString('id-ID')}</td>
                      <td className="p-2 text-center font-mono pr-3">{r.stock_qty} {r.unit}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {csvRows.length > 15 && (
                <p className="text-[11px] text-on-surface-variant px-3 py-2 border-t border-outline-variant/30">
                  Menampilkan 15 dari {csvRows.length} baris valid.
                </p>
              )}
            </div>
          )}
        </div>
      </ModalDialog>

      {/* Confirmation Dialog for Product Archiving */}
      <ConfirmDialog
        id="product-confirm-dialog"
        open={Boolean(confirmState)}
        title={confirmState?.title || ''}
        description={confirmState?.description || ''}
        confirmLabel={confirmState?.confirmLabel}
        tone="danger"
        busy={confirmBusy}
        onConfirm={async () => {
          if (!confirmState) return;
          setConfirmBusy(true);
          try {
            await confirmState.onConfirm();
          } finally {
            setConfirmBusy(false);
            setConfirmState(null);
          }
        }}
        onCancel={() => setConfirmState(null)}
      />

    {/* Camera Barcode Scanner Modal for Admin */}
    {cameraScanTarget && (
      <CameraScannerModal
        onScanSuccess={(code) => {
          if (cameraScanTarget === 'search') {
            setSearchQuery(code);
            fetchProducts(code);
          } else if (cameraScanTarget === 'form') {
            setBarcode(code);
          }
          setCameraScanTarget(null);
        }}
        onClose={() => setCameraScanTarget(null)}
      />
    )}
  </>
);
}



