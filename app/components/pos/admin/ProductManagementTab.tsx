"use client";

import React, { useState, useEffect, useMemo, useRef, useCallback, useId } from 'react';
import dynamic from 'next/dynamic';
import { Package, Trash2, Plus, Search, Loader2, Tag, Edit2, AlertCircle, AlertTriangle, Save, Camera, Upload, Download, FileSpreadsheet, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { useDeferredEffect } from '@/lib/useDeferredEffect';
import ModalDialog from '@/components/ui/ModalDialog';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import CategoryCombobox from '@/components/ui/CategoryCombobox';
import ExpiryAlertModal, { type ExpiringProductItem } from '@/components/pos/ExpiryAlertModal';
import { SkeletonTableRows } from '@/components/ui/Skeleton';
import { useStoreSettings } from '@/components/providers/StoreSettingsProvider';
import { slugifyStoreName } from '@/lib/store-settings-types';
import { jakartaDate } from '@/lib/date';
import { extractApiError } from '@/lib/api/client';
import { downloadServerFile } from '@/lib/download-file';
import {
  detectDoubledBarcodeScan,
  findDuplicateBarcodeProduct,
  mergeCategoryOptions,
  normalizeBarcodeInput,
  normalizeCategoryDisplay,
  sanitizeNumericFieldInput,
} from '@/lib/pos/product-input-validation';

const ADMIN_SEARCH_DROPDOWN_LIMIT = 10;
const ADMIN_SEARCH_MIN_CHARS = 2;
const ADMIN_SEARCH_DEBOUNCE_MS = 300;
const EXPIRING_WINDOW_DAYS = 7;
const MS_PER_DAY = 86_400_000;
const DEFERRED_ROW_THRESHOLD = 15;

function diffCalendarDays(targetIso: string, baseIso: string): number {
  const [ty, tm, td] = targetIso.slice(0, 10).split('-').map(Number);
  const [by, bm, bd] = baseIso.slice(0, 10).split('-').map(Number);
  if (!ty || !tm || !td || !by || !bm || !bd) return Number.POSITIVE_INFINITY;
  const targetUtc = Date.UTC(ty, tm - 1, td);
  const baseUtc = Date.UTC(by, bm - 1, bd);
  return Math.round((targetUtc - baseUtc) / MS_PER_DAY);
}

const CameraScannerModal = dynamic(() => import('../CameraScannerModal'), { ssr: false });
import {
  parseProductsCsv,
  type CsvParseError,
  type CsvProductRow,
} from '@/lib/products/csv';
import { Product } from '../AdminWorkspace';
import { classifyStockLevel, getStockAlertBadgeMeta } from '@/lib/pos/stock-alerts';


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
  const searchContainerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const prevSearchQueryRef = useRef('');
  const searchListboxId = useId();
  const [nowDate] = useState(() => new Date());
  const todayIso = jakartaDate(nowDate);

  const [saving, setSaving] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchDropdownOpen, setSearchDropdownOpen] = useState(false);
  const [searchActiveIdx, setSearchActiveIdx] = useState(-1);
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'low' | 'unpriced' | 'consignment' | 'expiring'>('all');
  const [pageSize, setPageSize] = useState<number>(25);
  const [page, setPage] = useState(1);
  const [allKnownProducts, setAllKnownProducts] = useState<Product[]>(products);
  const [expiryModalOpen, setExpiryModalOpen] = useState(false);
  const [selectedProductIds, setSelectedProductIds] = useState<string[]>([]);
  const [cameraScanTarget, setCameraScanTarget] = useState<'search' | 'form' | null>(null);
  const [csvModalOpen, setCsvModalOpen] = useState(false);
  const [csvRows, setCsvRows] = useState<CsvProductRow[]>([]);
  const [csvErrors, setCsvErrors] = useState<CsvParseError[]>([]);
  const [csvFileName, setCsvFileName] = useState('');
  const [importingCsv, setImportingCsv] = useState(false);
  const [parsingImportFile, setParsingImportFile] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [downloadingTemplate, setDownloadingTemplate] = useState(false);
  const [confirmState, setConfirmState] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  // Keep a full catalog snapshot whenever unfiltered products refresh
  useDeferredEffect(() => {
    if (searchQuery.trim() === '') {
      setAllKnownProducts(products);
    }
  }, [products, searchQuery]);

  // Debounced live table filtering when user types in search input (StrictMode-safe: skip unchanged query)
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (trimmed === prevSearchQueryRef.current) {
      return;
    }
    const timer = setTimeout(() => {
      prevSearchQueryRef.current = trimmed;
      void fetchProducts(trimmed);
    }, ADMIN_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchQuery, fetchProducts]);

  // Close search dropdown on outside pointer click
  useEffect(() => {
    if (!searchDropdownOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (searchContainerRef.current && !searchContainerRef.current.contains(event.target as Node)) {
        setSearchDropdownOpen(false);
        setSearchActiveIdx(-1);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [searchDropdownOpen]);

  const catalogPool = allKnownProducts.length > 0 ? allKnownProducts : products;

  const expiringAlertItems = useMemo<ExpiringProductItem[]>(() => {
    const items: ExpiringProductItem[] = [];
    for (const p of catalogPool) {
      if (!p.nearest_expiry_date || Number(p.stock_qty) <= 0) continue;
      const daysUntil = diffCalendarDays(p.nearest_expiry_date, todayIso);
      if (daysUntil <= EXPIRING_WINDOW_DAYS) {
        items.push({
          id: p.id,
          barcode: p.barcode,
          name: p.name,
          category: p.category,
          unit: p.unit,
          stock_qty: p.stock_qty,
          nearest_expiry_date: p.nearest_expiry_date,
          days_until_expiry: daysUntil,
        });
      }
    }
    items.sort((a, b) => Number(a.days_until_expiry) - Number(b.days_until_expiry));
    return items;
  }, [catalogPool, todayIso]);

  const searchDropdownOptions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return catalogPool.slice(0, ADMIN_SEARCH_DROPDOWN_LIMIT);
    const matches: Product[] = [];
    for (const prod of catalogPool) {
      const nameHit = prod.name.toLowerCase().includes(q);
      const barcodeHit = prod.barcode.toLowerCase().includes(q);
      const catHit = normalizeCategoryDisplay(prod.category).toLowerCase().includes(q);
      if (nameHit || barcodeHit || catHit) {
        matches.push(prod);
        if (matches.length >= ADMIN_SEARCH_DROPDOWN_LIMIT) break;
      }
    }
    return matches;
  }, [catalogPool, searchQuery]);

  // Computed stats from existing products data — no extra fetch needed
  const stats = useMemo(() => {
    const total = totalProductsCount !== undefined && totalProductsCount > 0 ? totalProductsCount : products.length;
    const lowStock = products.filter(p => Number(p.stock_qty) <= Number(p.reorder_threshold)).length;
    return { total, lowStock, expiringSoon: expiringAlertItems.length };
  }, [products, totalProductsCount, expiringAlertItems.length]);

  const filterCategories = useMemo(() => {
    const set = new Set<string>();
    for (const p of products) {
      const cat = normalizeCategoryDisplay(p.category);
      if (cat) set.add(cat);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'id-ID'));
  }, [products]);

  const filteredProducts = useMemo(() => {
    return products.filter(prod => {
      if (categoryFilter !== 'all' && normalizeCategoryDisplay(prod.category) !== categoryFilter) {
        return false;
      }
      if (statusFilter === 'low' && classifyStockLevel(prod.stock_qty, prod.reorder_threshold) === 'ok') {
        return false;
      }
      if (statusFilter === 'unpriced' && Number(prod.sell_price) > 0) {
        return false;
      }
      if (statusFilter === 'consignment' && !prod.is_consignment) {
        return false;
      }
      if (statusFilter === 'expiring') {
        if (!prod.nearest_expiry_date || Number(prod.stock_qty) <= 0) return false;
        if (diffCalendarDays(prod.nearest_expiry_date, todayIso) > EXPIRING_WINDOW_DAYS) return false;
      }
      return true;
    });
  }, [products, categoryFilter, statusFilter, todayIso]);

  const effectivePageSize = pageSize === 0 ? Math.max(1, filteredProducts.length) : pageSize;
  const totalPages = Math.max(1, Math.ceil(filteredProducts.length / effectivePageSize));
  const safePage = Math.min(page, totalPages);
  const pageStart = (safePage - 1) * effectivePageSize;
  const visibleProducts = useMemo(
    () => (pageSize === 0 ? filteredProducts : filteredProducts.slice(pageStart, pageStart + effectivePageSize)),
    [filteredProducts, pageSize, pageStart, effectivePageSize]
  );


  const [showForm, setShowForm] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);

  // Field states (Product)
  const [barcode, setBarcode] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Umum');
  const [unit, setUnit] = useState('pcs');
  const [costPrice, setCostPrice] = useState('');
  const [sellPrice, setSellPrice] = useState('');
  const [stockQty, setStockQty] = useState('');
  const [reorderThreshold, setReorderThreshold] = useState('5');
  const [formError, setFormError] = useState('');
  const [fieldWarnings, setFieldWarnings] = useState<{
    cost?: string;
    sell?: string;
    stock?: string;
    reorder?: string;
    consignmentCost?: string;
  }>({});

  // Consignment form states
  const [isConsignment, setIsConsignment] = useState(false);
  const [consignmentSupplierName, setConsignmentSupplierName] = useState('');
  const [consignmentCostShare, setConsignmentCostShare] = useState('');

  // Expiry date state
  const [nearestExpiryDate, setNearestExpiryDate] = useState('');

  // Quick Restock modal state (explicit +Stok flow with preview, description & Enter confirmation)
  const [restockTarget, setRestockTarget] = useState<Product | null>(null);
  const [restockQtyStr, setRestockQtyStr] = useState('');
  const [restockQtyWarning, setRestockQtyWarning] = useState<string | null>(null);
  const [restockNote, setRestockNote] = useState('');
  const [restockError, setRestockError] = useState('');
  const [restockSubmitting, setRestockSubmitting] = useState(false);

  const categoryOptions = useMemo(
    () => mergeCategoryOptions(catalogPool, [category]),
    [catalogPool, category]
  );

  const duplicateBarcodeProduct = useMemo(
    () => findDuplicateBarcodeProduct(barcode, catalogPool, editingProduct?.id),
    [barcode, catalogPool, editingProduct?.id]
  );

  const doubledBarcodeCandidate = useMemo(
    () => (editingProduct ? null : detectDoubledBarcodeScan(barcode)),
    [barcode, editingProduct]
  );

  const isSellBelowCost = useMemo(() => {
    const costNum = costPrice ? Number(costPrice) : 0;
    const sellNum = sellPrice ? Number(sellPrice) : 0;
    return costNum > 0 && sellNum > 0 && sellNum < costNum;
  }, [costPrice, sellPrice]);

  const consignmentPricingCheck = useMemo(() => {
    if (!isConsignment) {
      return { exceedsSell: false, storeMargin: null as number | null };
    }
    const sellNum = sellPrice ? Number(sellPrice) : 0;
    const shareNum = consignmentCostShare ? Number(consignmentCostShare) : 0;
    if (sellNum <= 0 || !consignmentCostShare) {
      return { exceedsSell: false, storeMargin: null as number | null };
    }
    return {
      exceedsSell: shareNum > sellNum,
      storeMargin: sellNum - shareNum,
    };
  }, [isConsignment, sellPrice, consignmentCostShare]);

  const handleNumericFieldChange = (
    field: 'cost' | 'sell' | 'stock' | 'reorder' | 'consignmentCost',
    rawValue: string,
    setter: React.Dispatch<React.SetStateAction<string>>,
    kind: 'currency' | 'quantity'
  ) => {
    const result = sanitizeNumericFieldInput(rawValue, { kind });
    setter(result.digits);
    setFieldWarnings(prev => ({
      ...prev,
      [field]: result.warning ?? undefined,
    }));
  };

  const handleOpenAddForm = useCallback(() => {
    setEditingProduct(null);
    setBarcode('');
    setName('');
    setCategory('Umum');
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
    setFieldWarnings({});
    setShowForm(true);
  }, []);

  const handleOpenEditForm = useCallback((prod: Product) => {
    setEditingProduct(prod);
    setBarcode(prod.barcode);
    setName(prod.name);
    setCategory(normalizeCategoryDisplay(prod.category));
    setUnit(prod.unit);
    setCostPrice(prod.cost_price ? Math.round(Number(prod.cost_price)).toString() : '');
    setSellPrice(prod.sell_price ? Math.round(Number(prod.sell_price)).toString() : '');
    setStockQty(prod.stock_qty ? Math.round(Number(prod.stock_qty)).toString() : '');
    setReorderThreshold(prod.reorder_threshold ? Math.round(Number(prod.reorder_threshold)).toString() : '5');
    setIsConsignment(!!prod.is_consignment);
    setConsignmentSupplierName(prod.consignment_supplier_name || '');
    setConsignmentCostShare(prod.consignment_cost_share ? Math.round(Number(prod.consignment_cost_share)).toString() : '');
    setNearestExpiryDate(prod.nearest_expiry_date ? prod.nearest_expiry_date.substring(0, 10) : '');
    setFormError('');
    setFieldWarnings({});
    setShowForm(true);
  }, []);

  // Listen to scanner events
  useEffect(() => {
    if (!scannedBarcode) return;
    const rawCode = normalizeBarcodeInput(scannedBarcode.code);
    const dedupedCode = detectDoubledBarcodeScan(rawCode) ?? rawCode;
    const existing = findDuplicateBarcodeProduct(dedupedCode, catalogPool);
    const timer = setTimeout(() => {
      if (existing) {
        handleOpenEditForm(existing);
        onToast(`Produk terdaftar dipindai: ${existing.name}`, 'success');
      } else {
        handleOpenAddForm();
        setBarcode(dedupedCode);
        onToast(`Barcode baru terdeteksi: ${dedupedCode}`, 'success');
      }
    }, 150);
    return () => clearTimeout(timer);
  }, [scannedBarcode, catalogPool, handleOpenEditForm, handleOpenAddForm, onToast]);

  const handleExportProductsExcel = async () => {
    if (exportingExcel) return;
    if (products.length === 0 && (totalProductsCount ?? 0) === 0) {
      onToast('Belum ada produk untuk diekspor.', 'error');
      return;
    }
    setExportingExcel(true);
    try {
      const fallbackName = `Katalog_Produk_${slugifyStoreName(storeSettings.store_name)}_${new Date().toISOString().slice(0, 10)}.xlsx`;
      const result = await downloadServerFile('/api/exports/products', fallbackName);
      if (!result.ok) {
        onToast(result.error, 'error');
        return;
      }
      onToast('Berhasil mengekspor katalog produk ke Excel (.xlsx).', 'success');
    } finally {
      setExportingExcel(false);
    }
  };

  const handleDownloadExcelTemplate = async () => {
    if (downloadingTemplate) return;
    setDownloadingTemplate(true);
    try {
      const result = await downloadServerFile(
        '/api/exports/products-template',
        'Template_Produk_Fahinex.xlsx'
      );
      if (!result.ok) {
        onToast(result.error, 'error');
        return;
      }
      onToast('Template Excel produk berhasil diunduh.', 'success');
    } finally {
      setDownloadingTemplate(false);
    }
  };

  const handleSpreadsheetFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setCsvFileName(file.name);
    setCsvRows([]);
    setCsvErrors([]);

    const lowerName = file.name.toLowerCase();
    const isExcel =
      lowerName.endsWith('.xlsx') ||
      file.type === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

    if (isExcel) {
      setParsingImportFile(true);
      try {
        const formData = new FormData();
        formData.append('file', file);
        const res = await fetch('/api/products/parse-spreadsheet', {
          method: 'POST',
          body: formData,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          const message =
            typeof data.error === 'string'
              ? data.error
              : data.error?.message || 'Gagal membaca file Excel (.xlsx).';
          setCsvErrors([{ line: 1, reason: message }]);
          return;
        }
        setCsvRows(Array.isArray(data.rows) ? data.rows : []);
        setCsvErrors(Array.isArray(data.errors) ? data.errors : []);
      } catch {
        setCsvErrors([{ line: 1, reason: 'Koneksi bermasalah saat membaca file Excel.' }]);
      } finally {
        setParsingImportFile(false);
      }
      return;
    }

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
    setSearchDropdownOpen(false);
    setSearchActiveIdx(-1);
    void fetchProducts(searchQuery.trim());
  };

  const handleSelectSearchOption = (prod: Product) => {
    setSearchQuery(prod.name);
    setSearchDropdownOpen(false);
    setSearchActiveIdx(-1);
    void fetchProducts(prod.name);
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!searchDropdownOpen) {
        setSearchDropdownOpen(true);
        setSearchActiveIdx(searchDropdownOptions.length > 0 ? 0 : -1);
      } else if (searchDropdownOptions.length > 0) {
        setSearchActiveIdx(prev => (prev + 1) % searchDropdownOptions.length);
      }
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (searchDropdownOpen && searchDropdownOptions.length > 0) {
        setSearchActiveIdx(prev => (prev <= 0 ? searchDropdownOptions.length - 1 : prev - 1));
      }
      return;
    }

    if (e.key === 'Enter' && searchDropdownOpen && searchActiveIdx >= 0 && searchDropdownOptions[searchActiveIdx]) {
      e.preventDefault();
      handleSelectSearchOption(searchDropdownOptions[searchActiveIdx]);
      return;
    }

    if (e.key === 'Escape' && searchDropdownOpen) {
      e.preventDefault();
      setSearchDropdownOpen(false);
      setSearchActiveIdx(-1);
    }
  };

  const handleToggleSelectAllProducts = () => {
    const scopeIds = visibleProducts.map(p => p.id);
    const allVisibleSelected = scopeIds.length > 0 && scopeIds.every(id => selectedProductIds.includes(id));
    if (allVisibleSelected) {
      setSelectedProductIds(prev => prev.filter(id => !scopeIds.includes(id)));
    } else {
      setSelectedProductIds(prev => Array.from(new Set([...prev, ...scopeIds])));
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
            onToast(`Produk "${prodName}" berhasil dinonaktifkan.`, 'success');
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
        try {
          const res = await fetch('/api/products/bulk-delete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ids: selectedProductIds }),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            onToast(extractApiError(data, 'Gagal menonaktifkan produk secara massal.').message, 'error');
            return;
          }
          onToast(data.message || `Berhasil menonaktifkan ${count} produk.`, 'success');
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

  const handleOpenQuickRestock = (prod: Product) => {
    setRestockTarget(prod);
    setRestockQtyStr('');
    setRestockQtyWarning(null);
    setRestockNote('');
    setRestockError('');
  };

  const handleConfirmQuickRestock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restockTarget || restockSubmitting) return;
    const qtyNum = Number(restockQtyStr);
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      setRestockError('Masukkan jumlah tambahan stok lebih dari 0.');
      return;
    }

    setRestockSubmitting(true);
    setRestockError('');
    try {
      const noteValue = restockNote.trim() || 'Restok cepat dari Produk & Stok';
      const res = await fetch('/api/products/adjust-stock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId: restockTarget.id,
          qtyChange: qtyNum,
          movementType: 'restock',
          note: noteValue,
        }),
      });

      if (res.ok) {
        onToast(`Berhasil menambahkan +${qtyNum} ${restockTarget.unit} untuk ${restockTarget.name}.`, 'success');
        setRestockTarget(null);
        setRestockQtyStr('');
        setRestockNote('');
        fetchProducts(searchQuery);
      } else {
        const err = await res.json().catch(() => ({}));
        setRestockError(err.error?.message || 'Gagal menambahkan stok.');
      }
    } catch {
      setRestockError('Koneksi database bermasalah. Coba lagi.');
    } finally {
      setRestockSubmitting(false);
    }
  };

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedBarcode = normalizeBarcodeInput(barcode);
    const cleanedName = name.trim();
    const cleanedCategory = category.trim() || 'Umum';
    const cleanedUnit = unit.trim() || 'pcs';

    if (!cleanedBarcode || !cleanedName || !sellPrice || !stockQty) {
      setFormError('Harap lengkapi semua kolom wajib (*) dengan angka yang valid.');
      return;
    }

    if (duplicateBarcodeProduct) {
      setFormError(`Barcode "${cleanedBarcode}" sudah digunakan oleh produk "${duplicateBarcodeProduct.name}".`);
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

    if (isConsignment && (!consignmentSupplierName.trim() || !consignmentCostShare)) {
      setFormError('Untuk produk konsinyasi, harap lengkapi nama penitip dan setoran.');
      return;
    }

    const supplierCostShareNum = consignmentCostShare ? Number(consignmentCostShare) : null;

    if (isConsignment && supplierCostShareNum !== null && supplierCostShareNum > sellPriceNum) {
      setFormError('Setoran ke supplier tidak boleh melebihi harga jual produk.');
      return;
    }

    setSaving(true);
    setFormError('');

    try {
      const url = editingProduct ? `/api/products/${editingProduct.id}` : '/api/products';
      const method = editingProduct ? 'PUT' : 'POST';

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          barcode: cleanedBarcode,
          name: cleanedName,
          category: cleanedCategory,
          unit: cleanedUnit,
          cost_price: costPriceNum,
          sell_price: sellPriceNum,
          stock_qty: stockQtyNum,
          reorder_threshold: reorderThresholdNum,
          is_consignment: isConsignment,
          consignment_supplier_name: isConsignment ? consignmentSupplierName.trim() : null,
          consignment_cost_share: isConsignment ? supplierCostShareNum : null,
          nearest_expiry_date: nearestExpiryDate ? nearestExpiryDate.substring(0, 10) : null,
        }),
      });

      if (res.ok) {
        onToast(editingProduct ? 'Produk berhasil diperbarui.' : 'Produk berhasil ditambahkan.', 'success');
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
      <div className="flex-1 min-w-0 flex flex-col bg-surface-container-lowest rounded-xl border border-outline-variant p-3.5 sm:p-4 lg:overflow-hidden">
        <div className="flex flex-wrap justify-between items-center gap-2.5 mb-3 sm:mb-4 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="font-heading text-base sm:text-lg text-on-surface font-semibold">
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
              disabled={exportingExcel}
              onClick={() => void handleExportProductsExcel()}
              className="bg-surface-container-high hover:bg-surface-container-highest text-on-surface text-xs font-semibold rounded-lg px-3 py-2 min-w-[var(--target-size)] min-h-[var(--target-size)] flex items-center justify-center gap-1.5 transition-colors border border-outline-variant cursor-pointer disabled:opacity-50"
              title="Ekspor katalog produk ke Excel (.xlsx)"
              aria-label="Ekspor katalog produk ke Excel"
            >
              {exportingExcel ? (
                <Loader2 size={14} className="animate-spin" aria-hidden="true" />
              ) : (
                <FileSpreadsheet size={14} aria-hidden="true" />
              )}
              <span className="hidden sm:inline">{exportingExcel ? 'Menyiapkan...' : 'Ekspor Excel'}</span>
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
              className="bg-surface-container-high hover:bg-surface-container-highest text-on-surface text-xs font-semibold rounded-lg px-3 py-2 min-w-[var(--target-size)] min-h-[var(--target-size)] flex items-center justify-center gap-1.5 transition-colors border border-outline-variant cursor-pointer"
              title="Impor massal produk dari Excel (.xlsx) atau CSV"
              aria-label="Impor massal produk"
            >
              <Upload size={14} aria-hidden="true" />
              <span className="hidden sm:inline">Impor Produk</span>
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

        {/* ── Product Stats Strip (Compact 3-col horizontal strip even on 360px) ───────── */}
        <div className="grid grid-cols-3 bg-surface-container border border-outline-variant rounded-xl divide-x divide-outline-variant mb-3 sm:mb-4 shrink-0 print-surface">
          <div id="stat-total-produk" className="px-2.5 sm:px-4 py-2.5 sm:py-3 flex flex-col gap-0.5 sm:gap-1 min-w-0">
            <p className="text-[0.6875rem] sm:text-xs font-medium text-on-surface-variant truncate">Total SKU</p>
            <p className="font-bold font-mono text-lg sm:text-xl text-on-surface leading-tight tabular-nums">
              {loading ? '—' : stats.total}
            </p>
          </div>

          <div id="stat-stok-kritis" className="px-2.5 sm:px-4 py-2.5 sm:py-3 flex flex-col gap-0.5 sm:gap-1 min-w-0">
            <p className="text-[0.6875rem] sm:text-xs font-medium text-on-surface-variant truncate">Stok kritis</p>
            <p className={`font-bold font-mono text-lg sm:text-xl leading-tight tabular-nums ${stats.lowStock > 0 ? 'text-warning' : 'text-on-surface'}`}>
              {loading ? '—' : stats.lowStock}
            </p>
          </div>

          <button
            id="stat-hampir-exp"
            type="button"
            onClick={() => {
              if (expiringAlertItems.length > 0) setExpiryModalOpen(true);
            }}
            disabled={expiringAlertItems.length === 0}
            className={`px-2.5 sm:px-4 py-2.5 sm:py-3 flex flex-col gap-0.5 sm:gap-1 min-w-0 text-left transition-colors ${
              expiringAlertItems.length > 0
                ? 'hover:bg-surface-container-high/70 cursor-pointer'
                : 'cursor-default'
            }`}
            title={expiringAlertItems.length > 0 ? 'Klik untuk melihat daftar barang hampir/sudah kedaluwarsa' : 'Tidak ada barang mendekati kedaluwarsa'}
          >
            <p className="text-[0.6875rem] sm:text-xs font-medium text-on-surface-variant flex items-center gap-1.5 min-w-0">
              <span className="min-w-0 truncate" title="Kedaluwarsa / Hampir kedaluwarsa">
                <span className="sm:hidden">Kedaluwarsa</span>
                <span className="hidden sm:inline">Exp. / Hampir exp.</span>
              </span>
              {expiringAlertItems.length > 0 && (
                <span className="text-[10px] font-semibold text-error underline underline-offset-2 shrink-0">
                  Lihat
                </span>
              )}
            </p>
            <p className={`font-bold font-mono text-lg sm:text-xl leading-tight tabular-nums ${stats.expiringSoon > 0 ? 'text-error' : 'text-on-surface'}`}>
              {loading ? '—' : stats.expiringSoon}
            </p>
          </button>
        </div>

        {/* Search Bar + Category / Status Filter Toolbar */}
        <div className="mb-3 shrink-0 flex flex-col xl:flex-row xl:items-center gap-2">
          <search className="flex-1 min-w-0 max-w-2xl">
            <form onSubmit={handleSearchSubmit} className="flex gap-2">
              <div ref={searchContainerRef} className="relative flex-1 min-w-0">
                <input
                  ref={searchInputRef}
                  id="admin-product-search-input"
                  type="text"
                  role="combobox"
                  aria-autocomplete="list"
                  aria-expanded={searchDropdownOpen}
                  aria-controls={searchListboxId}
                  aria-activedescendant={
                    searchDropdownOpen && searchActiveIdx >= 0 && searchDropdownOptions[searchActiveIdx]
                      ? `${searchListboxId}-opt-${searchActiveIdx}`
                      : undefined
                  }
                  autoComplete="off"
                  enterKeyHint="search"
                  placeholder="Cari nama, kategori, atau barcode (min. 2 huruf / klik ▾)..."
                  value={searchQuery}
                  onChange={e => {
                    const val = e.target.value;
                    setSearchQuery(val);
                    setPage(1);
                    if (val.trim().length >= ADMIN_SEARCH_MIN_CHARS) {
                      setSearchDropdownOpen(true);
                      setSearchActiveIdx(0);
                    } else {
                      setSearchDropdownOpen(false);
                      setSearchActiveIdx(-1);
                    }
                  }}
                  onKeyDown={handleSearchKeyDown}
                  className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 pl-9 pr-24 sm:pr-16 text-on-surface text-sm focus:border-primary outline-none transition-colors placeholder:text-on-surface-variant/70"
                />
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant pointer-events-none" aria-hidden="true" />
              <div className="absolute right-1 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => setCameraScanTarget('search')}
                  className="pos-camera-trigger min-w-[var(--target-size)] min-h-[var(--target-size)] items-center justify-center text-on-surface-variant hover:text-on-surface transition-colors cursor-pointer rounded-md"
                  title="Scan Barcode via Kamera HP untuk Cari Produk"
                  aria-label="Scan Barcode Kamera Admin"
                >
                  <Camera size={17} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  tabIndex={-1}
                  onMouseDown={e => e.preventDefault()}
                  onClick={() => {
                    setSearchDropdownOpen(prev => {
                      const next = !prev;
                      if (next) {
                        setSearchActiveIdx(-1);
                        searchInputRef.current?.focus();
                      }
                      return next;
                    });
                  }}
                  aria-label={searchDropdownOpen ? 'Tutup daftar opsi produk' : 'Tampilkan daftar opsi produk'}
                  title="Pilih dari daftar produk"
                  className="p-1.5 rounded-md text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer"
                >
                  <ChevronDown
                    size={16}
                    aria-hidden="true"
                    className={`transition-transform duration-150 ${searchDropdownOpen ? 'rotate-180' : ''}`}
                  />
                </button>
              </div>

              {searchDropdownOpen && (
                <ul
                  id={searchListboxId}
                  role="listbox"
                  aria-label="Daftar pilihan produk"
                  className="absolute left-0 right-0 top-full mt-1.5 z-40 max-h-72 overflow-y-auto overscroll-contain rounded-xl border border-outline-variant bg-surface-container-lowest shadow-xl py-1"
                >
                  {searchDropdownOptions.length === 0 ? (
                    <li className="px-3.5 py-3 text-xs text-on-surface-variant text-center">
                      Produk tidak ditemukan untuk &ldquo;{searchQuery.trim()}&rdquo;.
                    </li>
                  ) : (
                    searchDropdownOptions.map((prod, idx) => {
                      const isActive = idx === searchActiveIdx;
                      return (
                        <li
                          key={prod.id}
                          id={`${searchListboxId}-opt-${idx}`}
                          role="option"
                          aria-selected={isActive}
                          onMouseDown={e => {
                            e.preventDefault();
                            handleSelectSearchOption(prod);
                          }}
                          onMouseEnter={() => setSearchActiveIdx(idx)}
                          className={`px-3.5 py-2.5 flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                            isActive ? 'bg-primary/10 text-on-surface' : 'hover:bg-surface-container-low text-on-surface'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-semibold text-on-surface truncate" title={prod.name}>{prod.name}</div>
                            <div className="text-[11px] text-on-surface-variant flex flex-wrap items-center gap-x-2 mt-0.5 min-w-0">
                              <span className="font-mono truncate max-w-[9rem]" title={prod.barcode}>{prod.barcode}</span>
                              <span aria-hidden="true">·</span>
                              <span className="truncate max-w-[9rem]" title={normalizeCategoryDisplay(prod.category)}>{normalizeCategoryDisplay(prod.category)}</span>
                              <span aria-hidden="true">·</span>
                              <span className="tabular-nums whitespace-nowrap">Stok: {Number(prod.stock_qty)} {prod.unit}</span>
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="font-mono text-xs font-semibold text-on-surface tabular-nums">
                              Rp {Number(prod.sell_price).toLocaleString('id-ID')}
                            </span>
                            <button
                              type="button"
                              onMouseDown={e => {
                                e.preventDefault();
                                e.stopPropagation();
                                setSearchDropdownOpen(false);
                                setSearchActiveIdx(-1);
                                handleOpenEditForm(prod);
                              }}
                              className="px-2 py-1 rounded-md text-[11px] font-semibold bg-surface-container-high hover:bg-primary hover:text-on-primary text-on-surface transition-colors cursor-pointer"
                            >
                              Edit
                            </button>
                          </div>
                        </li>
                      );
                    })
                  )}
                </ul>
              )}
            </div>
            <button
              type="submit"
              className="bg-surface-container-high border border-outline-variant text-on-surface text-xs font-semibold rounded-lg px-4 hover:bg-surface-container-highest transition-colors cursor-pointer shrink-0"
            >
              Cari
            </button>
          </form>
        </search>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <select
              aria-label="Filter kategori produk"
              value={categoryFilter}
              onChange={e => {
                setCategoryFilter(e.target.value);
                setPage(1);
              }}
              className="bg-surface-dim border border-outline-variant rounded-lg px-2.5 py-2 text-xs text-on-surface focus:border-primary outline-none max-w-[11rem]"
            >
              <option value="all">Semua Kategori</option>
              {filterCategories.map(cat => (
                <option key={cat} value={cat}>{cat}</option>
              ))}
            </select>
            <select
              aria-label="Filter status produk"
              value={statusFilter}
              onChange={e => {
                setStatusFilter(e.target.value as typeof statusFilter);
                setPage(1);
              }}
              className="bg-surface-dim border border-outline-variant rounded-lg px-2.5 py-2 text-xs text-on-surface focus:border-primary outline-none"
            >
              <option value="all">Semua Status</option>
              <option value="low">Stok Kritis / Menipis</option>
              <option value="unpriced">Perlu Harga Jual</option>
              <option value="consignment">Konsinyasi</option>
              <option value="expiring">Kedaluwarsa / ≤7 Hari</option>
            </select>
          </div>
        </div>


        {/* Product Table — single active scroll container for reliable sticky thead */}
        <div className="lg:flex-1 lg:min-h-0 flex flex-col border border-outline-variant rounded-lg bg-surface-dim lg:overflow-hidden">
          {loading ? (
            <SkeletonTableRows rows={6} label="Memuat data produk..." />
          ) : filteredProducts.length === 0 ? (
            <div className="flex items-center justify-center h-48 text-on-surface-variant text-sm px-4 text-center">
              {products.length === 0
                ? 'Belum ada produk atau hasil pencarian nihil.'
                : 'Tidak ada produk yang cocok dengan filter kategori/status.'}
            </div>
          ) : (
            <>

              {/* ── Mobile & Landscape Phone Product List Cards (<768px) ── */}
              <div className="md:hidden flex flex-col divide-y divide-outline-variant/40">
                {visibleProducts.map((prod, idx) => {
                  const lvl = classifyStockLevel(prod.stock_qty, prod.reorder_threshold);
                  const meta = getStockAlertBadgeMeta(lvl);
                  const stockDisplay = Number(prod.stock_qty);
                  const expiryIso = prod.nearest_expiry_date ? prod.nearest_expiry_date.slice(0, 10) : null;
                  const daysLeft = expiryIso ? diffCalendarDays(expiryIso, todayIso) : null;
                  return (
                  <div key={prod.id} className={`${idx >= DEFERRED_ROW_THRESHOLD ? 'fahinex-deferred-row ' : ''}p-3.5 flex flex-col gap-2 bg-surface-container-low/40`}>
                    <div className="flex flex-col gap-1 min-w-0">
                      <span className="font-semibold text-sm text-on-surface leading-snug line-clamp-2 break-words" title={prod.name}>
                        {prod.name}
                      </span>
                      <div className="font-mono text-[0.6875rem] text-on-surface-variant flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                        <span>{prod.barcode}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-sans font-medium">{normalizeCategoryDisplay(prod.category)}</span>
                      </div>
                      {(prod.is_consignment || expiryIso || (prod.pricing_tiers && prod.pricing_tiers.length > 0)) && (
                        <div className="flex flex-wrap items-center gap-1 pt-0.5">
                          {prod.is_consignment && (
                            <span className="text-[0.625rem] bg-warning-container text-on-warning-container border border-warning/25 px-1.5 py-0.5 rounded font-medium">
                              Titipan
                            </span>
                          )}
                          {expiryIso && daysLeft !== null && (
                            <span
                              className={`text-[0.625rem] px-1.5 py-0.5 rounded font-medium border ${
                                daysLeft <= 0 && stockDisplay > 0
                                  ? 'bg-error-container text-on-error-container border-error/25'
                                  : daysLeft <= EXPIRING_WINDOW_DAYS && stockDisplay > 0
                                  ? 'bg-warning-container text-on-warning-container border-warning/25'
                                  : 'bg-surface-container-high text-on-surface-variant border-outline-variant'
                              }`}
                            >
                              Exp: {expiryIso}
                            </span>
                          )}
                          {prod.pricing_tiers && prod.pricing_tiers.slice(0, 2).map(t => (
                            <span
                              key={t.id}
                              className="text-[0.625rem] bg-success-container text-on-success-container border border-success/25 px-1.5 py-0.5 rounded font-mono tabular-nums"
                            >
                              ≥{Number(t.min_qty)}: Rp {Number(t.tier_price).toLocaleString('id-ID')}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-outline-variant/30 flex-wrap text-xs font-mono tabular-nums">
                      <span className="text-on-surface-variant">
                        Modal: <strong className="text-on-surface">Rp {Number(prod.cost_price).toLocaleString('id-ID')}</strong>
                      </span>
                      <span className="text-on-surface font-semibold text-sm">
                        {Number(prod.sell_price) <= 0 ? (
                          <span className="px-1.5 py-0.5 rounded bg-warning-container text-on-warning-container border border-warning/30 text-[0.6875rem] font-semibold">
                            Perlu lengkapi harga
                          </span>
                        ) : (
                          <>Jual: Rp {Number(prod.sell_price).toLocaleString('id-ID')}</>
                        )}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className={`px-2 py-0.5 rounded font-semibold text-xs border font-mono tabular-nums ${meta.className}`}>
                        Stok: {stockDisplay} {prod.unit}
                        {lvl === 'approaching' ? ' (Hampir min)' : lvl === 'critical' ? ' (Kritis)' : lvl === 'out' ? ' (Habis)' : ''}
                      </span>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleOpenQuickRestock(prod)}
                          aria-label={`Tambah stok cepat ${prod.name}`}
                          className="min-h-[var(--target-size)] inline-flex items-center justify-center gap-1 px-2.5 py-1 rounded-lg bg-primary-container/70 text-on-primary-container border border-signal-teal/30 hover:bg-primary hover:text-on-primary text-xs font-semibold transition-colors cursor-pointer"
                        >
                          <Plus size={13} aria-hidden="true" />
                          <span>Stok</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleOpenTiersModal(prod)}
                          aria-label={`Harga grosir ${prod.name}`}
                          title="Kelola Harga Grosir"
                          className="min-w-[var(--target-size)] min-h-[var(--target-size)] inline-flex items-center justify-center p-2 rounded-lg bg-surface-container-high text-on-surface-variant hover:text-on-surface transition-colors cursor-pointer"
                        >
                          <Tag size={15} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleOpenEditForm(prod)}
                          aria-label={`Edit ${prod.name}`}
                          className="min-w-[var(--target-size)] min-h-[var(--target-size)] inline-flex items-center justify-center p-2 rounded-lg bg-surface-container-high text-on-surface-variant hover:text-on-surface transition-colors cursor-pointer"
                        >
                          <Edit2 size={15} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteProduct(prod.id, prod.name)}
                          aria-label={`Nonaktifkan ${prod.name}`}
                          className="min-w-[var(--target-size)] min-h-[var(--target-size)] inline-flex items-center justify-center p-2 rounded-lg bg-error-container/30 text-error hover:bg-error-container transition-colors cursor-pointer"
                        >
                          <Trash2 size={15} aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </div>
                  );
                })}
              </div>

              {/* ── Desktop/Tablet Product Table (>=768px) — zero overflow at 1280px ── */}
              <div tabIndex={0} role="region" aria-label="Tabel daftar produk dan stok" className="hidden md:block flex-1 responsive-table-region h-full">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-surface-container text-xs font-medium text-on-surface-variant">
                      <th className="py-2.5 pl-3 pr-1.5 text-center w-10">
                        <input
                          id="products-select-all"
                          name="select_all_products"
                          type="checkbox"
                          checked={visibleProducts.length > 0 && visibleProducts.every(p => selectedProductIds.includes(p.id))}
                          onChange={handleToggleSelectAllProducts}
                          aria-label="Pilih semua produk di halaman ini"
                          className="w-4 h-4 accent-primary rounded border-outline-variant cursor-pointer"
                        />
                      </th>
                      <th className="py-2.5 px-2 whitespace-nowrap">Barcode</th>
                      <th className="py-2.5 px-2">Nama barang</th>
                      <th className="py-2.5 px-2 whitespace-nowrap">Kategori</th>
                      <th className="py-2.5 px-2 text-right whitespace-nowrap">Modal</th>
                      <th className="py-2.5 px-2 text-right whitespace-nowrap">Harga jual</th>
                      <th className="py-2.5 px-2 text-center whitespace-nowrap">Stok</th>
                      <th className="py-2.5 pl-2 pr-3 text-center whitespace-nowrap">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="text-sm text-on-surface divide-y divide-outline-variant/40">
                    {visibleProducts.map((prod, idx) => (
                      <tr key={prod.id} className={`${idx >= DEFERRED_ROW_THRESHOLD ? 'fahinex-deferred-row ' : ''}hover:bg-surface-container-high/50 transition-colors ${selectedProductIds.includes(prod.id) ? 'bg-surface-container-high' : ''}`}>
                        <td className="py-2.5 pl-3 pr-1.5 text-center w-10">
                          <input
                            id={`product-select-${prod.id}`}
                            name="selected_product_ids"
                            type="checkbox"
                            checked={selectedProductIds.includes(prod.id)}
                            onChange={() => handleToggleProductSelection(prod.id)}
                            aria-label={`Pilih ${prod.name}`}
                            className="w-4 h-4 accent-primary rounded border-outline-variant cursor-pointer"
                          />
                        </td>

                    <td className="py-2.5 px-2 font-mono text-[0.6875rem] xl:text-xs text-on-surface-variant">
                      <div className="max-w-[7.25rem] truncate" title={prod.barcode}>{prod.barcode}</div>
                    </td>
                    <td className="py-2.5 px-2 font-medium">
                      <div className="flex flex-col gap-1 text-left max-w-[13.5rem] xl:max-w-[16rem]">
                        <span className="font-semibold text-xs xl:text-sm text-on-surface line-clamp-2 break-words" title={prod.name}>{prod.name}</span>
                        {prod.is_consignment && (
                          <span
                            className="text-[0.6875rem] bg-warning-container text-on-warning-container border border-warning/25 px-1.5 py-0.5 rounded w-fit max-w-[13rem] truncate leading-tight font-medium"
                            title={`Titipan: ${prod.consignment_supplier_name}`}
                          >
                            Titipan: {prod.consignment_supplier_name}
                          </span>
                        )}
                        {prod.nearest_expiry_date && (() => {
                          const expiryIso = prod.nearest_expiry_date.slice(0, 10);
                          const todayWib = jakartaDate();
                          const daysLeft = diffCalendarDays(expiryIso, todayWib);
                          const isOutOfStock = Number(prod.stock_qty) <= 0;
                          const [ey, em, ed] = expiryIso.split('-').map(Number);
                          const expiryLabel =
                            ey && em && ed
                              ? new Intl.DateTimeFormat('id-ID', {
                                  day: '2-digit',
                                  month: 'short',
                                  year: 'numeric',
                                  timeZone: 'UTC',
                                }).format(new Date(Date.UTC(ey, em - 1, ed)))
                              : expiryIso;
                          return (
                            <span className={`text-[0.6875rem] px-1.5 py-0.5 rounded w-fit leading-tight font-medium border ${
                              daysLeft <= 0 && isOutOfStock
                                ? 'bg-surface-container-high text-on-surface-variant border-outline-variant'
                                : daysLeft <= 0
                                ? 'bg-error-container text-on-error-container border-error/25'
                                : daysLeft <= EXPIRING_WINDOW_DAYS && !isOutOfStock
                                ? 'bg-warning-container text-on-warning-container border-warning/25'
                                : 'bg-surface-container-high text-on-surface-variant border-outline-variant'
                            }`}>
                              {daysLeft <= 0 && isOutOfStock
                                ? `Kedaluwarsa (Stok 0): ${expiryLabel}`
                                : `Kedaluwarsa: ${expiryLabel}`}
                            </span>
                          );
                        })()}
                      </div>
                    </td>
                    <td className="py-2.5 px-2 text-xs text-on-surface-variant">
                      <div className="max-w-[6.75rem] truncate" title={normalizeCategoryDisplay(prod.category)}>
                        {normalizeCategoryDisplay(prod.category)}
                      </div>
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono text-xs text-on-surface-variant tabular-nums whitespace-nowrap">
                      Rp {Number(prod.cost_price || 0).toLocaleString('id-ID')}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums whitespace-nowrap">
                      <div className="flex flex-col items-end">
                        <span className="font-semibold text-xs xl:text-sm text-on-surface whitespace-nowrap">
                          {Number(prod.sell_price) <= 0 ? (
                            <span className="px-2 py-0.5 rounded bg-warning-container text-on-warning-container border border-warning/30 text-[0.6875rem] font-semibold">
                              Perlu harga
                            </span>
                          ) : (
                            <>Rp {Number(prod.sell_price).toLocaleString('id-ID')}</>
                          )}
                        </span>
                        {prod.latest_price_change && (() => {
                          const lpc = prod.latest_price_change;
                          const diff = lpc.new_sell_price - lpc.old_sell_price;
                          if (diff === 0 || lpc.old_sell_price <= 0) return null;
                          const pct = ((diff / lpc.old_sell_price) * 100).toFixed(0);
                          const isUp = diff > 0;
                          const ago = (() => {
                            const ms = Math.max(0, nowDate.getTime() - new Date(lpc.changed_at).getTime());
                            const m = Math.floor(ms / 60000);
                            if (m < 60) return `${m}m lalu`;
                            const h = Math.floor(m / 60);
                            if (h < 24) return `${h}j lalu`;
                            const d = Math.floor(h / 24);
                            return `${d}h lalu`;
                          })();
                          return (
                            <span
                              className={`text-[0.6875rem] mt-1 px-1.5 py-0.5 rounded leading-none font-medium border ${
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
                          <div className="flex flex-col items-end gap-0.5 mt-1">
                            {prod.pricing_tiers.slice(0, 2).map((t) => (
                              <span
                                key={t.id}
                                className="inline-flex items-center text-[0.625rem] xl:text-[0.6875rem] bg-success-container text-on-success-container border border-success/25 px-1.5 py-0.5 rounded leading-tight whitespace-nowrap"
                                title={`${t.name}: Rp ${Number(t.tier_price).toLocaleString('id-ID')} (Min Qty: ${Number(t.min_qty)})`}
                              >
                                ≥{Number(t.min_qty)}: Rp {Number(t.tier_price).toLocaleString('id-ID')}
                              </span>
                            ))}
                            {prod.pricing_tiers.length > 2 && (
                              <button
                                type="button"
                                onClick={() => handleOpenTiersModal(prod)}
                                className="text-[0.625rem] font-semibold text-accent-text hover:underline cursor-pointer"
                              >
                                +{prod.pricing_tiers.length - 2} tier lainnya
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </td>
                    <td className="py-2.5 px-2 text-center whitespace-nowrap">
                      <div className="flex flex-col items-center gap-1">
                        {(() => {
                          const lvl = classifyStockLevel(prod.stock_qty, prod.reorder_threshold);
                          const meta = getStockAlertBadgeMeta(lvl);
                          return (
                            <>
                              <span
                                title={`Status: ${meta.label} (Batas min: ${Number(prod.reorder_threshold ?? 5)})`}
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold border tabular-nums whitespace-nowrap ${meta.className}`}
                              >
                                {lvl !== 'ok' && (
                                  <span
                                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${lvl === 'out' ? 'bg-error' : 'bg-warning'}`}
                                    aria-hidden="true"
                                  />
                                )}
                                {Number(prod.stock_qty)} {prod.unit}
                              </span>
                              {lvl === 'approaching' && (
                                <span className="text-[0.625rem] font-semibold text-warning leading-none">
                                  Mendekati min.
                                </span>
                              )}
                            </>
                          );
                        })()}
                        <button
                          type="button"
                          onClick={() => handleOpenQuickRestock(prod)}
                          aria-label={`Tambah stok cepat ${prod.name}`}
                          className="inline-flex items-center justify-center gap-1 px-2 py-0.5 rounded-md bg-surface-container-low hover:bg-primary-container/70 hover:text-on-primary-container border border-outline-variant hover:border-signal-teal/35 text-[0.6875rem] font-semibold text-on-surface transition-colors cursor-pointer whitespace-nowrap"
                          title="Tambah stok masuk cepat dengan keterangan & konfirmasi"
                        >
                          <Plus size={11} aria-hidden="true" />
                          <span>Stok</span>
                        </button>
                      </div>
                    </td>
                    <td className="py-2.5 pl-2 pr-3 text-center whitespace-nowrap">
                      <div className="flex items-center justify-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleOpenTiersModal(prod)}
                          aria-label={`Harga grosir ${prod.name}`}
                          className="p-1.5 hover:bg-surface-container-high hover:text-on-surface rounded-md text-on-surface-variant transition-colors cursor-pointer shrink-0"
                          title="Kelola Harga Grosir"
                        >
                          <Tag size={14} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleOpenEditForm(prod)}
                          aria-label={`Edit ${prod.name}`}
                          className="p-1.5 hover:bg-surface-container-high hover:text-on-surface rounded-md text-on-surface-variant transition-colors cursor-pointer shrink-0"
                          title="Edit Produk"
                        >
                          <Edit2 size={14} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteProduct(prod.id, prod.name)}
                          aria-label={`Nonaktifkan ${prod.name}`}
                          className="p-1.5 hover:bg-error-container hover:text-on-error-container rounded-md text-on-surface-variant transition-colors cursor-pointer shrink-0"
                          title="Nonaktifkan Produk"
                        >
                          <Trash2 size={14} aria-hidden="true" />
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

    {/* Pagination Bar */}
    {!loading && filteredProducts.length > 0 && (
      <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 shrink-0 text-xs text-on-surface-variant">
        <div className="flex flex-wrap items-center gap-2">
          <span className="tabular-nums">
            Menampilkan {pageStart + 1}–{Math.min(pageStart + visibleProducts.length, filteredProducts.length)} dari {filteredProducts.length} produk
          </span>
          <select
            aria-label="Jumlah produk per halaman"
            value={pageSize}
            onChange={e => {
              setPageSize(Number(e.target.value));
              setPage(1);
            }}
            className="bg-surface-dim border border-outline-variant rounded-md px-2 py-1 text-[0.6875rem] text-on-surface focus:border-primary outline-none"
          >
            <option value={25}>25 / hal</option>
            <option value={50}>50 / hal</option>
            <option value={0}>Semua</option>
          </select>
        </div>

        {pageSize !== 0 && totalPages > 1 && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage(p => Math.max(1, p - 1))}
              className="px-2.5 py-1.5 rounded-lg border border-outline-variant bg-surface-container-low hover:bg-surface-container-high text-on-surface inline-flex items-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <ChevronLeft size={13} aria-hidden="true" />
              <span>Sebelumnya</span>
            </button>
            <span className="font-mono px-2 tabular-nums">
              {safePage}/{totalPages}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage(p => Math.min(totalPages, p + 1))}
              className="px-2.5 py-1.5 rounded-lg border border-outline-variant bg-surface-container-low hover:bg-surface-container-high text-on-surface inline-flex items-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <span>Berikutnya</span>
              <ChevronRight size={13} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    )}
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
                  onChange={e => {
                    const cleaned = e.target.value.replace(/[\x00-\x1F\x7F]/g, '');
                    setBarcode(cleaned);
                  }}
                  placeholder="Contoh: 89912345"
                  className={`w-full bg-surface-dim border rounded-lg pl-3 pr-11 py-2.5 text-on-surface text-sm focus:border-signal-teal outline-none transition-colors font-mono ${
                    duplicateBarcodeProduct
                      ? 'border-error'
                      : doubledBarcodeCandidate
                        ? 'border-warning'
                        : 'border-outline-variant'
                  }`}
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
              {doubledBarcodeCandidate && (
                <div role="status" className="mt-1 rounded-lg border border-warning/30 bg-warning-container/60 text-on-warning-container px-2.5 py-2 text-[11px] flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5">
                    <AlertTriangle size={13} className="shrink-0" aria-hidden="true" />
                    <span>Digit barcode terdeteksi ganda.</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setBarcode(doubledBarcodeCandidate)}
                    className="font-semibold underline underline-offset-2 hover:opacity-80 cursor-pointer"
                  >
                    Rapikan ({doubledBarcodeCandidate})
                  </button>
                </div>
              )}
              {duplicateBarcodeProduct && (
                <div role="alert" className="mt-1 rounded-lg border border-error/30 bg-error-container text-on-error-container px-2.5 py-2 text-[11px] flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 min-w-0">
                    <AlertCircle size={13} className="shrink-0" aria-hidden="true" />
                    <span className="leading-snug break-words">Sudah dipakai oleh <strong>{duplicateBarcodeProduct.name}</strong></span>
                  </span>
                  <button
                    type="button"
                    onClick={() => handleOpenEditForm(duplicateBarcodeProduct)}
                    className="font-semibold underline underline-offset-2 hover:opacity-80 cursor-pointer shrink-0"
                  >
                    Edit Produk Ini
                  </button>
                </div>
              )}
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
                className="fahinex-select w-full px-3 py-2.5 text-sm"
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
              <CategoryCombobox
                id="product-modal-category"
                value={category}
                onChange={setCategory}
                options={categoryOptions}
                placeholder="Pilih atau ketik kategori baru..."
                disabled={saving}
                inputClassName="w-full bg-surface-dim border border-outline-variant rounded-lg pl-3 pr-9 py-2.5 text-sm text-on-surface placeholder:text-on-surface-variant/60 focus:border-signal-teal outline-none transition-colors disabled:opacity-50"
              />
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
                className="fahinex-select w-full px-3 py-2.5 text-sm"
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
                value={costPrice ? Number(costPrice).toLocaleString('id-ID') : ''}
                onChange={e => handleNumericFieldChange('cost', e.target.value, setCostPrice, 'currency')}
                placeholder="0"
                className={`w-full bg-surface-dim border rounded-lg px-3 py-2.5 text-on-surface text-sm font-mono focus:border-signal-teal outline-none transition-colors ${
                  fieldWarnings.cost ? 'border-warning' : 'border-outline-variant'
                }`}
                disabled={saving}
              />
              {fieldWarnings.cost && (
                <p role="status" className="text-[11px] text-warning flex items-start gap-1 leading-snug">
                  <AlertTriangle size={12} className="shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{fieldWarnings.cost}</span>
                </p>
              )}
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="product-modal-sell" className="text-xs font-semibold text-on-surface-variant">
                Harga Jual (Rp) *
              </label>
              <input
                id="product-modal-sell"
                type="text"
                inputMode="numeric"
                value={sellPrice ? Number(sellPrice).toLocaleString('id-ID') : ''}
                onChange={e => handleNumericFieldChange('sell', e.target.value, setSellPrice, 'currency')}
                placeholder="0"
                className={`w-full bg-surface-dim border rounded-lg px-3 py-2.5 text-on-surface text-sm font-mono focus:border-signal-teal outline-none transition-colors ${
                  fieldWarnings.sell ? 'border-warning' : 'border-outline-variant'
                }`}
                required
                disabled={saving}
              />
              {fieldWarnings.sell && (
                <p role="status" className="text-[11px] text-warning flex items-start gap-1 leading-snug">
                  <AlertTriangle size={12} className="shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{fieldWarnings.sell}</span>
                </p>
              )}
              {!fieldWarnings.sell && isSellBelowCost && (
                <p role="status" className="text-[11px] text-warning flex items-start gap-1 leading-snug">
                  <AlertTriangle size={12} className="shrink-0 mt-0.5" aria-hidden="true" />
                  <span>Perhatian: harga jual lebih rendah dari harga modal.</span>
                </p>
              )}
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
                value={stockQty ? Number(stockQty).toLocaleString('id-ID') : ''}
                onChange={e => handleNumericFieldChange('stock', e.target.value, setStockQty, 'quantity')}
                placeholder="0"
                className={`w-full bg-surface-dim border rounded-lg px-3 py-2.5 text-on-surface text-sm font-mono focus:border-signal-teal outline-none transition-colors ${
                  fieldWarnings.stock ? 'border-warning' : 'border-outline-variant'
                }`}
                required
                disabled={saving}
              />
              {fieldWarnings.stock && (
                <p role="status" className="text-[11px] text-warning flex items-start gap-1 leading-snug">
                  <AlertTriangle size={12} className="shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{fieldWarnings.stock}</span>
                </p>
              )}
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="product-modal-reorder" className="text-xs font-semibold text-on-surface-variant">
                Batas Min Stok
              </label>
              <input
                id="product-modal-reorder"
                type="text"
                inputMode="numeric"
                value={reorderThreshold ? Number(reorderThreshold).toLocaleString('id-ID') : ''}
                onChange={e => handleNumericFieldChange('reorder', e.target.value, setReorderThreshold, 'quantity')}
                placeholder="5"
                className={`w-full bg-surface-dim border rounded-lg px-3 py-2.5 text-on-surface text-sm font-mono focus:border-signal-teal outline-none transition-colors ${
                  fieldWarnings.reorder ? 'border-warning' : 'border-outline-variant'
                }`}
                disabled={saving}
              />
              {fieldWarnings.reorder && (
                <p role="status" className="text-[11px] text-warning flex items-start gap-1 leading-snug">
                  <AlertTriangle size={12} className="shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{fieldWarnings.reorder}</span>
                </p>
              )}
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
              className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3 py-2.5 text-on-surface text-sm focus:border-signal-teal outline-none transition-colors"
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
                    type="text"
                    inputMode="numeric"
                    value={consignmentCostShare ? Number(consignmentCostShare).toLocaleString('id-ID') : ''}
                    onChange={e => handleNumericFieldChange('consignmentCost', e.target.value, setConsignmentCostShare, 'currency')}
                    placeholder="0"
                    required={isConsignment}
                    aria-invalid={consignmentPricingCheck.exceedsSell ? 'true' : 'false'}
                    className={`w-full bg-surface-dim border rounded-lg px-3 py-2.5 text-on-surface text-sm font-mono focus:border-signal-teal outline-none transition-colors ${
                      consignmentPricingCheck.exceedsSell
                        ? 'border-error'
                        : fieldWarnings.consignmentCost
                        ? 'border-warning'
                        : 'border-outline-variant'
                    }`}
                    disabled={saving}
                  />
                  {consignmentPricingCheck.exceedsSell && (
                    <p role="alert" className="text-[11px] text-error font-medium flex items-start gap-1 leading-snug">
                      <AlertCircle size={12} className="shrink-0 mt-0.5" aria-hidden="true" />
                      <span>Setoran ke supplier melebihi harga jual (rugi Rp {Math.abs(consignmentPricingCheck.storeMargin ?? 0).toLocaleString('id-ID')}/unit).</span>
                    </p>
                  )}
                  {!consignmentPricingCheck.exceedsSell && consignmentPricingCheck.storeMargin !== null && (
                    <p className="text-[11px] text-success font-medium leading-snug">
                      Komisi toko: Rp {consignmentPricingCheck.storeMargin.toLocaleString('id-ID')} / {unit || 'pcs'}
                    </p>
                  )}
                  {fieldWarnings.consignmentCost && (
                    <p role="status" className="text-[11px] text-warning flex items-start gap-1 leading-snug">
                      <AlertTriangle size={12} className="shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{fieldWarnings.consignmentCost}</span>
                    </p>
                  )}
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
        title="Impor Katalog Produk (Excel / CSV)"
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
              disabled={importingCsv || parsingImportFile || csvRows.length === 0}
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
                  <span>Impor {csvRows.length > 0 ? `${csvRows.length} Produk` : 'Produk'}</span>
                </>
              )}
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-surface-dim border border-outline-variant">
            <div className="text-xs text-on-surface-variant">
              Gunakan <strong className="text-on-surface">Template Excel (.xlsx)</strong> agar barcode tidak berubah format, atau unggah file <code className="font-mono text-on-surface">.csv</code>.
            </div>
            <button
              type="button"
              disabled={downloadingTemplate}
              onClick={() => void handleDownloadExcelTemplate()}
              className="px-3 py-1.5 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-xs font-semibold text-on-surface inline-flex items-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-50"
            >
              {downloadingTemplate ? (
                <Loader2 size={13} className="animate-spin" aria-hidden="true" />
              ) : (
                <Download size={13} aria-hidden="true" />
              )}
              <span>Unduh Template Excel</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <input
              id="products-spreadsheet-file"
              name="products_spreadsheet_file"
              ref={csvFileInputRef}
              type="file"
              accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={handleSpreadsheetFileSelect}
              className="hidden"
              aria-label="Pilih file Excel atau CSV katalog produk"
            />
            <button
              type="button"
              disabled={importingCsv || parsingImportFile}
              onClick={() => csvFileInputRef.current?.click()}
              className="px-4 py-2 rounded-lg bg-surface-container-high hover:bg-surface-container-highest text-on-surface border border-outline-variant text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50"
            >
              {parsingImportFile ? (
                <Loader2 size={14} className="animate-spin" aria-hidden="true" />
              ) : (
                <Upload size={14} aria-hidden="true" />
              )}
              <span>{parsingImportFile ? 'Membaca file...' : 'Pilih File Excel / CSV'}</span>
            </button>
            {csvFileName && (
              <span className="text-xs font-mono text-on-surface-variant inline-flex items-center gap-1 min-w-0 max-w-full">
                <span className="truncate max-w-[180px]" title={csvFileName}>{csvFileName}</span>
                <span className="shrink-0">({csvRows.length} baris valid)</span>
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
                  <tr className="bg-surface-container border-b border-outline-variant text-xs font-medium text-on-surface-variant sticky top-0">
                    <th className="p-2 pl-3">Barcode</th>
                    <th className="p-2">Nama</th>
                    <th className="p-2 text-right">Modal</th>
                    <th className="p-2 text-right">Jual</th>
                    <th className="p-2 text-center pr-3">Stok</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-outline-variant/40">
                  {csvRows.slice(0, 15).map((r, idx) => (
                    <tr key={`${r.barcode}-${idx}`}>
                      <td className="p-2 pl-3 font-mono text-[0.6875rem] text-on-surface-variant">{r.barcode}</td>
                      <td className="p-2 font-semibold text-on-surface">
                        <div className="max-w-[14rem] truncate" title={r.name}>{r.name}</div>
                      </td>
                      <td className="p-2 text-right font-mono tabular-nums">Rp {r.cost_price.toLocaleString('id-ID')}</td>
                      <td className="p-2 text-right font-mono font-semibold text-on-surface tabular-nums">Rp {r.sell_price.toLocaleString('id-ID')}</td>
                      <td className="p-2 text-center font-mono pr-3 tabular-nums">{r.stock_qty} {r.unit}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {csvRows.length > 15 && (
                <p className="text-[0.6875rem] text-on-surface-variant px-3 py-2 border-t border-outline-variant/30">
                  Menampilkan 15 dari {csvRows.length} baris valid.
                </p>
              )}
            </div>
          )}
        </div>
      </ModalDialog>

      {/* Quick Restock Confirmation Modal */}
      <ModalDialog
        id="product-quick-restock-dialog"
        open={Boolean(restockTarget)}
        onClose={() => {
          if (!restockSubmitting) setRestockTarget(null);
        }}
        dismissible={!restockSubmitting}
        title={restockTarget ? `Tambah Stok: ${restockTarget.name}` : 'Tambah Stok Cepat'}
        subtitle={
          restockTarget
            ? `Barcode ${restockTarget.barcode} · Stok saat ini: ${Number(restockTarget.stock_qty)} ${restockTarget.unit}`
            : undefined
        }
        icon={<Plus size={18} aria-hidden="true" />}
        maxWidth="26rem"
        footer={
          <>
            <button
              type="button"
              disabled={restockSubmitting}
              onClick={() => setRestockTarget(null)}
              className="px-4 py-2 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-on-surface text-xs font-semibold cursor-pointer"
            >
              Batal
            </button>
            <button
              id="btn-confirm-quick-restock"
              type="submit"
              form="quick-restock-form"
              disabled={restockSubmitting || !restockQtyStr || Number(restockQtyStr) <= 0}
              className="px-5 py-2 rounded-lg bg-primary hover:bg-primary-hover text-on-primary text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {restockSubmitting ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
              <span>Konfirmasi Tambah Stok</span>
            </button>
          </>
        }
      >
        {restockTarget && (
          <form id="quick-restock-form" onSubmit={handleConfirmQuickRestock} className="flex flex-col gap-3.5">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="quick-restock-qty" className="text-xs font-semibold text-on-surface">
                Jumlah Tambahan ({restockTarget.unit}) <span className="text-error">*</span>
              </label>
              <input
                id="quick-restock-qty"
                type="text"
                inputMode="numeric"
                autoFocus
                required
                value={restockQtyStr}
                onChange={e => {
                  const res = sanitizeNumericFieldInput(e.target.value, { kind: 'quantity' });
                  setRestockQtyStr(res.digits);
                  setRestockQtyWarning(res.warning);
                  setRestockError('');
                }}
                placeholder="Contoh: 12"
                className={`w-full min-h-[44px] bg-surface-dim border rounded-lg px-3 py-2 text-sm font-mono font-bold text-on-surface focus:border-primary outline-none ${
                  restockQtyWarning ? 'border-warning' : 'border-outline-variant'
                }`}
                disabled={restockSubmitting}
              />
              {restockQtyWarning && (
                <p role="status" className="text-[11px] text-warning flex items-start gap-1 leading-snug">
                  <AlertTriangle size={12} className="shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{restockQtyWarning}</span>
                </p>
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="quick-restock-note" className="text-xs font-semibold text-on-surface">
                Keterangan / Deskripsi Stok Masuk
              </label>
              <input
                id="quick-restock-note"
                type="text"
                maxLength={140}
                value={restockNote}
                onChange={e => setRestockNote(e.target.value)}
                placeholder="Contoh: Belanja agen pasar / Kiriman supplier pagi"
                className="w-full min-h-[44px] bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-sm text-on-surface focus:border-primary outline-none placeholder:text-on-surface-variant/70"
                disabled={restockSubmitting}
              />
            </div>

            <div className="rounded-xl bg-surface-container-low border border-outline-variant px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
              <span className="text-on-surface-variant font-medium">Perkiraan stok baru:</span>
              <span className="font-mono font-bold text-on-surface tabular-nums">
                {Number(restockTarget.stock_qty)} + {Number(restockQtyStr) || 0} ={' '}
                <span className="text-success">
                  {Number(restockTarget.stock_qty) + (Number(restockQtyStr) || 0)} {restockTarget.unit}
                </span>
              </span>
            </div>

            {restockError && (
              <div role="alert" className="flex items-center gap-2 bg-error-container text-on-error-container border border-error/25 rounded-lg p-2.5 text-xs">
                <AlertCircle size={14} className="shrink-0" aria-hidden="true" />
                <span>{restockError}</span>
              </div>
            )}
          </form>
        )}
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

    {/* Expiring Inventory Modal (triggered by clicking Hampir exp. stat card) */}
    <ExpiryAlertModal
      open={expiryModalOpen}
      items={expiringAlertItems}
      isOwner
      onClose={() => setExpiryModalOpen(false)}
    />

    {/* Camera Barcode Scanner Modal for Admin */}
    {cameraScanTarget && (
      <CameraScannerModal
        onScanSuccess={(code) => {
          const normalized = normalizeBarcodeInput(code);
          const deduped = detectDoubledBarcodeScan(normalized) ?? normalized;
          if (cameraScanTarget === 'search') {
            setSearchQuery(deduped);
            void fetchProducts(deduped);
          } else if (cameraScanTarget === 'form') {
            setBarcode(deduped);
          }
          setCameraScanTarget(null);
        }}
        onClose={() => setCameraScanTarget(null)}
      />
    )}
  </>
);
}



