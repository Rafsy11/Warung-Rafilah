"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  AlertTriangle,
  Boxes,
  CalendarClock,
  Camera,
  Clock,
  ImagePlus,
  Loader2,
  Package,
  PackageCheck,
  PackagePlus,
  PackageX,
  Percent,
  Plus,
  RefreshCw,
  Search,
  Tag,
  Trash2,
  TrendingDown,
  X,
} from 'lucide-react';
import { useDeferredEffect } from '@/lib/useDeferredEffect';
import { classifyStockLevel, getStockAlertBadgeMeta } from '@/lib/pos/stock-alerts';
import { sanitizeNumericFieldInput } from '@/lib/pos/product-input-validation';
import { compressProofImage } from '@/lib/pos/compress-proof-image';
import ExpiryAlertModal, { type ExpiringProductItem } from '@/components/pos/ExpiryAlertModal';
import LowStockAlertModal from '@/components/pos/LowStockAlertModal';
import ModalDialog from '@/components/ui/ModalDialog';
import ProductSearchCombobox from '@/components/ui/ProductSearchCombobox';
import { useToast } from '@/components/ui/ToastProvider';

const CameraScannerModal = dynamic(() => import('@/components/pos/CameraScannerModal'), {
  ssr: false,
});

interface WarehouseProduct {
  id: string;
  barcode: string;
  name: string;
  category: string;
  unit: string;
  sell_price?: number | string;
  stock_qty: number | string;
  reorder_threshold: number | string;
  effective_stock?: number;
  nearest_expiry_date?: string | null;
}

interface ActiveProductDiscount {
  id: string;
  name: string;
  discount_type: 'global' | 'product' | 'category';
  value_type: 'fixed' | 'percentage';
  discount_value: number;
  product_id: string | null;
  product_name?: string | null;
  product_barcode?: string | null;
  target_category?: string | null;
  starts_at?: string | null;
  expires_at?: string | null;
  is_active: boolean;
}

interface DiscountProposal {
  id: string;
  actor_name: string;
  title: string;
  message: string;
  approval_status: 'info' | 'pending' | 'approved' | 'rejected';
  resolution_note?: string | null;
  created_at: string;
  metadata?: {
    name?: string;
    target_scope?: 'product' | 'category';
    product_name?: string | null;
    target_category?: string | null;
    value_type?: 'fixed' | 'percentage';
    discount_value?: number;
    starts_at?: string | null;
    expires_at?: string | null;
  };
}

type StockStatusFilter = 'all' | 'approaching' | 'low' | 'out' | 'expiring';
type WarehouseTab = 'stock' | 'discounts';

const EXPIRING_SOON_DAYS = 7;
const MS_PER_DAY = 86_400_000;
const VALIDITY_PRESET_DAYS = [3, 7, 14, 30] as const;

function startOfDayIso(dateStr: string): string | null {
  if (!dateStr) return null;
  return new Date(`${dateStr}T00:00:00+07:00`).toISOString();
}

function endOfDayIso(dateStr: string): string | null {
  if (!dateStr) return null;
  return new Date(`${dateStr}T23:59:59+07:00`).toISOString();
}

function formatValidityShort(startsAt?: string | null, expiresAt?: string | null): string {
  if (!startsAt && !expiresAt) return 'Tanpa batas';
  const fmt = (iso: string) =>
    new Date(iso).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: '2-digit' });
  if (startsAt && expiresAt) return `${fmt(startsAt)} – ${fmt(expiresAt)}`;
  if (expiresAt) return `s/d ${fmt(expiresAt)}`;
  return `Mulai ${fmt(startsAt!)}`;
}

interface ProofPhotoState {
  dataUrl: string;
  byteSize: number;
}

interface ProofPhotoFieldProps {
  id: string;
  value: ProofPhotoState | null;
  compressing: boolean;
  disabled?: boolean;
  onChange: (file: File | null) => void;
  onClear: () => void;
}

function ProofPhotoField({
  id,
  value,
  compressing,
  disabled = false,
  onChange,
  onClear,
}: ProofPhotoFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-xs font-semibold text-on-surface">
        Foto Bukti Penerimaan (Nota / Fisik Barang) <span className="text-error">*</span>
      </label>
      <input
        ref={inputRef}
        id={id}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        capture="environment"
        disabled={disabled || compressing}
        onChange={e => {
          const file = e.target.files?.[0] ?? null;
          e.target.value = '';
          onChange(file);
        }}
        className="sr-only"
      />
      {value ? (
        <div className="rounded-lg border border-outline-variant bg-surface-dim p-2.5 flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={value.dataUrl}
            alt="Pratinjau foto bukti penerimaan"
            className="w-16 h-16 rounded-md object-cover border border-outline-variant shrink-0"
          />
          <div className="min-w-0 flex-1 text-xs">
            <div className="font-semibold text-on-surface">Foto bukti siap dikirim</div>
            <div className="text-[0.6875rem] text-on-surface-variant font-mono tabular-nums mt-0.5">
              {Math.max(1, Math.round(value.byteSize / 1024))} KB (JPG terkompresi)
            </div>
            <div className="flex flex-wrap items-center gap-2 mt-1.5">
              <button
                type="button"
                disabled={disabled || compressing}
                onClick={() => inputRef.current?.click()}
                className="text-[0.6875rem] font-semibold text-primary dark:text-signal-teal hover:underline cursor-pointer"
              >
                Ganti Foto
              </button>
              <button
                type="button"
                disabled={disabled || compressing}
                onClick={onClear}
                className="inline-flex items-center gap-1 text-[0.6875rem] font-semibold text-error hover:underline cursor-pointer"
              >
                <Trash2 size={11} aria-hidden="true" />
                <span>Hapus</span>
              </button>
            </div>
          </div>
        </div>
      ) : (
        <button
          type="button"
          disabled={disabled || compressing}
          onClick={() => inputRef.current?.click()}
          className="w-full rounded-lg border border-dashed border-outline-variant bg-surface-dim hover:bg-surface-container-high px-3 py-3 text-xs text-on-surface-variant flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
        >
          {compressing ? (
            <>
              <Loader2 size={15} className="animate-spin" aria-hidden="true" />
              <span>Mengompres foto bukti...</span>
            </>
          ) : (
            <>
              <ImagePlus size={16} className="text-signal-teal shrink-0" aria-hidden="true" />
              <span className="font-medium text-on-surface">
                Ambil Foto Kamera / Pilih Gambar (Maks. 450 KB setelah kompres)
              </span>
            </>
          )}
        </button>
      )}
    </div>
  );
}

