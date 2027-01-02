"use client";

import React, { useState, useCallback } from 'react';
import {
  Percent,
  Plus,
  Edit2,
  Trash2,
  Save,
  AlertCircle,
  Loader2,
  Globe,
  Package,
  Banknote,
  Tag,
  CalendarClock,
} from 'lucide-react';
import type { Product } from '../AdminWorkspace';
import { useDeferredEffect } from '@/lib/useDeferredEffect';
import { extractHttpResponseError } from '@/lib/api/client';
import { sanitizeNumericFieldInput } from '@/lib/pos/product-input-validation';
import {
  formatCurrencyInput,
  parseCurrencyDigits,
  stripNonDigits,
} from '@/lib/format-currency-input';
import ModalDialog from '@/components/ui/ModalDialog';
import { jakartaDate } from '@/lib/date';
import { refreshProductCache } from '@/lib/cache/product-cache';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import ProductSearchCombobox from '@/components/ui/ProductSearchCombobox';

const MAX_PERCENTAGE_DISCOUNT = 100;
const VALIDITY_PRESET_DAYS = [3, 7, 14, 30] as const;

interface Discount {
  id: string;
  name: string;
  discount_type: 'global' | 'product' | 'category';
  value_type: 'fixed' | 'percentage';
  discount_value: number;
  product_id: string | null;
  product_name?: string | null;
  product_barcode?: string | null;
  target_category?: string | null;
  min_purchase_amount: number;
  is_active: boolean;
  starts_at?: string | null;
  expires_at?: string | null;
  created_at: string;
}

function toDateInputValue(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return jakartaDate(d);
}

function formatValidityShort(startsAt?: string | null, expiresAt?: string | null): string {
  if (!startsAt && !expiresAt) return 'Tanpa batas';
  const fmt = (iso: string) =>
    new Date(iso).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: '2-digit' });
  if (startsAt && expiresAt) return `${fmt(startsAt)} – ${fmt(expiresAt)}`;
  if (expiresAt) return `s/d ${fmt(expiresAt)}`;
  return `Mulai ${fmt(startsAt!)}`;
}

function isDiscountExpired(expiresAt?: string | null): boolean {
  if (!expiresAt) return false;
  const t = new Date(expiresAt).getTime();
  return Number.isFinite(t) && t < Date.now();
}

function endOfDayIso(dateStr: string): string | null {
  if (!dateStr) return null;
  return new Date(`${dateStr}T23:59:59+07:00`).toISOString();
}

function startOfDayIso(dateStr: string): string | null {
  if (!dateStr) return null;
  return new Date(`${dateStr}T00:00:00+07:00`).toISOString();
}

interface DiscountsTabProps {
  onToast: (msg: string, type: 'success' | 'error' | 'info') => void;
}

/**
 * Discount & promotion management tab supporting global and per-product
 * fixed or percentage discounts.
 *
 * @param props.onToast Toast notification handler
 * @example <DiscountsTab onToast={showToast} />
 */
