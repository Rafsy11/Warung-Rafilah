"use client";

import React, { useState, useCallback } from 'react';
import {
  Percent,
  Plus,
  Edit2,
  Trash2,
  X,
  Save,
  AlertCircle,
  Loader2,
  Search,
  Globe,
  Package,
  Banknote,
} from 'lucide-react';
import type { Product } from '../AdminWorkspace';
import { useDeferredEffect } from '@/lib/useDeferredEffect';
import {
  formatCurrencyInput,
  parseCurrencyDigits,
  stripNonDigits,
} from '@/lib/format-currency-input';
import ModalDialog from '@/components/ui/ModalDialog';
import ConfirmDialog from '@/components/ui/ConfirmDialog';

const PRODUCT_SEARCH_DEBOUNCE_MS = 300;
const MIN_SEARCH_CHARS = 2;
const MAX_PERCENTAGE_DISCOUNT = 100;

interface Discount {
  id: string;
  name: string;
  discount_type: 'global' | 'product';
  value_type: 'fixed' | 'percentage';
  discount_value: number;
  product_id: string | null;
  product_name?: string | null;
  product_barcode?: string | null;
  min_purchase_amount: number;
  is_active: boolean;
  created_at: string;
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
  const [loadingDiscounts, setLoadingDiscounts] = useState(false);
  const [showDiscountForm, setShowDiscountForm] = useState(false);
  const [editingDiscount, setEditingDiscount] = useState<Discount | null>(null);
  const [discountName, setDiscountName] = useState('');
  const [discountType, setDiscountType] = useState<'global' | 'product'>('global');
  const [discountValueType, setDiscountValueType] = useState<'fixed' | 'percentage'>('fixed');
  const [discountValue, setDiscountValue] = useState('');
  const [discountProductId, setDiscountProductId] = useState<string | null>(null);
  const [discountProductSearch, setDiscountProductSearch] = useState('');
  const [discountProductSuggestions, setDiscountProductSuggestions] = useState<Product[]>([]);
  const [discountMinPurchase, setDiscountMinPurchase] = useState('0');
  const [discountIsActive, setDiscountIsActive] = useState(true);
  const [discountFormError, setDiscountFormError] = useState('');
  const [savingDiscount, setSavingDiscount] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null);
  const [deleting, setDeleting] = useState(false);

  const fetchDiscounts = useCallback(async () => {
    setLoadingDiscounts(true);
    try {
      const res = await fetch('/api/discounts');
      if (res.ok) {
        const data = await res.json();
        setDiscounts(data.items || []);
      } else {
        onToast('Gagal memuat data diskon.', 'error');
      }
    } catch {
      onToast('Koneksi bermasalah saat memuat diskon.', 'error');
    } finally {
      setLoadingDiscounts(false);
    }
  }, [onToast]);

  useDeferredEffect(() => {
    fetchDiscounts();
  }, [fetchDiscounts]);

  useDeferredEffect(() => {
    if (!showDiscountForm || discountType !== 'product') return;
    if (discountProductSearch.trim().length < MIN_SEARCH_CHARS) {
      setDiscountProductSuggestions([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/products?search=${encodeURIComponent(discountProductSearch)}&limit=10`);
        if (res.ok) {
          const data = await res.json();
          setDiscountProductSuggestions(data.items || []);
        }
      } catch {
        // silent network lookup
      }
    }, PRODUCT_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [discountProductSearch, discountType, showDiscountForm]);

  const handleOpenAddDiscountForm = () => {
    setEditingDiscount(null);
    setDiscountName('');
    setDiscountType('global');
    setDiscountValueType('fixed');
    setDiscountValue('');
    setDiscountProductId(null);
    setDiscountProductSearch('');
    setDiscountProductSuggestions([]);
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
    setDiscountProductId(d.product_id);
    setDiscountProductSearch(d.product_name || '');
    setDiscountProductSuggestions([]);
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
    if (discountType === 'product' && !discountProductId) {
      setDiscountFormError('Pilih produk untuk diskon per-produk.');
      return;
    }

    setSavingDiscount(true);
    setDiscountFormError('');

    const payload = {
      name: discountName.trim(),
      discount_type: discountType,
      value_type: discountValueType,
      discount_value: parsedDiscountValue,
      product_id: discountType === 'product' ? discountProductId : null,
      min_purchase_amount: discountType === 'global' ? parseCurrencyDigits(discountMinPurchase) : 0,
      is_active: discountIsActive,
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
      } else {
        const err = await res.json();
        setDiscountFormError(err.error || 'Gagal menyimpan diskon.');
      }
    } catch {
      setDiscountFormError('Koneksi bermasalah. Coba lagi.');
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
      } else {
        onToast('Gagal menghapus diskon.', 'error');
      }
    } catch {
      onToast('Koneksi bermasalah.', 'error');
    } finally {
      setDeleting(false);
      setDeleteTarget(null);
    }
  };

  const handleToggleDiscountStatus = async (d: Discount) => {
    try {
      const res = await fetch(`/api/discounts/${d.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_active: !d.is_active }),
      });
      if (res.ok) {
        onToast('Status diskon diubah.', 'success');
        fetchDiscounts();
      }
    } catch {
      onToast('Gagal mengubah status.', 'error');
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
                  <th className="p-3">Produk / min. beli</th>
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
                      <span className="px-2 py-0.5 rounded-full text-[0.6875rem] font-medium bg-surface-container-high text-on-surface border border-outline-variant">
                        {d.discount_type === 'global' ? 'Global' : 'Per produk'}
                      </span>
                    </td>
                    <td className="p-3 font-mono font-semibold text-on-surface tabular-nums">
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
                        : d.min_purchase_amount > 0
                          ? `Min. Rp ${d.min_purchase_amount.toLocaleString('id-ID')}`
                          : <span>Semua transaksi</span>}
                    </td>
                    <td className="p-3 text-center">
                      <button
                        type="button"
                        onClick={() => handleToggleDiscountStatus(d)}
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
            <div className="grid grid-cols-2 gap-2">
              {(['global', 'product'] as const).map(t => (
                <button
                  key={t}
                  type="button"
                  aria-pressed={discountType === t}
                  disabled={savingDiscount}
                  onClick={() => { setDiscountType(t); setDiscountProductId(null); setDiscountProductSearch(''); }}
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
                  ) : (
                    <>
                      <Package size={14} aria-hidden="true" />
                      <span>Per produk</span>
                    </>
                  )}
                </button>
              ))}
            </div>
            <p className="text-xs text-on-surface-variant">
              {discountType === 'global'
                ? 'Berlaku untuk semua produk dalam transaksi.'
                : 'Hanya berlaku untuk produk tertentu yang dipilih.'}
            </p>
          </div>

          {discountType === 'product' && (
            <div className="flex flex-col gap-1.5">
              <label htmlFor="discount-modal-product-search" className="text-xs font-medium text-on-surface-variant">
                Produk *
              </label>
              {discountProductId ? (
                <div className="flex justify-between items-center gap-2 bg-surface-dim border border-outline-variant rounded-lg px-3 py-2.5">
                  <span className="font-medium text-sm text-on-surface min-w-0 truncate" title={discountProductSearch || undefined}>
                    {discountProductSearch || 'Produk dipilih'}
                  </span>
                  <button
                    type="button"
                    disabled={savingDiscount}
                    onClick={() => { setDiscountProductId(null); setDiscountProductSearch(''); }}
                    aria-label="Hapus pilihan produk"
                    className="text-on-surface-variant hover:text-error transition-colors cursor-pointer shrink-0"
                  >
                    <X size={15} />
                  </button>
                </div>
              ) : (
                <div className="relative">
                  <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant" aria-hidden="true" />
                  <input
                    id="discount-modal-product-search"
                    type="text"
                    value={discountProductSearch}
                    onChange={e => setDiscountProductSearch(e.target.value)}
                    placeholder="Ketik minimal 2 karakter nama / barcode produk..."
                    disabled={savingDiscount}
                    className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3 py-2.5 pl-9 text-on-surface text-sm focus:border-primary outline-none transition-colors placeholder:text-on-surface-variant/50"
                  />
                  {discountProductSuggestions.length > 0 && (
                    <div className="absolute top-full left-0 right-0 z-50 bg-surface-container-lowest border border-outline-variant rounded-lg mt-1 max-h-48 overflow-y-auto">
                      {discountProductSuggestions.map(p => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            setDiscountProductId(p.id);
                            setDiscountProductSearch(p.name);
                            setDiscountProductSuggestions([]);
                          }}
                          className="w-full text-left px-3.5 py-2 cursor-pointer hover:bg-surface-container-high transition-colors text-xs flex items-center justify-between gap-2"
                        >
                          <span className="font-semibold text-on-surface min-w-0 truncate" title={p.name}>{p.name}</span>
                          <span className="font-mono text-on-surface-variant shrink-0">{p.barcode}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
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
                    onChange={e => setDiscountValue(stripNonDigits(e.target.value))}
                    placeholder="Contoh: 5.000"
                    disabled={savingDiscount}
                    required
                    className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3 py-2.5 pl-10 text-on-surface text-sm font-mono tabular-nums focus:border-primary outline-none transition-colors placeholder:text-on-surface-variant/50"
                  />
                ) : (
                  <input
                    id="discount-modal-value"
                    type="number"
                    min="0"
                    max={MAX_PERCENTAGE_DISCOUNT}
                    step="0.5"
                    value={discountValue}
                    onChange={e => setDiscountValue(e.target.value)}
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
                    onChange={e => setDiscountMinPurchase(stripNonDigits(e.target.value))}
                    placeholder="0"
                    disabled={savingDiscount}
                    className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3 py-2.5 pl-10 text-on-surface text-sm font-mono tabular-nums focus:border-primary outline-none transition-colors placeholder:text-on-surface-variant/50"
                  />
                </div>
                <p className="text-[0.6875rem] text-on-surface-variant">Isi 0 agar berlaku tanpa minimal pembelian.</p>
              </div>
            )}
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
