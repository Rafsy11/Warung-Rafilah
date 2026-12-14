"use client";

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Loader2, PackagePlus } from 'lucide-react';
import ModalDialog from '@/components/ui/ModalDialog';

interface QuickAddProductModalProps {
  barcode: string;
  onSaved: (product: {
    id: string;
    barcode: string;
    name: string;
    price: number;
  }) => void;
  onClose: () => void;
}

const DEFAULT_CATEGORIES = [
  'Makanan', 'Minuman', 'Snack', 'Bumbu Dapur', 'Rokok',
  'Sabun & Deterjen', 'ATK', 'Obat', 'Es Krim', 'Lainnya',
] as const;

/**
 * Quick Add Product Modal — triggered when barcode scanner returns 404.
 * Uses native top-layer ModalDialog for consistent Escape, backdrop, and focus handling.
 */
export default function QuickAddProductModal({ barcode, onSaved, onClose }: QuickAddProductModalProps) {
  const [name, setName]         = useState('');
  const [priceStr, setPriceStr] = useState('');
  const [costStr, setCostStr]   = useState('');
  const [stockStr, setStockStr] = useState('');
  const [category, setCategory] = useState('Lainnya');
  const [saving, setSaving]     = useState(false);
  const [error, setError]       = useState('');
  const nameRef = useRef<HTMLInputElement>(null);
  const priceRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let isMounted = true;
    async function checkKamus() {
      try {
        const res = await fetch(`/api/check-master-product?barcode=${encodeURIComponent(barcode)}`);
        if (res.ok) {
          const data = await res.json();
          if (isMounted && data.status === 'ada_di_kamus' && data.preset) {
            setName(data.preset.nama_barang || '');
            if (data.preset.kategori) setCategory(data.preset.kategori);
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

  const price = parseInt(priceStr.replace(/\D/g, ''), 10) || 0;
  const cost = Number(costStr);
  const stock = Number(stockStr);
  const canSubmit = name.trim().length > 0 && price > 0 && costStr !== '' && Number.isFinite(cost) && cost >= 0 && Number.isInteger(stock) && stock > 0 && !saving;

  const handleSubmit = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;

    setSaving(true);
    setError('');

    try {
      const res = await fetch('/api/products/quick-add', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          barcode,
          name: name.trim(),
          sell_price: price,
          cost_price: cost,
          stock_qty: stock,
          category,
        }),
      });

      if (res.status === 409) {
        setError('Barcode ini sudah terdaftar di database.');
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
            className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2.5 text-on-surface text-sm focus:border-primary focus:ring-1 focus:ring-primary outline-none transition-colors placeholder:text-on-surface-variant/40"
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
              type="number"
              inputMode="numeric"
              min="0"
              step="1"
              required
              disabled={saving}
              value={costStr}
              onChange={e => setCostStr(e.target.value)}
              className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3 py-2.5 text-sm font-mono text-on-surface focus:border-primary outline-none"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="input-quick-add-stock" className="text-xs font-semibold text-on-surface-variant">
              Stok tersedia <span className="text-error">*</span>
            </label>
            <input
              id="input-quick-add-stock"
              type="number"
              inputMode="numeric"
              min="1"
              step="1"
              required
              disabled={saving}
              value={stockStr}
              onChange={e => setStockStr(e.target.value)}
              className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3 py-2.5 text-sm font-mono text-on-surface focus:border-primary outline-none"
            />
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="input-quick-add-price" className="text-xs font-semibold text-on-surface-variant">
            Harga Jual <span className="text-error">*</span>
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
              value={priceStr ? Number(priceStr.replace(/[^0-9]/g, '')).toLocaleString('id-ID') : ''}
              onChange={e => setPriceStr(e.target.value.replace(/[^0-9]/g, ''))}
              placeholder="0"
              className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3 py-2.5 pl-10 text-on-surface font-mono text-sm font-bold focus:border-primary focus:ring-1 focus:ring-primary outline-none transition-colors placeholder:text-on-surface-variant/40"
              disabled={saving}
              required
            />
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="select-quick-add-category" className="text-xs font-semibold text-on-surface-variant">
            Kategori
          </label>
          <select
            id="select-quick-add-category"
            value={category}
            onChange={e => setCategory(e.target.value)}
            className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2.5 text-on-surface text-sm focus:border-primary focus:ring-1 focus:ring-primary outline-none transition-colors"
            disabled={saving}
          >
            {DEFAULT_CATEGORIES.map(c => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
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