export default function DiscountsTab({ onToast }: DiscountsTabProps) {
  const [discounts, setDiscounts] = useState<Discount[]>([]);
  const [catalogProducts, setCatalogProducts] = useState<Product[]>([]);
  const [loadingDiscounts, setLoadingDiscounts] = useState(false);
  const [showDiscountForm, setShowDiscountForm] = useState(false);
  const [editingDiscount, setEditingDiscount] = useState<Discount | null>(null);
  const [discountName, setDiscountName] = useState('');
  const [discountType, setDiscountType] = useState<'global' | 'product' | 'category'>('global');
  const [discountValueType, setDiscountValueType] = useState<'fixed' | 'percentage'>('fixed');
  const [discountValue, setDiscountValue] = useState('');
  const [selectedDiscountProduct, setSelectedDiscountProduct] = useState<Product | null>(null);
  const [discountCategory, setDiscountCategory] = useState('');
  const [discountStartsDate, setDiscountStartsDate] = useState('');
  const [discountExpiresDate, setDiscountExpiresDate] = useState('');
  const [discountMinPurchase, setDiscountMinPurchase] = useState('0');
  const [discountIsActive, setDiscountIsActive] = useState(true);
  const [discountFormError, setDiscountFormError] = useState('');
  const [savingDiscount, setSavingDiscount] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [toggleTarget, setToggleTarget] = useState<Discount | null>(null);
  const [toggling, setToggling] = useState(false);

  const availableCategories = React.useMemo(() => {
    const set = new Set<string>();
    for (const p of catalogProducts) {
      if (p.category && p.category.trim()) set.add(p.category.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'id'));
  }, [catalogProducts]);

  const fetchCatalogProducts = useCallback(async () => {
    try {
      const res = await fetch('/api/products?limit=1000');
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        setCatalogProducts(Array.isArray(data.items) ? data.items : []);
      }
    } catch {
      // Non-fatal fallback for combobox & category list
    }
  }, []);

  const fetchDiscounts = useCallback(async () => {
    setLoadingDiscounts(true);
    try {
      const res = await fetch('/api/discounts');
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        setDiscounts(data.items || []);
      } else {
        const err = await res.json().catch(() => ({}));
        onToast(extractHttpResponseError(res, err, 'Gagal memuat data diskon.').message, 'error');
      }
    } catch {
      onToast('Koneksi ke server terputus. Periksa jaringan Anda.', 'error');
    } finally {
      setLoadingDiscounts(false);
    }
  }, [onToast]);

  useDeferredEffect(() => {
    fetchDiscounts();
    void fetchCatalogProducts();
  }, [fetchDiscounts, fetchCatalogProducts]);

  const applyValidityPreset = (days: number | null) => {
    if (days === null) {
      setDiscountStartsDate('');
      setDiscountExpiresDate('');
      return;
    }
    const start = new Date();
    const end = new Date(start.getTime() + days * 86_400_000);
    setDiscountStartsDate(jakartaDate(start));
    setDiscountExpiresDate(jakartaDate(end));
  };

  const handleOpenAddDiscountForm = () => {
    setEditingDiscount(null);
    setDiscountName('');
    setDiscountType('global');
    setDiscountValueType('fixed');
    setDiscountValue('');
    setSelectedDiscountProduct(null);
    setDiscountCategory('');
    setDiscountStartsDate('');
    setDiscountExpiresDate('');
    setDiscountMinPurchase('0');
    setDiscountIsActive(true);
    setDiscountFormError('');
    setShowDiscountForm(true);
  };

  const handleOpenEditDiscountForm = (d: Discount) => {
    setEditingDiscount(d);
    setDiscountName(d.name);
    setDiscountType(d.discount_type);
    setDiscountValueType(d.value_type);
    setDiscountValue(
      d.value_type === 'fixed'
        ? String(Math.round(Number(d.discount_value) || 0))
        : String(d.discount_value)
    );
    if (d.discount_type === 'product' && d.product_id) {
      const found = catalogProducts.find(p => p.id === d.product_id);
      setSelectedDiscountProduct(
        found ?? {
          id: d.product_id,
          name: d.product_name || 'Produk dipilih',
          barcode: d.product_barcode || '',
          category: '',
          unit: 'pcs',
          cost_price: '0',
          sell_price: '0',
          stock_qty: '0',
          reorder_threshold: '0',
        }
      );
    } else {
      setSelectedDiscountProduct(null);
    }
    setDiscountCategory(d.target_category || '');
    setDiscountStartsDate(toDateInputValue(d.starts_at));
    setDiscountExpiresDate(toDateInputValue(d.expires_at));
    setDiscountMinPurchase(String(Math.round(Number(d.min_purchase_amount) || 0)));
    setDiscountIsActive(d.is_active);
    setDiscountFormError('');
    setShowDiscountForm(true);
  };

  const handleCloseDiscountForm = () => {
    if (savingDiscount) return;
    setShowDiscountForm(false);
    setEditingDiscount(null);
  };

  const handleValueTypeChange = (nextType: 'fixed' | 'percentage') => {
    setDiscountValueType(nextType);
    if (nextType === 'fixed') {
      setDiscountValue(prev => stripNonDigits(prev));
    }
  };

  const handleSubmitDiscountForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!discountName.trim()) {
      setDiscountFormError('Nama diskon wajib diisi.');
      return;
    }
    const parsedDiscountValue =
      discountValueType === 'fixed'
        ? parseCurrencyDigits(discountValue)
        : Number(discountValue);
    if (!discountValue || Number.isNaN(parsedDiscountValue) || parsedDiscountValue <= 0) {
      setDiscountFormError('Nilai diskon harus lebih besar dari 0.');
      return;
    }
    if (discountValueType === 'percentage' && parsedDiscountValue > MAX_PERCENTAGE_DISCOUNT) {
      setDiscountFormError('Diskon persentase tidak boleh melebihi 100%.');
      return;
    }
    if (discountType === 'product' && !selectedDiscountProduct?.id) {
      setDiscountFormError('Pilih produk untuk diskon per-produk.');
      return;
    }
    if (discountType === 'category' && !discountCategory.trim()) {
      setDiscountFormError('Pilih kategori produk untuk diskon per-kategori.');
      return;
    }
    const startsAtIso = startOfDayIso(discountStartsDate);
    const expiresAtIso = endOfDayIso(discountExpiresDate);
    if (startsAtIso && expiresAtIso && new Date(expiresAtIso).getTime() <= new Date(startsAtIso).getTime()) {
      setDiscountFormError('Tanggal berakhir harus lebih lambat dari tanggal mulai.');
      return;
    }

    setSavingDiscount(true);
    setDiscountFormError('');

    const payload = {
      name: discountName.trim(),
      discount_type: discountType,
      value_type: discountValueType,
      discount_value: parsedDiscountValue,
      product_id: discountType === 'product' ? selectedDiscountProduct!.id : null,
      target_category: discountType === 'category' ? discountCategory.trim() : null,
      min_purchase_amount: discountType === 'global' ? parseCurrencyDigits(discountMinPurchase) : 0,
      is_active: discountIsActive,
      starts_at: startsAtIso,
      expires_at: expiresAtIso,
    };

    try {
      const url = editingDiscount ? `/api/discounts/${editingDiscount.id}` : '/api/discounts';
      const method = editingDiscount ? 'PUT' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (res.ok) {
        onToast(`Diskon "${discountName}" berhasil ${editingDiscount ? 'diperbarui' : 'ditambahkan'}.`, 'success');
        setShowDiscountForm(false);
        fetchDiscounts();
        void refreshProductCache(true);
      } else {
        const err = await res.json().catch(() => ({}));
        setDiscountFormError(
          extractHttpResponseError(res, err, 'Gagal menyimpan diskon.').message
        );
      }
    } catch {
      setDiscountFormError('Koneksi ke server terputus. Periksa jaringan Anda.');
    } finally {
      setSavingDiscount(false);
    }
  };

  const handleConfirmDeleteDiscount = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/discounts/${deleteTarget.id}`, { method: 'DELETE' });
      if (res.ok) {
        onToast(`Diskon "${deleteTarget.name}" berhasil dihapus.`, 'success');
        fetchDiscounts();
        void refreshProductCache(true);
      } else {
        const err = await res.json().catch(() => ({}));
        onToast(extractHttpResponseError(res, err, 'Gagal menghapus diskon.').message, 'error');
      }
    } catch {
      onToast('Koneksi ke server terputus. Periksa jaringan Anda.', 'error');
    } finally {
      setDeleting(false);
      setDeleteTarget(null);
    }
  };

  const handleConfirmToggleDiscount = async () => {
    if (!toggleTarget) return;
    setToggling(true);
    try {
      const nextActive = !toggleTarget.is_active;
      const res = await fetch(`/api/discounts/${toggleTarget.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_active: nextActive }),
      });
      if (res.ok) {
        onToast(
          `Diskon "${toggleTarget.name}" berhasil ${nextActive ? 'diaktifkan' : 'dinonaktifkan'}.`,
          'success'
        );
        fetchDiscounts();
        void refreshProductCache(true);
      } else {
        const err = await res.json().catch(() => ({}));
        onToast(
          extractHttpResponseError(res, err, 'Gagal mengubah status diskon.').message,
          'error'
        );
      }
    } catch {
      onToast('Koneksi ke server terputus. Periksa jaringan Anda.', 'error');
    } finally {
      setToggling(false);
      setToggleTarget(null);
    }
  };

  return (
    <div className="flex-1 min-w-0 flex flex-col overflow-hidden h-full">
      {/* Discount List */}
      <div className="flex-1 min-w-0 flex flex-col bg-surface-container-lowest rounded-xl border border-outline-variant p-4 sm:p-5 overflow-hidden">
        <div className="flex flex-wrap justify-between items-center gap-2 mb-4 shrink-0">
          <div className="flex items-center gap-2">
            <Percent size={18} className="text-on-surface-variant" aria-hidden="true" />
            <h2 className="text-base sm:text-lg font-heading font-semibold text-on-surface">Manajemen Diskon</h2>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={fetchDiscounts}
              disabled={loadingDiscounts}
              className="bg-surface-container-high border border-outline-variant text-on-surface text-xs font-semibold rounded-lg px-3.5 py-2 hover:bg-surface-container-highest transition-colors disabled:opacity-40 cursor-pointer"
            >
              {loadingDiscounts ? 'Memuat...' : 'Muat Ulang'}
            </button>
            <button
              type="button"
              onClick={handleOpenAddDiscountForm}
              className="bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold rounded-lg px-3.5 py-2 flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Plus size={15} aria-hidden="true" />
              Tambah Diskon
            </button>
          </div>
        </div>

        <div tabIndex={0} role="region" aria-label="Tabel daftar diskon" className="flex-1 responsive-table-region border border-outline-variant rounded-lg bg-surface-dim">
          {loadingDiscounts ? (
            <div className="flex items-center justify-center py-16 text-on-surface-variant text-xs">
              <Loader2 size={20} className="animate-spin mr-2" aria-hidden="true" /> Memuat diskon...
            </div>
          ) : discounts.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-on-surface-variant gap-1.5">
              <Percent size={22} aria-hidden="true" />
              <p className="text-sm font-medium text-on-surface-variant">Belum ada diskon yang dibuat.</p>
              <p className="text-xs text-on-surface-variant">Klik &quot;Tambah Diskon&quot; untuk menambahkan promo baru.</p>
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-surface-container border-b border-outline-variant text-xs font-medium text-on-surface-variant sticky top-0 z-10">
                  <th className="p-3 pl-4">Nama diskon</th>
                  <th className="p-3">Tipe</th>
                  <th className="p-3">Nilai</th>
                  <th className="p-3">Target / min. beli</th>
                  <th className="p-3">Masa berlaku</th>
                  <th className="p-3 text-center">Status</th>
                  <th className="p-3 text-center">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant/40">
                {discounts.map(d => (
                  <tr key={d.id} className="hover:bg-surface-container-high/50 transition-colors">
                    <td className="p-3 pl-4">
                      <div className="max-w-[14rem] truncate font-semibold text-on-surface" title={d.name}>{d.name}</div>
                    </td>
                    <td className="p-3">
                      <span className="px-2 py-0.5 rounded-full text-[0.6875rem] font-medium bg-surface-container-high text-on-surface border border-outline-variant whitespace-nowrap">
                        {d.discount_type === 'global'
                          ? 'Global'
                          : d.discount_type === 'category'
                            ? 'Per kategori'
                            : 'Per produk'}
                      </span>
                    </td>
                    <td className="p-3 font-mono font-semibold text-on-surface tabular-nums whitespace-nowrap">
                      {d.value_type === 'percentage'
                        ? `${d.discount_value}%`
                        : `Rp ${d.discount_value.toLocaleString('id-ID')}`}
                    </td>
                    <td className="p-3 text-on-surface-variant text-xs">
                      {d.discount_type === 'product'
                        ? (
                          <div className="flex flex-col gap-0.5 min-w-0">
                            <div className="max-w-[14rem] truncate font-medium text-on-surface" title={d.product_name || undefined}>
                              {d.product_name || '—'}
                            </div>
                            {d.product_barcode && (
                              <div className="font-mono text-[0.6875rem] text-on-surface-variant whitespace-nowrap">
                                {d.product_barcode}
                              </div>
                            )}
                          </div>
                        )
                        : d.discount_type === 'category'
                          ? (
                            <span className="inline-flex items-center gap-1 font-medium text-on-surface">
                              <Tag size={12} className="text-signal-teal shrink-0" aria-hidden="true" />
                              <span className="max-w-[12rem] truncate" title={d.target_category || undefined}>
                                {d.target_category || '—'}
                              </span>
                            </span>
                          )
                          : d.min_purchase_amount > 0
                            ? `Min. Rp ${d.min_purchase_amount.toLocaleString('id-ID')}`
                            : <span>Semua transaksi</span>}
                    </td>
                    <td className="p-3 text-xs whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1 font-mono text-[0.6875rem] ${
                          isDiscountExpired(d.expires_at)
                            ? 'text-error font-semibold'
                            : 'text-on-surface-variant'
                        }`}
                      >
                        <CalendarClock size={12} aria-hidden="true" />
                        <span>{formatValidityShort(d.starts_at, d.expires_at)}</span>
                        {isDiscountExpired(d.expires_at) && (
                          <span className="ml-1 px-1.5 py-0.5 rounded bg-error-container text-on-error-container border border-error/25 text-[0.625rem]">
                            Berakhir
                          </span>
                        )}
                      </span>
                    </td>
                    <td className="p-3 text-center">
                      <button
                        type="button"
                        onClick={() => setToggleTarget(d)}
                        className={`px-2.5 py-0.5 rounded-full text-[0.6875rem] font-medium cursor-pointer transition-colors border ${
                          d.is_active
                            ? 'bg-success-container text-on-success-container border-success/25 hover:opacity-90'
                            : 'bg-surface-container-high text-on-surface-variant border-outline-variant hover:text-on-surface'
                        }`}
                      >
                        {d.is_active ? 'Aktif' : 'Nonaktif'}
                      </button>
                    </td>
                    <td className="p-3">
                      <div className="flex gap-1 justify-center">
                        <button
                          type="button"
                          onClick={() => handleOpenEditDiscountForm(d)}
                          aria-label={`Edit diskon ${d.name}`}
                          title="Edit"
                          className="p-1.5 rounded-md hover:bg-surface-container-high hover:text-on-surface text-on-surface-variant transition-colors cursor-pointer"
                        >
                          <Edit2 size={14} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget({ id: d.id, name: d.name })}
                          aria-label={`Hapus diskon ${d.name}`}
                          title="Hapus"
                          className="p-1.5 rounded-md hover:bg-error-container hover:text-on-error-container text-on-surface-variant transition-colors cursor-pointer"
                        >
                          <Trash2 size={14} aria-hidden="true" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Native Top-Layer Modal Box: Add / Edit Discount */}
      <ModalDialog
        id="discount-form-modal"
        open={showDiscountForm}
        onClose={handleCloseDiscountForm}
        dismissible={!savingDiscount}
        title={editingDiscount ? 'Edit Diskon' : 'Tambah Diskon Baru'}
        subtitle={
          editingDiscount
            ? 'Perbarui aturan potongan harga yang berlaku di kasir'
            : 'Buat aturan promo global atau per produk untuk kasir'
        }
        icon={<Percent size={18} aria-hidden="true" />}
        maxWidth="32rem"
        footer={
          <>
            <button
              type="button"
              onClick={handleCloseDiscountForm}
              disabled={savingDiscount}
              className="px-4 py-2.5 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-on-surface text-xs font-semibold transition-colors cursor-pointer disabled:opacity-40"
            >
              Batal
            </button>
            <button
              type="submit"
              form="discount-modal-form"
              disabled={savingDiscount}
              className="px-5 py-2.5 rounded-lg bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {savingDiscount ? (
                <>
                  <Loader2 size={14} className="animate-spin" aria-hidden="true" /> Menyimpan...
                </>
              ) : (
                <>
                  <Save size={14} aria-hidden="true" /> {editingDiscount ? 'Simpan Perubahan' : 'Simpan Diskon'}
                </>
              )}
            </button>
          </>
        }
      >
        <form id="discount-modal-form" onSubmit={handleSubmitDiscountForm} className="flex flex-col gap-4">
          {discountFormError && (
            <div role="alert" className="flex items-center gap-2 bg-error-container text-on-error-container border border-error/25 rounded-lg p-3 text-xs font-medium">
              <AlertCircle size={15} className="shrink-0" aria-hidden="true" />
              <span>{discountFormError}</span>
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <label htmlFor="discount-modal-name" className="text-xs font-medium text-on-surface-variant">
              Nama diskon *
            </label>
            <input
              id="discount-modal-name"
              type="text"
              autoFocus
              value={discountName}
              onChange={e => setDiscountName(e.target.value)}
              placeholder="Contoh: Diskon Pelanggan Setia"
              disabled={savingDiscount}
              required
              className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2.5 text-on-surface text-sm focus:border-primary outline-none transition-colors placeholder:text-on-surface-variant/50"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-on-surface-variant">Tipe diskon *</span>
            <div className="grid grid-cols-3 gap-2">
              {(['global', 'product', 'category'] as const).map(t => (
                <button
                  key={t}
                  type="button"
                  aria-pressed={discountType === t}
                  disabled={savingDiscount}
                  onClick={() => {
                    setDiscountType(t);
                    if (t !== 'product') setSelectedDiscountProduct(null);
                    if (t !== 'category') setDiscountCategory('');
                  }}
                  className={`border rounded-lg py-2.5 text-xs cursor-pointer transition-colors flex items-center justify-center gap-1.5 ${
                    discountType === t
                      ? 'bg-surface-container-highest border-outline text-on-surface font-semibold'
                      : 'bg-surface-dim border-outline-variant text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface font-medium'
                  }`}
                >
                  {t === 'global' ? (
                    <>
                      <Globe size={14} aria-hidden="true" />
                      <span>Global</span>
                    </>
                  ) : t === 'product' ? (
                    <>
                      <Package size={14} aria-hidden="true" />
                      <span>Produk</span>
                    </>
                  ) : (
                    <>
                      <Tag size={14} aria-hidden="true" />
                      <span>Kategori</span>
                    </>
                  )}
                </button>
              ))}
            </div>
            <p className="text-xs text-on-surface-variant">
              {discountType === 'global'
                ? 'Berlaku untuk seluruh transaksi.'
                : discountType === 'category'
                  ? 'Berlaku otomatis untuk semua produk dalam satu kategori (diskon produk spesifik tetap prioritas).'
                  : 'Hanya berlaku untuk produk tertentu yang dipilih.'}
            </p>
          </div>

          {discountType === 'product' && (
            <ProductSearchCombobox
              id="discount-modal-product-search"
              label="Produk *"
              placeholder="Cari nama atau barcode produk..."
              products={catalogProducts}
              selectedProduct={selectedDiscountProduct}
              disabled={savingDiscount}
              onSelect={p => setSelectedDiscountProduct(p)}
              onClear={() => setSelectedDiscountProduct(null)}
            />
          )}

          {discountType === 'category' && (
            <div className="flex flex-col gap-1.5">
              <label htmlFor="discount-modal-category" className="text-xs font-medium text-on-surface-variant">
                Kategori Produk *
              </label>
              <select
                id="discount-modal-category"
                value={discountCategory}
                onChange={e => setDiscountCategory(e.target.value)}
                disabled={savingDiscount}
                className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3 py-2.5 text-on-surface text-sm focus:border-primary outline-none"
              >
                <option value="">-- Pilih kategori --</option>
                {availableCategories.map(cat => (
                  <option key={cat} value={cat}>{cat}</option>
                ))}
              </select>
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-on-surface-variant">Jenis potongan *</span>
            <div className="grid grid-cols-2 gap-2">
              {(['fixed', 'percentage'] as const).map(t => (
                <button
                  key={t}
                  type="button"
                  aria-pressed={discountValueType === t}
                  disabled={savingDiscount}
                  onClick={() => handleValueTypeChange(t)}
                  className={`border rounded-lg py-2.5 text-xs cursor-pointer transition-colors flex items-center justify-center gap-1.5 ${
                    discountValueType === t
                      ? 'bg-surface-container-highest border-outline text-on-surface font-semibold'
                      : 'bg-surface-dim border-outline-variant text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface font-medium'
                  }`}
                >
                  {t === 'fixed' ? (
                    <>
                      <Banknote size={14} aria-hidden="true" />
                      <span>Nominal (Rp)</span>
                    </>
                  ) : (
                    <>
                      <Percent size={14} aria-hidden="true" />
                      <span>Persentase (%)</span>
                    </>
                  )}
                </button>
              ))}
            </div>
          </div>

          <div className={`grid grid-cols-1 ${discountType === 'global' ? 'sm:grid-cols-2' : ''} gap-3.5`}>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="discount-modal-value" className="text-xs font-medium text-on-surface-variant">
                Nilai diskon * {discountValueType === 'percentage' ? '(%)' : '(Rp)'}
              </label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant text-xs font-semibold select-none">
                  {discountValueType === 'percentage' ? '%' : 'Rp'}
                </span>
                {discountValueType === 'fixed' ? (
                  <input
                    id="discount-modal-value"
                    type="text"
                    inputMode="numeric"
                    value={formatCurrencyInput(discountValue)}
                    onChange={e => {
                      const res = sanitizeNumericFieldInput(e.target.value, {
                        kind: 'currency',
                        previousValue: discountValue,
                      });
                      setDiscountValue(res.digits);
                      setDiscountFormError(res.warning ?? '');
                    }}
                    placeholder="Contoh: 5.000"
                    disabled={savingDiscount}
                    required
                    className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3 py-2.5 pl-10 text-on-surface text-sm font-mono tabular-nums focus:border-primary outline-none transition-colors placeholder:text-on-surface-variant/50"
                  />
                ) : (
                  <input
                    id="discount-modal-value"
                    type="text"
                    inputMode="decimal"
                    value={discountValue}
                    onChange={e => {
                      const res = sanitizeNumericFieldInput(e.target.value, {
                        kind: 'quantity',
                        allowDecimal: true,
                        previousValue: discountValue,
                      });
                      setDiscountValue(res.digits);
                      setDiscountFormError(res.warning ?? '');
                    }}
                    placeholder="Contoh: 10"
                    disabled={savingDiscount}
                    required
                    className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3 py-2.5 pl-10 text-on-surface text-sm font-mono tabular-nums focus:border-primary outline-none transition-colors placeholder:text-on-surface-variant/50"
                  />
                )}
              </div>
            </div>

            {discountType === 'global' && (
              <div className="flex flex-col gap-1.5">
                <label htmlFor="discount-modal-min-purchase" className="text-xs font-medium text-on-surface-variant">
                  Min. pembelian (Rp)
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant text-xs font-semibold select-none">
                    Rp
                  </span>
                  <input
                    id="discount-modal-min-purchase"
                    type="text"
                    inputMode="numeric"
                    value={formatCurrencyInput(discountMinPurchase)}
                    onChange={e => {
                      const res = sanitizeNumericFieldInput(e.target.value, {
                        kind: 'currency',
                        previousValue: discountMinPurchase,
                      });
                      setDiscountMinPurchase(res.digits);
                      setDiscountFormError(res.warning ?? '');
                    }}
                    placeholder="0"
                    disabled={savingDiscount}
                    className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3 py-2.5 pl-10 text-on-surface text-sm font-mono tabular-nums focus:border-primary outline-none transition-colors placeholder:text-on-surface-variant/50"
                  />
                </div>
                <p className="text-[0.6875rem] text-on-surface-variant">Isi 0 agar berlaku tanpa minimal pembelian.</p>
              </div>
            )}
          </div>

          {/* Validity Period */}
          <div className="flex flex-col gap-2 rounded-lg border border-outline-variant bg-surface-container-low p-3">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="text-xs font-medium text-on-surface flex items-center gap-1.5">
                <CalendarClock size={14} className="text-signal-teal" aria-hidden="true" />
                <span>Masa Berlaku (opsional)</span>
              </span>
              <div className="flex flex-wrap items-center gap-1">
                {VALIDITY_PRESET_DAYS.map(days => (
                  <button
                    key={days}
                    type="button"
                    disabled={savingDiscount}
                    onClick={() => applyValidityPreset(days)}
                    className="px-2 py-0.5 rounded border border-outline-variant bg-surface-container-lowest hover:bg-surface-container-high text-[0.6875rem] font-semibold text-on-surface cursor-pointer"
                  >
                    {days} Hari
                  </button>
                ))}
                <button
                  type="button"
                  disabled={savingDiscount}
                  onClick={() => applyValidityPreset(null)}
                  className="px-2 py-0.5 rounded border border-outline-variant bg-surface-container-lowest hover:bg-surface-container-high text-[0.6875rem] text-on-surface-variant cursor-pointer"
                >
                  Tanpa Batas
                </button>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="flex flex-col gap-1">
                <label htmlFor="discount-modal-starts-at" className="text-[0.6875rem] text-on-surface-variant">
                  Mulai Berlaku
                </label>
                <input
                  id="discount-modal-starts-at"
                  type="date"
                  value={discountStartsDate}
                  onChange={e => setDiscountStartsDate(e.target.value)}
                  disabled={savingDiscount}
                  className="bg-surface-dim border border-outline-variant rounded-lg px-2.5 py-2 text-xs text-on-surface focus:border-primary outline-none"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="discount-modal-expires-at" className="text-[0.6875rem] text-on-surface-variant">
                  Berakhir Pada
                </label>
                <input
                  id="discount-modal-expires-at"
                  type="date"
                  value={discountExpiresDate}
                  onChange={e => setDiscountExpiresDate(e.target.value)}
                  disabled={savingDiscount}
                  className="bg-surface-dim border border-outline-variant rounded-lg px-2.5 py-2 text-xs text-on-surface focus:border-primary outline-none"
                />
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between bg-surface-dim border border-outline-variant rounded-lg px-3.5 py-2.5">
            <div className="flex flex-col">
              <span className="text-xs text-on-surface font-medium">Aktifkan diskon</span>
              <span className="text-[0.6875rem] text-on-surface-variant">Langsung tersedia untuk dipilih di halaman kasir</span>
            </div>
            <button
              type="button"
              role="switch"
              aria-label="Aktifkan diskon"
              aria-checked={discountIsActive}
              disabled={savingDiscount}
              onClick={() => setDiscountIsActive(v => !v)}
              className={`relative w-11 h-6 rounded-full transition-colors cursor-pointer shrink-0 ${
                discountIsActive ? 'bg-primary' : 'bg-surface-container-highest'
              }`}
            >
              <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${
                discountIsActive ? 'translate-x-5' : 'translate-x-0'
              }`} />
            </button>
          </div>
        </form>
      </ModalDialog>

      <ConfirmDialog
        id="discounts-toggle-confirm-dialog"
        open={Boolean(toggleTarget)}
        title={toggleTarget?.is_active ? 'Nonaktifkan Diskon?' : 'Aktifkan Diskon?'}
        description={
          toggleTarget
            ? toggleTarget.is_active
              ? `Promo "${toggleTarget.name}" tidak akan lagi berlaku di kasir hingga diaktifkan kembali.`
              : `Promo "${toggleTarget.name}" akan langsung aktif dan memengaruhi harga transaksi di kasir.`
            : ''
        }
        confirmLabel={toggleTarget?.is_active ? 'Nonaktifkan' : 'Aktifkan'}
        tone={toggleTarget?.is_active ? 'danger' : 'primary'}
        busy={toggling}
        onConfirm={handleConfirmToggleDiscount}
        onCancel={() => setToggleTarget(null)}
      />

      <ConfirmDialog
        id="discounts-delete-confirm-dialog"
        open={Boolean(deleteTarget)}
        title="Hapus Diskon?"
        description={deleteTarget ? `Diskon "${deleteTarget.name}" akan dihapus permanen dan tidak dapat dibatalkan.` : ''}
        confirmLabel="Hapus Diskon"
        tone="danger"
        busy={deleting}
        onConfirm={handleConfirmDeleteDiscount}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
