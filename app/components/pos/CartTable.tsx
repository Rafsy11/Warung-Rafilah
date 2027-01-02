import { useDeferredEffect } from '@/lib/useDeferredEffect';
import React, { useState, useCallback, useEffect, useMemo, useRef, useId } from 'react';
import { X, ScanBarcode, Plus, Minus, Trash2, AlertCircle, AlertTriangle, Camera, LayoutGrid, List, PauseCircle, Clock, Tag, ChevronDown, PackageCheck } from 'lucide-react';
import type { CartItem } from '@/types/pos';
import type { HeldCart } from '@/lib/pos/held-carts';
import type { PosLayoutMode } from '@/lib/store-settings-types';
import { resolveProductStock } from '@/lib/pos/cart-stock';
import { formatDiscountBadgeText } from '@/lib/pos/discounts';
import CartQtyInput from '@/components/pos/CartQtyInput';
import {
  getAllCachedProducts,
  refreshProductCache,
  searchProductsLocal,
  type CachedProduct,
} from '@/lib/cache/product-cache';
import { sanitizeNumericFieldInput, mergeCategoryOptions } from '@/lib/pos/product-input-validation';
import { extractHttpResponseError } from '@/lib/api/client';
import dynamic from 'next/dynamic';
import ModalDialog from '@/components/ui/ModalDialog';
import CategoryCombobox from '@/components/ui/CategoryCombobox';
import WholesaleTiersEditor, {
  serializeDraftTiers,
  type DraftWholesaleTier,
} from '@/components/pos/WholesaleTiersEditor';
import { useToast } from '@/components/ui/ToastProvider';

const CameraScannerModal = dynamic(() => import('@/components/pos/CameraScannerModal'), { ssr: false });

const KASIR_DROPDOWN_LIMIT = 15;
const KASIR_SEARCH_MIN_CHARS = 2;