function getDaysUntilExpiry(expiryDate?: string | null): number | null {
  if (!expiryDate) return null;
  const target = new Date(`${expiryDate.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(target.getTime())) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((target.getTime() - today.getTime()) / MS_PER_DAY);
}

interface WarehouseStockViewProps {
  outletName?: string;
  scannedBarcode?: { code: string; timestamp: number } | null;
}

/**
 * Warehouse operations workspace (`warehouse` role):
 * - Monitor stock levels (including Approaching Minimum alerts) & expiry
 * - Scan barcodes via camera or USB HID scanner
 * - Receive incoming stock (`+ Terima Stok`) and newly arrived SKUs (`+ Barang Baru`) with mandatory receipt photo proof
 * - View active product/category discounts & submit proposals with validity duration to Owner
 * Financial metrics, HPP, destructive stock shrinkage, and global promos remain restricted to Owners.
 */
export default function WarehouseStockView({ outletName, scannedBarcode }: WarehouseStockViewProps) {
  const { showToast } = useToast();
  const [activeTab, setActiveTab] = useState<WarehouseTab>('stock');
  const [products, setProducts] = useState<WarehouseProduct[]>([]);
  const [expiringItems, setExpiringItems] = useState<ExpiringProductItem[]>([]);
  const [discounts, setDiscounts] = useState<ActiveProductDiscount[]>([]);
  const [proposals, setProposals] = useState<DiscountProposal[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('Semua');
  const [statusFilter, setStatusFilter] = useState<StockStatusFilter>('all');
  const [expiryModalOpen, setExpiryModalOpen] = useState(false);
  const [lowStockModalOpen, setLowStockModalOpen] = useState(false);

  // Camera scanner modal target
  const [scannerTarget, setScannerTarget] = useState<'search' | 'new_product' | null>(null);
  const lastHandledScanRef = useRef<number>(0);

  // Restock modal (+ Terima Stok)
  const [restockTarget, setRestockTarget] = useState<WarehouseProduct | null>(null);
  const [restockQty, setRestockQty] = useState('');
  const [restockExpiry, setRestockExpiry] = useState('');
  const [restockNote, setRestockNote] = useState('');
  const [restockProof, setRestockProof] = useState<ProofPhotoState | null>(null);
  const [restockCompressing, setRestockCompressing] = useState(false);
  const [restockError, setRestockError] = useState('');
  const [restockBusy, setRestockBusy] = useState(false);

  // New Product Arrival modal (+ Barang Baru, Opsi 3A)
  const [newProdOpen, setNewProdOpen] = useState(false);
  const [npBarcode, setNpBarcode] = useState('');
  const [npName, setNpName] = useState('');
  const [npCategory, setNpCategory] = useState('Umum');
  const [npUnit, setNpUnit] = useState('pcs');
  const [npStockQty, setNpStockQty] = useState('');
  const [npReorder, setNpReorder] = useState('5');
  const [npExpiry, setNpExpiry] = useState('');
  const [npSellPrice, setNpSellPrice] = useState('');
  const [npCostPrice, setNpCostPrice] = useState('');
  const [npNote, setNpNote] = useState('');
  const [npProof, setNpProof] = useState<ProofPhotoState | null>(null);
  const [npCompressing, setNpCompressing] = useState(false);
  const [npError, setNpError] = useState('');
  const [npBusy, setNpBusy] = useState(false);

  // Discount proposal modal (product / category + validity duration)
  const [proposalOpen, setProposalOpen] = useState(false);
  const [propScope, setPropScope] = useState<'product' | 'category'>('product');
  const [propSelectedProduct, setPropSelectedProduct] = useState<WarehouseProduct | null>(null);
  const [propCategory, setPropCategory] = useState('');
  const [propName, setPropName] = useState('');
  const [propValueType, setPropValueType] = useState<'percentage' | 'fixed'>('percentage');
  const [propValue, setPropValue] = useState('');
  const [propStartsDate, setPropStartsDate] = useState('');
  const [propExpiresDate, setPropExpiresDate] = useState('');
  const [propReason, setPropReason] = useState('');
  const [propError, setPropError] = useState('');
  const [propBusy, setPropBusy] = useState(false);

  const loadInventory = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [prodRes, expRes, discRes, propRes] = await Promise.all([
        fetch('/api/products?limit=1000', { cache: 'no-store' }),
        fetch(`/api/products/expiring-soon?days=${EXPIRING_SOON_DAYS}`, { cache: 'no-store' }),
        fetch('/api/discounts', { cache: 'no-store' }),
        fetch('/api/discounts/proposals', { cache: 'no-store' }),
      ]);
      if (!prodRes.ok) {
        setError('Gagal memuat status stok gudang. Coba muat ulang.');
        return;
      }
      const prodData = await prodRes.json();
      setProducts(Array.isArray(prodData.items) ? prodData.items : []);

      if (expRes.ok) {
        const expData = await expRes.json();
        setExpiringItems(Array.isArray(expData.items) ? expData.items : []);
      }
      if (discRes.ok) {
        const discData = await discRes.json();
        const visibleDiscounts = (Array.isArray(discData.items) ? discData.items : []).filter(
          (d: ActiveProductDiscount) =>
            d.discount_type === 'product' || d.discount_type === 'category'
        );
        setDiscounts(visibleDiscounts);
      }
      if (propRes.ok) {
        const propData = await propRes.json();
        setProposals(Array.isArray(propData.items) ? propData.items : []);
      }
    } catch {
      setError('Koneksi ke server terputus. Periksa jaringan.');
    } finally {
      setLoading(false);
    }
  }, []);

  useDeferredEffect(() => {
    void loadInventory();
  }, [loadInventory]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const p of products) {
      const c = p.category?.trim();
      if (c) set.add(c);
    }
    return ['Semua', ...Array.from(set).sort((a, b) => a.localeCompare(b, 'id-ID'))];
  }, [products]);

  const stats = useMemo(() => {
    let low = 0;
    let approaching = 0;
    let out = 0;
    let expiring = 0;
    for (const p of products) {
      const level = classifyStockLevel(p.stock_qty, p.reorder_threshold);
      if (level === 'out') out++;
      else if (level === 'critical') low++;
      else if (level === 'approaching') approaching++;
      const days = getDaysUntilExpiry(p.nearest_expiry_date);
      if (days !== null && days <= EXPIRING_SOON_DAYS) expiring++;
    }
    return { total: products.length, approaching, low, out, expiring };
  }, [products]);

  const lowStockItems = useMemo(
    () => products.filter(p => classifyStockLevel(p.stock_qty, p.reorder_threshold) !== 'ok'),
    [products]
  );

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products.filter(p => {
      if (categoryFilter !== 'Semua' && (p.category || '').trim() !== categoryFilter) {
        return false;
      }
      const level = classifyStockLevel(p.stock_qty, p.reorder_threshold);
      if (statusFilter === 'out' && level !== 'out') return false;
      if (statusFilter === 'low' && level !== 'critical') return false;
      if (statusFilter === 'approaching' && level !== 'approaching') return false;
      if (statusFilter === 'expiring') {
        const days = getDaysUntilExpiry(p.nearest_expiry_date);
        if (days === null || days > EXPIRING_SOON_DAYS) return false;
      }
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.barcode.toLowerCase().includes(q) ||
        (p.category || '').toLowerCase().includes(q)
      );
    });
  }, [products, searchQuery, categoryFilter, statusFilter]);

  const handleOpenRestock = useCallback((prod: WarehouseProduct) => {
    setRestockTarget(prod);
    setRestockQty('');
    setRestockExpiry(prod.nearest_expiry_date ? prod.nearest_expiry_date.slice(0, 10) : '');
    setRestockNote('');
    setRestockProof(null);
    setRestockError('');
  }, []);

  const handleBarcodeMatch = useCallback(
    (rawCode: string, target: 'search' | 'new_product') => {
      const code = rawCode.trim();
      if (!code) return;
      if (target === 'new_product') {
        setNpBarcode(code);
        setNpError('');
        showToast(`Barcode ${code} terisi.`, 'info');
        return;
      }
      setActiveTab('stock');
      setSearchQuery(code);
      const exact = products.find(p => p.barcode.trim().toLowerCase() === code.toLowerCase());
      if (exact) {
        handleOpenRestock(exact);
        showToast(`Produk ditemukan: ${exact.name}`, 'success');
      } else {
        setNpBarcode(code);
        setNpProof(null);
        setNpError('');
        setNewProdOpen(true);
        showToast(`Barcode ${code} belum terdaftar. Silakan lengkapi barang baru.`, 'info');
      }
    },
    [products, handleOpenRestock, showToast]
  );

  useEffect(() => {
    if (!scannedBarcode?.code || scannedBarcode.timestamp <= lastHandledScanRef.current) return;
    lastHandledScanRef.current = scannedBarcode.timestamp;
    handleBarcodeMatch(scannedBarcode.code, newProdOpen ? 'new_product' : 'search');
  }, [scannedBarcode, newProdOpen, handleBarcodeMatch]);

  const handleProofFileChange = useCallback(
    async (
      file: File | null,
      setProof: React.Dispatch<React.SetStateAction<ProofPhotoState | null>>,
      setCompressing: React.Dispatch<React.SetStateAction<boolean>>,
      setErr: React.Dispatch<React.SetStateAction<string>>
    ) => {
      if (!file) return;
      setErr('');
      setCompressing(true);
      try {
        const compressed = await compressProofImage(file);
        setProof(compressed);
      } catch (err) {
        setErr(err instanceof Error ? err.message : 'Gagal memproses foto bukti.');
      } finally {
        setCompressing(false);
      }
    },
    []
  );

  const applyProposalPreset = (days: number | null) => {
    if (days === null) {
      setPropStartsDate('');
      setPropExpiresDate('');
      return;
    }
    const start = new Date();
    const end = new Date(start.getTime() + days * MS_PER_DAY);
    setPropStartsDate(start.toISOString().slice(0, 10));
    setPropExpiresDate(end.toISOString().slice(0, 10));
  };

  const handleSubmitRestock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restockTarget) return;
    const qtyNum = Number(restockQty);
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      setRestockError('Jumlah barang masuk harus lebih dari 0.');
      return;
    }
    if (!restockProof?.dataUrl) {
      setRestockError('Lampirkan foto bukti penerimaan barang (nota atau fisik) terlebih dahulu.');
      return;
    }
    setRestockBusy(true);
    setRestockError('');
    try {
      const res = await fetch('/api/products/adjust-stock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId: restockTarget.id,
          movementType: 'restock',
          qtyChange: qtyNum,
          note: restockNote.trim(),
          nearestExpiryDate: restockExpiry.trim() || undefined,
          proofImageData: restockProof.dataUrl,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setRestockError(data?.error?.message || 'Gagal mencatat stok masuk.');
        return;
      }
      showToast(
        `Stok "${restockTarget.name}" bertambah +${qtyNum} ${restockTarget.unit}. Foto bukti & notifikasi dikirim ke Owner.`,
        'success'
      );
      setRestockTarget(null);
      setRestockProof(null);
      await loadInventory();
    } catch {
      setRestockError('Koneksi ke server bermasalah.');
    } finally {
      setRestockBusy(false);
    }
  };

  const handleSubmitNewProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    const stockNum = Number(npStockQty);
    if (!npBarcode.trim() || !npName.trim()) {
      setNpError('Barcode dan nama barang wajib diisi.');
      return;
    }
    if (!Number.isFinite(stockNum) || stockNum <= 0) {
      setNpError('Jumlah barang masuk harus lebih dari 0.');
      return;
    }
    if (!npProof?.dataUrl) {
      setNpError('Lampirkan foto bukti penerimaan barang (nota atau fisik) terlebih dahulu.');
      return;
    }
    setNpBusy(true);
    setNpError('');
    try {
      const res = await fetch('/api/products/warehouse-receive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          barcode: npBarcode.trim(),
          name: npName.trim(),
          category: npCategory.trim() || 'Umum',
          unit: npUnit.trim() || 'pcs',
          stock_qty: Math.floor(stockNum),
          reorder_threshold: Number(npReorder) >= 0 ? Math.floor(Number(npReorder)) : 5,
          nearest_expiry_date: npExpiry.trim() || null,
          sell_price: npSellPrice ? Number(npSellPrice) : 0,
          cost_price: npCostPrice ? Number(npCostPrice) : 0,
          note: npNote.trim(),
          proofImageData: npProof.dataUrl,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNpError(data?.error?.message || 'Gagal menyimpan barang baru.');
        return;
      }
      showToast(
        data.needs_pricing
          ? `"${npName.trim()}" masuk gudang dengan foto bukti. Menunggu Pemilik melengkapi harga jual.`
          : `"${npName.trim()}" berhasil ditambahkan ke katalog & stok.`,
        'success'
      );
      setNewProdOpen(false);
      setNpBarcode('');
      setNpName('');
      setNpCategory('Umum');
      setNpUnit('pcs');
      setNpStockQty('');
      setNpReorder('5');
      setNpExpiry('');
      setNpSellPrice('');
      setNpCostPrice('');
      setNpNote('');
      setNpProof(null);
      await loadInventory();
    } catch {
      setNpError('Koneksi ke server bermasalah.');
    } finally {
      setNpBusy(false);
    }
  };

  const handleSubmitProposal = async (e: React.FormEvent) => {
    e.preventDefault();
    const valNum = Number(propValue);
    if (propScope === 'product' && !propSelectedProduct?.id) {
      setPropError('Pilih produk yang akan diberi promo.');
      return;
    }
    if (propScope === 'category' && !propCategory.trim()) {
      setPropError('Pilih kategori produk yang akan diberi promo.');
      return;
    }
    if (propName.trim().length < 2) {
      setPropError('Nama promo minimal 2 karakter.');
      return;
    }
    if (!Number.isFinite(valNum) || valNum <= 0) {
      setPropError('Nilai diskon harus lebih dari 0.');
      return;
    }
    if (propValueType === 'percentage' && valNum > 100) {
      setPropError('Diskon persentase maksimal 100%.');
      return;
    }
    const startsAtIso = startOfDayIso(propStartsDate);
    const expiresAtIso = endOfDayIso(propExpiresDate);
    if (startsAtIso && expiresAtIso && new Date(expiresAtIso).getTime() <= new Date(startsAtIso).getTime()) {
      setPropError('Tanggal berakhir harus lebih lambat dari tanggal mulai.');
      return;
    }
    setPropBusy(true);
    setPropError('');
    try {
      const res = await fetch('/api/discounts/proposals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          operation: 'create',
          target_scope: propScope,
          product_id: propScope === 'product' ? propSelectedProduct!.id : null,
          target_category: propScope === 'category' ? propCategory.trim() : null,
          name: propName.trim(),
          value_type: propValueType,
          discount_value: valNum,
          is_active: true,
          starts_at: startsAtIso,
          expires_at: expiresAtIso,
          reason: propReason.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setPropError(data?.error?.message || 'Gagal mengirim pengajuan diskon.');
        return;
      }
      showToast('Pengajuan diskon berhasil dikirim ke Pemilik.', 'success');
      if (data?.proposal) {
        setProposals(prev => [data.proposal as DiscountProposal, ...prev]);
      }
      setProposalOpen(false);
      setPropScope('product');
      setPropSelectedProduct(null);
      setPropCategory('');
      setPropName('');
      setPropValue('');
      setPropStartsDate('');
      setPropExpiresDate('');
      setPropReason('');
    } catch {
      setPropError('Gagal mengirim pengajuan diskon. Periksa koneksi jaringan.');
    } finally {
      setPropBusy(false);
    }
  };

  return (
    <section
      id="warehouse-stock-view"
      aria-labelledby="warehouse-heading"
      className="flex-1 flex flex-col bg-surface-container rounded-xl border border-outline-variant p-4 sm:p-5 overflow-hidden h-full w-full min-w-0"
    >
      <header className="flex flex-wrap items-center justify-between gap-3 pb-3 mb-3 border-b border-outline-variant shrink-0">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 id="warehouse-heading" className="font-heading text-base sm:text-lg font-semibold text-on-surface">
              Operasional Gudang
            </h2>
            <span className="px-2 py-0.5 rounded-md bg-primary-container text-on-primary-container border border-signal-teal/30 text-[0.6875rem] font-semibold">
              Stok &amp; Barang Masuk
            </span>
          </div>
          <p className="text-xs text-on-surface-variant mt-0.5 leading-snug" title={outletName ? `Cabang: ${outletName}` : undefined}>
            {outletName ? (
              <>
                <span className="inline-block max-w-[14rem] truncate align-bottom" title={outletName}>
                  Cabang: {outletName}
                </span>{' '}
                ·{' '}
              </>
            ) : null}
            Pantau stok, catat barang baru datang, dan ajukan diskon per produk ke Pemilik.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeTab === 'stock' ? (
            <button
              id="btn-warehouse-new-product"
              type="button"
              onClick={() => {
                setNpError('');
                setNewProdOpen(true);
              }}
              className="px-3 py-2 rounded-lg bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <PackagePlus size={14} aria-hidden="true" />
              <span>Barang Baru</span>
            </button>
          ) : (
            <button
              id="btn-warehouse-propose-discount"
              type="button"
              onClick={() => {
                setPropError('');
                setProposalOpen(true);
              }}
              className="px-3 py-2 rounded-lg bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Plus size={14} aria-hidden="true" />
              <span>Ajukan Diskon Produk</span>
            </button>
          )}
          <button
            id="btn-warehouse-refresh"
            type="button"
            onClick={() => void loadInventory()}
            disabled={loading}
            className="px-3 py-2 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-on-surface text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
            <span>Muat Ulang</span>
          </button>
        </div>
      </header>

      {/* Warehouse Mode Tabs */}
      <div role="tablist" aria-label="Menu gudang" className="flex items-center gap-1.5 mb-3 shrink-0 border-b border-outline-variant/60 pb-2">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'stock'}
          onClick={() => setActiveTab('stock')}
          className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
            activeTab === 'stock'
              ? 'bg-surface-container-highest text-on-surface border border-outline'
              : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high'
          }`}
        >
          <Boxes size={14} aria-hidden="true" />
          <span>Stok &amp; Barang Masuk</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'discounts'}
          onClick={() => setActiveTab('discounts')}
          className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
            activeTab === 'discounts'
              ? 'bg-surface-container-highest text-on-surface border border-outline'
              : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high'
          }`}
        >
          <Percent size={14} aria-hidden="true" />
          <span>Pengajuan Diskon Produk</span>
          {proposals.filter(p => p.approval_status === 'pending').length > 0 && (
            <span className="px-1.5 py-0.2 rounded-full bg-warning-container text-on-warning-container text-[0.625rem] font-bold tabular-nums">
              {proposals.filter(p => p.approval_status === 'pending').length}
            </span>
          )}
        </button>
      </div>

      {activeTab === 'stock' ? (
        <>
          {/* KPI Summary Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-2.5 mb-3 shrink-0">
            <button
              type="button"
              onClick={() => setStatusFilter('all')}
              className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                statusFilter === 'all'
                  ? 'bg-surface-container-high border-outline'
                  : 'bg-surface-container-low border-outline-variant hover:bg-surface-container-high/60'
              }`}
            >
              <div className="flex items-center justify-between text-xs text-on-surface-variant">
                <span>Total SKU</span>
                <Boxes size={14} aria-hidden="true" />
              </div>
              <p className="font-mono font-bold text-xl text-on-surface mt-1 tabular-nums">
                {loading ? '—' : stats.total}
              </p>
            </button>

            <button
              type="button"
              onClick={() => setStatusFilter(prev => (prev === 'approaching' ? 'all' : 'approaching'))}
              className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                statusFilter === 'approaching'
                  ? 'bg-surface-container-highest border-warning/50'
                  : 'bg-surface-container-low border-outline-variant hover:bg-surface-container-high/60'
              }`}
            >
              <div className="flex items-center justify-between text-xs text-on-surface-variant">
                <span>Mendekati Min.</span>
                <TrendingDown size={14} className={stats.approaching > 0 ? 'text-warning' : ''} aria-hidden="true" />
              </div>
              <p className={`font-mono font-bold text-xl mt-1 tabular-nums ${stats.approaching > 0 ? 'text-warning' : 'text-on-surface'}`}>
                {loading ? '—' : stats.approaching}
              </p>
            </button>

            <button
              type="button"
              onClick={() => setStatusFilter(prev => (prev === 'low' ? 'all' : 'low'))}
              className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                statusFilter === 'low'
                  ? 'bg-warning-container/60 border-warning/40'
                  : 'bg-surface-container-low border-outline-variant hover:bg-surface-container-high/60'
              }`}
            >
              <div className="flex items-center justify-between text-xs text-on-surface-variant">
                <span>Stok Kritis</span>
                <AlertTriangle size={14} className={stats.low > 0 ? 'text-warning' : ''} aria-hidden="true" />
              </div>
              <p className={`font-mono font-bold text-xl mt-1 tabular-nums ${stats.low > 0 ? 'text-warning' : 'text-on-surface'}`}>
                {loading ? '—' : stats.low}
              </p>
            </button>

            <button
              type="button"
              onClick={() => setStatusFilter(prev => (prev === 'out' ? 'all' : 'out'))}
              className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                statusFilter === 'out'
                  ? 'bg-error-container/60 border-error/40'
                  : 'bg-surface-container-low border-outline-variant hover:bg-surface-container-high/60'
              }`}
            >
              <div className="flex items-center justify-between text-xs text-on-surface-variant">
                <span>Stok Habis</span>
                <PackageX size={14} className={stats.out > 0 ? 'text-error' : ''} aria-hidden="true" />
              </div>
              <p className={`font-mono font-bold text-xl mt-1 tabular-nums ${stats.out > 0 ? 'text-error' : 'text-on-surface'}`}>
                {loading ? '—' : stats.out}
              </p>
            </button>

            <button
              type="button"
              onClick={() => {
                if (expiringItems.length > 0) setExpiryModalOpen(true);
                else setStatusFilter(prev => (prev === 'expiring' ? 'all' : 'expiring'));
              }}
              className={`p-3 rounded-xl border text-left transition-colors cursor-pointer col-span-2 lg:col-span-1 ${
                statusFilter === 'expiring'
                  ? 'bg-error-container/60 border-error/40'
                  : 'bg-surface-container-low border-outline-variant hover:bg-surface-container-high/60'
              }`}
            >
              <div className="flex items-center justify-between text-xs text-on-surface-variant">
                <span>Hampir Exp. (≤7h)</span>
                <Clock size={14} className={stats.expiring > 0 ? 'text-error' : ''} aria-hidden="true" />
              </div>
              <p className={`font-mono font-bold text-xl mt-1 tabular-nums ${stats.expiring > 0 ? 'text-error' : 'text-on-surface'}`}>
                {loading ? '—' : stats.expiring}
              </p>
            </button>
          </div>

          {lowStockItems.length > 0 && (
            <div className="mb-3 px-3.5 py-2 rounded-lg bg-warning-container/40 border border-warning/30 flex flex-wrap items-center justify-between gap-2 text-xs text-on-warning-container shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <TrendingDown size={14} className="shrink-0" aria-hidden="true" />
                <span>
                  Ada <strong className="tabular-nums">{lowStockItems.length}</strong> produk habis, kritis, atau mendekati batas minimal stok.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setLowStockModalOpen(true)}
                className="font-semibold underline underline-offset-4 cursor-pointer shrink-0"
              >
                Lihat Daftar
              </button>
            </div>
          )}

          {/* Filter & Search Bar */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 mb-3 shrink-0">
            <div className="relative flex-1 min-w-0">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant pointer-events-none" aria-hidden="true" />
              <input
                id="warehouse-search-input"
                type="search"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Cari nama barang, kategori, atau barcode..."
                aria-label="Cari barang di gudang"
                className="w-full min-h-[40px] bg-surface-dim border border-outline-variant rounded-lg pl-9 pr-16 py-2 text-sm text-on-surface focus:border-primary outline-none placeholder:text-on-surface-variant/70"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Bersihkan pencarian"
                  className="absolute right-9 top-1/2 -translate-y-1/2 p-1 rounded text-on-surface-variant hover:text-on-surface cursor-pointer"
                >
                  <X size={14} aria-hidden="true" />
                </button>
              )}
              <button
                id="btn-warehouse-scan-camera"
                type="button"
                onClick={() => setScannerTarget('search')}
                title="Pindai barcode dengan kamera"
                aria-label="Pindai barcode dengan kamera"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1.5 rounded-md text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high cursor-pointer"
              >
                <Camera size={16} aria-hidden="true" />
              </button>
            </div>

            <select
              aria-label="Filter kategori produk"
              value={categoryFilter}
              onChange={e => setCategoryFilter(e.target.value)}
              className="min-h-[40px] bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-xs font-medium text-on-surface focus:border-primary outline-none"
            >
              {categories.map(cat => (
                <option key={cat} value={cat}>
                  Kategori: {cat}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter status stok"
              value={statusFilter}
              onChange={e => setStatusFilter(e.target.value as StockStatusFilter)}
              className="min-h-[40px] bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-xs font-medium text-on-surface focus:border-primary outline-none"
            >
              <option value="all">Semua Status</option>
              <option value="approaching">Mendekati Min.</option>
              <option value="low">Stok Kritis</option>
              <option value="out">Stok Habis</option>
              <option value="expiring">Hampir Kedaluwarsa</option>
            </select>
          </div>

          {error && (
            <div role="alert" className="mb-3 p-3 rounded-xl bg-error-container text-on-error-container border border-error/25 text-xs font-medium shrink-0">
              {error}
            </div>
          )}

          {/* Inventory Table & Mobile Cards */}
          <div className="flex-1 overflow-y-auto border border-outline-variant rounded-xl bg-surface-dim">
            {loading && products.length === 0 ? (
              <div className="flex items-center justify-center h-48 text-on-surface-variant gap-2 text-xs">
                <Loader2 size={18} className="animate-spin" aria-hidden="true" />
                <span>Memuat status stok gudang...</span>
              </div>
            ) : filteredProducts.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-48 text-on-surface-variant gap-2 p-6 text-center">
                <PackageCheck size={22} aria-hidden="true" />
                <p className="text-sm font-medium text-on-surface">Tidak ada produk yang cocok dengan filter.</p>
              </div>
            ) : (
              <>
                <div className="flex flex-col divide-y divide-outline-variant/40 md:hidden">
                  {filteredProducts.map(prod => {
                    const level = classifyStockLevel(prod.stock_qty, prod.reorder_threshold);
                    const status = getStockAlertBadgeMeta(level);
                    const needsPricing = Number(prod.sell_price ?? 0) <= 0;
                    const daysExp = getDaysUntilExpiry(prod.nearest_expiry_date);
                    return (
                      <div key={prod.id} className="p-3.5 flex flex-col gap-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-semibold text-on-surface break-words line-clamp-2" title={prod.name}>{prod.name}</p>
                            <p className="text-[0.6875rem] font-mono text-on-surface-variant truncate" title={`${prod.barcode} · ${prod.category || 'Umum'}`}>
                              {prod.barcode} · {prod.category || 'Umum'}
                            </p>
                          </div>
                          <span className={`px-2 py-0.5 rounded-full text-[0.6875rem] font-semibold border shrink-0 whitespace-nowrap ${status.className}`}>
                            {status.label}
                          </span>
                        </div>
                        {needsPricing && (
                          <span className="self-start px-2 py-0.5 rounded bg-warning-container text-on-warning-container border border-warning/30 text-[0.625rem] font-semibold">
                            Perlu lengkapi harga Owner
                          </span>
                        )}
                        <div className="flex items-center justify-between gap-2 text-xs text-on-surface-variant">
                          <div>
                            <span className="font-mono font-semibold text-on-surface tabular-nums">
                              Stok: {Number(prod.stock_qty)} {prod.unit}
                            </span>
                            <span className="ml-2 font-mono tabular-nums">
                              (Min: {Number(prod.reorder_threshold ?? 5)})
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleOpenRestock(prod)}
                            className="px-2.5 py-1.5 rounded-lg bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer"
                          >
                            <Plus size={12} aria-hidden="true" />
                            <span>Terima Stok</span>
                          </button>
                        </div>
                        {prod.nearest_expiry_date && (
                          <p className={`text-[0.6875rem] font-medium ${daysExp !== null && daysExp <= EXPIRING_SOON_DAYS ? 'text-error' : 'text-on-surface-variant'}`}>
                            Kedaluwarsa: {new Date(prod.nearest_expiry_date).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div tabIndex={0} role="region" aria-label="Tabel status stok gudang" className="hidden md:block responsive-table-region h-full">
                  <table className="w-full text-left border-collapse text-xs sm:text-sm min-w-[740px]">
                    <thead>
                      <tr className="bg-surface-container border-b border-outline-variant text-xs font-medium text-on-surface-variant sticky top-0 z-10">
                        <th className="p-3 pl-4">Barcode</th>
                        <th className="p-3">Nama barang</th>
                        <th className="p-3">Kategori</th>
                        <th className="p-3 text-right">Jumlah stok</th>
                        <th className="p-3 text-right">Batas min.</th>
                        <th className="p-3 text-center">Status</th>
                        <th className="p-3">Kedaluwarsa</th>
                        <th className="p-3 pr-4 text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-outline-variant/40 text-on-surface">
                      {filteredProducts.map(prod => {
                        const level = classifyStockLevel(prod.stock_qty, prod.reorder_threshold);
                        const status = getStockAlertBadgeMeta(level);
                        const needsPricing = Number(prod.sell_price ?? 0) <= 0;
                        const daysExp = getDaysUntilExpiry(prod.nearest_expiry_date);
                        return (
                          <tr key={prod.id} className="fahinex-deferred-row hover:bg-surface-container-high/50 transition-colors">
                            <td className="p-3 pl-4 font-mono text-xs text-on-surface-variant">
                              <div className="max-w-[9rem] truncate" title={prod.barcode}>{prod.barcode}</div>
                            </td>
                            <td className="p-3 font-semibold">
                              <div className="max-w-[16rem] truncate" title={prod.name}>{prod.name}</div>
                              {needsPricing && (
                                <span className="mt-0.5 inline-block px-1.5 py-0.5 rounded bg-warning-container text-on-warning-container border border-warning/30 text-[0.625rem] font-semibold">
                                  Perlu harga Owner
                                </span>
                              )}
                            </td>
                            <td className="p-3 text-xs text-on-surface-variant">
                              <div className="max-w-[9rem] truncate" title={prod.category || 'Umum'}>{prod.category || 'Umum'}</div>
                            </td>
                            <td className="p-3 text-right font-mono font-semibold tabular-nums whitespace-nowrap">
                              {Number(prod.stock_qty)} {prod.unit}
                            </td>
                            <td className="p-3 text-right font-mono text-xs text-on-surface-variant tabular-nums whitespace-nowrap">
                              {Number(prod.reorder_threshold ?? 5)} {prod.unit}
                            </td>
                            <td className="p-3 text-center whitespace-nowrap">
                              <span className={`inline-flex px-2.5 py-0.5 rounded-full text-[0.6875rem] font-semibold border ${status.className}`}>
                                {status.label}
                              </span>
                            </td>
                            <td className="p-3 text-xs whitespace-nowrap">
                              {prod.nearest_expiry_date ? (
                                <span className={daysExp !== null && daysExp <= EXPIRING_SOON_DAYS ? 'text-error font-semibold' : 'text-on-surface-variant'}>
                                  {new Date(prod.nearest_expiry_date).toLocaleDateString('id-ID', {
                                    day: 'numeric',
                                    month: 'short',
                                    year: 'numeric',
                                  })}
                                </span>
                              ) : (
                                <span className="text-on-surface-variant/60">—</span>
                              )}
                            </td>
                            <td className="p-3 pr-4 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => handleOpenRestock(prod)}
                                className="px-2.5 py-1.5 rounded-lg bg-surface-container-high hover:bg-primary hover:text-on-primary border border-outline-variant text-on-surface text-xs font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer"
                              >
                                <Plus size={12} aria-hidden="true" />
                                <span>Terima Stok</span>
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </>
      ) : (
        /* TAB: Pengajuan Diskon Produk (Opsi 5A) */
        <div className="flex-1 overflow-y-auto flex flex-col gap-4">
          <div className="rounded-xl border border-outline-variant bg-surface-container-low p-4">
            <h3 className="text-sm font-semibold text-on-surface mb-2">
              Status Pengajuan Diskon Produk
            </h3>
            <p className="text-xs text-on-surface-variant mb-3">
              Setiap usulan promo per produk akan dikirim sebagai notifikasi ke Pemilik dan baru aktif di kasir setelah disetujui.
            </p>
            {proposals.length === 0 ? (
              <p className="text-xs text-on-surface-variant py-4 text-center border border-dashed border-outline-variant rounded-lg">
                Belum ada pengajuan diskon dari gudang.
              </p>
            ) : (
              <div className="flex flex-col gap-2">
                {proposals.map(p => (
                  <div key={p.id} className="rounded-lg border border-outline-variant bg-surface-container-lowest p-3 flex flex-wrap items-start justify-between gap-2 text-xs">
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-on-surface break-words">{p.title}</div>
                      <p className="text-on-surface-variant mt-0.5 break-words">{p.message}</p>
                      {p.resolution_note && (
                        <p className="text-on-surface mt-1">Catatan Pemilik: {p.resolution_note}</p>
                      )}
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[0.6875rem] font-semibold border shrink-0 whitespace-nowrap ${
                        p.approval_status === 'approved'
                          ? 'bg-success-container text-on-success-container border-success/30'
                          : p.approval_status === 'rejected'
                            ? 'bg-error-container text-on-error-container border-error/30'
                            : 'bg-warning-container text-on-warning-container border-warning/30'
                      }`}
                    >
                      {p.approval_status === 'approved'
                        ? 'Disetujui'
                        : p.approval_status === 'rejected'
                          ? 'Ditolak'
                          : 'Menunggu Persetujuan'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-outline-variant bg-surface-container-low p-4">
            <h3 className="text-sm font-semibold text-on-surface mb-2">
              Diskon Produk &amp; Kategori Aktif (Hanya Lihat)
            </h3>
            {discounts.length === 0 ? (
              <p className="text-xs text-on-surface-variant py-4 text-center border border-dashed border-outline-variant rounded-lg">
                Belum ada diskon produk atau kategori yang aktif.
              </p>
            ) : (
              <div className="divide-y divide-outline-variant/50 rounded-lg border border-outline-variant bg-surface-container-lowest overflow-hidden">
                {discounts.map(d => (
                  <div key={d.id} className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-semibold text-on-surface truncate" title={d.name}>{d.name}</div>
                      <div className="text-on-surface-variant truncate" title={d.discount_type === 'category' ? d.target_category || '' : d.product_name || ''}>
                        {d.discount_type === 'category'
                          ? `Kategori: ${d.target_category || '—'}`
                          : `${d.product_name || '—'}${d.product_barcode ? ` · ${d.product_barcode}` : ''}`}
                      </div>
                      <div className="text-[0.6875rem] font-mono text-on-surface-variant/80">
                        {formatValidityShort(d.starts_at, d.expires_at)}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 whitespace-nowrap">
                      <span className="font-mono font-semibold text-on-surface tabular-nums">
                        {d.value_type === 'percentage'
                          ? `${d.discount_value}%`
                          : `Rp ${d.discount_value.toLocaleString('id-ID')}`}
                      </span>
                      <span className={`px-2 py-0.5 rounded-full text-[0.625rem] font-semibold border ${
                        d.is_active
                          ? 'bg-success-container text-on-success-container border-success/25'
                          : 'bg-surface-container-high text-on-surface-variant border-outline-variant'
                      }`}>
                        {d.is_active ? 'Aktif' : 'Nonaktif'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal: + Terima Stok (Restock Existing SKU) */}
      <ModalDialog
        id="warehouse-restock-dialog"
        open={Boolean(restockTarget)}
        onClose={() => { if (!restockBusy) setRestockTarget(null); }}
        title="Terima Barang Masuk"
        subtitle={restockTarget ? `${restockTarget.name} · Stok saat ini: ${Number(restockTarget.stock_qty)} ${restockTarget.unit}` : undefined}
        icon={<PackagePlus size={18} aria-hidden="true" />}
        maxWidth="26rem"
        footer={
          <>
            <button
              type="button"
              disabled={restockBusy}
              onClick={() => setRestockTarget(null)}
              className="px-4 py-2 rounded-lg bg-surface-container-high border border-outline-variant text-xs font-semibold text-on-surface cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              form="warehouse-restock-form"
              disabled={restockBusy}
              className="px-4 py-2 rounded-lg bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {restockBusy && <Loader2 size={13} className="animate-spin" />}
              <span>Simpan Stok Masuk</span>
            </button>
          </>
        }
      >
        <form id="warehouse-restock-form" onSubmit={handleSubmitRestock} className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <label htmlFor="wh-restock-qty" className="text-xs font-semibold text-on-surface">
              Jumlah masuk ({restockTarget?.unit || 'pcs'}) <span className="text-error">*</span>
            </label>
            <input
              id="wh-restock-qty"
              type="text"
              inputMode="numeric"
              required
              autoFocus
              value={restockQty}
              onChange={e => setRestockQty(sanitizeNumericFieldInput(e.target.value, { kind: 'quantity' }).digits)}
              placeholder="Contoh: 24"
              className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-sm font-mono text-on-surface focus:border-primary outline-none"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="wh-restock-expiry" className="text-xs font-semibold text-on-surface">
              Tanggal kedaluwarsa batch (opsional)
            </label>
            <input
              id="wh-restock-expiry"
              type="date"
              value={restockExpiry}
              onChange={e => setRestockExpiry(e.target.value)}
              className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-sm font-mono text-on-surface focus:border-primary outline-none"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="wh-restock-note" className="text-xs font-semibold text-on-surface">
              Catatan / No. Surat Jalan (opsional)
            </label>
            <input
              id="wh-restock-note"
              type="text"
              maxLength={200}
              value={restockNote}
              onChange={e => setRestockNote(e.target.value)}
              placeholder="Misal: SJ-0421 dari Supplier A"
              className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-sm text-on-surface focus:border-primary outline-none"
            />
          </div>
          <ProofPhotoField
            id="wh-restock-proof"
            value={restockProof}
            compressing={restockCompressing}
            disabled={restockBusy}
            onChange={file => void handleProofFileChange(file, setRestockProof, setRestockCompressing, setRestockError)}
            onClear={() => setRestockProof(null)}
          />
          {restockError && (
            <div role="alert" className="text-xs text-error font-medium">{restockError}</div>
          )}
        </form>
      </ModalDialog>

      {/* Modal: + Barang Baru (Opsi 3A) */}
      <ModalDialog
        id="warehouse-new-product-dialog"
        open={newProdOpen}
        onClose={() => { if (!npBusy) setNewProdOpen(false); }}
        title="Input Barang Baru Datang"
        subtitle="Kosongkan harga bila akan dilengkapi oleh Pemilik."
        icon={<PackagePlus size={18} aria-hidden="true" />}
        maxWidth="30rem"
        footer={
          <>
            <button
              type="button"
              disabled={npBusy}
              onClick={() => setNewProdOpen(false)}
              className="px-4 py-2 rounded-lg bg-surface-container-high border border-outline-variant text-xs font-semibold text-on-surface cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              form="warehouse-new-product-form"
              disabled={npBusy}
              className="px-4 py-2 rounded-lg bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {npBusy && <Loader2 size={13} className="animate-spin" />}
              <span>Simpan Barang</span>
            </button>
          </>
        }
      >
        <form id="warehouse-new-product-form" onSubmit={handleSubmitNewProduct} className="flex flex-col gap-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <label htmlFor="wh-np-barcode" className="text-xs font-semibold text-on-surface">
                Barcode <span className="text-error">*</span>
              </label>
              <div className="relative">
                <input
                  id="wh-np-barcode"
                  type="text"
                  required
                  value={npBarcode}
                  onChange={e => setNpBarcode(e.target.value)}
                  placeholder="Scan / ketik barcode"
                  className="w-full bg-surface-dim border border-outline-variant rounded-lg pl-3 pr-9 py-2 text-sm font-mono text-on-surface focus:border-primary outline-none"
                />
                <button
                  id="btn-wh-np-scan-camera"
                  type="button"
                  onClick={() => setScannerTarget('new_product')}
                  title="Pindai barcode dengan kamera"
                  aria-label="Pindai barcode barang baru dengan kamera"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high cursor-pointer"
                >
                  <Camera size={15} aria-hidden="true" />
                </button>
              </div>
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="wh-np-name" className="text-xs font-semibold text-on-surface">
                Nama barang <span className="text-error">*</span>
              </label>
              <input id="wh-np-name" type="text" required value={npName} onChange={e => setNpName(e.target.value)} placeholder="Nama produk" className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-sm text-on-surface focus:border-primary outline-none" />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="wh-np-category" className="text-xs font-semibold text-on-surface">Kategori</label>
              <input id="wh-np-category" type="text" value={npCategory} onChange={e => setNpCategory(e.target.value)} placeholder="Umum" className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-sm text-on-surface focus:border-primary outline-none" />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="wh-np-unit" className="text-xs font-semibold text-on-surface">Satuan</label>
              <input id="wh-np-unit" type="text" value={npUnit} onChange={e => setNpUnit(e.target.value)} placeholder="pcs / dus / kg" className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-sm text-on-surface focus:border-primary outline-none" />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="wh-np-qty" className="text-xs font-semibold text-on-surface">
                Jumlah masuk <span className="text-error">*</span>
              </label>
              <input id="wh-np-qty" type="text" inputMode="numeric" required value={npStockQty} onChange={e => setNpStockQty(sanitizeNumericFieldInput(e.target.value, { kind: 'quantity' }).digits)} placeholder="Contoh: 12" className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-sm font-mono text-on-surface focus:border-primary outline-none" />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="wh-np-reorder" className="text-xs font-semibold text-on-surface">Batas minimal stok</label>
              <input id="wh-np-reorder" type="text" inputMode="numeric" value={npReorder} onChange={e => setNpReorder(sanitizeNumericFieldInput(e.target.value, { kind: 'quantity' }).digits)} className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-sm font-mono text-on-surface focus:border-primary outline-none" />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="wh-np-sell" className="text-xs font-semibold text-on-surface">Harga jual (opsional)</label>
              <input id="wh-np-sell" type="text" inputMode="numeric" value={npSellPrice} onChange={e => setNpSellPrice(sanitizeNumericFieldInput(e.target.value, { kind: 'currency' }).digits)} placeholder="Isi bila diketahui" className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-sm font-mono text-on-surface focus:border-primary outline-none" />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="wh-np-cost" className="text-xs font-semibold text-on-surface">Harga modal (opsional)</label>
              <input id="wh-np-cost" type="text" inputMode="numeric" value={npCostPrice} onChange={e => setNpCostPrice(sanitizeNumericFieldInput(e.target.value, { kind: 'currency' }).digits)} placeholder="Isi bila diketahui" className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-sm font-mono text-on-surface focus:border-primary outline-none" />
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="wh-np-expiry" className="text-xs font-semibold text-on-surface">Tanggal kedaluwarsa (opsional)</label>
            <input id="wh-np-expiry" type="date" value={npExpiry} onChange={e => setNpExpiry(e.target.value)} className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-sm font-mono text-on-surface focus:border-primary outline-none" />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="wh-np-note" className="text-xs font-semibold text-on-surface">Catatan supplier / faktur (opsional)</label>
            <input id="wh-np-note" type="text" value={npNote} onChange={e => setNpNote(e.target.value)} placeholder="Contoh: Barang datang pagi" className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-sm text-on-surface focus:border-primary outline-none" />
          </div>
          <ProofPhotoField
            id="wh-np-proof"
            value={npProof}
            compressing={npCompressing}
            disabled={npBusy}
            onChange={file => void handleProofFileChange(file, setNpProof, setNpCompressing, setNpError)}
            onClear={() => setNpProof(null)}
          />
          {npError && <div role="alert" className="text-xs text-error font-medium">{npError}</div>}
        </form>
      </ModalDialog>

      {/* Modal: + Ajukan Diskon Produk (Opsi 5A) */}
      <ModalDialog
        id="warehouse-discount-proposal-dialog"
        open={proposalOpen}
        onClose={() => { if (!propBusy) setProposalOpen(false); }}
        title="Ajukan Diskon Produk"
        subtitle="Diskon akan aktif di kasir setelah disetujui oleh Pemilik."
        icon={<Percent size={18} aria-hidden="true" />}
        maxWidth="28rem"
        footer={
          <>
            <button
              type="button"
              disabled={propBusy}
              onClick={() => setProposalOpen(false)}
              className="px-4 py-2 rounded-lg bg-surface-container-high border border-outline-variant text-xs font-semibold text-on-surface cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              form="warehouse-proposal-form"
              disabled={propBusy}
              className="px-4 py-2 rounded-lg bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {propBusy && <Loader2 size={13} className="animate-spin" />}
              <span>Kirim Pengajuan</span>
            </button>
          </>
        }
      >
        <form id="warehouse-proposal-form" onSubmit={handleSubmitProposal} className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-semibold text-on-surface">Target Diskon</span>
            <div className="grid grid-cols-2 gap-2">
              {(['product', 'category'] as const).map(scope => (
                <button
                  key={scope}
                  type="button"
                  aria-pressed={propScope === scope}
                  disabled={propBusy}
                  onClick={() => {
                    setPropScope(scope);
                    if (scope !== 'product') setPropSelectedProduct(null);
                    if (scope !== 'category') setPropCategory('');
                  }}
                  className={`border rounded-lg py-2 text-xs cursor-pointer transition-colors inline-flex items-center justify-center gap-1.5 ${
                    propScope === scope
                      ? 'bg-surface-container-highest border-outline text-on-surface font-semibold'
                      : 'bg-surface-dim border-outline-variant text-on-surface-variant hover:bg-surface-container-high font-medium'
                  }`}
                >
                  {scope === 'product' ? (
                    <>
                      <Package size={13} aria-hidden="true" />
                      <span>Per Produk</span>
                    </>
                  ) : (
                    <>
                      <Tag size={13} aria-hidden="true" />
                      <span>Per Kategori</span>
                    </>
                  )}
                </button>
              ))}
            </div>
          </div>

          {propScope === 'product' ? (
            <ProductSearchCombobox
              id="wh-prop-product"
              label="Produk *"
              placeholder="Cari nama atau barcode produk..."
              products={products}
              selectedProduct={propSelectedProduct}
              disabled={propBusy}
              onSelect={p => setPropSelectedProduct(p)}
              onClear={() => setPropSelectedProduct(null)}
            />
          ) : (
            <div className="flex flex-col gap-1">
              <label htmlFor="wh-prop-category" className="text-xs font-semibold text-on-surface">
                Kategori Produk <span className="text-error">*</span>
              </label>
              <select
                id="wh-prop-category"
                value={propCategory}
                onChange={e => setPropCategory(e.target.value)}
                disabled={propBusy}
                className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-sm text-on-surface focus:border-primary outline-none"
              >
                <option value="">-- Pilih kategori --</option>
                {categories.filter(c => c !== 'Semua').map(cat => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="flex flex-col gap-1">
            <label htmlFor="wh-prop-name" className="text-xs font-semibold text-on-surface">
              Nama promo <span className="text-error">*</span>
            </label>
            <input id="wh-prop-name" type="text" required value={propName} onChange={e => setPropName(e.target.value)} placeholder="Contoh: Cuci Gudang Exp. Dekat" className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-sm text-on-surface focus:border-primary outline-none" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <label htmlFor="wh-prop-type" className="text-xs font-semibold text-on-surface">Jenis potongan</label>
              <select
                id="wh-prop-type"
                value={propValueType}
                onChange={e => setPropValueType(e.target.value as 'percentage' | 'fixed')}
                className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-sm text-on-surface focus:border-primary outline-none"
              >
                <option value="percentage">Persentase (%)</option>
                <option value="fixed">Nominal (Rp)</option>
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="wh-prop-value" className="text-xs font-semibold text-on-surface">
                Nilai <span className="text-error">*</span>
              </label>
              <input
                id="wh-prop-value"
                type="text"
                inputMode="numeric"
                required
                value={propValue}
                onChange={e => setPropValue(sanitizeNumericFieldInput(e.target.value, { kind: 'currency' }).digits)}
                placeholder={propValueType === 'percentage' ? 'Contoh: 15' : 'Contoh: 2000'}
                className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-sm font-mono text-on-surface focus:border-primary outline-none"
              />
            </div>
          </div>

          <div className="flex flex-col gap-2 rounded-lg border border-outline-variant bg-surface-container-low p-3">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="text-xs font-semibold text-on-surface inline-flex items-center gap-1.5">
                <CalendarClock size={13} className="text-signal-teal" aria-hidden="true" />
                <span>Durasi / Masa Berlaku</span>
              </span>
              <div className="flex flex-wrap items-center gap-1">
                {VALIDITY_PRESET_DAYS.map(days => (
                  <button
                    key={days}
                    type="button"
                    disabled={propBusy}
                    onClick={() => applyProposalPreset(days)}
                    className="px-2 py-0.5 rounded border border-outline-variant bg-surface-container-lowest hover:bg-surface-container-high text-[0.6875rem] font-semibold text-on-surface cursor-pointer"
                  >
                    {days}h
                  </button>
                ))}
                <button
                  type="button"
                  disabled={propBusy}
                  onClick={() => applyProposalPreset(null)}
                  className="px-2 py-0.5 rounded border border-outline-variant bg-surface-container-lowest hover:bg-surface-container-high text-[0.6875rem] text-on-surface-variant cursor-pointer"
                >
                  Bebas
                </button>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="flex flex-col gap-1">
                <label htmlFor="wh-prop-starts" className="text-[0.6875rem] text-on-surface-variant">Mulai</label>
                <input id="wh-prop-starts" type="date" value={propStartsDate} onChange={e => setPropStartsDate(e.target.value)} className="bg-surface-dim border border-outline-variant rounded-lg px-2 py-1.5 text-xs text-on-surface focus:border-primary outline-none" />
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="wh-prop-expires" className="text-[0.6875rem] text-on-surface-variant">Berakhir</label>
                <input id="wh-prop-expires" type="date" value={propExpiresDate} onChange={e => setPropExpiresDate(e.target.value)} className="bg-surface-dim border border-outline-variant rounded-lg px-2 py-1.5 text-xs text-on-surface focus:border-primary outline-none" />
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="wh-prop-reason" className="text-xs font-semibold text-on-surface">Alasan pengajuan (opsional)</label>
            <input id="wh-prop-reason" type="text" maxLength={200} value={propReason} onChange={e => setPropReason(e.target.value)} placeholder="Contoh: Stok banyak / mendekati kedaluwarsa" className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-sm text-on-surface focus:border-primary outline-none" />
          </div>
          {propError && <div role="alert" className="text-xs text-error font-medium">{propError}</div>}
        </form>
      </ModalDialog>

      {scannerTarget && (
        <CameraScannerModal
          onScanSuccess={code => {
            const target = scannerTarget;
            setScannerTarget(null);
            handleBarcodeMatch(code, target);
          }}
          onClose={() => setScannerTarget(null)}
        />
      )}

      <ExpiryAlertModal
        open={expiryModalOpen && expiringItems.length > 0}
        items={expiringItems}
        isOwner={false}
        onClose={() => setExpiryModalOpen(false)}
        onDismissForToday={() => setExpiryModalOpen(false)}
      />
      <LowStockAlertModal
        open={lowStockModalOpen && lowStockItems.length > 0}
        items={lowStockItems}
        isOwner={false}
        onClose={() => setLowStockModalOpen(false)}
      />
    </section>
  );
}
