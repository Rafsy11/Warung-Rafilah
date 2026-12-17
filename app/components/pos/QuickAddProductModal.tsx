"use client";

import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { AlertTriangle, Loader2, PackagePlus } from 'lucide-react';
import ModalDialog from '@/components/ui/ModalDialog';
import CategoryCombobox from '@/components/ui/CategoryCombobox';
import { getAllCachedProducts } from '@/lib/cache/product-cache';
import {
  mergeCategoryOptions,
  normalizeCategoryDisplay,
  sanitizeNumericFieldInput,
} from '@/lib/pos/product-input-validation';

interface QuickAddProductModalProps {
  barcode: string;
  onSaved: (product: {
    id: string;
    barcode: string;
    name: string;
    price: number;
    stock: number;
  }) => void;
  onClose: () => void;
}

/**
 * Quick Add Product Modal — triggered when barcode scanner returns 404.
 * Uses native top-layer ModalDialog for consistent Escape, backdrop, and focus handling.
 */
export default function QuickAddProductModal({ barcode, onSaved, onClose }: QuickAddProductModalProps) {
  const [name, setName]         = useState('');
  const [priceStr, setPriceStr] = useState('');
  const [costStr, setCostStr]   = useState('');
  const [stockStr, setStockStr] = useState('');
  const [category, setCategory] = useState('Umum');
  const [fieldWarnings, setFieldWarnings] = useState<{
    cost?: string;
    stock?: string;
    price?: string;
  }>({});
  const [saving, setSaving]     = useState(false);
  const [error, setError]       = useState('');
  const nameRef = useRef<HTMLInputElement>(null);
  const priceRef = useRef<HTMLInputElement>(null);

  const categoryOptions = useMemo(
    () => mergeCategoryOptions(getAllCachedProducts(), [category]),
    [category]
  );

  useEffect(() => {
    let isMounted = true;
    async function checkKamus() {
      try {
        const res = await fetch(`/api/check-master-product?barcode=${encodeURIComponent(barcode)}`);
        if (res.ok) {
          const data = await res.json();
          if (isMounted && data.status === 'ada_di_kamus' && data.preset) {
            setName(data.preset.nama_barang || '');
            if (data.preset.kategori) setCategory(normalizeCategoryDisplay(data.preset.kategori));
            setTimeout(() => priceRef.current?.focus(), 60);
            return;
          }
        }
      } catch (err) {
        console.warn('Check master product error:', err);
      }
      if (isMounted) {
        setTimeout(() => nameRef.current?.focus(), 80);
      }
    }
    void checkKamus();
    return () => { isMounted = false; };
  }, [barcode]);

  const price = parseInt(priceStr, 10) || 0;
  const cost = costStr === '' ? NaN : parseInt(costStr, 10);
  const stock = stockStr === '' ? NaN : parseInt(stockStr, 10);
  const isPriceBelowCost = price > 0 && Number.isFinite(cost) && cost > 0 && price < cost;
  const canSubmit = name.trim().length > 0 && price > 0 && costStr !== '' && Number.isFinite(cost) && cost >= 0 && Number.isInteger(stock) && stock > 0 && !saving;

  const handleNumericChange = (
    field: 'cost' | 'stock' | 'price',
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

  const handleSubmit = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;

    setSaving(true);
    setError('');

    try {
      const normalizedCategory = category.trim() || 'Umum';
      const res = await fetch('/api/products/quick-add', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          barcode: barcode.trim(),
          name: name.trim(),
          sell_price: price,
          cost_price: cost,
          stock_qty: stock,
          category: normalizedCategory,
        }),
      });

      if (res.status === 409) {
        const data = await res.json().catch(() => ({}));
        setError(data.error?.message || 'Barcode ini sudah terdaftar di database.');
        return;
      }
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error?.message || 'Gagal menyimpan produk.');
        return;
      }

      const product = await res.json();
      onSaved({
        id:      product.id,
        barcode: product.barcode,
        name:    product.name,
        price:   Number(product.sell_price),
        stock:   Number(product.stock_qty ?? stock),
      });
    } catch {
      setError('Koneksi bermasalah. Periksa server.');
    } finally {
      setSaving(false);
    }
  }, [canSubmit, barcode, name, price, cost, stock, category, onSaved]);

  return (
    <ModalDialog
      id="quick-add-product-dialog"
      open
      onClose={onClose}
      dismissible={!saving}
      title="Produk Baru Terdeteksi"
      subtitle="Barcode belum terdaftar — tambahkan cepat"
      icon={<PackagePlus size={18} aria-hidden="true" />}
      maxWidth="28rem"
      footer={
        <>
          <button
            id="btn-cancel-quick-add-product"
            type="button"
            onClick={onClose}
            className="flex-1 bg-surface-container-highest hover:bg-surface-container-high border border-outline-variant text-on-surface text-xs font-semibold rounded-lg py-2.5 transition-colors cursor-pointer"
            disabled={saving}
          >
            Batal
          </button>
          <button
            id="btn-submit-quick-add-product"
            type="submit"
            form="quick-add-product-form"
            disabled={!canSubmit}
            className="flex-1 bg-primary hover:bg-primary-hover text-on-primary text-xs font-bold rounded-lg py-2.5 flex items-center justify-center gap-2 transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          >
            {saving ? (
              <><Loader2 size={14} className="animate-spin" /> Menyimpan...</>
            ) : (
              'Simpan & Tambah ke Keranjang'
            )}
          </button>
        </>
      }
    >
      <form id="quick-add-product-form" onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="input-quick-add-barcode" className="text-xs font-semibold text-on-surface-variant">
            Barcode
          </label>
          <input
            id="input-quick-add-barcode"
            type="text"
            value={barcode}
            readOnly
            className="bg-surface-dim border border-outline-variant/60 rounded-lg px-3 py-2.5 text-on-surface/70 font-mono text-sm cursor-not-allowed"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="input-quick-add-name" className="text-xs font-semibold text-on-surface-variant">
            Nama Produk <span className="text-error">*</span>
          </label>
          <input
            id="input-quick-add-name"
            ref={nameRef}
            type="text"
            value={name}
            onChange={e => setName(e.target.value)}
            placeholder="Contoh: Teh Pucuk 350ml"
            className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2.5 text-on-surface text-sm focus:border-primary outline-none transition-colors placeholder:text-on-surface-variant/40"
            disabled={saving}
            required
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="input-quick-add-cost" className="text-xs font-semibold text-on-surface-variant">
              Modal per unit (Rp) <span className="text-error">*</span>
            </label>
            <input
              id="input-quick-add-cost"
              type="text"
              inputMode="numeric"
              required
              disabled={saving}
              placeholder="Contoh: 2500"
              value={costStr ? Number(costStr).toLocaleString('id-ID') : ''}
              onChange={e => handleNumericChange('cost', e.target.value, setCostStr, 'currency')}
              className={`w-full bg-surface-dim border rounded-lg px-3 py-2.5 text-sm font-mono text-on-surface focus:border-primary outline-none transition-colors placeholder:text-on-surface-variant/40 ${
                fieldWarnings.cost ? 'border-warning' : 'border-outline-variant'
              }`}
            />
            {fieldWarnings.cost && (
              <p role="status" className="text-[11px] text-warning flex items-start gap-1 leading-snug">
                <AlertTriangle size={12} className="shrink-0 mt-0.5" aria-hidden="true" />
                <span>{fieldWarnings.cost}</span>
              </p>
            )}
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="input-quick-add-stock" className="text-xs font-semibold text-on-surface-variant">
              Stok tersedia <span className="text-error">*</span>
            </label>
            <input
              id="input-quick-add-stock"
              type="text"
              inputMode="numeric"
              required
              disabled={saving}
              placeholder="Contoh: 12"
              value={stockStr ? Number(stockStr).toLocaleString('id-ID') : ''}
              onChange={e => handleNumericChange('stock', e.target.value, setStockStr, 'quantity')}
              className={`w-full bg-surface-dim border rounded-lg px-3 py-2.5 text-sm font-mono text-on-surface focus:border-primary outline-none transition-colors placeholder:text-on-surface-variant/40 ${
                fieldWarnings.stock ? 'border-warning' : 'border-outline-variant'
              }`}
            />
            {fieldWarnings.stock && (
              <p role="status" className="text-[11px] text-warning flex items-start gap-1 leading-snug">
                <AlertTriangle size={12} className="shrink-0 mt-0.5" aria-hidden="true" />
                <span>{fieldWarnings.stock}</span>
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="input-quick-add-price" className="text-xs font-semibold text-on-surface-variant">
            Harga Jual per unit <span className="text-error">*</span>
          </label>
          <div className="relative">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant text-sm font-semibold">
              Rp
            </span>
            <input
              id="input-quick-add-price"
              ref={priceRef}
              type="text"
              inputMode="numeric"
              value={priceStr ? Number(priceStr).toLocaleString('id-ID') : ''}
              onChange={e => handleNumericChange('price', e.target.value, setPriceStr, 'currency')}
              placeholder="Contoh: 3500"
              className={`w-full bg-surface-dim border rounded-lg px-3 py-2.5 pl-10 text-on-surface font-mono text-sm font-bold focus:border-primary outline-none transition-colors placeholder:text-on-surface-variant/40 ${
                fieldWarnings.price ? 'border-warning' : 'border-outline-variant'
              }`}
              disabled={saving}
              required
            />
          </div>
          {fieldWarnings.price && (
            <p role="status" className="text-[11px] text-warning flex items-start gap-1 leading-snug">
              <AlertTriangle size={12} className="shrink-0 mt-0.5" aria-hidden="true" />
              <span>{fieldWarnings.price}</span>
            </p>
          )}
          {!fieldWarnings.price && isPriceBelowCost && (
            <p role="status" className="text-[11px] text-warning flex items-start gap-1 leading-snug">
              <AlertTriangle size={12} className="shrink-0 mt-0.5" aria-hidden="true" />
              <span>Perhatian: harga jual lebih rendah dari modal per unit.</span>
            </p>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="select-quick-add-category" className="text-xs font-semibold text-on-surface-variant">
            Kategori
          </label>
          <CategoryCombobox
            id="select-quick-add-category"
            value={category}
            onChange={setCategory}
            options={categoryOptions}
            placeholder="Pilih atau ketik kategori baru..."
            disabled={saving}
            inputClassName="w-full bg-surface-dim border border-outline-variant rounded-lg pl-3 pr-9 py-2.5 text-sm text-on-surface placeholder:text-on-surface-variant/50 focus:outline-none focus:border-primary transition-colors disabled:opacity-50"
          />
        </div>

        {error && (
          <div id="quick-add-product-error" role="alert" className="bg-error-container text-on-error-container text-xs rounded-lg px-3 py-2.5 border border-error/25">
            {error}
          </div>
        )}
      </form>
    </ModalDialog>
  );
}
