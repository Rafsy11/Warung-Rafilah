import { useDeferredEffect } from '@/lib/useDeferredEffect';
import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { Zap, X, ScanBarcode, Plus, Minus, Trash2, AlertCircle, Camera, LayoutGrid, PauseCircle, PlayCircle, Clock, Tag } from 'lucide-react';
import type { CartItem } from '@/types/pos';
import type { HeldCart } from '@/lib/pos/held-carts';
import { resolveProductStock } from '@/lib/pos/cart-stock';
import { refreshProductCache, searchProductsLocal, type CachedProduct } from '@/lib/cache/product-cache';
import CameraScannerModal from '@/components/pos/CameraScannerModal';
import QuickPickPanel from '@/components/pos/QuickPickPanel';
import ModalDialog from '@/components/ui/ModalDialog';

function CartQtyInput({
  itemId,
  itemName,
  qty,
  maxStock,
  describedById,
  onChangeQty,
}: {
  itemId: string;
  itemName: string;
  qty: number;
  maxStock?: number;
  describedById?: string;
  onChangeQty: (id: string, newQty: number) => void;
}) {
  const [draft, setDraft] = useState<{ baseQty: number; text: string } | null>(null);
  const displayValue = draft && draft.baseQty === qty ? draft.text : String(qty);
  const isInvalid = typeof maxStock === 'number' && (maxStock <= 0 || qty > maxStock);

  return (
    <input
      id={`input-qty-${itemId}`}
      type="number"
      inputMode="numeric"
      min={1}
      max={typeof maxStock === 'number' && maxStock > 0 ? maxStock : undefined}
      step={1}
      value={displayValue}
      aria-label={`Kuantitas ${itemName}`}
      aria-describedby={describedById}
      aria-invalid={isInvalid ? 'true' : 'false'}
      onChange={e => {
        const raw = e.target.value;
        if (raw === '') {
          setDraft({ baseQty: qty, text: '' });
          return;
        }
        const parsed = parseInt(raw, 10);
        if (!Number.isFinite(parsed) || parsed < 1) {
          setDraft({ baseQty: qty, text: raw });
          return;
        }
        if (typeof maxStock === 'number' && parsed > maxStock) {
          onChangeQty(itemId, parsed);
          setDraft(null);
          return;
        }
        setDraft({ baseQty: parsed, text: raw });
        onChangeQty(itemId, parsed);
      }}
      onBlur={() => {
        if (!draft) return;
        const parsed = parseInt(draft.text, 10);
        setDraft(null);
        if (Number.isFinite(parsed) && parsed >= 1 && parsed !== qty) {
          onChangeQty(itemId, parsed);
        }
      }}
      onKeyDown={e => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Enter') {
          e.currentTarget.blur();
        } else if (e.key === 'ArrowUp' && typeof maxStock === 'number' && qty >= maxStock) {
          e.preventDefault();
          onChangeQty(itemId, qty + 1);
        }
      }}
      className="w-10 text-center font-mono font-bold text-xs bg-transparent text-on-surface focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
    />
  );
}

const SERVICES = [
  { type: 'e_wallet_topup',  label: 'E-Wallet Topup',  adminFee: 1000, commission: 1500 },
  { type: 'bill_payment',    label: 'Bayar Tagihan',    adminFee: 2500, commission: 2000 },
  { type: 'qris_deposit',    label: 'QRIS Deposit',     adminFee: 0,    commission: 500  },
  { type: 'cash_withdrawal', label: 'Tarik Tunai',      adminFee: 5000, commission: 3000 },
  { type: 'transfer',        label: 'Transfer Dana',    adminFee: 3000, commission: 2500 },
] as const;

