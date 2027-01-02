'use client';

import React, { useState, useMemo, useRef, useEffect } from 'react';
import { ChevronDown, Loader2, Search, X } from 'lucide-react';

const LOCAL_SUGGESTION_LIMIT = 12;
const REMOTE_SEARCH_DEBOUNCE_MS = 300;

export interface ProductComboboxOption {
  id: string;
  name: string;
  barcode?: string | null;
  stock_qty?: string | number;
  unit?: string | null;
  category?: string | null;
  sell_price?: string | number;
}

export interface ProductSearchComboboxProps<T extends ProductComboboxOption> {
  id: string;
  label: string;
  placeholder: string;
  products: T[];
  selectedProduct: T | null;
  disabled?: boolean;
  compact?: boolean;
  onSelect: (product: T) => void;
  onClear: () => void;
}

/**
 * Reusable searchable product combobox matching Fahinex Admin dropdowns.
 * Searches local `products` immediately and supplements with `/api/products?search=...`
 * when 2+ characters are entered.
 *
 * @param props.id HTML id for input and aria-controls listbox.
 * @param props.label Visible field label.
 * @param props.products Initial product array shown immediately on focus.
 * @param props.selectedProduct Currently selected product or null.
 * @param props.onSelect Invoked when a product is chosen via click or Enter.
 * @param props.onClear Invoked when the selected product chip is cleared.
 * @example <ProductSearchCombobox id="disc-prod" label="Produk" placeholder="Cari produk..." products={items} selectedProduct={sel} onSelect={setSel} onClear={() => setSel(null)} />
 */
export default function ProductSearchCombobox<T extends ProductComboboxOption>({
  id,
  label,
  placeholder,
  products,
  selectedProduct,
  disabled = false,
  compact = false,
  onSelect,
  onClear,
}: ProductSearchComboboxProps<T>) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState(0);
  const [remoteItems, setRemoteItems] = useState<T[]>([]);
  const [searchingRemote, setSearchingRemote] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const localMatches = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = !q
      ? products
      : products.filter(
          p =>
            p.name.toLowerCase().includes(q) ||
            (p.barcode || '').toLowerCase().includes(q) ||
            (p.category || '').toLowerCase().includes(q)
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
          setRemoteItems(Array.isArray(data.items) ? (data.items as T[]) : []);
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
    const merged: T[] = [];
    const seen = new Set<string>();
    const activeRemote = query.trim().length >= 2 ? remoteItems : [];
    for (const item of [...localMatches, ...activeRemote]) {
      if (!item?.id || seen.has(item.id)) continue;
      seen.add(item.id);
      merged.push(item);
      if (merged.length >= LOCAL_SUGGESTION_LIMIT) break;
    }
    return merged;
  }, [localMatches, remoteItems, query]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const choose = (prod: T) => {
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
        {label.endsWith(' *') ? (
          <>
            {label.slice(0, -2)}
            {'\u00A0'}
            <span className="text-error whitespace-nowrap">*</span>
          </>
        ) : (
          label
        )}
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
              <span className="text-xs text-on-surface-variant font-mono tabular-nums truncate">
                {selectedProduct.barcode || '—'}
                {selectedProduct.stock_qty !== undefined
                  ? ` · Stok: ${Number(selectedProduct.stock_qty)} ${selectedProduct.unit || ''}`
                  : ''}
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
                        {p.barcode || '—'}
                      </span>
                    </div>
                    {p.stock_qty !== undefined && (
                      <span className="font-mono text-[0.6875rem] opacity-80 shrink-0 whitespace-nowrap tabular-nums">
                        Stok: {Number(p.stock_qty)} {p.unit || ''}
                      </span>
                    )}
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
