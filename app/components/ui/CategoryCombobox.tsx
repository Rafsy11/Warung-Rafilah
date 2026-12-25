"use client";

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Plus } from 'lucide-react';
import { PRODUCT_CATEGORY_MAX_LENGTH } from '@/lib/pos/product-input-validation';

export interface CategoryComboboxProps {
  /** Input element id for <label htmlFor> association */
  id: string;
  /** Controlled category value */
  value: string;
  /** Callback when category value changes (typing or selecting) */
  onChange: (nextValue: string) => void;
  /** Suggested categories (presets + existing store categories) */
  options: readonly string[];
  /** Optional placeholder text */
  placeholder?: string;
  /** Maximum character length (defaults to 100 to match backend schema) */
  maxLength?: number;
  /** Disables interaction when true */
  disabled?: boolean;
  /** Optional extra classes for the text input */
  inputClassName?: string;
}

interface ComboboxEntry {
  kind: 'option' | 'create';
  value: string;
  label: string;
}

/**
 * Accessible category combobox supporting preset selection, existing store categories,
 * and free-text custom category creation with IME-safe keyboard navigation.
 *
 * @param props - Controlled value, change handler, and available category options.
 * @returns ARIA-compliant combobox input with dropdown listbox.
 * @example
 * <CategoryCombobox id="product-cat" value={cat} onChange={setCat} options={categories} />
 */
export default function CategoryCombobox({
  id,
  value,
  onChange,
  options,
  placeholder = 'Pilih atau ketik kategori baru...',
  maxLength = PRODUCT_CATEGORY_MAX_LENGTH,
  disabled = false,
  inputClassName,
}: CategoryComboboxProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [hasTypedSinceOpen, setHasTypedSinceOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listboxId = useId();

  const trimmedValue = value.trim();

  const entries = useMemo<ComboboxEntry[]>(() => {
    const query = hasTypedSinceOpen ? trimmedValue.toLowerCase() : '';
    const filtered = query
      ? options.filter(opt => opt.toLowerCase().includes(query))
      : [...options];

    const list: ComboboxEntry[] = filtered.map(opt => ({
      kind: 'option',
      value: opt,
      label: opt,
    }));

    const exactExists =
      trimmedValue.length > 0 &&
      options.some(opt => opt.toLowerCase() === trimmedValue.toLowerCase());

    if (trimmedValue.length > 0 && !exactExists) {
      list.push({
        kind: 'create',
        value: trimmedValue,
        label: `Gunakan kategori baru "${trimmedValue}"`,
      });
    }

    return list;
  }, [hasTypedSinceOpen, options, trimmedValue]);

  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
        setHasTypedSinceOpen(false);
        setActiveIndex(-1);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [isOpen]);

  const selectEntry = (entry: ComboboxEntry) => {
    onChange(entry.value.slice(0, maxLength));
    setIsOpen(false);
    setHasTypedSinceOpen(false);
    setActiveIndex(-1);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        setActiveIndex(entries.length > 0 ? 0 : -1);
      } else if (entries.length > 0) {
        setActiveIndex(prev => (prev + 1) % entries.length);
      }
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        setActiveIndex(entries.length > 0 ? entries.length - 1 : -1);
      } else if (entries.length > 0) {
        setActiveIndex(prev => (prev <= 0 ? entries.length - 1 : prev - 1));
      }
      return;
    }

    if (e.key === 'Enter' && isOpen && activeIndex >= 0 && entries[activeIndex]) {
      e.preventDefault();
      e.stopPropagation();
      selectEntry(entries[activeIndex]);
      return;
    }

    if (e.key === 'Escape' && isOpen) {
      e.preventDefault();
      e.stopPropagation();
      setIsOpen(false);
      setHasTypedSinceOpen(false);
      setActiveIndex(-1);
    }
  };

  const activeDescendantId =
    isOpen && activeIndex >= 0 && entries[activeIndex]
      ? `${listboxId}-opt-${activeIndex}`
      : undefined;

  return (
    <div ref={containerRef} className="relative">
      <input
        ref={inputRef}
        id={id}
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={isOpen}
        aria-controls={listboxId}
        aria-activedescendant={activeDescendantId}
        autoComplete="off"
        maxLength={maxLength}
        disabled={disabled}
        value={value}
        placeholder={placeholder}
        onFocus={() => {
          if (!disabled) {
            setIsOpen(true);
            setHasTypedSinceOpen(false);
          }
        }}
        onChange={e => {
          onChange(e.target.value.slice(0, maxLength));
          setIsOpen(true);
          setHasTypedSinceOpen(true);
          setActiveIndex(0);
        }}
        onKeyDown={handleKeyDown}
        className={
          inputClassName ??
          'w-full bg-surface-container-low border border-outline-variant rounded-xl pl-3.5 pr-9 py-2.5 text-sm text-on-surface placeholder:text-on-surface-variant/60 focus:outline-none focus:border-primary transition-colors disabled:opacity-50'
        }
      />
      <button
        type="button"
        tabIndex={-1}
        disabled={disabled}
        aria-label={isOpen ? 'Tutup daftar kategori' : 'Tampilkan daftar kategori'}
        onMouseDown={e => e.preventDefault()}
        onClick={() => {
          if (disabled) return;
          setIsOpen(prev => {
            const next = !prev;
            if (next) {
              setHasTypedSinceOpen(false);
              setActiveIndex(-1);
              inputRef.current?.focus();
            }
            return next;
          });
        }}
        className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer disabled:opacity-40"
      >
        <ChevronDown
          size={15}
          aria-hidden="true"
          className={`transition-transform duration-150 ${isOpen ? 'rotate-180' : ''}`}
        />
      </button>

      {isOpen && entries.length > 0 && (
        <ul
          id={listboxId}
          role="listbox"
          className="absolute left-0 right-0 top-full mt-1.5 z-50 max-h-56 overflow-y-auto overscroll-contain rounded-xl border border-outline-variant bg-surface-container-lowest shadow-lg py-1"
        >
          {entries.map((entry, idx) => {
            const isSelected =
              entry.kind === 'option' &&
              trimmedValue.length > 0 &&
              entry.value.toLowerCase() === trimmedValue.toLowerCase();
            const isActive = idx === activeIndex;

            return (
              <li
                key={`${entry.kind}-${entry.value}`}
                id={`${listboxId}-opt-${idx}`}
                role="option"
                aria-selected={isSelected}
                onMouseDown={e => {
                  e.preventDefault();
                  selectEntry(entry);
                }}
                onMouseEnter={() => setActiveIndex(idx)}
                className={`px-3 py-2 text-sm flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                  isActive
                    ? 'bg-primary/10 text-on-surface'
                    : 'text-on-surface hover:bg-surface-container-low'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  {entry.kind === 'create' && (
                    <Plus size={14} className="text-primary shrink-0" aria-hidden="true" />
                  )}
                  <span
                    className={`min-w-0 truncate ${entry.kind === 'create' ? 'font-medium text-primary' : ''}`}
                    title={entry.label}
                  >
                    {entry.label}
                  </span>
                </span>
                {isSelected && <Check size={14} className="text-primary shrink-0" aria-hidden="true" />}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