export default function CartTable({
  items,
  ppobEnabled = false,
  heldCarts = [],
  onHoldCart,
  onRestoreHeldCart,
  onDeleteHeldCart,
  onScan,
  onRemove,
  onBulkRemove,
  onChangeQty,
  onAddDigitalItem,
  onOpenCatalog,
}: {
  items: CartItem[];
  ppobEnabled?: boolean;
  heldCarts?: HeldCart[];
  onHoldCart?: () => void;
  onRestoreHeldCart?: (id: string) => void;
  onDeleteHeldCart?: (id: string) => void;
  onScan: (barcode: string) => void;
  onRemove: (id: string) => void;
  onBulkRemove?: (ids: string[]) => void;
  onChangeQty?: (id: string, newQty: number) => void;
  onAddDigitalItem?: (item: CartItem) => void;
  onOpenCatalog?: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [inputValue, setInputValue] = useState('');
  const [searchResults, setSearchResults] = useState<CachedProduct[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const [selectedCartIds, setSelectedCartIds] = useState<string[]>([]);
  const [showCameraScanner, setShowCameraScanner] = useState(false);
  const [showQuickPick, setShowQuickPick] = useState(false);
  const [showHeldModal, setShowHeldModal] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        if (localStorage.getItem('pos_quick_pick_open') === '1') {
          setShowQuickPick(true);
        }
      } catch {
        // ignore storage errors
      }
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  const toggleQuickPick = () => {
    setShowQuickPick(prev => {
      const next = !prev;
      try {
        localStorage.setItem('pos_quick_pick_open', next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  // Focus input on mount and whenever items count changes
  useEffect(() => {
    if (window.matchMedia('(pointer: fine)').matches) inputRef.current?.focus();
  }, [items.length]);

  // Layanan Digital states (opt-in PPOB)
  const [showDigitalModal, setShowDigitalModal] = useState(false);
  const [selectedService, setSelectedService] = useState<typeof SERVICES[number]>(SERVICES[0]);
  const [digitalPhone, setDigitalPhone] = useState('');
  const [digitalAmountStr, setDigitalAmountStr] = useState('');
  const [digitalError, setDigitalError] = useState('');

  // Item Non-Barcode states
  const [showCustomModal, setShowCustomModal] = useState(false);
  const [customName, setCustomName] = useState('');
  const [customPriceStr, setCustomPriceStr] = useState('');
  const [customQtyStr, setCustomQtyStr] = useState('1');
  const [customError, setCustomError] = useState('');

  // Keep selection state in sync with items list
  useEffect(() => {
    const timer = setTimeout(() => {
      setSelectedCartIds(prev => prev.filter(id => items.some(item => item.id === id)));
    }, 0);
    return () => clearTimeout(timer);
  }, [items]);

  // Warm up product cache on mount
  useEffect(() => {
    refreshProductCache();
  }, []);

  // Fast debounced search for manual product lookup
  useDeferredEffect(() => {
    if (inputValue.trim().length < 2) {
      const timer = setTimeout(() => {
        setSearchResults([]);
        setSelectedIndex(-1);
      }, 0);
      return () => clearTimeout(timer);
    }

    const localMatches = searchProductsLocal(inputValue, 5);
    if (localMatches.length > 0) {
      setSearchResults(localMatches);
      setSelectedIndex(0);
      return;
    }

    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/products?search=${encodeURIComponent(inputValue)}&limit=5`);
        if (res.ok) {
          const data = await res.json();
          setSearchResults(data.items || []);
          setSelectedIndex(data.items && data.items.length > 0 ? 0 : -1);
        }
      } catch (err) {
        console.error('Error searching products:', err);
      }
    }, 150);

    return () => clearTimeout(timer);
  }, [inputValue]);

  useEffect(() => {
    const onAddNonBarcode = () => {
      setCustomName(inputValue.trim());
      setShowCustomModal(true);
    };
    window.addEventListener('hotkey-add-non-barcode', onAddNonBarcode);
    return () => window.removeEventListener('hotkey-add-non-barcode', onAddNonBarcode);
  }, [inputValue]);

  const handleSelectProduct = useCallback(
    (barcode: string) => {
      onScan(barcode);
      setInputValue('');
      setSearchResults([]);
      setSelectedIndex(-1);
    },
    [onScan]
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex(prev => (searchResults.length > 0 ? (prev + 1) % searchResults.length : -1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex(prev =>
          searchResults.length > 0 ? (prev - 1 + searchResults.length) % searchResults.length : -1
        );
      } else if (e.key === 'Escape') {
        setSearchResults([]);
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
          setSearchResults([]);
          setSelectedIndex(-1);
        }
      }
    },
    [inputValue, onScan, searchResults, selectedIndex, handleSelectProduct]
  );

  const handleToggleSelect = useCallback((id: string) => {
    setSelectedCartIds(prev =>
      prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]
    );
  }, []);

  const inCartById = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of items) {
      if (!item.isAgent) {
        map.set(item.id, (map.get(item.id) ?? 0) + item.qty);
      }
    }
    return map;
  }, [items]);

  const handleToggleSelectAll = useCallback(() => {
    setSelectedCartIds(prev =>
      prev.length === items.length ? [] : items.map(i => i.id)
    );
  }, [items]);

  const handleBulkRemoveClick = () => {
    if (selectedCartIds.length === 0 || !onBulkRemove) return;
    onBulkRemove(selectedCartIds);
    setSelectedCartIds([]);
  };

  return (
    <section id="cart-table-section" aria-label="Tabel Keranjang Belanja" className="flex-1 flex flex-col bg-surface-container border border-outline-variant/50 rounded-2xl overflow-hidden shadow-md transition-all duration-200">
      <div id="cart-table-footer" className={`p-2.5 sm:p-3 bg-surface-container-low border-t border-outline-variant/50 flex flex-col gap-2 shrink-0 transition-all ${items.length > 0 ? 'pb-16 md:pb-3' : ''}`}>
        <div id="barcode-input-container" className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 relative">
          <form id="barcode-scan-form" onSubmit={(e) => e.preventDefault()} className="flex-1 relative w-full">
            <ScanBarcode size={18} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-on-surface-variant/60" />
            <input
              id="input-barcode-scan"
              ref={inputRef}
              type="text"
              value={inputValue}
              onChange={e => setInputValue(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Scan barcode atau ketik nama barang..."
              className="w-full bg-surface-container border border-outline-variant/60 rounded-xl pl-10 pr-10 py-2.5 text-on-surface font-label-md text-label-md focus:border-primary outline-none transition-colors placeholder:text-on-surface-variant/40 font-mono font-semibold"
              aria-label="Scan atau Cari Barcode Produk"
            />
            {inputValue && (
              <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center">
                <button
                  id="btn-clear-barcode-input"
                  type="button"
                  onClick={() => {
                    setInputValue('');
                    setSearchResults([]);
                    setSelectedIndex(-1);
                    inputRef.current?.focus();
                  }}
                  className="text-on-surface-variant hover:text-on-surface transition-colors p-1 cursor-pointer"
                  aria-label="Bersihkan Input Barcode"
                >
                  <X size={14} />
                </button>
              </div>
            )}

            {/* Fast Autocomplete Dropdown */}
            {searchResults.length > 0 ? (
              <div id="barcode-search-results-dropdown" role="listbox" className="absolute left-0 top-full mt-2 w-full bg-surface-container-lowest border border-outline-variant rounded-xl overflow-hidden z-50 animate-in fade-in slide-in-from-top-2 duration-150">
                <div className="px-3 py-1.5 bg-surface-container-low text-xs font-semibold text-on-surface-variant flex justify-between items-center border-b border-outline-variant/40">
                  <span>Hasil Pencarian ({searchResults.length})</span>
                  <span className="text-[11px] text-on-surface-variant">Gunakan ↑↓ &amp; Enter</span>
                </div>
                <div className="max-h-48 overflow-y-auto divide-y divide-outline-variant/20">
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
                        onClick={() => handleSelectProduct(p.barcode)}
                        className={`px-3 py-2 cursor-pointer transition-colors flex justify-between items-center ${
                          isSelected
                            ? 'bg-primary text-white'
                            : 'hover:bg-surface-container-high text-on-surface'
                        } ${unavailable && !isSelected ? 'opacity-60' : ''}`}
                      >
                        <div className="flex flex-col min-w-0">
                          <span className="font-semibold text-xs truncate">{p.name}</span>
                          <span className={`font-mono text-[10px] ${
                            isSelected
                              ? 'text-white/85'
                              : unavailable
                              ? 'text-error font-semibold'
                              : 'text-on-surface-variant'
                          }`}>
                            {p.barcode} •{' '}
                            {stockInfo.maxStock <= 0
                              ? 'Stok habis'
                              : remaining <= 0
                              ? `Maks di keranjang (${stockInfo.maxStock})`
                              : `Sisa: ${remaining}${stockInfo.autoConvertStock > 0 ? ` (+${stockInfo.autoConvertStock} pecah)` : ''}`}
                          </span>
                        </div>
                        <span className={`font-mono font-bold text-xs shrink-0 ${isSelected ? 'text-white' : 'text-primary'}`}>
                          Rp {Number(p.sell_price).toLocaleString('id-ID')}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : inputValue.trim().length >= 2 ? (
              <div id="barcode-no-results-dropdown" className="absolute left-0 top-full mt-2 w-full bg-surface-container-lowest border border-outline-variant rounded-xl p-2 z-50 animate-in fade-in duration-150">
                <button
                  type="button"
                  onClick={() => {
                    setCustomName(inputValue.trim());
                    setShowCustomModal(true);
                  }}
                  className="w-full text-left p-2.5 bg-primary/10 hover:bg-primary hover:text-white rounded-lg transition-colors flex items-center justify-between cursor-pointer"
                >
                  <div className="flex flex-col">
                    <span className="font-bold text-xs">Produk &quot;{inputValue.trim()}&quot; Tidak Ditemukan</span>
                    <span className="text-[10px] opacity-80">Klik untuk tambah sebagai Item Manual</span>
                  </div>
                  <Plus size={16} />
                </button>
              </div>
            ) : null}
          </form>

          {onAddDigitalItem && (
            <div className="flex gap-2 w-full sm:w-auto shrink-0 flex-wrap">
              <button
                id="btn-open-camera-scanner"
                type="button"
                onClick={() => setShowCameraScanner(true)}
                className="flex-1 sm:flex-initial bg-primary text-on-primary hover:bg-primary-hover rounded-xl px-3 py-2 flex md:hidden items-center justify-center gap-1.5 font-bold text-xs shrink-0 cursor-pointer active:scale-95 border border-primary/30"
                title="Buka Kamera HP untuk Scan Barcode"
                aria-label="Scan Barcode Kamera HP"
              >
                <Camera size={15} />
                <span>Scan Kamera</span>
              </button>
              <button
                id="btn-toggle-quick-pick"
                type="button"
                aria-pressed={showQuickPick}
                onClick={toggleQuickPick}
                className={`flex-1 sm:flex-initial rounded-xl px-3 py-2 flex items-center justify-center gap-1.5 font-semibold text-xs border cursor-pointer active:scale-95 transition-colors ${
                  showQuickPick
                    ? 'bg-primary text-on-primary border-primary'
                    : 'bg-surface-container hover:bg-surface-container-high text-on-surface border-outline-variant'
                }`}
                title="Tampilkan / sembunyikan grid produk cepat tanpa barcode"
              >
                <LayoutGrid size={14} className="shrink-0" aria-hidden="true" />
                <span>Katalog</span>
              </button>
              <button
                id="btn-open-custom-item-modal"
                type="button"
                onClick={() => {
                  setCustomName(inputValue.trim());
                  setShowCustomModal(true);
                }}
                className="flex-1 sm:flex-initial bg-primary-container hover:bg-primary hover:text-on-primary text-on-primary-container rounded-xl px-3 py-2 flex items-center justify-center gap-1.5 font-semibold text-xs border border-signal-teal/30 cursor-pointer active:scale-95 transition-colors"
                title="Tambah barang tanpa barcode / item manual [Alt+N]"
                aria-label="Tambah Item Manual"
              >
                <Plus size={14} className="shrink-0" />
                <span>Item Manual</span>
              </button>
              {items.length > 0 && onHoldCart && (
                <button
                  id="btn-hold-cart"
                  type="button"
                  onClick={onHoldCart}
                  className="bg-surface-container hover:bg-surface-container-high text-on-surface border border-outline-variant rounded-xl px-2.5 py-2 flex items-center justify-center gap-1 font-semibold text-xs cursor-pointer transition-colors"
                  title="Tahan / parkir transaksi sementara"
                >
                  <PauseCircle size={14} className="text-warning shrink-0" aria-hidden="true" />
                  <span>Tahan</span>
                </button>
              )}
              {heldCarts.length > 0 && (
                <button
                  id="btn-open-held-carts"
                  type="button"
                  onClick={() => setShowHeldModal(true)}
                  className="bg-warning-container hover:bg-warning/25 text-on-warning-container border border-warning/35 rounded-xl px-2.5 py-2 flex items-center justify-center gap-1.5 font-bold text-xs cursor-pointer transition-colors"
                  title="Lihat & pulihkan antrean transaksi yang ditahan"
                >
                  <Clock size={13} className="shrink-0" aria-hidden="true" />
                  <span>Antrean ({heldCarts.length})</span>
                </button>
              )}
              {ppobEnabled && (
                <button
                  id="btn-open-digital-modal"
                  type="button"
                  onClick={() => setShowDigitalModal(true)}
                  className="flex-1 sm:flex-initial bg-secondary-container hover:bg-secondary hover:text-on-secondary text-on-secondary-container rounded-xl px-2.5 py-2 flex items-center justify-center gap-1 font-bold text-xs border border-secondary/25 cursor-pointer active:scale-95 transition-colors"
                  aria-label="Buka Tambah Layanan Digital"
                >
                  <Zap size={14} className="shrink-0" />
                  <span>+ Digital</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Optional 1-Click Quick-Pick Product Grid */}
      {showQuickPick && <QuickPickPanel onSelectProduct={onScan} cartItems={items} />}

      {/* Cart Header (Desktop/Tablet >= 640px) */}
      <header id="cart-table-header" className="hidden sm:grid grid-cols-12 gap-2 p-3 px-5 border-b border-outline-variant/40 bg-surface-container-low text-xs text-on-surface-variant items-center">
        <div className="col-span-1 text-center flex items-center justify-center">
          {items.length > 0 && onBulkRemove && (
            <input
              id="checkbox-select-all-cart"
              type="checkbox"
              checked={selectedCartIds.length === items.length}
              onChange={handleToggleSelectAll}
              className="w-4.5 h-4.5 accent-primary rounded-md cursor-pointer transition-all hover:scale-105"
              aria-label="Pilih Semua Baris Keranjang"
            />
          )}
        </div>
        <div className="col-span-2 min-w-0 font-semibold">Barcode</div>
        <div className="col-span-3 min-w-0 font-semibold">Nama Item</div>
        <div className="col-span-2 text-center min-w-0 font-semibold">Qty</div>
        <div className="col-span-2 text-right min-w-0 font-mono font-semibold">Harga</div>
        <div className="col-span-2 text-right min-w-0 flex justify-between items-center pr-2 font-mono font-semibold">
          <span>Subtotal</span>
          {selectedCartIds.length > 0 && onBulkRemove && (
            <button
              id="btn-bulk-remove-cart"
              type="button"
              onClick={handleBulkRemoveClick}
              className="bg-error-container hover:bg-error text-on-error-container hover:text-on-error p-1.5 rounded-lg transition-colors cursor-pointer active:scale-95 shadow-sm"
              title="Hapus Terpilih"
              aria-label="Hapus Item Terpilih"
            >
              <Trash2 size={13} />
            </button>
          )}
        </div>
      </header>

      {/* Cart Item Scroll List */}
      <div id="cart-item-list" role="region" aria-label="Daftar Barang Kasir" className="flex-1 overflow-y-auto bg-surface-dim/40 divide-y divide-outline-variant/30">
        {items.length === 0 ? (
          <div id="cart-empty-state" className="flex flex-col items-center justify-center h-full text-on-surface-variant gap-4 p-6 select-none animate-in fade-in duration-300">
            <div className="w-14 h-14 rounded-2xl bg-surface-container-low border border-outline-variant flex items-center justify-center text-primary">
              <ScanBarcode size={28} className="stroke-[1.5]" />
            </div>
            <div className="text-center max-w-sm">
              <p className="text-base sm:text-lg font-heading font-bold text-on-surface">Siap Melayani Pelanggan</p>
              <p className="text-xs sm:text-sm text-on-surface-variant mt-1.5 leading-relaxed">
                Scan barcode barang, ketik nama produk (<kbd className="px-1.5 py-0.5 rounded bg-surface-container-high border border-outline-variant font-mono text-[11px] text-on-surface">F7</kbd>), atau tambah item manual (<kbd className="px-1.5 py-0.5 rounded bg-surface-container-high border border-outline-variant font-mono text-[11px] text-on-surface">Alt+N</kbd>).
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {onAddDigitalItem && (
                <button
                  type="button"
                  onClick={() => {
                    setCustomName(inputValue.trim());
                    setShowCustomModal(true);
                  }}
                  className="px-3.5 py-2 rounded-lg bg-surface-container-low hover:bg-surface-container-high border border-outline-variant text-xs font-semibold text-on-surface transition-colors cursor-pointer flex items-center gap-1.5"
                >
                  <Plus size={14} className="text-primary" />
                  <span>Tambah Item Manual</span>
                </button>
              )}
              {onOpenCatalog && (
                <button
                  type="button"
                  onClick={onOpenCatalog}
                  className="px-3.5 py-2 rounded-lg bg-primary-container hover:bg-primary text-on-primary-container hover:text-on-primary border border-signal-teal/30 text-xs font-semibold transition-colors cursor-pointer"
                >
                  Kelola Katalog Produk
                </button>
              )}
            </div>
          </div>
        ) : (
          items.map((item, idx) => {
            const isSelected = selectedCartIds.includes(item.id);
            const hasStockCap = typeof item.maxStock === 'number' && !item.isAgent;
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
                {/* Mobile Touch Card View (<640px) */}
                <article className={`sm:hidden flex flex-col p-3 px-4 gap-2 border-b border-outline-variant/30 transition-colors ${
                  isSelected ? 'bg-primary/15 ring-1 ring-inset ring-primary/40' : 'bg-surface-container-low/40'
                }`}>
                  <div className="flex justify-between items-start">
                    <div className="flex flex-col min-w-0 pr-2">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-bold text-sm text-on-surface leading-snug">{item.name}</span>
                        {item.isAgent && (
                          <span className="px-1.5 py-0.5 rounded text-xs font-bold bg-secondary/15 text-secondary border border-secondary/25 shrink-0">AGEN</span>
                        )}
                        {item.appliedTierName && (
                          <span className="inline-flex items-center gap-1 text-xs text-success font-semibold">
                            <Tag size={11} aria-hidden="true" />
                            <span>{item.appliedTierName}</span>
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 flex-wrap mt-0.5">
                        <span className="font-mono text-xs text-on-surface-variant/70">{item.barcode}</span>
                        {stockHintText && (
                          <span
                            className={`font-mono text-[11px] font-semibold ${
                              isOutOfStock
                                ? 'text-error'
                                : isAtMax
                                ? 'text-warning'
                                : 'text-on-surface-variant'
                            }`}
                          >
                            • {stockHintText}
                          </span>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onRemove(item.id)}
                      className="p-1.5 text-error/80 hover:text-error hover:bg-error-container/20 rounded-lg shrink-0 transition-colors cursor-pointer"
                      title="Hapus item"
                      aria-label={`Hapus ${item.name}`}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                  <div className="flex justify-between items-center mt-1 pt-1 border-t border-outline-variant/20">
                    <span className="font-mono text-xs text-on-surface-variant font-semibold">
                      Rp {item.price.toLocaleString('id-ID')}
                    </span>
                    <div className="flex items-center gap-3">
                      {onChangeQty && !item.isAgent ? (
                        <div className="flex items-center bg-surface-container border border-outline-variant rounded-xl p-0.5">
                          <button
                            type="button"
                            aria-disabled={isAtMin}
                            onClick={() => {
                              if (!isAtMin) onChangeQty(item.id, item.qty - 1);
                            }}
                            className={`min-w-11 min-h-11 rounded-lg flex items-center justify-center text-on-surface transition-colors ${
                              isAtMin
                                ? 'opacity-40 cursor-not-allowed'
                                : 'hover:bg-surface-container-high cursor-pointer'
                            }`}
                            aria-label={`Kurangi kuantitas ${item.name}`}
                          >
                            <Minus size={15} />
                          </button>
                          <span className="min-w-8 text-center font-mono font-bold text-sm text-on-surface">{item.qty}</span>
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
                            className={`min-w-11 min-h-11 rounded-lg flex items-center justify-center text-on-surface transition-colors ${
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
                        <span className="font-mono font-bold text-on-surface bg-surface-container-high px-2 py-0.5 rounded-md text-xs">{item.qty}</span>
                      )}
                      <span className="font-mono font-extrabold text-sm text-primary min-w-[70px] text-right">
                        Rp {item.subtotal.toLocaleString('id-ID')}
                      </span>
                    </div>
                  </div>
                </article>

                {/* Desktop Grid Row View (>=640px) */}
                <article
                  id={`cart-item-${item.id}`}
                  className={`hidden sm:grid grid-cols-12 gap-2 p-3 px-5 items-center transition-colors font-body-md text-body-md ${
                    isSelected
                      ? 'bg-primary/15 ring-1 ring-inset ring-primary/40'
                      : idx % 2 === 0
                      ? 'bg-surface-container-low/40 hover:bg-surface-container-high/40'
                      : 'bg-surface-container/20 hover:bg-surface-container-high/40'
                  }`}
                >
                  <div className="col-span-1 text-center flex items-center justify-center">
                    {onBulkRemove && (
                      <input
                        id={`checkbox-cart-item-${item.id}`}
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => handleToggleSelect(item.id)}
                        className="w-4 h-4 accent-primary rounded cursor-pointer transition-all"
                        aria-label={`Pilih item ${item.name}`}
                      />
                    )}
                  </div>
                  <div className="col-span-2 min-w-0 font-mono text-xs text-on-surface-variant/70 truncate flex items-center gap-1.5">
                    <span className="truncate">{item.barcode}</span>
                    {item.isAgent && (
                      <span className="px-1.5 py-0.5 rounded text-xs font-bold bg-secondary/15 text-secondary border border-secondary/25 shrink-0">AGEN</span>
                    )}
                  </div>
                  <div className="col-span-3 min-w-0 font-medium text-on-surface flex flex-col">
                    <span className="truncate font-semibold">{item.name}</span>
                    <div className="flex items-center gap-2 flex-wrap">
                      {item.appliedTierName && (
                        <span className="inline-flex items-center gap-1 text-xs text-success font-semibold">
                          <Tag size={11} aria-hidden="true" />
                          <span>{item.appliedTierName}</span>
                        </span>
                      )}
                      {stockHintText && (
                        <span
                          id={stockHintId}
                          className={`font-mono text-[11px] ${
                            isOutOfStock
                              ? 'text-error font-bold'
                              : isAtMax
                              ? 'text-warning font-semibold'
                              : 'text-on-surface-variant'
                          }`}
                        >
                          {stockHintText}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="col-span-2 flex items-center justify-center gap-1">
                    {onChangeQty && !item.isAgent ? (
                      <div className="fahinex-input-group flex items-center bg-surface-container-low border border-outline-variant/60 rounded-lg p-0.5">
                        <button
                          id={`btn-decrease-qty-${item.id}`}
                          type="button"
                          aria-disabled={isAtMin}
                          onClick={() => {
                            if (!isAtMin) onChangeQty(item.id, item.qty - 1);
                          }}
                          className={`min-w-6 min-h-6 rounded flex items-center justify-center transition-colors ${
                            isAtMin
                              ? 'text-on-surface-variant/40 opacity-45 cursor-not-allowed'
                              : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high cursor-pointer'
                          }`}
                          title={isAtMin ? 'Minimal 1 unit' : 'Kurangi Qty'}
                          aria-label={`Kurangi kuantitas ${item.name}`}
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
                      <span className="font-mono font-bold text-on-surface bg-surface-container-high px-2 py-0.5 rounded-md text-xs">{item.qty}</span>
                    )}
                  </div>
                  <div className="col-span-2 text-right font-mono text-on-surface-variant text-xs font-semibold">
                    Rp {item.price.toLocaleString('id-ID')}
                  </div>
                  <div className="col-span-2 text-right font-mono font-bold text-primary flex items-center justify-between pr-2">
                    <span className="w-full text-right">Rp {item.subtotal.toLocaleString('id-ID')}</span>
                    <button
                      id={`btn-remove-item-${item.id}`}
                      type="button"
                      onClick={() => onRemove(item.id)}
                      className="text-on-surface-variant/40 hover:text-error transition-colors p-1 rounded-lg hover:bg-error-container/30 cursor-pointer ml-2 shrink-0"
                      title="Hapus barang"
                      aria-label={`Hapus item ${item.name}`}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </article>
              </React.Fragment>
            );
          })
        )}
      </div>

      {/* Add Digital Service Modal (Opt-in PPOB) */}
      {ppobEnabled && (
        <ModalDialog
          id="digital-service-modal-dialog"
          open={showDigitalModal}
          onClose={() => {
            setShowDigitalModal(false);
            setDigitalError('');
          }}
          title="Tambah Layanan Digital"
          icon={<Zap size={18} aria-hidden="true" />}
          maxWidth="25rem"
          footer={
            <>
              <button
                type="button"
                onClick={() => {
                  setShowDigitalModal(false);
                  setDigitalError('');
                }}
                className="flex-1 bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-on-surface text-xs rounded-xl py-2.5 transition-all cursor-pointer font-semibold"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => {
                  const amount = parseInt(digitalAmountStr.replace(/\D/g, ''), 10) || 0;
                  if (amount <= 0) {
                    setDigitalError('Nominal harus lebih dari 0.');
                    return;
                  }
                  if (!onAddDigitalItem) return;

                  const totalCharge = amount + selectedService.adminFee;
                  const timestamp = Date.now();

                  const newItem: CartItem = {
                    id: `digital-${timestamp}`,
                    barcode: `DIGITAL-${selectedService.type.toUpperCase()}`,
                    name: `${selectedService.label} (${digitalPhone.trim() || 'No HP'})`,
                    qty: 1,
                    price: totalCharge,
                    subtotal: totalCharge,
                    isAgent: true,
                    modal_price: amount,
                    digitalDetails: {
                      service_type: selectedService.type,
                      customer_phone: digitalPhone.trim() || undefined,
                      amount: amount,
                      admin_fee: selectedService.adminFee,
                      agent_commission: selectedService.commission
                    }
                  };

                  onAddDigitalItem(newItem);
                  setDigitalPhone('');
                  setDigitalAmountStr('');
                  setDigitalError('');
                  setShowDigitalModal(false);
                }}
                className="flex-1 bg-primary hover:bg-primary-hover text-on-primary text-xs rounded-xl py-2.5 transition-all font-bold cursor-pointer"
              >
                Tambahkan
              </button>
            </>
          }
        >
          <div id="digital-service-modal-card" className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="select-digital-service" className="text-xs text-on-surface-variant font-semibold">Pilih Layanan</label>
              <select
                id="select-digital-service"
                value={selectedService.type}
                onChange={e => {
                  const s = SERVICES.find(x => x.type === e.target.value);
                  if (s) setSelectedService(s);
                }}
                className="fahinex-select rounded-xl px-3 py-2.5 text-sm w-full"
              >
                {SERVICES.map(s => (
                  <option key={s.type} value={s.type}>{s.label}</option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="input-digital-phone" className="text-xs text-on-surface-variant font-semibold">No. HP Pelanggan</label>
              <input
                id="input-digital-phone"
                type="tel"
                inputMode="tel"
                value={digitalPhone}
                onChange={e => setDigitalPhone(e.target.value)}
                placeholder="0812xxxxxxxx"
                className="fahinex-select rounded-xl px-3 py-2.5 text-sm w-full"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="input-digital-amount" className="text-xs text-on-surface-variant font-semibold">Nominal Transaksi *</label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant text-sm font-bold">Rp</span>
                <input
                  id="input-digital-amount"
                  type="text"
                  inputMode="numeric"
                  placeholder="0"
                  value={digitalAmountStr ? Number(digitalAmountStr.replace(/[^0-9]/g, '')).toLocaleString('id-ID') : ''}
                  onChange={e => setDigitalAmountStr(e.target.value.replace(/[^0-9]/g, ''))}
                  className="w-full bg-surface-dim border border-outline-variant rounded-xl px-3 py-2.5 pl-10 text-on-surface text-sm focus:border-primary outline-none transition-all font-mono font-bold"
                  required
                />
              </div>
            </div>

            {parseInt(digitalAmountStr, 10) > 0 && (
              <div className="bg-surface-dim rounded-xl border border-outline-variant p-3.5 flex flex-col gap-2">
                <div className="flex justify-between text-xs text-on-surface-variant">
                  <span>Modal Layanan</span>
                  <span className="text-on-surface font-mono font-semibold">Rp {parseInt(digitalAmountStr, 10).toLocaleString('id-ID')}</span>
                </div>
                <div className="flex justify-between text-xs text-on-surface-variant">
                  <span>Biaya Admin</span>
                  <span className="text-on-surface font-mono font-semibold">Rp {selectedService.adminFee.toLocaleString('id-ID')}</span>
                </div>
                <div className="border-t border-outline-variant pt-2 flex justify-between text-sm">
                  <span className="text-on-surface-variant font-medium">Total Ditagih</span>
                  <span className="text-primary font-bold font-mono text-base">
                    Rp {(parseInt(digitalAmountStr, 10) + selectedService.adminFee).toLocaleString('id-ID')}
                  </span>
                </div>
                <div className="flex justify-between text-xs">
                  <span className="text-on-surface-variant">Komisi Agen</span>
                  <span className="text-success font-bold font-mono">+ Rp {selectedService.commission.toLocaleString('id-ID')}</span>
                </div>
              </div>
            )}

            {digitalError && (
              <div role="alert" className="flex items-center gap-2 bg-error-container text-on-error-container rounded-xl p-3 text-xs border border-error/25">
                <AlertCircle size={16} className="shrink-0" />
                <span>{digitalError}</span>
              </div>
            )}
          </div>
        </ModalDialog>
      )}

      {/* Add Custom / Non-Barcode Item Modal */}
      <ModalDialog
        id="custom-item-modal-dialog"
        open={showCustomModal}
        onClose={() => {
          setShowCustomModal(false);
          setCustomError('');
        }}
        title="Item Manual / Tanpa Barcode"
        subtitle="Tambahkan barang cepat langsung ke keranjang"
        icon={<Plus size={18} aria-hidden="true" />}
        maxWidth="25rem"
        footer={
          <>
            <button
              type="button"
              onClick={() => {
                setShowCustomModal(false);
                setCustomError('');
              }}
              className="flex-1 bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-on-surface text-xs rounded-xl py-2.5 transition-all cursor-pointer font-semibold"
            >
              Batal
            </button>
            <button
              type="submit"
              form="custom-item-form"
              className="flex-1 bg-primary hover:bg-primary-hover text-on-primary text-xs rounded-xl py-2.5 transition-all font-bold cursor-pointer"
            >
              Tambah ke Keranjang
            </button>
          </>
        }
      >
        <form
          id="custom-item-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!customName.trim()) {
              setCustomError('Nama barang harus diisi.');
              return;
            }
            const price = parseInt(customPriceStr.replace(/\D/g, ''), 10) || 0;
            if (price <= 0) {
              setCustomError('Harga barang harus lebih dari 0.');
              return;
            }
            const qty = parseInt(customQtyStr, 10) || 1;
            if (qty <= 0) {
              setCustomError('Kuantitas harus minimal 1.');
              return;
            }
            if (!onAddDigitalItem) return;

            const timestamp = Date.now();
            const newItem: CartItem = {
              id: `custom-${timestamp}`,
              barcode: `NOBC-${timestamp}`,
              name: customName.trim(),
              qty: qty,
              price: price,
              subtotal: price * qty,
              isAgent: false,
            };

            onAddDigitalItem(newItem);
            setCustomName('');
            setCustomPriceStr('');
            setCustomQtyStr('1');
            setCustomError('');
            setShowCustomModal(false);
          }}
          className="flex flex-col gap-4"
        >
          <div className="flex flex-col gap-1.5">
            <label htmlFor="custom-item-name" className="text-xs text-on-surface-variant font-semibold">Nama Barang / Produk *</label>
            <input
              id="custom-item-name"
              type="text"
              value={customName}
              onChange={e => { setCustomName(e.target.value); setCustomError(''); }}
              placeholder="Contoh: Es Teh, Gorengan, Telur Eceran"
              className="bg-surface-dim border border-outline-variant rounded-xl px-3 py-2.5 text-on-surface text-sm focus:border-primary outline-none transition-all w-full font-semibold"
              autoFocus
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="custom-item-price" className="text-xs text-on-surface-variant font-semibold">Harga (Rp) *</label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant font-bold text-xs">Rp</span>
                <input
                  id="custom-item-price"
                  type="text"
                  inputMode="numeric"
                  placeholder="0"
                  value={customPriceStr ? Number(customPriceStr.replace(/[^0-9]/g, '')).toLocaleString('id-ID') : ''}
                  onChange={e => { setCustomPriceStr(e.target.value.replace(/[^0-9]/g, '')); setCustomError(''); }}
                  className="w-full bg-surface-dim border border-outline-variant rounded-xl py-2.5 pl-9 pr-2.5 text-on-surface font-mono font-bold text-sm focus:border-primary outline-none transition-all"
                  required
                />
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="custom-item-qty" className="text-xs text-on-surface-variant font-semibold">Kuantitas *</label>
              <input
                id="custom-item-qty"
                type="number"
                inputMode="numeric"
                min="1"
                value={customQtyStr}
                onChange={e => { setCustomQtyStr(e.target.value); setCustomError(''); }}
                className="w-full bg-surface-dim border border-outline-variant rounded-xl py-2.5 px-3 text-on-surface font-mono font-bold text-sm focus:border-primary outline-none transition-all"
                required
              />
            </div>
          </div>

          {customError && (
            <div role="alert" className="flex items-center gap-2 bg-error-container text-on-error-container rounded-xl p-2.5 text-xs border border-error/25">
              <AlertCircle size={14} className="shrink-0" />
              <span>{customError}</span>
            </div>
          )}
        </form>
      </ModalDialog>

      {/* Held / Parked Carts Modal */}
      <ModalDialog
        id="held-carts-dialog"
        open={showHeldModal}
        onClose={() => setShowHeldModal(false)}
        title={`Antrean Ditahan (${heldCarts.length})`}
        subtitle="Pulihkan keranjang pembeli yang sebelumnya diparkir"
        icon={<Clock size={18} aria-hidden="true" />}
        maxWidth="30rem"
        footer={
          <button
            type="button"
            onClick={() => setShowHeldModal(false)}
            className="px-5 py-2 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-on-surface text-xs font-semibold cursor-pointer"
          >
            Tutup
          </button>
        }
      >
        {heldCarts.length === 0 ? (
          <p className="text-sm text-on-surface-variant text-center py-6">
            Tidak ada transaksi yang ditahan.
          </p>
        ) : (
          <div className="flex flex-col gap-2.5">
            {heldCarts.map(entry => (
              <div
                key={entry.id}
                className="p-3 rounded-xl bg-surface-dim border border-outline-variant flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="text-xs font-bold text-on-surface truncate">{entry.label}</div>
                  <div className="text-[11px] text-on-surface-variant mt-0.5 truncate">
                    {entry.items.reduce((sum, i) => sum + i.qty, 0)} item •{' '}
                    <span className="font-mono font-bold text-primary">
                      Rp {entry.total.toLocaleString('id-ID')}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {onRestoreHeldCart && (
                    <button
                      type="button"
                      onClick={() => {
                        onRestoreHeldCart(entry.id);
                        setShowHeldModal(false);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <PlayCircle size={13} aria-hidden="true" />
                      <span>Pulihkan</span>
                    </button>
                  )}
                  {onDeleteHeldCart && (
                    <button
                      type="button"
                      onClick={() => onDeleteHeldCart(entry.id)}
                      aria-label={`Hapus ${entry.label}`}
                      className="p-1.5 rounded-lg text-on-surface-variant hover:text-error hover:bg-error-container/40 transition-colors cursor-pointer"
                    >
                      <Trash2 size={14} aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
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
