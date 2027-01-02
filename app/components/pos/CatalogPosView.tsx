"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  AlertTriangle,
  Camera,
  ChevronLeft,
  ChevronRight,
  Clock,
  LayoutGrid,
  List,
  PauseCircle,
  Plus,
  ScanBarcode,
  Search,
  X,
} from 'lucide-react';
import type { CartItem } from '@/types/pos';
import type { Discount } from '@/types/api';
import type { HeldCart } from '@/lib/pos/held-carts';
import type { PosLayoutMode } from '@/lib/store-settings-types';
import { isDiscountCurrentlyActive } from '@/lib/pos/discounts';
import {
  getAllCachedProducts,
  refreshProductCache,
  subscribeProductCache,
  type CachedProduct,
} from '@/lib/cache/product-cache';
import CatalogProductCard from '@/components/pos/CatalogProductCard';
import ModalDialog from '@/components/ui/ModalDialog';
import CategoryCombobox from '@/components/ui/CategoryCombobox';
import WholesaleTiersEditor, {
  serializeDraftTiers,
  type DraftWholesaleTier,
} from '@/components/pos/WholesaleTiersEditor';
import { extractApiError } from '@/lib/api/client';
import {
  mergeCategoryOptions,
  sanitizeNumericFieldInput,
} from '@/lib/pos/product-input-validation';

const CameraScannerModal = dynamic(() => import('@/components/pos/CameraScannerModal'), {
  ssr: false,
});

const INITIAL_VISIBLE_CARDS = 32;
const LOAD_MORE_STEP = 32;
const CATEGORY_SCROLL_STEP_PX = 220;

export interface CatalogPosViewProps {
  items: CartItem[];
  heldCarts?: HeldCart[];
  activeDiscounts?: Discount[];
  layoutMode: PosLayoutMode;
  onLayoutModeChange: (nextMode: PosLayoutMode) => void;
  onScan: (barcode: string) => void;
  onDecrementProduct?: (productId: string) => void;
  onHoldCart?: () => void;
  onRestoreHeldCart?: (id: string) => void;
  onDeleteHeldCart?: (id: string) => void;
  onAddManualItem?: (item: CartItem) => void;
  onSavedNewProduct?: (
    product: { id: string; barcode: string; name: string; price: number; stock: number },
    qty?: number
  ) => void;
  isOffline?: boolean;
}

/**
 * Full-height visual catalog cashier view (`catalog` mode) tailored for F&B, cafe,
 * bakery, and quick-tap UMKM counters. Preserves barcode scanner Enter submission,
 * held-cart queue strip, manual item entry, and instant `[Retail | Katalog]` switching.
 */