export default function CartTable({
  items,
  heldCarts = [],
  layoutMode = 'retail',
  onLayoutModeChange,
  onHoldCart,
  onRestoreHeldCart,
  onDeleteHeldCart,
  onScan,
  onAddCatalogItemWithQty,
  onRemove,
  onBulkRemove,
  onChangeQty,
  onAddManualItem,
  onSavedNewProduct,
  isOffline = false,
}: {
  items: CartItem[];
  heldCarts?: HeldCart[];
  layoutMode?: PosLayoutMode;
  onLayoutModeChange?: (nextMode: PosLayoutMode) => void;
  onHoldCart?: () => void;
  onRestoreHeldCart?: (id: string) => void;
  onDeleteHeldCart?: (id: string) => void;
  onScan: (barcode: string) => void;
  onAddCatalogItemWithQty?: (barcode: string, qty: number) => Promise<void> | void;
  onRemove: (id: string) => void;
  onBulkRemove?: (ids: string[]) => void;
  onChangeQty?: (id: string, newQty: number) => void;
  onAddManualItem?: (item: CartItem) => void;
  onSavedNewProduct?: (
    product: { id: string; barcode: string; name: string; price: number; stock: number },
    qty?: number
  ) => void;
  isOffline?: boolean;
}) {
  const { showToast } = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const scanContainerRef = useRef<HTMLDivElement>(null);
  const customComboContainerRef = useRef<HTMLDivElement>(null);
  const customNameInputRef = useRef<HTMLInputElement>(null);
  const customListboxId = useId();
  const [inputValue, setInputValue] = useState('');
  const [searchResults, setSearchResults] = useState<CachedProduct[]>([]);
  const [searchError, setSearchError] = useState('');
  const [searchRetryTick, setSearchRetryTick] = useState(0);
  const [browseAllOpen, setBrowseAllOpen] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const [selectedCartIds, setSelectedCartIds] = useState<string[]>([]);
  const [showCameraScanner, setShowCameraScanner] = useState(false);

  // Focus input on mount and whenever items count changes
  useEffect(() => {
    if (window.matchMedia('(pointer: fine)').matches) inputRef.current?.focus();
  }, [items.length]);

  // Item Non-Barcode / Catalog Quick Entry Modal states
  const [showCustomModal, setShowCustomModal] = useState(false);
  const [customName, setCustomName] = useState('');
  const [customPriceStr, setCustomPriceStr] = useState('');
  const [customQtyStr, setCustomQtyStr] = useState('1');
  const [customError, setCustomError] = useState('');
  const [customPriceWarning, setCustomPriceWarning] = useState<string | null>(null);
  const [customQtyWarning, setCustomQtyWarning] = useState<string | null>(null);
  const [selectedCatalogProduct, setSelectedCatalogProduct] = useState<CachedProduct | null>(null);
  const [customDropdownOpen, setCustomDropdownOpen] = useState(false);
  const [customCatalogMatches, setCustomCatalogMatches] = useState<CachedProduct[]>([]);
  const [customActiveIdx, setCustomActiveIdx] = useState(-1);
  const [submittingCustom, setSubmittingCustom] = useState(false);
  const [saveToCatalog, setSaveToCatalog] = useState(false);
  const [catalogBarcode, setCatalogBarcode] = useState('');
  const [catalogCategory, setCatalogCategory] = useState('Umum');
  const [catalogCostStr, setCatalogCostStr] = useState('');
  const [catalogStockStr, setCatalogStockStr] = useState('10');
  const [catalogCostWarning, setCatalogCostWarning] = useState<string | null>(null);
  const [catalogStockWarning, setCatalogStockWarning] = useState<string | null>(null);
  const [catalogExpiryDate, setCatalogExpiryDate] = useState('');
  const [catalogDraftTiers, setCatalogDraftTiers] = useState<DraftWholesaleTier[]>([]);
  const [catalogTierHasWarnings, setCatalogTierHasWarnings] = useState(false);

  const categoryOptions = useMemo(
    () => mergeCategoryOptions(getAllCachedProducts(), [catalogCategory]),
    [catalogCategory]
  );

  const resetCustomModal = useCallback((initialName = '') => {
    setCustomName(initialName);
    setCustomPriceStr('');
    setCustomQtyStr('1');
    setCustomError('');
    setCustomPriceWarning(null);
    setCustomQtyWarning(null);
    setSelectedCatalogProduct(null);
    setCustomDropdownOpen(false);
    setCustomCatalogMatches([]);
    setCustomActiveIdx(-1);
    setSaveToCatalog(false);
    setCatalogBarcode('');
    setCatalogCategory('Umum');
    setCatalogCostStr('');
    setCatalogStockStr('10');
    setCatalogCostWarning(null);
    setCatalogStockWarning(null);
    setCatalogExpiryDate('');
    setCatalogDraftTiers([]);
    setCatalogTierHasWarnings(false);
  }, []);

  // Keep selection state in sync with items list
  useEffect(() => {
    const timer = setTimeout(() => {
      setSelectedCartIds(prev => prev.filter(id => items.some(item => item.id === id)));
    }, 0);
    return () => clearTimeout(timer);
  }, [items]);

  // Warm up product cache on mount
  useEffect(() => {
    void refreshProductCache();
  }, []);

  // Dismiss main search dropdown on outside click
  useEffect(() => {
    if (searchResults.length === 0 && !browseAllOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (scanContainerRef.current && !scanContainerRef.current.contains(event.target as Node)) {
        setBrowseAllOpen(false);
        setSearchResults([]);
        setSearchError('');
        setSelectedIndex(-1);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [searchResults.length, browseAllOpen]);

  // Dismiss custom modal catalog dropdown on outside click
  useEffect(() => {
    if (!customDropdownOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (customComboContainerRef.current && !customComboContainerRef.current.contains(event.target as Node)) {
        setCustomDropdownOpen(false);
        setCustomActiveIdx(-1);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [customDropdownOpen]);

  // Fast debounced search for main Kasir product lookup (supports >=2 chars OR chevron browse)
  useDeferredEffect(() => {
    const trimmed = inputValue.trim();
    if (trimmed.length < KASIR_SEARCH_MIN_CHARS) {
      if (browseAllOpen) {
        const cached = getAllCachedProducts(KASIR_DROPDOWN_LIMIT);
        if (cached.length > 0) {
          setSearchResults(cached);
          setSelectedIndex(-1);
          return;
        }
        let active = true;
        void refreshProductCache().then(fresh => {
          if (!active) return;
          setSearchResults(fresh.slice(0, KASIR_DROPDOWN_LIMIT));
          setSelectedIndex(-1);
        });
        return () => { active = false; };
      }
      setSearchResults([]);
      setSearchError('');
      setSelectedIndex(-1);
      return;
    }

    const localMatches = searchProductsLocal(trimmed, KASIR_DROPDOWN_LIMIT);
    if (localMatches.length > 0) {
      setSearchError('');
      setSearchResults(localMatches);
      setSelectedIndex(0);
      return;
    }

    const timer = setTimeout(async () => {
      try {
        setSearchError('');
        const res = await fetch(`/api/products?search=${encodeURIComponent(trimmed)}&limit=${KASIR_DROPDOWN_LIMIT}`);
        if (res.status === 401) {
          if (typeof window !== 'undefined' && window.location.pathname !== '/login') {
            window.location.href = '/login?reason=session_expired';
          }
          return;
        }
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
          const items = Array.isArray(data.items) ? data.items : [];
          setSearchResults(items);
          setSelectedIndex(items.length > 0 ? 0 : -1);
          setSearchError('');
        } else {
          setSearchResults([]);
          setSelectedIndex(-1);
          setSearchError(extractHttpResponseError(res, data, 'Gagal mencari produk di server.').message);
        }
      } catch (err) {
        console.error('Error searching products:', err);
        setSearchResults([]);
        setSelectedIndex(-1);
        setSearchError('Koneksi ke server terputus. Periksa jaringan Anda.');
      }
    }, 150);

    return () => clearTimeout(timer);
  }, [inputValue, browseAllOpen, searchRetryTick]);

  // Catalog dropdown matches inside the Item Manual / Tambah Barang modal
  useDeferredEffect(() => {
    if (!showCustomModal || !customDropdownOpen) return;
    const trimmed = customName.trim();
    if (trimmed.length < KASIR_SEARCH_MIN_CHARS) {
      const cached = getAllCachedProducts(KASIR_DROPDOWN_LIMIT);
      if (cached.length > 0) {
        setCustomCatalogMatches(cached);
        return;
      }
      let active = true;
      void refreshProductCache().then(fresh => {
        if (!active) return;
        setCustomCatalogMatches(fresh.slice(0, KASIR_DROPDOWN_LIMIT));
      });
      return () => { active = false; };
    }

    const localMatches = searchProductsLocal(trimmed, KASIR_DROPDOWN_LIMIT);
    if (localMatches.length > 0) {
      setCustomCatalogMatches(localMatches);
      return;
    }

    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/products?search=${encodeURIComponent(trimmed)}&limit=${KASIR_DROPDOWN_LIMIT}`);
        if (res.ok) {
          const data = await res.json().catch(() => ({}));
          setCustomCatalogMatches(data.items || []);
        }
      } catch {
        setCustomCatalogMatches([]);
      }
    }, 150);

    return () => clearTimeout(timer);
  }, [showCustomModal, customDropdownOpen, customName]);

  useEffect(() => {
    const onAddNonBarcode = () => {
      resetCustomModal(inputValue.trim());
      setShowCustomModal(true);
    };
    window.addEventListener('hotkey-add-non-barcode', onAddNonBarcode);
    return () => window.removeEventListener('hotkey-add-non-barcode', onAddNonBarcode);
  }, [inputValue, resetCustomModal]);

  const handleSelectProduct = useCallback(
    (barcode: string) => {
      onScan(barcode);
      setInputValue('');
      setBrowseAllOpen(false);
      setSearchResults([]);
      setSearchError('');
      setSelectedIndex(-1);
    },
    [onScan]
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.nativeEvent.isComposing) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (searchResults.length === 0) {
          setBrowseAllOpen(true);
          const cached = getAllCachedProducts(KASIR_DROPDOWN_LIMIT);
          if (cached.length > 0) {
            setSearchResults(cached);
            setSelectedIndex(0);
          }
          return;
        }
        setSelectedIndex(prev => (prev + 1) % searchResults.length);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex(prev =>
          searchResults.length > 0 ? (prev - 1 + searchResults.length) % searchResults.length : -1
        );
      } else if (e.key === 'Escape') {
        if (searchResults.length > 0 || browseAllOpen) {
          e.preventDefault();
          e.stopPropagation();
        }
        setBrowseAllOpen(false);
        setSearchResults([]);
        setSearchError('');
        setSelectedIndex(-1);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (selectedIndex >= 0 && selectedIndex < searchResults.length) {
          const selectedProduct = searchResults[selectedIndex];
          handleSelectProduct(selectedProduct.barcode);
        } else {
          const barcode = inputValue.trim();
          if (!barcode) return;
          onScan(barcode);
          setInputValue('');
          setBrowseAllOpen(false);
          setSearchResults([]);
          setSelectedIndex(-1);
        }
      }
    },
    [inputValue, onScan, searchResults, selectedIndex, browseAllOpen, handleSelectProduct]
  );

  const handleToggleSelect = useCallback((id: string) => {
    setSelectedCartIds(prev =>
      prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]
    );
  }, []);

  const inCartById = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of items) {
      map.set(item.id, (map.get(item.id) ?? 0) + item.qty);
    }
    return map;
  }, [items]);

  const handleToggleSelectAll = useCallback(() => {
    setSelectedCartIds(prev =>
      prev.length === items.length ? [] : items.map(i => i.id)
    );
  }, [items]);

  const selectedCatalogRemainingStock = useMemo(() => {
    if (!selectedCatalogProduct) return null;
    const stockInfo = resolveProductStock(selectedCatalogProduct);
    const inCartQty = inCartById.get(selectedCatalogProduct.id) ?? 0;
    return Math.max(0, stockInfo.maxStock - inCartQty);
  }, [selectedCatalogProduct, inCartById]);

  const parsedCustomUnitPrice = parseInt(customPriceStr, 10) || 0;
  const parsedCustomQty = Math.max(0, parseInt(customQtyStr, 10) || 0);
  const parsedCustomSubtotal = parsedCustomUnitPrice * parsedCustomQty;

  const handlePickCatalogProductInModal = useCallback(
    (prod: CachedProduct) => {
      const stockInfo = resolveProductStock(prod);
      const inCartQty = inCartById.get(prod.id) ?? 0;
      const remaining = Math.max(0, stockInfo.maxStock - inCartQty);
      setSelectedCatalogProduct(prod);
      setCustomName(prod.name);
      setCustomPriceStr(String(Math.max(0, Math.round(Number(prod.sell_price)))));
      setCustomPriceWarning(null);
      setCustomQtyWarning(null);
      setCustomError('');
      setCustomQtyStr(prev => {
        const cur = parseInt(prev, 10) || 1;
        if (remaining > 0 && cur > remaining) return String(remaining);
        return String(Math.max(1, cur));
      });
      setCustomDropdownOpen(false);
      setCustomActiveIdx(-1);
    },
    [inCartById]
  );

  const handleBulkRemoveClick = () => {
    if (selectedCartIds.length === 0 || !onBulkRemove) return;
    onBulkRemove(selectedCartIds);
    setSelectedCartIds([]);
  };

  return (
    <section id="cart-table-section" aria-label="Tabel Keranjang Belanja" className="flex-1 flex flex-col bg-surface-container border border-outline-variant rounded-xl overflow-hidden">
      <div id="cart-table-footer" className="p-2.5 sm:p-3 bg-surface-container-low border-b border-outline-variant flex flex-col gap-2 shrink-0">
        <div id="barcode-input-container" ref={scanContainerRef} className="relative">
          <form id="barcode-scan-form" onSubmit={(e) => e.preventDefault()} className="relative">
            <ScanBarcode size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant pointer-events-none" aria-hidden="true" />
            <input
              id="input-barcode-scan"
              ref={inputRef}
              type="text"
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={searchResults.length > 0}
              aria-controls="barcode-search-results-dropdown"
              aria-activedescendant={
                selectedIndex >= 0 && searchResults[selectedIndex]
                  ? `search-result-item-${searchResults[selectedIndex].id}`
                  : undefined
              }
              autoComplete="off"
              enterKeyHint="search"
              value={inputValue}
              onChange={e => {
                setInputValue(e.target.value);
                if (e.target.value.trim().length >= KASIR_SEARCH_MIN_CHARS) {
                  setBrowseAllOpen(false);
                }
              }}
              onKeyDown={handleKeyDown}
              placeholder="Scan barcode, ketik min. 2 huruf, atau klik ▾..."
              className="w-full bg-surface-container border border-outline-variant rounded-lg pl-9 pr-16 py-2 text-on-surface text-sm focus:border-primary outline-none transition-colors placeholder:text-on-surface-variant/70 font-mono font-medium"
              aria-label="Scan atau Cari Barcode Produk"
            />
            <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
              {inputValue && (
                <button
                  id="btn-clear-barcode-input"
                  type="button"
                  onClick={() => {
                    setInputValue('');
                    setBrowseAllOpen(false);
                    setSearchResults([]);
                    setSearchError('');
                    setSelectedIndex(-1);
                    inputRef.current?.focus();
                  }}
                  className="text-on-surface-variant hover:text-on-surface transition-colors p-1 rounded-md hover:bg-surface-container-high cursor-pointer"
                  aria-label="Bersihkan Input Barcode"
                >
                  <X size={14} />
                </button>
              )}
              <button
                id="btn-toggle-barcode-dropdown"
                type="button"
                tabIndex={-1}
                onMouseDown={e => e.preventDefault()}
                onClick={() => {
                  if (searchResults.length > 0 && browseAllOpen) {
                    setBrowseAllOpen(false);
                    setSearchResults([]);
                    setSelectedIndex(-1);
                    return;
                  }
                  setBrowseAllOpen(true);
                  inputRef.current?.focus();
                }}
                aria-label={browseAllOpen ? 'Tutup daftar barang katalog' : 'Tampilkan daftar barang katalog'}
                title="Buka pilihan barang katalog"
                className="text-on-surface-variant hover:text-on-surface transition-colors p-1 rounded-md hover:bg-surface-container-high cursor-pointer"
              >
                <ChevronDown
                  size={15}
                  aria-hidden="true"
                  className={`transition-transform duration-150 ${searchResults.length > 0 ? 'rotate-180' : ''}`}
                />
              </button>
            </div>

            {/* Fast Autocomplete Dropdown */}
            {searchResults.length > 0 ? (
              <div id="barcode-search-results-dropdown" role="listbox" className="absolute left-0 top-full mt-1.5 w-full bg-surface-container-lowest border border-outline-variant rounded-lg overflow-hidden z-50 shadow-xl">
                <div className="px-3 py-1.5 bg-surface-container-low text-xs font-medium text-on-surface-variant flex justify-between items-center border-b border-outline-variant">
                  <span>
                    {browseAllOpen && inputValue.trim().length < KASIR_SEARCH_MIN_CHARS
                      ? `Pilihan barang katalog (${searchResults.length})`
                      : `Hasil pencarian (${searchResults.length})`}
                  </span>
                  <span className="text-[0.6875rem] text-on-surface-variant">Gunakan ↑↓ &amp; Enter</span>
                </div>
                <div className="max-h-64 overflow-y-auto overscroll-contain divide-y divide-outline-variant/40">
                  {searchResults.map((p, index) => {
                    const isSelected = index === selectedIndex;
                    const stockInfo = resolveProductStock(p);
                    const inCartQty = inCartById.get(p.id) ?? 0;
                    const remaining = Math.max(0, stockInfo.maxStock - inCartQty);
                    const unavailable = remaining <= 0;
                    return (
                      <div
                        key={p.id}
                        id={`search-result-item-${p.id}`}
                        role="option"
                        aria-selected={isSelected}
                        aria-disabled={unavailable}
                        onMouseDown={e => {
                          e.preventDefault();
                          handleSelectProduct(p.barcode);
                        }}
                        onMouseEnter={() => setSelectedIndex(index)}
                        className={`px-3 py-2 cursor-pointer transition-colors flex justify-between items-center gap-3 ${
                          isSelected
                            ? 'bg-primary text-on-primary'
                            : 'hover:bg-surface-container-high text-on-surface'
                        } ${unavailable && !isSelected ? 'opacity-65' : ''}`}
                      >
                        <div className="flex flex-col min-w-0 flex-1">
                          <span className="font-semibold text-xs truncate" title={p.name}>{p.name}</span>
                          <span className={`font-mono text-[0.6875rem] flex items-center gap-1 min-w-0 ${
                            isSelected
                              ? 'text-on-primary/90'
                              : unavailable
                              ? 'text-error font-medium'
                              : 'text-on-surface-variant'
                          }`}>
                            <span className="truncate" title={p.barcode}>{p.barcode}</span>
                            <span className="shrink-0">
                              ·{' '}
                              {stockInfo.maxStock <= 0
                                ? 'Stok habis'
                                : remaining <= 0
                                ? `Maks di keranjang (${stockInfo.maxStock})`
                                : `Sisa: ${remaining}${stockInfo.autoConvertStock > 0 ? ` (+${stockInfo.autoConvertStock} pecah)` : ''}`}
                            </span>
                          </span>
                        </div>
                        <span className={`font-mono font-semibold text-xs shrink-0 tabular-nums ${isSelected ? 'text-on-primary' : 'text-on-surface'}`}>
                          Rp {Number(p.sell_price).toLocaleString('id-ID')}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : inputValue.trim().length >= KASIR_SEARCH_MIN_CHARS && searchError ? (
              <div
                id="barcode-search-error-dropdown"
                role="alert"
                className="absolute left-0 top-full mt-1.5 w-full bg-error-container border border-error/30 text-on-error-container rounded-lg p-3 z-50 shadow-xl flex items-center justify-between gap-2 text-xs"
              >
                <div className="flex items-start gap-2 min-w-0">
                  <AlertCircle size={15} className="shrink-0 mt-0.5" aria-hidden="true" />
                  <span className="font-medium leading-snug">{searchError}</span>
                </div>
                <button
                  type="button"
                  onMouseDown={e => e.preventDefault()}
                  onClick={() => setSearchRetryTick(t => t + 1)}
                  className="px-2.5 py-1.5 rounded-md bg-surface-container-lowest/90 hover:bg-surface-container-lowest text-on-surface border border-outline-variant text-xs font-semibold shrink-0 cursor-pointer"
                >
                  Coba Lagi
                </button>
              </div>
            ) : inputValue.trim().length >= KASIR_SEARCH_MIN_CHARS ? (
              <div id="barcode-no-results-dropdown" className="absolute left-0 top-full mt-1.5 w-full bg-surface-container-lowest border border-outline-variant rounded-lg p-1.5 z-50 shadow-xl">
                <button
                  type="button"
                  onClick={() => {
                    resetCustomModal(inputValue.trim());
                    setShowCustomModal(true);
                  }}
                  className="w-full text-left px-3 py-2 bg-surface-container-low hover:bg-surface-container-high text-on-surface rounded-md transition-colors flex items-center justify-between gap-2 cursor-pointer"
                >
                  <div className="flex flex-col min-w-0 flex-1">
                    <span className="font-semibold text-xs truncate" title={inputValue.trim()}>
                      Produk &quot;{inputValue.trim()}&quot; tidak ditemukan
                    </span>
                    <span className="text-[0.6875rem] text-on-surface-variant">Klik untuk tambah sebagai item manual</span>
                  </div>
                  <Plus size={15} className="text-on-surface-variant shrink-0" aria-hidden="true" />
                </button>
              </div>
            ) : null}
          </form>

          {onAddManualItem && (
            <div className="cart-toolbar-actions">
              <button
                id="btn-open-camera-scanner"
                type="button"
                onClick={() => setShowCameraScanner(true)}
                className="pos-camera-trigger bg-surface-container hover:bg-surface-container-high text-on-surface border border-outline-variant rounded-lg px-3 py-2 items-center justify-center gap-1.5 font-medium text-xs shrink-0 cursor-pointer transition-colors"
                title="Buka Kamera HP untuk Scan Barcode"
                aria-label="Scan Barcode Kamera HP"
              >
                <Camera size={14} className="text-on-surface-variant" aria-hidden="true" />
                <span>Scan Kamera</span>
              </button>
              <button
                id="btn-open-custom-item-modal"
                type="button"
                onClick={() => {
                  resetCustomModal(inputValue.trim());
                  setShowCustomModal(true);
                }}
                className="bg-surface-container hover:bg-surface-container-high text-on-surface rounded-lg px-3 py-2 flex items-center justify-center gap-1.5 font-medium text-xs border border-outline-variant cursor-pointer transition-colors"
                title="Tambah barang tanpa barcode / item manual [Alt+N]"
                aria-label="Tambah Item Manual"
              >
                <Plus size={14} className="shrink-0 text-on-surface-variant" aria-hidden="true" />
                <span>Item Manual</span>
              </button>
              {items.length > 0 && onHoldCart && (
                <button
                  id="btn-hold-cart"
                  type="button"
                  onClick={onHoldCart}
                  className="bg-surface-container hover:bg-surface-container-high text-on-surface border border-outline-variant rounded-lg px-2.5 py-2 flex items-center justify-center gap-1.5 font-medium text-xs cursor-pointer transition-colors"
                  title="Tahan / parkir transaksi sementara"
                >
                  <PauseCircle size={14} className="text-on-surface-variant shrink-0" aria-hidden="true" />
                  <span>Tahan</span>
                </button>
              )}
              {selectedCartIds.length > 0 && onBulkRemove && (
                <button
                  id="btn-bulk-remove-cart"
                  type="button"
                  onClick={handleBulkRemoveClick}
                  className="bg-error-container hover:bg-error text-on-error-container hover:text-on-error border border-error/30 rounded-lg px-2.5 py-2 flex items-center justify-center gap-1.5 font-semibold text-xs cursor-pointer transition-colors"
                  title="Hapus item terpilih"
                  aria-label="Hapus Item Terpilih"
                >
                  <Trash2 size={13} aria-hidden="true" />
                  <span>Hapus ({selectedCartIds.length})</span>
                </button>
              )}
              {onLayoutModeChange && (
                <div
                  role="group"
                  aria-label="Mode tampilan kasir"
                  className="inline-flex items-center p-0.5 rounded-lg border border-outline-variant bg-surface-container-low shrink-0 col-span-2 sm:col-span-1 justify-self-end"
                >
                  <button
                    id="btn-layout-mode-retail"
                    type="button"
                    aria-pressed={layoutMode === 'retail'}
                    onClick={() => onLayoutModeChange('retail')}
                    title="Mode Retail / Tabel Barcode"
                    className={`min-h-[32px] px-2.5 py-1 rounded-md inline-flex items-center justify-center gap-1 text-xs font-semibold cursor-pointer transition-colors ${
                      layoutMode === 'retail'
                        ? 'bg-primary text-on-primary'
                        : 'text-on-surface-variant hover:text-on-surface'
                    }`}
                  >
                    <List size={13} aria-hidden="true" />
                    <span>Retail</span>
                  </button>
                  <button
                    id="btn-layout-mode-catalog"
                    type="button"
                    aria-pressed={layoutMode === 'catalog'}
                    onClick={() => onLayoutModeChange('catalog')}
                    title="Mode Katalog Visual / F&B"
                    className={`min-h-[32px] px-2.5 py-1 rounded-md inline-flex items-center justify-center gap-1 text-xs font-semibold cursor-pointer transition-colors ${
                      layoutMode === 'catalog'
                        ? 'bg-primary text-on-primary'
                        : 'text-on-surface-variant hover:text-on-surface'
                    }`}
                  >
                    <LayoutGrid size={13} aria-hidden="true" />
                    <span>Katalog</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* 1-Click Inline Held-Carts Quick Strip (1 click chip = Pulihkan, 1 click × = Tutup dengan Undo) */}
        {heldCarts.length > 0 && (
          <div
            id="held-carts-quick-strip"
            role="region"
            aria-label="Antrean transaksi ditahan"
            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-0.5"
          >
            <span className="inline-flex items-center gap-1 text-[0.6875rem] font-semibold text-on-warning-container shrink-0 pr-1">
              <Clock size={12} aria-hidden="true" />
              <span>Antrean ({heldCarts.length}):</span>
            </span>
            {heldCarts.map(entry => {
              const itemCount = entry.items.reduce((sum, i) => sum + i.qty, 0);
              return (
                <div
                  key={entry.id}
                  className="inline-flex items-stretch rounded-lg bg-warning-container/80 border border-warning/35 text-on-warning-container shrink-0 overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() => onRestoreHeldCart?.(entry.id)}
                    title={`Klik untuk pulihkan "${entry.label}" (${itemCount} item · Rp ${entry.total.toLocaleString('id-ID')})`}
                    className="px-2.5 py-1.5 text-left text-xs font-medium hover:bg-warning/20 transition-colors cursor-pointer inline-flex items-center gap-1.5 min-h-[34px]"
                  >
                    <span className="font-semibold truncate max-w-[9rem]">{entry.label}</span>
                    <span className="text-[0.6875rem] opacity-80 whitespace-nowrap">
                      · {itemCount} item ·{' '}
                      <span className="font-mono font-semibold tabular-nums">
                        Rp {entry.total.toLocaleString('id-ID')}
                      </span>
                    </span>
                  </button>
                  {onDeleteHeldCart && (
                    <button
                      type="button"
                      onClick={() => onDeleteHeldCart(entry.id)}
                      aria-label={`Tutup dan hapus ${entry.label}`}
                      title={`Tutup antrean "${entry.label}"`}
                      className="px-2 border-l border-warning/30 hover:bg-error/20 hover:text-error transition-colors cursor-pointer inline-flex items-center justify-center min-h-[34px]"
                    >
                      <X size={13} aria-hidden="true" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Cart Header (Container Query >= 34rem) */}
      <header id="cart-table-header" className="cart-table-view border-b border-outline-variant bg-surface-container-low text-xs text-on-surface-variant">
        <div className="text-center flex items-center justify-center">
          {items.length > 0 && onBulkRemove && (
            <input
              id="checkbox-select-all-cart"
              type="checkbox"
              checked={selectedCartIds.length === items.length}
              onChange={handleToggleSelectAll}
              className="w-4 h-4 accent-primary rounded cursor-pointer"
              aria-label="Pilih Semua Baris Keranjang"
            />
          )}
        </div>
        <div className="min-w-0 font-medium">Barcode</div>
        <div className="min-w-0 font-medium">Nama item</div>
        <div className="text-center min-w-0 font-medium">Qty</div>
        <div className="text-right min-w-0 font-mono font-medium">Harga</div>
        <div className="text-right min-w-0 pr-9 font-mono font-medium">Subtotal</div>
      </header>

      {/* Cart Item Scroll List */}
      <div id="cart-item-list" role="region" aria-label="Daftar Barang Kasir" className={`flex-1 overflow-y-auto bg-surface-dim/40 divide-y divide-outline-variant/40 ${items.length > 0 ? 'pb-20 md:pb-0' : ''}`}>
        {items.length === 0 ? (
          <div id="cart-empty-state" className="flex flex-col items-center justify-center h-full text-on-surface-variant gap-2.5 p-6 select-none">
            <ScanBarcode size={20} className="text-on-surface-variant stroke-[1.5]" aria-hidden="true" />
            <p className="text-sm font-medium text-on-surface-variant text-center">
              Scan barcode atau ketik nama barang untuk mulai
            </p>
            <p className="hidden sm:flex items-center gap-2 text-xs text-on-surface-variant">
              <span>Cari <kbd className="px-1.5 py-0.5 rounded bg-surface-container-high border border-outline-variant font-mono text-[0.6875rem] text-on-surface">F7</kbd></span>
              <span aria-hidden="true">·</span>
              <span>Item manual <kbd className="px-1.5 py-0.5 rounded bg-surface-container-high border border-outline-variant font-mono text-[0.6875rem] text-on-surface">Alt+N</kbd></span>
            </p>
          </div>
        ) : (
          items.map((item, idx) => {
            const isSelected = selectedCartIds.includes(item.id);
            const hasStockCap = typeof item.maxStock === 'number';
            const maxStock = hasStockCap ? item.maxStock : undefined;
            const isOutOfStock = hasStockCap && (item.maxStock as number) <= 0;
            const isAtMax = hasStockCap && item.qty >= (item.maxStock as number);
            const isAtMin = item.qty <= 1;
            const stockHintId = hasStockCap ? `qty-stock-hint-${item.id}` : undefined;
            const stockHintText = !hasStockCap
              ? null
              : isOutOfStock
              ? 'Stok habis — hapus item'
              : isAtMax
              ? `Maks: ${item.maxStock}${item.autoConvertStock ? ` (termasuk ${item.autoConvertStock} pecah)` : ''}`
              : item.autoConvertStock
              ? `Stok: ${item.directStock ?? item.maxStock} (+${item.autoConvertStock} pecah)`
              : `Stok: ${item.maxStock}`;

            return (
              <React.Fragment key={item.id}>
                {/* Compact Touch Card View (@container cart-pane < 34rem) */}
                <article className={`cart-card-view flex-col p-3 px-4 gap-2 border-b border-outline-variant/40 transition-colors ${
                  isSelected ? 'bg-surface-container-high' : 'bg-surface-container-low/40'
                }`}>
                  <div className="flex justify-between items-start gap-2">
                    <div className="flex flex-col min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-semibold text-sm text-on-surface leading-snug line-clamp-2 break-words" title={item.name}>
                          {item.name}
                        </span>
                        {item.appliedTierName && (
                          <span className="inline-flex items-center gap-1 text-xs text-success font-medium max-w-[9rem]" title={item.appliedTierName}>
                            <Tag size={11} className="shrink-0" aria-hidden="true" />
                            <span className="truncate">{item.appliedTierName}</span>
                          </span>
                        )}
                        {item.activeDiscount && (
                          <span
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-error-container/70 text-on-error-container border border-error/25 text-[0.625rem] font-semibold max-w-[14rem]"
                            title={formatDiscountBadgeText(item.activeDiscount)}
                          >
                            <span className="truncate">{formatDiscountBadgeText(item.activeDiscount)}</span>
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap mt-0.5 min-w-0">
                        <span className="font-mono text-xs text-on-surface-variant truncate max-w-[11rem]" title={item.barcode}>
                          {item.barcode}
                        </span>
                        {stockHintText && (
                          <span
                            className={`font-mono text-[0.6875rem] font-medium shrink-0 ${
                              isOutOfStock
                                ? 'text-error'
                                : isAtMax
                                ? 'text-warning'
                                : 'text-on-surface-variant'
                            }`}
                          >
                            · {stockHintText}
                          </span>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onRemove(item.id)}
                      className="p-1.5 text-on-surface-variant hover:text-error hover:bg-error-container/30 rounded-lg shrink-0 transition-colors cursor-pointer"
                      title="Hapus item"
                      aria-label={`Hapus ${item.name}`}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                  <div className="flex flex-wrap justify-between items-center gap-2 mt-1 pt-1.5 border-t border-outline-variant/30">
                    <span className="font-mono text-xs text-on-surface-variant font-medium tabular-nums whitespace-nowrap shrink-0">
                      Rp {item.price.toLocaleString('id-ID')}
                    </span>
                    <div className="flex items-center gap-2.5 ml-auto">
                      {onChangeQty ? (
                        <div className="flex items-center bg-surface-container border border-outline-variant rounded-lg p-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => onChangeQty(item.id, item.qty - 1)}
                            className={`min-w-11 min-h-11 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
                              isAtMin
                                ? 'text-on-surface-variant hover:text-error hover:bg-error-container/30'
                                : 'text-on-surface hover:bg-surface-container-high'
                            }`}
                            title={isAtMin ? 'Kurangi ke 0 (hapus dari keranjang)' : 'Kurangi Qty'}
                            aria-label={isAtMin ? `Hapus ${item.name} dari keranjang` : `Kurangi kuantitas ${item.name}`}
                          >
                            <Minus size={15} />
                          </button>
                          <CartQtyInput
                            id={`input-qty-compact-${item.id}`}
                            itemId={item.id}
                            itemName={item.name}
                            qty={item.qty}
                            maxStock={maxStock}
                            describedById={stockHintId}
                            size="touch"
                            onChangeQty={onChangeQty}
                            onWarning={msg => showToast(msg, 'warning')}
                          />
                          <button
                            type="button"
                            aria-disabled={isAtMax}
                            title={
                              isOutOfStock
                                ? 'Stok produk habis'
                                : isAtMax
                                ? `Stok maksimal tercapai (${item.maxStock})`
                                : 'Tambah Qty'
                            }
                            onClick={() => onChangeQty(item.id, item.qty + 1)}
                            className={`min-w-11 min-h-11 rounded-md flex items-center justify-center text-on-surface transition-colors ${
                              isAtMax
                                ? 'opacity-40 cursor-not-allowed'
                                : 'hover:bg-surface-container-high cursor-pointer'
                            }`}
                            aria-label={`Tambah kuantitas ${item.name}`}
                          >
                            <Plus size={15} />
                          </button>
                        </div>
                      ) : (
                        <span className="font-mono font-semibold text-on-surface bg-surface-container-high px-2 py-0.5 rounded-md text-xs tabular-nums shrink-0">{item.qty}</span>
                      )}
                      <span className="font-mono font-bold text-sm text-on-surface text-right tabular-nums whitespace-nowrap shrink-0">
                        Rp {item.subtotal.toLocaleString('id-ID')}
                      </span>
                    </div>
                  </div>
                </article>

                {/* Desktop Grid Row View (@container cart-pane >= 34rem) */}
                <article
                  id={`cart-item-${item.id}`}
                  className={`cart-table-view py-2.5 px-4 transition-colors text-sm ${
                    isSelected
                      ? 'bg-surface-container-high'
                      : idx % 2 === 0
                      ? 'bg-surface-container-low/40 hover:bg-surface-container-high/50'
                      : 'bg-surface-container/20 hover:bg-surface-container-high/50'
                  }`}
                >
                  <div className="text-center flex items-center justify-center">
                    {onBulkRemove && (
                      <input
                        id={`checkbox-cart-item-${item.id}`}
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => handleToggleSelect(item.id)}
                        className="w-4 h-4 accent-primary rounded cursor-pointer"
                        aria-label={`Pilih item ${item.name}`}
                      />
                    )}
                  </div>
                  <div className="min-w-0 font-mono text-xs text-on-surface-variant flex items-center gap-1.5">
                    <span className="truncate" title={item.barcode}>{item.barcode}</span>
                  </div>
                  <div className="min-w-0 text-on-surface flex flex-col">
                    <span className="truncate font-semibold text-xs sm:text-sm" title={item.name}>{item.name}</span>
                    <div className="flex items-center gap-2 flex-wrap">
                      {item.appliedTierName && (
                        <span className="inline-flex items-center gap-1 text-xs text-success font-medium max-w-[9rem]" title={item.appliedTierName}>
                          <Tag size={11} className="shrink-0" aria-hidden="true" />
                          <span className="truncate">{item.appliedTierName}</span>
                        </span>
                      )}
                      {item.activeDiscount && (
                        <span
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-error-container/70 text-on-error-container border border-error/25 text-[0.625rem] font-semibold max-w-[16rem]"
                          title={formatDiscountBadgeText(item.activeDiscount)}
                        >
                          <span className="truncate">{formatDiscountBadgeText(item.activeDiscount)}</span>
                        </span>
                      )}
                      {stockHintText && (
                        <span
                          id={stockHintId}
                          className={`font-mono text-[0.6875rem] ${
                            isOutOfStock
                              ? 'text-error font-semibold'
                              : isAtMax
                              ? 'text-warning font-medium'
                              : 'text-on-surface-variant'
                          }`}
                        >
                          {stockHintText}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center justify-center gap-1">
                    {onChangeQty ? (
                      <div className="fahinex-input-group flex items-center bg-surface-container-low border border-outline-variant rounded-lg p-0.5">
                        <button
                          id={`btn-decrease-qty-${item.id}`}
                          type="button"
                          onClick={() => onChangeQty(item.id, item.qty - 1)}
                          className={`min-w-6 min-h-6 rounded flex items-center justify-center transition-colors cursor-pointer ${
                            isAtMin
                              ? 'text-on-surface-variant hover:text-error hover:bg-error-container/30'
                              : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high'
                          }`}
                          title={isAtMin ? 'Kurangi ke 0 (hapus dari keranjang)' : 'Kurangi Qty'}
                          aria-label={isAtMin ? `Hapus ${item.name} dari keranjang` : `Kurangi kuantitas ${item.name}`}
                        >
                          <Minus size={12} />
                        </button>
                        <CartQtyInput
                          itemId={item.id}
                          itemName={item.name}
                          qty={item.qty}
                          maxStock={maxStock}
                          describedById={stockHintId}
                          onChangeQty={onChangeQty}
                          onWarning={msg => showToast(msg, 'warning')}
                        />
                        <button
                          id={`btn-increase-qty-${item.id}`}
                          type="button"
                          aria-disabled={isAtMax}
                          onClick={() => onChangeQty(item.id, item.qty + 1)}
                          className={`min-w-6 min-h-6 rounded flex items-center justify-center transition-colors ${
                            isAtMax
                              ? 'text-on-surface-variant/40 opacity-45 cursor-not-allowed'
                              : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high cursor-pointer'
                          }`}
                          title={
                            isOutOfStock
                              ? 'Stok produk habis'
                              : isAtMax
                              ? `Stok maksimal tercapai (${item.maxStock})`
                              : 'Tambah Qty'
                          }
                          aria-label={`Tambah kuantitas ${item.name}`}
                        >
                          <Plus size={12} />
                        </button>
                      </div>
                    ) : (
                      <span className="font-mono font-semibold text-on-surface bg-surface-container-high px-2 py-0.5 rounded-md text-xs tabular-nums">{item.qty}</span>
                    )}
                  </div>
                  <div className="text-right font-mono text-on-surface-variant text-xs font-medium tabular-nums whitespace-nowrap">
                    Rp {item.price.toLocaleString('id-ID')}
                  </div>
                  <div className="text-right font-mono font-semibold text-xs sm:text-sm text-on-surface flex items-center justify-end gap-2 tabular-nums">
                    <span className="whitespace-nowrap shrink-0">Rp {item.subtotal.toLocaleString('id-ID')}</span>
                    <button
                      id={`btn-remove-item-${item.id}`}
                      type="button"
                      onClick={() => onRemove(item.id)}
                      className="w-7 h-7 flex items-center justify-center text-on-surface-variant hover:text-error transition-colors rounded-md hover:bg-error-container/30 cursor-pointer shrink-0"
                      title="Hapus barang"
                      aria-label={`Hapus item ${item.name}`}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </article>
              </React.Fragment>
            );
          })
        )}
      </div>

      {/* Add Catalog / Manual Item Modal */}
      <ModalDialog
        id="custom-item-modal-dialog"
        open={showCustomModal}
        onClose={() => {
          if (submittingCustom) return;
          setShowCustomModal(false);
          resetCustomModal();
        }}
        dismissible={!submittingCustom}
        title="Tambah Barang / Item Manual"
        subtitle="Pilih dari katalog toko atau ketik barang baru — subtotal terhitung otomatis"
        maxWidth="28rem"
        footer={
          <>
            <button
              type="button"
              disabled={submittingCustom}
              onClick={() => {
                setShowCustomModal(false);
                resetCustomModal();
              }}
              className="flex-1 bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-on-surface text-xs rounded-lg py-2.5 transition-colors cursor-pointer font-semibold disabled:opacity-40"
            >
              Batal
            </button>
            <button
              type="submit"
              form="custom-item-form"
              disabled={submittingCustom}
              className="flex-1 bg-primary hover:bg-primary-hover text-on-primary text-xs rounded-lg py-2.5 px-3 transition-colors font-semibold cursor-pointer disabled:opacity-50 tabular-nums"
            >
              {parsedCustomSubtotal > 0
                ? `Tambah · Rp ${parsedCustomSubtotal.toLocaleString('id-ID')}`
                : 'Tambah ke Keranjang'}
            </button>
          </>
        }
      >
        <form
          id="custom-item-form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (submittingCustom) return;
            const trimmedName = customName.trim();
            if (!trimmedName) {
              setCustomError('Nama barang harus diisi.');
              return;
            }
            const qty = parseInt(customQtyStr, 10) || 0;
            if (qty <= 0) {
              setCustomError('Kuantitas harus minimal 1.');
              return;
            }

            if (selectedCatalogProduct) {
              if (selectedCatalogRemainingStock !== null && selectedCatalogRemainingStock <= 0) {
                setCustomError(`Stok "${selectedCatalogProduct.name}" habis atau sudah mencapai batas di keranjang.`);
                return;
              }
              if (selectedCatalogRemainingStock !== null && qty > selectedCatalogRemainingStock) {
                setCustomError(
                  `Stok "${selectedCatalogProduct.name}" tersisa ${selectedCatalogRemainingStock} ${selectedCatalogProduct.unit || 'unit'}.`
                );
                return;
              }
              setSubmittingCustom(true);
              try {
                if (onAddCatalogItemWithQty) {
                  await onAddCatalogItemWithQty(selectedCatalogProduct.barcode, qty);
                } else {
                  onScan(selectedCatalogProduct.barcode);
                }
                resetCustomModal();
                setShowCustomModal(false);
              } finally {
                setSubmittingCustom(false);
              }
              return;
            }

            const price = parseInt(customPriceStr, 10) || 0;
            if (price <= 0) {
              setCustomError('Harga satuan harus berupa angka lebih dari 0.');
              return;
            }

            if (saveToCatalog) {
              if (isOffline) {
                setCustomError('Menyimpan ke daftar produk memerlukan koneksi online.');
                return;
              }
              const stockQty = parseInt(catalogStockStr, 10) || 0;
              if (stockQty < qty) {
                setCustomError(`Stok awal harus bilangan bulat minimal ${qty} (sesuai kuantitas keranjang).`);
                return;
              }
              if (catalogTierHasWarnings) {
                setCustomError('Perbaiki peringatan input pada skema harga grosir terlebih dahulu.');
                return;
              }
              const serializedTiers = serializeDraftTiers(catalogDraftTiers);
              if (!serializedTiers.ok) {
                setCustomError(serializedTiers.error);
                return;
              }
              const costPrice = catalogCostStr ? parseInt(catalogCostStr, 10) || 0 : 0;
              const generatedSku =
                catalogBarcode.trim() || `SKU-${Date.now().toString(36).toUpperCase()}`;
              setSubmittingCustom(true);
              setCustomError('');
              try {
                const res = await fetch('/api/products/quick-add', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    barcode: generatedSku,
                    name: trimmedName,
                    sell_price: price,
                    cost_price: costPrice,
                    stock_qty: stockQty,
                    category: catalogCategory.trim() || 'Umum',
                    ...(catalogExpiryDate ? { nearest_expiry_date: catalogExpiryDate } : {}),
                    ...(serializedTiers.payload.length > 0
                      ? { pricing_tiers: serializedTiers.payload }
                      : {}),
                  }),
                });
                const data = await res.json().catch(() => ({}));
                if (!res.ok) {
                  setCustomError(extractHttpResponseError(res, data, 'Gagal menyimpan produk ke katalog.').message);
                  return;
                }
                const savedProduct = {
                  id: String(data.id),
                  barcode: String(data.barcode),
                  name: String(data.name),
                  price: Number(data.sell_price ?? price),
                  stock: Number(data.stock_qty ?? stockQty),
                };
                if (onSavedNewProduct) {
                  onSavedNewProduct(savedProduct, qty);
                } else if (onAddManualItem) {
                  onAddManualItem({
                    id: savedProduct.id,
                    barcode: savedProduct.barcode,
                    name: savedProduct.name,
                    qty,
                    price: savedProduct.price,
                    subtotal: savedProduct.price * qty,
                    basePrice: savedProduct.price,
                    maxStock: Math.max(0, Math.floor(savedProduct.stock)),
                    directStock: Math.max(0, Math.floor(savedProduct.stock)),
                    autoConvertStock: 0,
                  });
                }
                resetCustomModal();
                setShowCustomModal(false);
              } catch {
                setCustomError('Koneksi bermasalah saat menyimpan produk baru.');
              } finally {
                setSubmittingCustom(false);
              }
              return;
            }

            if (!onAddManualItem) return;

            const timestamp = Date.now();
            const newItem: CartItem = {
              id: `custom-${timestamp}`,
              barcode: `NOBC-${timestamp}`,
              name: trimmedName,
              qty,
              price,
              subtotal: price * qty,
            };

            onAddManualItem(newItem);
            resetCustomModal();
            setShowCustomModal(false);
          }}
          className="flex flex-col gap-4"
        >
          {/* Catalog-aware Combobox for Product / Manual Item Name */}
          <div className="flex flex-col gap-1.5" ref={customComboContainerRef}>
            <label htmlFor="custom-item-name" className="text-xs text-on-surface-variant font-semibold">
              Nama Barang / Pilih dari Katalog *
            </label>
            <div className="relative">
              <input
                ref={customNameInputRef}
                id="custom-item-name"
                type="text"
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={customDropdownOpen}
                aria-controls={customListboxId}
                aria-activedescendant={
                  customDropdownOpen && customActiveIdx >= 0 && customCatalogMatches[customActiveIdx]
                    ? `${customListboxId}-opt-${customActiveIdx}`
                    : undefined
                }
                autoComplete="off"
                value={customName}
                onChange={e => {
                  const val = e.target.value;
                  setCustomName(val);
                  setCustomError('');
                  if (selectedCatalogProduct && val !== selectedCatalogProduct.name) {
                    setSelectedCatalogProduct(null);
                  }
                  if (val.trim().length >= KASIR_SEARCH_MIN_CHARS) {
                    setCustomDropdownOpen(true);
                    setCustomActiveIdx(0);
                  } else {
                    setCustomDropdownOpen(false);
                    setCustomActiveIdx(-1);
                  }
                }}
                onKeyDown={e => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    if (!customDropdownOpen) {
                      setCustomDropdownOpen(true);
                      setCustomActiveIdx(0);
                    } else if (customCatalogMatches.length > 0) {
                      setCustomActiveIdx(prev => (prev + 1) % customCatalogMatches.length);
                    }
                  } else if (e.key === 'ArrowUp' && customDropdownOpen && customCatalogMatches.length > 0) {
                    e.preventDefault();
                    setCustomActiveIdx(prev => (prev <= 0 ? customCatalogMatches.length - 1 : prev - 1));
                  } else if (e.key === 'Enter' && customDropdownOpen && customActiveIdx >= 0 && customCatalogMatches[customActiveIdx]) {
                    e.preventDefault();
                    e.stopPropagation();
                    handlePickCatalogProductInModal(customCatalogMatches[customActiveIdx]);
                  } else if (e.key === 'Escape' && customDropdownOpen) {
                    e.preventDefault();
                    e.stopPropagation();
                    setCustomDropdownOpen(false);
                    setCustomActiveIdx(-1);
                  }
                }}
                placeholder="Ketik min. 2 huruf atau klik ▾ pilih barang..."
                className="bg-surface-dim border border-outline-variant rounded-xl pl-3 pr-9 py-2.5 text-on-surface text-sm focus:border-primary outline-none transition-colors w-full font-semibold placeholder:font-normal placeholder:text-on-surface-variant/60"
                autoFocus
                required
              />
              <button
                type="button"
                tabIndex={-1}
                onMouseDown={e => e.preventDefault()}
                onClick={() => {
                  setCustomDropdownOpen(prev => {
                    const next = !prev;
                    if (next) {
                      setCustomActiveIdx(-1);
                      customNameInputRef.current?.focus();
                    }
                    return next;
                  });
                }}
                aria-label={customDropdownOpen ? 'Tutup pilihan barang' : 'Tampilkan pilihan barang katalog'}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer"
              >
                <ChevronDown
                  size={15}
                  aria-hidden="true"
                  className={`transition-transform duration-150 ${customDropdownOpen ? 'rotate-180' : ''}`}
                />
              </button>

              {customDropdownOpen && (
                <ul
                  id={customListboxId}
                  role="listbox"
                  aria-label="Opsi barang katalog"
                  className="absolute left-0 right-0 top-full mt-1.5 z-50 max-h-52 overflow-y-auto overscroll-contain rounded-xl border border-outline-variant bg-surface-container-lowest shadow-xl py-1"
                >
                  {customCatalogMatches.length === 0 ? (
                    <li className="px-3 py-2.5 text-xs text-on-surface-variant">
                      Tidak ada di katalog — lanjutkan sebagai item manual baru.
                    </li>
                  ) : (
                    customCatalogMatches.map((prod, idx) => {
                      const stockInfo = resolveProductStock(prod);
                      const inCartQty = inCartById.get(prod.id) ?? 0;
                      const remaining = Math.max(0, stockInfo.maxStock - inCartQty);
                      const isActive = idx === customActiveIdx;
                      return (
                        <li
                          key={prod.id}
                          id={`${customListboxId}-opt-${idx}`}
                          role="option"
                          aria-selected={selectedCatalogProduct?.id === prod.id}
                          onMouseDown={e => {
                            e.preventDefault();
                            handlePickCatalogProductInModal(prod);
                          }}
                          onMouseEnter={() => setCustomActiveIdx(idx)}
                          className={`px-3 py-2 flex items-center justify-between gap-2.5 cursor-pointer transition-colors ${
                            isActive ? 'bg-primary/10 text-on-surface' : 'hover:bg-surface-container-low text-on-surface'
                          } ${remaining <= 0 ? 'opacity-60' : ''}`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-semibold truncate" title={prod.name}>{prod.name}</div>
                            <div className="text-[11px] font-mono text-on-surface-variant flex items-center gap-1 min-w-0">
                              <span className="truncate" title={prod.barcode}>{prod.barcode}</span>
                              <span className={`shrink-0 ${remaining <= 0 ? 'text-error font-semibold' : ''}`}>
                                · {remaining <= 0 ? 'Stok habis' : `Sisa: ${remaining} ${prod.unit || 'pcs'}`}
                              </span>
                            </div>
                          </div>
                          <span className="font-mono text-xs font-semibold text-on-surface shrink-0 tabular-nums">
                            Rp {Number(prod.sell_price).toLocaleString('id-ID')}
                          </span>
                        </li>
                      );
                    })
                  )}
                </ul>
              )}
            </div>

            {selectedCatalogProduct && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-primary/10 border border-primary/25 px-2.5 py-1.5 text-[11px] text-on-surface">
                <span className="inline-flex items-center gap-1.5 min-w-0 flex-wrap leading-snug">
                  <PackageCheck size={13} className="text-primary shrink-0" aria-hidden="true" />
                  <span className="min-w-0">
                    Terhubung ke katalog (<span className="font-mono break-all">{selectedCatalogProduct.barcode}</span>) ·{' '}
                    <span className="whitespace-nowrap">
                      Sisa{' '}
                      <strong className="tabular-nums">
                        {selectedCatalogRemainingStock ?? 0} {selectedCatalogProduct.unit || 'pcs'}
                      </strong>
                    </span>
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedCatalogProduct(null)}
                  className="text-primary font-semibold underline underline-offset-2 hover:opacity-80 cursor-pointer shrink-0"
                >
                  Ubah ke manual
                </button>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="custom-item-price" className="text-xs text-on-surface-variant font-semibold">
                Harga Satuan (per 1 {selectedCatalogProduct?.unit || 'unit'}) *
              </label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant font-bold text-xs">Rp</span>
                <input
                  id="custom-item-price"
                  type="text"
                  inputMode="numeric"
                  readOnly={Boolean(selectedCatalogProduct)}
                  placeholder="Contoh: 5000"
                  value={customPriceStr ? Number(customPriceStr).toLocaleString('id-ID') : ''}
                  onChange={e => {
                    if (selectedCatalogProduct) return;
                    const res = sanitizeNumericFieldInput(e.target.value, {
                      kind: 'currency',
                      previousValue: customPriceStr,
                    });
                    setCustomPriceStr(res.digits);
                    setCustomPriceWarning(res.warning);
                    setCustomError('');
                  }}
                  className={`w-full bg-surface-dim border rounded-xl py-2.5 pl-9 pr-2.5 text-on-surface font-mono font-bold text-sm focus:border-primary outline-none transition-colors ${
                    customPriceWarning ? 'border-warning' : 'border-outline-variant'
                  } ${selectedCatalogProduct ? 'opacity-80 cursor-not-allowed' : ''}`}
                  required
                />
              </div>
              {selectedCatalogProduct && (
                <p className="text-[11px] text-on-surface-variant">
                  Harga satuan diisi otomatis dari katalog.
                </p>
              )}
              {customPriceWarning && (
                <p role="status" className="text-[11px] text-warning flex items-start gap-1 leading-snug">
                  <AlertTriangle size={12} className="shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{customPriceWarning}</span>
                </p>
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="custom-item-qty" className="text-xs text-on-surface-variant font-semibold">
                Kuantitas *
              </label>
              <div className={`fahinex-input-group flex items-center bg-surface-dim border rounded-xl overflow-hidden ${customQtyWarning ? 'border-warning' : 'border-outline-variant'}`}>
                <button
                  type="button"
                  onClick={() => {
                    const next = Math.max(1, (parseInt(customQtyStr, 10) || 1) - 1);
                    setCustomQtyStr(String(next));
                    setCustomQtyWarning(null);
                    setCustomError('');
                  }}
                  disabled={parsedCustomQty <= 1}
                  aria-label="Kurangi kuantitas"
                  className="px-3 py-2.5 text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                >
                  <Minus size={14} aria-hidden="true" />
                </button>
                <input
                  id="custom-item-qty"
                  type="text"
                  inputMode="numeric"
                  value={customQtyStr}
                  onChange={e => {
                    const res = sanitizeNumericFieldInput(e.target.value, {
                      kind: 'quantity',
                      previousValue: customQtyStr,
                    });
                    setCustomQtyStr(res.digits);
                    setCustomQtyWarning(res.warning);
                    setCustomError('');
                  }}
                  className="w-full bg-transparent py-2.5 px-2 text-center text-on-surface font-mono font-bold text-sm focus:outline-none tabular-nums"
                  required
                />
                <button
                  type="button"
                  onClick={() => {
                    const cur = parseInt(customQtyStr, 10) || 0;
                    const maxAllowed =
                      selectedCatalogRemainingStock !== null && selectedCatalogRemainingStock > 0
                        ? selectedCatalogRemainingStock
                        : Number.POSITIVE_INFINITY;
                    const next = Math.min(maxAllowed, cur + 1);
                    setCustomQtyStr(String(Math.max(1, next)));
                    setCustomQtyWarning(null);
                    setCustomError('');
                  }}
                  disabled={
                    selectedCatalogRemainingStock !== null &&
                    parsedCustomQty >= selectedCatalogRemainingStock
                  }
                  aria-label="Tambah kuantitas"
                  className="px-3 py-2.5 text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                >
                  <Plus size={14} aria-hidden="true" />
                </button>
              </div>
              {customQtyWarning && (
                <p role="status" className="text-[11px] text-warning flex items-start gap-1 leading-snug">
                  <AlertTriangle size={12} className="shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{customQtyWarning}</span>
                </p>
              )}
            </div>
          </div>

          {/* Optional Save-to-Catalog Checklist for Manual Items */}
          {!selectedCatalogProduct && (
            <div className="flex flex-col gap-3 rounded-xl bg-surface-container-low border border-outline-variant p-3">
              <label
                htmlFor="custom-item-save-catalog"
                className={`inline-flex items-start gap-2.5 text-xs font-semibold select-none ${
                  isOffline ? 'text-on-surface-variant cursor-not-allowed' : 'text-on-surface cursor-pointer'
                }`}
              >
                <input
                  id="custom-item-save-catalog"
                  type="checkbox"
                  checked={saveToCatalog}
                  disabled={submittingCustom || isOffline}
                  onChange={e => {
                    const checked = e.target.checked;
                    setSaveToCatalog(checked);
                    setCustomError('');
                    if (checked) {
                      const minStock = Math.max(parsedCustomQty || 1, 10);
                      setCatalogStockStr(String(minStock));
                    }
                  }}
                  className="mt-0.5 w-4 h-4 accent-primary rounded border-outline-variant shrink-0"
                />
                <span className="flex flex-col gap-0.5">
                  <span>Sekalian masukkan ke daftar produk toko</span>
                  <span className="text-[11px] font-normal text-on-surface-variant">
                    {isOffline
                      ? 'Tersedia saat kembali online agar stok dan barcode tersinkronisasi.'
                      : 'Aktifkan jika barang ini akan dijual kembali dan perlu dicatat stoknya.'}
                  </span>
                </span>
              </label>

              {saveToCatalog && !isOffline && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1 border-t border-outline-variant/60">
                  <div className="flex flex-col gap-1">
                    <label htmlFor="custom-catalog-barcode" className="text-[11px] font-semibold text-on-surface-variant">
                      Barcode / SKU (Opsional)
                    </label>
                    <input
                      id="custom-catalog-barcode"
                      type="text"
                      maxLength={64}
                      value={catalogBarcode}
                      onChange={e => setCatalogBarcode(e.target.value.replace(/[\x00-\x1F\x7F]/g, ''))}
                      placeholder="Kosong = buat SKU otomatis"
                      disabled={submittingCustom}
                      className="bg-surface-dim border border-outline-variant rounded-lg px-2.5 py-2 text-xs font-mono text-on-surface focus:border-primary outline-none"
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label htmlFor="custom-catalog-category" className="text-[11px] font-semibold text-on-surface-variant">
                      Kategori
                    </label>
                    <CategoryCombobox
                      id="custom-catalog-category"
                      value={catalogCategory}
                      onChange={setCatalogCategory}
                      options={categoryOptions}
                      placeholder="Umum"
                      disabled={submittingCustom}
                      inputClassName="w-full bg-surface-dim border border-outline-variant rounded-lg pl-2.5 pr-8 py-2 text-xs text-on-surface focus:border-primary outline-none"
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label htmlFor="custom-catalog-cost" className="text-[11px] font-semibold text-on-surface-variant">
                      Harga Modal (Rp)
                    </label>
                    <input
                      id="custom-catalog-cost"
                      type="text"
                      inputMode="numeric"
                      value={catalogCostStr ? Number(catalogCostStr).toLocaleString('id-ID') : ''}
                      onChange={e => {
                        const res = sanitizeNumericFieldInput(e.target.value, {
                          kind: 'currency',
                          previousValue: catalogCostStr,
                        });
                        setCatalogCostStr(res.digits);
                        setCatalogCostWarning(res.warning);
                      }}
                      placeholder="0"
                      disabled={submittingCustom}
                      className={`bg-surface-dim border rounded-lg px-2.5 py-2 text-xs font-mono text-on-surface focus:border-primary outline-none ${
                        catalogCostWarning ? 'border-warning' : 'border-outline-variant'
                      }`}
                    />
                    {catalogCostWarning && (
                      <p role="status" className="text-[11px] text-warning flex items-start gap-1 leading-snug">
                        <AlertTriangle size={11} className="shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{catalogCostWarning}</span>
                      </p>
                    )}
                  </div>
                  <div className="flex flex-col gap-1">
                    <label htmlFor="custom-catalog-stock" className="text-[11px] font-semibold text-on-surface-variant">
                      Stok Awal *
                    </label>
                    <input
                      id="custom-catalog-stock"
                      type="text"
                      inputMode="numeric"
                      required={saveToCatalog}
                      value={catalogStockStr ? Number(catalogStockStr).toLocaleString('id-ID') : ''}
                      onChange={e => {
                        const res = sanitizeNumericFieldInput(e.target.value, {
                          kind: 'quantity',
                          previousValue: catalogStockStr,
                        });
                        setCatalogStockStr(res.digits);
                        setCatalogStockWarning(res.warning);
                        setCustomError('');
                      }}
                      placeholder="10"
                      disabled={submittingCustom}
                      className={`bg-surface-dim border rounded-lg px-2.5 py-2 text-xs font-mono font-semibold text-on-surface focus:border-primary outline-none ${
                        catalogStockWarning ? 'border-warning' : 'border-outline-variant'
                      }`}
                    />
                    {catalogStockWarning && (
                      <p role="status" className="text-[11px] text-warning flex items-start gap-1 leading-snug">
                        <AlertTriangle size={11} className="shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{catalogStockWarning}</span>
                      </p>
                    )}
                  </div>
                  <div className="sm:col-span-2 flex flex-col gap-1">
                    <label htmlFor="custom-catalog-expiry" className="text-[11px] font-semibold text-on-surface-variant">
                      Tanggal Kedaluwarsa (Opsional)
                    </label>
                    <input
                      id="custom-catalog-expiry"
                      type="date"
                      value={catalogExpiryDate}
                      onChange={e => setCatalogExpiryDate(e.target.value)}
                      disabled={submittingCustom}
                      className="bg-surface-dim border border-outline-variant rounded-lg px-2.5 py-2 text-xs font-mono text-on-surface focus:border-primary outline-none"
                    />
                  </div>
                  <div className="sm:col-span-2 pt-1">
                    <WholesaleTiersEditor
                      tiers={catalogDraftTiers}
                      onChange={setCatalogDraftTiers}
                      onWarningsChange={setCatalogTierHasWarnings}
                      label="Harga Grosir & Masa Berlaku (Opsional)"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Live Automatic Unit Price × Quantity Subtotal Preview */}
          <div className="rounded-xl bg-surface-container-low border border-outline-variant px-3.5 py-2.5 flex items-center justify-between gap-3">
            <div className="flex flex-col min-w-0">
              <span className="text-[11px] font-semibold text-on-surface-variant">Subtotal Otomatis</span>
              <span className="font-mono text-xs text-on-surface-variant tabular-nums">
                Rp {parsedCustomUnitPrice.toLocaleString('id-ID')} × {parsedCustomQty}
              </span>
            </div>
            <span className="font-mono text-base font-bold text-on-surface tabular-nums shrink-0">
              Rp {parsedCustomSubtotal.toLocaleString('id-ID')}
            </span>
          </div>

          {customError && (
            <div role="alert" className="flex items-center gap-2 bg-error-container text-on-error-container rounded-xl p-2.5 text-xs border border-error/25">
              <AlertCircle size={14} className="shrink-0" />
              <span>{customError}</span>
            </div>
          )}
        </form>
      </ModalDialog>

      {/* Camera Barcode Scanner Modal */}
      {showCameraScanner && (
        <CameraScannerModal
          onScanSuccess={(barcode) => {
            onScan(barcode);
          }}
          onClose={() => setShowCameraScanner(false)}
        />
      )}
    </section>
  );
}