export default function CatalogPosView({
  items,
  heldCarts = [],
  activeDiscounts = [],
  layoutMode,
  onLayoutModeChange,
  onScan,
  onDecrementProduct,
  onHoldCart,
  onRestoreHeldCart,
  onDeleteHeldCart,
  onAddManualItem,
  onSavedNewProduct,
  isOffline = false,
}: CatalogPosViewProps) {
  const [products, setProducts] = useState<CachedProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState('Semua');
  const [visibleLimit, setVisibleLimit] = useState(INITIAL_VISIBLE_CARDS);
  const [showCameraScanner, setShowCameraScanner] = useState(false);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  const catStripRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Manual item modal state
  const [showManualModal, setShowManualModal] = useState(false);
  const [manualName, setManualName] = useState('');
  const [manualPriceStr, setManualPriceStr] = useState('');
  const [manualQtyStr, setManualQtyStr] = useState('1');
  const [manualError, setManualError] = useState('');
  const [manualPriceWarning, setManualPriceWarning] = useState<string | null>(null);
  const [manualQtyWarning, setManualQtyWarning] = useState<string | null>(null);
  const [submittingManual, setSubmittingManual] = useState(false);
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

  const resetManualModal = useCallback((initialName = '') => {
    setManualName(initialName);
    setManualPriceStr('');
    setManualQtyStr('1');
    setManualError('');
    setManualPriceWarning(null);
    setManualQtyWarning(null);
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

  useEffect(() => {
    const unsub = subscribeProductCache(next => {
      setProducts(next);
    });
    const timer = setTimeout(() => {
      void refreshProductCache(false)
        .then(next => setProducts(next))
        .finally(() => setLoading(false));
    }, 0);
    return () => {
      clearTimeout(timer);
      unsub();
    };
  }, []);

  useEffect(() => {
    const onAddNonBarcode = () => {
      resetManualModal(query.trim());
      setShowManualModal(true);
    };
    window.addEventListener('hotkey-add-non-barcode', onAddNonBarcode);
    return () => window.removeEventListener('hotkey-add-non-barcode', onAddNonBarcode);
  }, [query, resetManualModal]);

  const catalogGlobalDiscount = useMemo(() => {
    const globals = activeDiscounts.filter(
      d => d.discount_type === 'global' && isDiscountCurrentlyActive(d)
    );
    return globals[0] ?? null;
  }, [activeDiscounts]);

  const inCartById = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of items) {
      map.set(item.id, (map.get(item.id) ?? 0) + item.qty);
    }
    return map;
  }, [items]);

  const categorySummaries = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of products) {
      const cat = (p.category || '').trim() || 'Umum';
      counts.set(cat, (counts.get(cat) ?? 0) + 1);
    }
    const sorted = Array.from(counts.entries()).sort((a, b) =>
      a[0].localeCompare(b[0], 'id-ID')
    );
    return [{ name: 'Semua', count: products.length }, ...sorted.map(([name, count]) => ({ name, count }))];
  }, [products]);

  const updateScrollArrows = useCallback(() => {
    const el = catStripRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 2);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
  }, []);

  useEffect(() => {
    const el = catStripRef.current;
    if (!el) return;
    updateScrollArrows();
    const ro = new ResizeObserver(() => updateScrollArrows());
    ro.observe(el);
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || el.scrollWidth <= el.clientWidth) return;
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      e.preventDefault();
      const pixelDelta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      el.scrollLeft += pixelDelta;
      updateScrollArrows();
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
      ro.disconnect();
    };
  }, [categorySummaries, updateScrollArrows]);

  const filteredProducts = useMemo(() => {
    const q = query.trim().toLowerCase();
    return products.filter(p => {
      if (activeCategory !== 'Semua') {
        const cat = (p.category || '').trim() || 'Umum';
        if (cat !== activeCategory) return false;
      }
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.barcode || '').toLowerCase().includes(q) ||
        (p.category || '').toLowerCase().includes(q)
      );
    });
  }, [products, activeCategory, query]);

  const visibleProducts = useMemo(
    () => filteredProducts.slice(0, visibleLimit),
    [filteredProducts, visibleLimit]
  );
  const hasMore = filteredProducts.length > visibleProducts.length;

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) return;
    const exactBarcode = products.find(p => (p.barcode || '').trim() === trimmed);
    if (exactBarcode) {
      onScan(exactBarcode.barcode);
      setQuery('');
      return;
    }
    if (filteredProducts.length === 1) {
      onScan(filteredProducts[0].barcode);
      setQuery('');
      return;
    }
    onScan(trimmed);
    setQuery('');
  };

  const handleSubmitManual = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingManual) return;
    const name = manualName.trim();
    const price = parseInt(manualPriceStr, 10) || 0;
    const qty = parseInt(manualQtyStr, 10) || 0;
    if (!name) {
      setManualError('Nama item wajib diisi.');
      return;
    }
    if (price <= 0) {
      setManualError('Harga satuan harus lebih dari Rp 0.');
      return;
    }
    if (qty <= 0) {
      setManualError('Jumlah harus minimal 1.');
      return;
    }

    if (saveToCatalog) {
      if (isOffline) {
        setManualError('Menyimpan ke daftar produk memerlukan koneksi online.');
        return;
      }
      const stockQty = parseInt(catalogStockStr, 10) || 0;
      if (stockQty < qty) {
        setManualError(`Stok awal harus bilangan bulat minimal ${qty} (sesuai qty keranjang).`);
        return;
      }
      if (catalogTierHasWarnings) {
        setManualError('Perbaiki peringatan input pada skema harga grosir terlebih dahulu.');
        return;
      }
      const serializedTiers = serializeDraftTiers(catalogDraftTiers);
      if (!serializedTiers.ok) {
        setManualError(serializedTiers.error);
        return;
      }
      const costPrice = catalogCostStr ? parseInt(catalogCostStr, 10) || 0 : 0;
      const generatedSku =
        catalogBarcode.trim() || `SKU-${Date.now().toString(36).toUpperCase()}`;
      setSubmittingManual(true);
      setManualError('');
      try {
        const res = await fetch('/api/products/quick-add', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            barcode: generatedSku,
            name,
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
          setManualError(extractApiError(data, 'Gagal menyimpan produk ke katalog.').message);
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
        setShowManualModal(false);
        resetManualModal();
      } catch {
        setManualError('Koneksi bermasalah saat menyimpan produk baru.');
      } finally {
        setSubmittingManual(false);
      }
      return;
    }

    if (!onAddManualItem) return;
    const timestamp = Date.now();
    onAddManualItem({
      id: `custom-${timestamp}`,
      barcode: `NOBC-${timestamp}`,
      name,
      qty,
      price,
      subtotal: price * qty,
    });
    setShowManualModal(false);
    resetManualModal();
  };

  return (
    <section
      id="catalog-pos-section"
      aria-label="Katalog Visual Kasir"
      className="flex-1 min-w-0 flex flex-col bg-surface-container-lowest border border-outline-variant rounded-xl overflow-hidden"
    >
      {/* Top Toolbar: Unified Search/Barcode + Actions + [Retail | Katalog] Toggle */}
      <div className="p-2.5 sm:p-3 border-b border-outline-variant bg-surface-container-lowest flex flex-col gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-2">
          <form onSubmit={handleSearchSubmit} className="relative flex-1 min-w-[11rem]">
            <Search
              size={15}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant pointer-events-none"
              aria-hidden="true"
            />
            <input
              id="input-barcode-scan"
              ref={searchInputRef}
              type="text"
              autoComplete="off"
              enterKeyHint="search"
              value={query}
              onChange={e => {
                setQuery(e.target.value);
                setVisibleLimit(INITIAL_VISIBLE_CARDS);
              }}
              placeholder="Cari menu, produk, atau scan barcode..."
              aria-label="Cari produk atau scan barcode"
              className="w-full min-h-[42px] bg-surface-dim border border-outline-variant rounded-lg pl-9 pr-9 py-2 text-sm text-on-surface placeholder:text-on-surface-variant/75 focus:border-primary outline-none transition-colors"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setVisibleLimit(INITIAL_VISIBLE_CARDS);
                  searchInputRef.current?.focus();
                }}
                aria-label="Bersihkan pencarian"
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-md text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high cursor-pointer"
              >
                <X size={14} aria-hidden="true" />
              </button>
            )}
          </form>

          <div className="flex items-center gap-1.5 flex-wrap shrink-0">
            <button
              type="button"
              onClick={() => setShowCameraScanner(true)}
              className="pos-camera-trigger min-h-[40px] px-2.5 py-1.5 rounded-lg border border-outline-variant bg-surface-container hover:bg-surface-container-high text-on-surface items-center justify-center gap-1.5 text-xs font-medium cursor-pointer transition-colors"
              title="Scan barcode via kamera"
              aria-label="Scan barcode kamera"
            >
              <Camera size={14} className="text-on-surface-variant" aria-hidden="true" />
              <span className="hidden sm:inline">Scan</span>
            </button>

            {onAddManualItem && (
              <button
                id="btn-catalog-manual-item"
                type="button"
                onClick={() => {
                  resetManualModal(query.trim());
                  setShowManualModal(true);
                }}
                className="min-h-[40px] px-2.5 py-1.5 rounded-lg border border-outline-variant bg-surface-container hover:bg-surface-container-high text-on-surface inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer transition-colors"
                title="Tambah item manual [Alt+N]"
              >
                <Plus size={14} className="text-on-surface-variant" aria-hidden="true" />
                <span>Manual</span>
              </button>
            )}

            {items.length > 0 && onHoldCart && (
              <button
                id="btn-catalog-hold-cart"
                type="button"
                onClick={onHoldCart}
                className="min-h-[40px] px-2.5 py-1.5 rounded-lg border border-outline-variant bg-surface-container hover:bg-surface-container-high text-on-surface inline-flex items-center justify-center gap-0 sm:gap-1.5 text-xs font-medium cursor-pointer transition-colors"
                title="Tahan transaksi sementara"
                aria-label="Tahan transaksi sementara"
              >
                <PauseCircle size={14} className="text-on-surface-variant shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline">Tahan</span>
              </button>
            )}

            <div
              role="group"
              aria-label="Mode tampilan kasir"
              className="inline-flex items-center p-0.5 rounded-lg border border-outline-variant bg-surface-container-low shrink-0"
            >
              <button
                id="btn-layout-mode-retail"
                type="button"
                aria-pressed={layoutMode === 'retail'}
                onClick={() => onLayoutModeChange('retail')}
                title="Mode Retail / Tabel Barcode"
                className={`min-h-[34px] px-2.5 py-1 rounded-md inline-flex items-center gap-1 text-xs font-semibold cursor-pointer transition-colors ${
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
                className={`min-h-[34px] px-2.5 py-1 rounded-md inline-flex items-center gap-1 text-xs font-semibold cursor-pointer transition-colors ${
                  layoutMode === 'catalog'
                    ? 'bg-primary text-on-primary'
                    : 'text-on-surface-variant hover:text-on-surface'
                }`}
              >
                <LayoutGrid size={13} aria-hidden="true" />
                <span>Katalog</span>
              </button>
            </div>
          </div>
        </div>

        {/* Sticky Category Filter Pills with Product Counts */}
        <div className="flex items-center gap-1.5 min-w-0">
          {canScrollLeft && (
            <button
              type="button"
              onClick={() =>
                catStripRef.current?.scrollBy({
                  left: -CATEGORY_SCROLL_STEP_PX,
                  behavior: 'smooth',
                })
              }
              aria-label="Geser kategori ke kiri"
              className="hidden sm:inline-flex items-center justify-center min-w-[28px] min-h-[28px] rounded-md border border-outline-variant bg-surface-container-low hover:bg-surface-container-high text-on-surface-variant cursor-pointer shrink-0"
            >
              <ChevronLeft size={14} aria-hidden="true" />
            </button>
          )}
          <div
            ref={catStripRef}
            onScroll={updateScrollArrows}
            data-fade-left={canScrollLeft ? 'true' : 'false'}
            data-fade-right={canScrollRight ? 'true' : 'false'}
            className="flex-1 min-w-0 flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 fahinex-tab-scroller fahinex-tab-scroller--controlled"
          >
            {categorySummaries.map(cat => {
              const selected = activeCategory === cat.name;
              return (
                <button
                  key={cat.name}
                  type="button"
                  aria-pressed={selected}
                  onClick={e => {
                    setActiveCategory(cat.name);
                    setVisibleLimit(INITIAL_VISIBLE_CARDS);
                    e.currentTarget.scrollIntoView({
                      behavior: 'smooth',
                      block: 'nearest',
                      inline: 'nearest',
                    });
                  }}
                  className={`min-h-[34px] px-3 py-1 rounded-full text-xs font-medium inline-flex items-center gap-1.5 shrink-0 border cursor-pointer transition-colors ${
                    selected
                      ? 'bg-primary text-on-primary border-primary font-semibold'
                      : 'bg-surface-container-low text-on-surface-variant border-outline-variant hover:text-on-surface hover:bg-surface-container-high'
                  }`}
                >
                  <span className="truncate max-w-[9rem]" title={cat.name}>
                    {cat.name}
                  </span>
                  <span
                    className={`font-mono text-[0.6875rem] tabular-nums ${
                      selected ? 'text-on-primary/85' : 'text-on-surface-variant'
                    }`}
                  >
                    {cat.count}
                  </span>
                </button>
              );
            })}
          </div>
          {canScrollRight && (
            <button
              type="button"
              onClick={() =>
                catStripRef.current?.scrollBy({
                  left: CATEGORY_SCROLL_STEP_PX,
                  behavior: 'smooth',
                })
              }
              aria-label="Geser kategori ke kanan"
              className="hidden sm:inline-flex items-center justify-center min-w-[28px] min-h-[28px] rounded-md border border-outline-variant bg-surface-container-low hover:bg-surface-container-high text-on-surface-variant cursor-pointer shrink-0"
            >
              <ChevronRight size={14} aria-hidden="true" />
            </button>
          )}
        </div>

        {/* Held-Carts Quick Strip */}
        {heldCarts.length > 0 && (
          <div
            id="catalog-held-carts-strip"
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
                    className="px-2.5 py-1 text-left text-xs font-medium hover:bg-warning/20 transition-colors cursor-pointer inline-flex items-center gap-1.5 min-h-[32px]"
                  >
                    <span className="font-semibold truncate max-w-[8rem]">{entry.label}</span>
                    <span className="text-[0.6875rem] opacity-80 whitespace-nowrap font-mono tabular-nums">
                      · {itemCount}x · Rp {entry.total.toLocaleString('id-ID')}
                    </span>
                  </button>
                  {onDeleteHeldCart && (
                    <button
                      type="button"
                      onClick={() => onDeleteHeldCart(entry.id)}
                      aria-label={`Tutup antrean ${entry.label}`}
                      className="px-2 border-l border-warning/30 hover:bg-error/20 hover:text-error transition-colors cursor-pointer inline-flex items-center justify-center min-h-[32px]"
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

      {/* Product Visual Grid */}
      <div
        className={`flex-1 overflow-y-auto bg-surface-dim/40 p-2.5 sm:p-3 ${
          items.length > 0 ? 'pb-24 md:pb-3' : ''
        }`}
      >
        {loading && products.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center gap-2 text-xs text-on-surface-variant py-12">
            <LayoutGrid size={22} aria-hidden="true" />
            <span>Memuat katalog produk...</span>
          </div>
        ) : visibleProducts.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center gap-2 text-center py-12 px-4">
            <ScanBarcode size={24} className="text-on-surface-variant" aria-hidden="true" />
            <p className="text-sm font-medium text-on-surface">
              {query.trim()
                ? `Tidak ada produk yang cocok dengan "${query.trim()}".`
                : 'Belum ada produk di kategori ini.'}
            </p>
            {query.trim() && onAddManualItem && (
              <button
                type="button"
                onClick={() => {
                  setManualName(query.trim());
                  setManualPriceStr('');
                  setManualQtyStr('1');
                  setManualError('');
                  setShowManualModal(true);
                }}
                className="mt-1 px-3.5 py-2 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-xs font-semibold text-on-surface cursor-pointer"
              >
                + Tambah sebagai Item Manual
              </button>
            )}
          </div>
        ) : (
          <>
            <div
              id="catalog-product-grid"
              className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2.5 sm:gap-3"
            >
              {visibleProducts.map((product, index) => (
                <CatalogProductCard
                  key={product.id}
                  product={product}
                  index={index}
                  inCartQty={inCartById.get(product.id) ?? 0}
                  activeGlobalDiscount={catalogGlobalDiscount}
                  onAdd={onScan}
                  onDecrement={onDecrementProduct}
                />
              ))}
            </div>

            {filteredProducts.length > INITIAL_VISIBLE_CARDS && (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-on-surface-variant">
                <span className="tabular-nums">
                  Menampilkan {visibleProducts.length} dari {filteredProducts.length} produk
                </span>
                {hasMore ? (
                  <button
                    type="button"
                    onClick={() => setVisibleLimit(l => l + LOAD_MORE_STEP)}
                    className="px-3.5 py-2 rounded-lg border border-outline-variant bg-surface-container-lowest hover:bg-surface-container-high text-on-surface font-semibold cursor-pointer transition-colors"
                  >
                    Tampilkan lebih banyak (+{Math.min(LOAD_MORE_STEP, filteredProducts.length - visibleProducts.length)})
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setVisibleLimit(INITIAL_VISIBLE_CARDS)}
                    className="px-3.5 py-2 rounded-lg border border-outline-variant bg-surface-container-lowest hover:bg-surface-container-high text-on-surface font-medium cursor-pointer transition-colors"
                  >
                    Ringkas daftar
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {/* Camera Barcode Scanner */}
      {showCameraScanner && (
        <CameraScannerModal
          onScanSuccess={code => {
            onScan(code);
            setShowCameraScanner(false);
          }}
          onClose={() => setShowCameraScanner(false)}
        />
      )}

      {/* Manual Item Dialog */}
      <ModalDialog
        id="catalog-manual-item-dialog"
        open={showManualModal}
        onClose={() => {
          if (submittingManual) return;
          setShowManualModal(false);
          resetManualModal();
        }}
        dismissible={!submittingManual}
        title="Tambah Item Manual"
        subtitle="Untuk produk atau jasa tanpa barcode"
        maxWidth="26rem"
        footer={
          <>
            <button
              type="button"
              disabled={submittingManual}
              onClick={() => {
                setShowManualModal(false);
                resetManualModal();
              }}
              className="px-4 py-2 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-on-surface text-xs font-semibold cursor-pointer disabled:opacity-40"
            >
              Batal
            </button>
            <button
              type="submit"
              form="catalog-manual-item-form"
              disabled={submittingManual}
              className="px-4 py-2 rounded-lg bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              {submittingManual ? 'Menyimpan...' : 'Tambah ke Keranjang'}
            </button>
          </>
        }
      >
        <form id="catalog-manual-item-form" onSubmit={handleSubmitManual} className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <label htmlFor="catalog-manual-name" className="text-xs font-semibold text-on-surface">
              Nama Item *
            </label>
            <input
              id="catalog-manual-name"
              type="text"
              autoFocus
              value={manualName}
              onChange={e => {
                setManualName(e.target.value);
                setManualError('');
              }}
              placeholder="Misal: Es Batu Tambahan"
              className="min-h-[42px] bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-sm text-on-surface focus:border-primary outline-none"
            />
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div className="flex flex-col gap-1">
              <label htmlFor="catalog-manual-price" className="text-xs font-semibold text-on-surface">
                Harga Satuan (Rp) *
              </label>
              <input
                id="catalog-manual-price"
                type="text"
                inputMode="numeric"
                value={manualPriceStr ? Number(manualPriceStr).toLocaleString('id-ID') : ''}
                onChange={e => {
                  const res = sanitizeNumericFieldInput(e.target.value, {
                    kind: 'currency',
                    previousValue: manualPriceStr,
                  });
                  setManualPriceStr(res.digits);
                  setManualPriceWarning(res.warning);
                  setManualError('');
                }}
                placeholder="5.000"
                className={`min-h-[42px] bg-surface-dim border rounded-lg px-3 py-2 text-sm font-mono font-semibold text-on-surface focus:border-primary outline-none ${
                  manualPriceWarning ? 'border-warning' : 'border-outline-variant'
                }`}
              />
              {manualPriceWarning && (
                <p role="status" className="text-[11px] text-warning flex items-start gap-1 leading-snug">
                  <AlertTriangle size={11} className="shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{manualPriceWarning}</span>
                </p>
              )}
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="catalog-manual-qty" className="text-xs font-semibold text-on-surface">
                Qty *
              </label>
              <input
                id="catalog-manual-qty"
                type="text"
                inputMode="numeric"
                value={manualQtyStr}
                onChange={e => {
                  const res = sanitizeNumericFieldInput(e.target.value, {
                    kind: 'quantity',
                    previousValue: manualQtyStr,
                  });
                  setManualQtyStr(res.digits);
                  setManualQtyWarning(res.warning);
                  setManualError('');
                }}
                placeholder="1"
                className={`min-h-[42px] bg-surface-dim border rounded-lg px-3 py-2 text-sm font-mono font-semibold text-on-surface focus:border-primary outline-none ${
                  manualQtyWarning ? 'border-warning' : 'border-outline-variant'
                }`}
              />
              {manualQtyWarning && (
                <p role="status" className="text-[11px] text-warning flex items-start gap-1 leading-snug">
                  <AlertTriangle size={11} className="shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{manualQtyWarning}</span>
                </p>
              )}
            </div>
          </div>
          <div className="flex flex-col gap-2.5 rounded-xl bg-surface-container-low border border-outline-variant p-3">
            <label
              htmlFor="catalog-manual-save-catalog"
              className={`inline-flex items-start gap-2.5 text-xs font-semibold select-none ${
                isOffline ? 'text-on-surface-variant cursor-not-allowed' : 'text-on-surface cursor-pointer'
              }`}
            >
              <input
                id="catalog-manual-save-catalog"
                type="checkbox"
                checked={saveToCatalog}
                disabled={submittingManual || isOffline}
                onChange={e => {
                  const checked = e.target.checked;
                  setSaveToCatalog(checked);
                  setManualError('');
                  if (checked) {
                    const currentQty = parseInt(manualQtyStr, 10) || 1;
                    setCatalogStockStr(String(Math.max(currentQty, 10)));
                  }
                }}
                className="mt-0.5 w-4 h-4 accent-primary rounded border-outline-variant shrink-0"
              />
              <span className="flex flex-col gap-0.5">
                <span>Sekalian masukkan ke daftar produk toko</span>
                <span className="text-[11px] font-normal text-on-surface-variant">
                  {isOffline
                    ? 'Tersedia saat kembali online agar stok dan barcode tersinkronisasi.'
                    : 'Aktifkan jika menu/barang ini akan dijual kembali dan perlu dicatat stoknya.'}
                </span>
              </span>
            </label>

            {saveToCatalog && !isOffline && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1 border-t border-outline-variant/60">
                <div className="flex flex-col gap-1">
                  <label htmlFor="catalog-manual-barcode" className="text-[11px] font-semibold text-on-surface-variant">
                    Barcode / SKU (Opsional)
                  </label>
                  <input
                    id="catalog-manual-barcode"
                    type="text"
                    maxLength={64}
                    value={catalogBarcode}
                    onChange={e => setCatalogBarcode(e.target.value.replace(/[\x00-\x1F\x7F]/g, ''))}
                    placeholder="Kosong = SKU otomatis"
                    disabled={submittingManual}
                    className="bg-surface-dim border border-outline-variant rounded-lg px-2.5 py-2 text-xs font-mono text-on-surface focus:border-primary outline-none"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label htmlFor="catalog-manual-category" className="text-[11px] font-semibold text-on-surface-variant">
                    Kategori
                  </label>
                  <CategoryCombobox
                    id="catalog-manual-category"
                    value={catalogCategory}
                    onChange={setCatalogCategory}
                    options={categoryOptions}
                    placeholder="Umum"
                    disabled={submittingManual}
                    inputClassName="w-full bg-surface-dim border border-outline-variant rounded-lg pl-2.5 pr-8 py-2 text-xs text-on-surface focus:border-primary outline-none"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label htmlFor="catalog-manual-cost" className="text-[11px] font-semibold text-on-surface-variant">
                    Harga Modal (Rp)
                  </label>
                  <input
                    id="catalog-manual-cost"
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
                    disabled={submittingManual}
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
                  <label htmlFor="catalog-manual-stock" className="text-[11px] font-semibold text-on-surface-variant">
                    Stok Awal *
                  </label>
                  <input
                    id="catalog-manual-stock"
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
                      setManualError('');
                    }}
                    placeholder="10"
                    disabled={submittingManual}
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
                  <label htmlFor="catalog-manual-expiry" className="text-[11px] font-semibold text-on-surface-variant">
                    Tanggal Kedaluwarsa (Opsional)
                  </label>
                  <input
                    id="catalog-manual-expiry"
                    type="date"
                    value={catalogExpiryDate}
                    onChange={e => setCatalogExpiryDate(e.target.value)}
                    disabled={submittingManual}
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
          {manualError && (
            <p role="alert" className="text-xs font-medium text-error">
              {manualError}
            </p>
          )}
        </form>
      </ModalDialog>
    </section>
  );
}
