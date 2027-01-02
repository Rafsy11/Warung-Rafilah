'use client';

import React, { useCallback, useState } from 'react';
import { AlertTriangle, Calendar, ImageIcon, Layers, Loader2, PackagePlus, RefreshCw } from 'lucide-react';
import ModalDialog from '@/components/ui/ModalDialog';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import ProofPhotoField, { type ProofPhotoState } from '@/components/pos/ProofPhotoField';
import { useDeferredEffect } from '@/lib/useDeferredEffect';
import { extractHttpResponseError } from '@/lib/api/client';
import { compressProofImage } from '@/lib/pos/compress-proof-image';
import { sanitizeNumericFieldInput, validateNumericInputValue } from '@/lib/pos/product-input-validation';

interface ProductBatchItem {
  id: string;
  batch_code: string;
  expiry_date: string | null;
  days_until_expiry: number | null;
  qty_initial: number;
  qty_remaining: number;
  cost_price: number;
  received_at: string;
  note: string;
  proof_movement_id?: string | null;
  has_proof_image?: boolean;
}

interface ProductBatchesModalProps {
  open: boolean;
  productId: string | null;
  productName?: string;
  productUnit?: string;
  canAdjust?: boolean;
  canSeeCost?: boolean;
  requireProof?: boolean;
  onClose: () => void;
  onChanged?: () => void;
  onToast: (msg: string, type: 'success' | 'error' | 'info') => void;
}

function getBatchBadge(days: number | null): { label: string; className: string } {
  if (days === null) {
    return {
      label: 'Tanpa Exp',
      className: 'bg-surface-container-high text-on-surface-variant border-outline-variant',
    };
  }
  if (days < 0) {
    return {
      label: `Kedaluwarsa (${Math.abs(days)}h lalu)`,
      className: 'bg-error-container text-on-error-container border-error/30',
    };
  }
  if (days <= 7) {
    return {
      label: days === 0 ? 'Exp Hari Ini' : `H-${days}`,
      className: 'bg-warning-container text-on-warning-container border-warning/30',
    };
  }
  return {
    label: `H-${days}`,
    className: 'bg-success-container text-on-success-container border-success/30',
  };
}

/**
 * FEFO (First Expired, First Out) product batch management modal (`QA-07`).
 * Allows inspecting active/depleted batches, adding new incoming batches with distinct
 * expiration dates, and writing off expired/damaged stock from a specific batch.
 */
export default function ProductBatchesModal({
  open,
  productId,
  productName = '',
  productUnit = 'pcs',
  canAdjust = true,
  canSeeCost = true,
  requireProof = false,
  onClose,
  onChanged,
  onToast,
}: ProductBatchesModalProps) {
  const [batches, setBatches] = useState<ProductBatchItem[]>([]);
  const [includeEmpty, setIncludeEmpty] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [productStock, setProductStock] = useState<number>(0);
  const [nearestExpiry, setNearestExpiry] = useState<string | null>(null);

  const [newQty, setNewQty] = useState('');
  const [newExpiry, setNewExpiry] = useState('');
  const [newCode, setNewCode] = useState('');
  const [newNote, setNewNote] = useState('');
  const [newQtyWarn, setNewQtyWarn] = useState<string | null>(null);
  const [newProof, setNewProof] = useState<ProofPhotoState | null>(null);
  const [compressingProof, setCompressingProof] = useState(false);
  const [proofPreview, setProofPreview] = useState<{ batchCode: string; dataUrl: string } | null>(null);
  const [loadingProofId, setLoadingProofId] = useState<string | null>(null);
  const [savingBatch, setSavingBatch] = useState(false);

  const [adjustingBatchId, setAdjustingBatchId] = useState<string | null>(null);
  const [adjustQty, setAdjustQty] = useState('');
  const [adjustReason, setAdjustReason] = useState<'expired' | 'damaged' | 'adjustment'>('expired');
  const [adjustWarn, setAdjustWarn] = useState<string | null>(null);
  const [pendingBatchAdjust, setPendingBatchAdjust] = useState<{
    batch: ProductBatchItem;
    qty: number;
    reason: 'expired' | 'damaged' | 'adjustment';
  } | null>(null);

  const fetchBatches = useCallback(async () => {
    if (!productId || !open) return;
    setLoading(true);
    setError('');
    try {
      const res = await fetch(
        `/api/products/${productId}/batches${includeEmpty ? '?include_empty=true' : ''}`,
        { cache: 'no-store' }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(extractHttpResponseError(res, data, 'Gagal memuat batch produk.').message);
        return;
      }
      setBatches(Array.isArray(data.batches) ? data.batches : []);
      setProductStock(Number(data.product?.stock_qty ?? 0));
      setNearestExpiry(data.summary?.nearest_expiry_date ?? null);
    } catch {
      setError('Tidak dapat terhubung ke server.');
    } finally {
      setLoading(false);
    }
  }, [productId, open, includeEmpty]);

  useDeferredEffect(() => {
    void fetchBatches();
  }, [fetchBatches]);

  const handleAddBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!productId) return;
    const check = validateNumericInputValue(newQty, {
      kind: 'quantity',
      min: 1,
      max: 1_000_000,
      label: 'Jumlah batch',
      required: true,
    });
    if (!check.valid || check.value === null) {
      setNewQtyWarn(check.warning);
      return;
    }
    if (requireProof && !newProof) {
      setError('Foto bukti penerimaan wajib diunggah untuk setiap batch baru.');
      return;
    }
    setSavingBatch(true);
    setError('');
    try {
      const res = await fetch(`/api/products/${productId}/batches`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'add',
          qty: check.value,
          expiry_date: newExpiry.trim() || null,
          batch_code: newCode.trim() || undefined,
          note: newNote.trim(),
          ...(newProof ? { proofImageData: newProof.dataUrl } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(extractHttpResponseError(res, data, 'Gagal menambahkan batch baru.').message);
        return;
      }
      setNewQty('');
      setNewExpiry('');
      setNewCode('');
      setNewNote('');
      setNewQtyWarn(null);
      setNewProof(null);
      onToast(`Batch ${data.batch_code || ''} berhasil ditambahkan.`, 'success');
      await fetchBatches();
      onChanged?.();
    } catch {
      setError('Koneksi bermasalah saat menyimpan batch.');
    } finally {
      setSavingBatch(false);
    }
  };

  const handlePickProof = async (file: File | null) => {
    if (!file) return;
    setCompressingProof(true);
    setError('');
    try {
      const compressed = await compressProofImage(file);
      setNewProof({ dataUrl: compressed.dataUrl, byteSize: compressed.byteSize });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memproses foto bukti.');
    } finally {
      setCompressingProof(false);
    }
  };

  const handleOpenProof = async (batch: ProductBatchItem) => {
    if (!batch.proof_movement_id) return;
    setLoadingProofId(batch.proof_movement_id);
    setError('');
    try {
      const res = await fetch(`/api/products/stock-movements/${batch.proof_movement_id}/proof`, {
        cache: 'no-store',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.proof_image_data) {
        setError(extractHttpResponseError(res, data, 'Gagal memuat foto bukti batch.').message);
        return;
      }
      setProofPreview({ batchCode: batch.batch_code, dataUrl: String(data.proof_image_data) });
    } catch {
      setError('Tidak dapat terhubung ke server untuk memuat foto bukti.');
    } finally {
      setLoadingProofId(null);
    }
  };

  const handleAdjustBatch = (batch: ProductBatchItem) => {
    if (!productId) return;
    const check = validateNumericInputValue(adjustQty, {
      kind: 'quantity',
      min: 1,
      max: Math.max(1, Math.floor(batch.qty_remaining)),
      label: 'Jumlah pengurangan',
      required: true,
    });
    if (!check.valid || check.value === null) {
      setAdjustWarn(check.warning);
      return;
    }
    setAdjustWarn(null);
    setPendingBatchAdjust({
      batch,
      qty: check.value,
      reason: adjustReason,
    });
  };

  const executeConfirmedBatchAdjust = async () => {
    if (!productId || !pendingBatchAdjust) return;
    const { batch, qty, reason } = pendingBatchAdjust;
    setSavingBatch(true);
    setError('');
    try {
      const res = await fetch(`/api/products/${productId}/batches`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'adjust',
          batch_id: batch.id,
          qty_delta: -qty,
          reason,
          note: `Hapus/kurang batch ${batch.batch_code}`,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(extractHttpResponseError(res, data, 'Gagal menyesuaikan batch.').message);
        return;
      }
      setAdjustingBatchId(null);
      setAdjustQty('');
      setAdjustWarn(null);
      onToast(`Batch ${batch.batch_code} berhasil dikurangi.`, 'success');
      await fetchBatches();
      onChanged?.();
    } catch {
      setError('Koneksi bermasalah saat menyesuaikan batch.');
    } finally {
      setSavingBatch(false);
      setPendingBatchAdjust(null);
    }
  };

  return (
    <>
    <ModalDialog
      id="product-batches-dialog"
      open={open}
      onClose={onClose}
      title={`Batch & Kedaluwarsa (FEFO) — ${productName || 'Produk'}`}
      subtitle={`Stok total: ${productStock} ${productUnit}${nearestExpiry ? ` · Exp terdekat: ${nearestExpiry}` : ' · Belum ada tanggal exp'}`}
      icon={<Layers size={18} aria-hidden="true" />}
      maxWidth="44rem"
      footer={
        <button
          type="button"
          onClick={onClose}
          className="px-4 py-2 rounded-lg bg-surface-container-highest border border-outline-variant text-on-surface text-xs font-semibold hover:bg-surface-container-high cursor-pointer"
        >
          Tutup
        </button>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-[0.6875rem] text-on-surface-variant leading-relaxed">
          Setiap stok masuk dengan tanggal kedaluwarsa berbeda dicatat sebagai batch terpisah. Saat kasir menjual barang, sistem otomatis memotong stok dari batch dengan tanggal kedaluwarsa paling dekat terlebih dahulu (<strong>FEFO</strong>).
        </p>

        {error && (
          <div role="alert" className="flex items-center gap-2 rounded-lg border border-error/30 bg-error-container px-3 py-2 text-xs text-on-error-container">
            <AlertTriangle size={14} className="shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {/* Add incoming batch form */}
        <form onSubmit={handleAddBatch} className="rounded-xl border border-outline-variant bg-surface-dim p-3.5 flex flex-col gap-3" noValidate>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-on-surface inline-flex items-center gap-1.5">
              <PackagePlus size={14} aria-hidden="true" />
              Tambah Batch Baru (Stok Masuk)
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
            <div className="flex flex-col gap-1">
              <label htmlFor="batch-new-qty" className="text-[0.6875rem] font-medium text-on-surface-variant">
                Jumlah Masuk ({productUnit}) *
              </label>
              <input
                id="batch-new-qty"
                type="text"
                inputMode="numeric"
                value={newQty}
                onChange={e => {
                  const res = sanitizeNumericFieldInput(e.target.value, {
                    kind: 'quantity',
                    previousValue: newQty,
                  });
                  setNewQty(res.digits);
                  setNewQtyWarn(res.warning);
                }}
                placeholder="12"
                className="min-h-[38px] rounded-lg border border-outline-variant bg-surface-container-lowest px-2.5 py-1.5 text-xs font-mono"
              />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="batch-new-expiry" className="text-[0.6875rem] font-medium text-on-surface-variant">
                Tanggal Exp (Opsional)
              </label>
              <input
                id="batch-new-expiry"
                type="date"
                value={newExpiry}
                onChange={e => setNewExpiry(e.target.value)}
                className="min-h-[38px] rounded-lg border border-outline-variant bg-surface-container-lowest px-2.5 py-1.5 text-xs"
              />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="batch-new-code" className="text-[0.6875rem] font-medium text-on-surface-variant">
                Kode Batch (Opsional)
              </label>
              <input
                id="batch-new-code"
                type="text"
                maxLength={64}
                value={newCode}
                onChange={e => setNewCode(e.target.value)}
                placeholder="Otomatis"
                className="min-h-[38px] rounded-lg border border-outline-variant bg-surface-container-lowest px-2.5 py-1.5 text-xs font-mono"
              />
            </div>
            <div className="flex items-end">
              <button
                type="submit"
                disabled={savingBatch}
                className="w-full min-h-[38px] rounded-lg bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {savingBatch ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <PackagePlus size={13} aria-hidden="true" />}
                <span>Simpan Batch</span>
              </button>
            </div>
          </div>
          {newQtyWarn && (
            <p role="alert" className="text-[0.6875rem] text-error font-medium">
              {newQtyWarn}
            </p>
          )}
          <input
            type="text"
            maxLength={250}
            value={newNote}
            onChange={e => setNewNote(e.target.value)}
            placeholder="Catatan penerimaan batch (opsional, misal: Supplier A / Faktur #12)"
            aria-label="Catatan batch"
            className="min-h-[34px] rounded-lg border border-outline-variant bg-surface-container-lowest px-2.5 py-1.5 text-xs"
          />
          <ProofPhotoField
            id="batch-proof-photo-input"
            value={newProof}
            compressing={compressingProof}
            disabled={savingBatch}
            required={requireProof}
            label="Foto Bukti Batch (Nota / Fisik Barang)"
            onChange={file => void handlePickProof(file)}
            onClear={() => setNewProof(null)}
          />
        </form>

        {/* Batch table header */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="inline-flex items-center gap-2 text-xs text-on-surface-variant cursor-pointer">
            <input
              type="checkbox"
              checked={includeEmpty}
              onChange={e => setIncludeEmpty(e.target.checked)}
              className="accent-primary"
            />
            Tampilkan batch yang sudah habis
          </label>
          <button
            type="button"
            disabled={loading}
            onClick={() => void fetchBatches()}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-outline-variant text-xs hover:bg-surface-container-high cursor-pointer"
          >
            <RefreshCw size={12} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
            Muat Ulang
          </button>
        </div>

        {/* Batch list */}
        <div className="border border-outline-variant rounded-xl overflow-x-auto max-h-72 bg-surface-dim">
          {loading && batches.length === 0 ? (
            <div className="py-8 text-center text-xs text-on-surface-variant flex items-center justify-center gap-2">
              <Loader2 size={14} className="animate-spin" aria-hidden="true" />
              Memuat batch…
            </div>
          ) : batches.length === 0 ? (
            <div className="py-8 text-center text-xs text-on-surface-variant">
              Belum ada batch aktif tercatat untuk produk ini.
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-surface-container sticky top-0 border-b border-outline-variant text-on-surface-variant">
                <tr>
                  <th className="py-2 px-3">Kode Batch</th>
                  <th className="py-2 px-3">Kedaluwarsa</th>
                  <th className="py-2 px-3 text-right">Sisa / Awal</th>
                  <th className="py-2 px-3">Bukti</th>
                  {canSeeCost && <th className="py-2 px-3 text-right">Modal</th>}
                  {canAdjust && <th className="py-2 px-3 text-right">Aksi</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant">
                {batches.map((batch, idx) => {
                  const badge = getBatchBadge(batch.days_until_expiry);
                  const isAdjusting = adjustingBatchId === batch.id;
                  const firstActiveIdx = batches.findIndex(b => b.qty_remaining > 0);
                  const isNextFefo = idx === firstActiveIdx && batch.qty_remaining > 0;
                  return (
                    <tr key={batch.id} className="hover:bg-surface-container-low/60">
                      <td className="py-2 px-3 font-mono font-semibold text-on-surface">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span>{batch.batch_code}</span>
                          {isNextFefo && (
                            <span className="px-1.5 py-0.5 rounded bg-primary-container text-on-primary-container border border-signal-teal/30 font-sans text-[0.625rem] font-semibold">
                              #1 Dipakai Duluan
                            </span>
                          )}
                        </div>
                        <div className="text-[0.625rem] font-sans font-normal text-on-surface-variant">
                          Masuk: {new Date(batch.received_at).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })}
                        </div>
                        {batch.note && (
                          <div className="text-[0.625rem] font-sans font-normal text-on-surface-variant truncate max-w-[14rem]" title={batch.note}>
                            {batch.note}
                          </div>
                        )}
                      </td>
                      <td className="py-2 px-3 whitespace-nowrap">
                        <div className="inline-flex items-center gap-1 text-on-surface">
                          <Calendar size={11} className="text-on-surface-variant" aria-hidden="true" />
                          <span>{batch.expiry_date || '—'}</span>
                        </div>
                        <div className="mt-0.5">
                          <span className={`inline-block px-1.5 py-0.5 rounded border text-[0.625rem] font-medium ${badge.className}`}>
                            {badge.label}
                          </span>
                        </div>
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        <strong>{batch.qty_remaining}</strong>
                        <span className="text-on-surface-variant"> / {batch.qty_initial} {productUnit}</span>
                      </td>
                      <td className="py-2 px-3 whitespace-nowrap">
                        {batch.has_proof_image && batch.proof_movement_id ? (
                          canSeeCost ? (
                            <button
                              type="button"
                              disabled={loadingProofId === batch.proof_movement_id}
                              onClick={() => void handleOpenProof(batch)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-outline-variant bg-surface-container-low hover:bg-surface-container-high text-[0.6875rem] font-medium text-on-surface cursor-pointer disabled:opacity-50"
                            >
                              {loadingProofId === batch.proof_movement_id ? (
                                <Loader2 size={11} className="animate-spin" aria-hidden="true" />
                              ) : (
                                <ImageIcon size={11} aria-hidden="true" />
                              )}
                              <span>Lihat Bukti</span>
                            </button>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-success/30 bg-success-container text-on-success-container text-[0.625rem] font-medium">
                              Bukti tersimpan
                            </span>
                          )
                        ) : (
                          <span className="text-on-surface-variant">—</span>
                        )}
                      </td>
                      {canSeeCost && (
                        <td className="py-2 px-3 text-right font-mono tabular-nums whitespace-nowrap text-on-surface-variant">
                          Rp {Math.round(batch.cost_price).toLocaleString('id-ID')}
                        </td>
                      )}
                      {canAdjust && (
                        <td className="py-2 px-3 text-right whitespace-nowrap">
                          {batch.qty_remaining > 0 && !isAdjusting && (
                            <button
                              type="button"
                              onClick={() => {
                                setAdjustingBatchId(batch.id);
                                setAdjustQty(String(Math.floor(batch.qty_remaining)));
                                setAdjustReason(batch.days_until_expiry !== null && batch.days_until_expiry < 0 ? 'expired' : 'damaged');
                                setAdjustWarn(null);
                              }}
                              className="px-2 py-1 rounded border border-error/30 text-error hover:bg-error-container text-[0.6875rem] font-medium cursor-pointer"
                            >
                              Tarik / Rusak
                            </button>
                          )}
                          {isAdjusting && (
                            <div className="flex flex-col items-end gap-1">
                              <div className="flex items-center gap-1">
                                <select
                                  value={adjustReason}
                                  onChange={e => setAdjustReason(e.target.value as 'expired' | 'damaged' | 'adjustment')}
                                  className="rounded border border-outline-variant bg-surface-container-lowest px-1.5 py-1 text-[0.6875rem]"
                                >
                                  <option value="expired">Exp</option>
                                  <option value="damaged">Rusak</option>
                                  <option value="adjustment">Koreksi</option>
                                </select>
                                <input
                                  type="text"
                                  inputMode="numeric"
                                  value={adjustQty}
                                  onChange={e => {
                                    const res = sanitizeNumericFieldInput(e.target.value, {
                                      kind: 'quantity',
                                      previousValue: adjustQty,
                                    });
                                    setAdjustQty(res.digits);
                                    setAdjustWarn(res.warning);
                                  }}
                                  className="w-14 rounded border border-outline-variant bg-surface-container-lowest px-1.5 py-1 font-mono text-[0.6875rem] text-right"
                                />
                                <button
                                  type="button"
                                  disabled={savingBatch}
                                  onClick={() => void handleAdjustBatch(batch)}
                                  className="px-2 py-1 rounded bg-error text-white text-[0.6875rem] font-semibold cursor-pointer"
                                >
                                  OK
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setAdjustingBatchId(null)}
                                  className="px-1.5 py-1 rounded border border-outline-variant text-[0.6875rem] cursor-pointer"
                                >
                                  Batal
                                </button>
                              </div>
                              {adjustWarn && (
                                <span role="alert" className="text-[0.625rem] text-error">
                                  {adjustWarn}
                                </span>
                              )}
                            </div>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </ModalDialog>

    <ConfirmDialog
      id="batch-adjust-confirm-dialog"
      open={Boolean(pendingBatchAdjust)}
      title="Konfirmasi Pengurangan / Write-Off Batch"
      description={
        pendingBatchAdjust
          ? `Tindakan ini akan mengurangi stok batch ${pendingBatchAdjust.batch.batch_code} dan mencatat kerugian penyusutan pada laporan laba rugi.`
          : ''
      }
      details={
        pendingBatchAdjust && (
          <div className="rounded-lg border border-outline-variant bg-surface-container-low p-3 text-xs space-y-1 text-on-surface tabular-nums">
            <div>
              Alasan:{' '}
              <strong>
                {pendingBatchAdjust.reason === 'expired'
                  ? 'Kedaluwarsa'
                  : pendingBatchAdjust.reason === 'damaged'
                  ? 'Rusak'
                  : 'Koreksi Stok'}
              </strong>
            </div>
            <div>
              Sisa batch:{' '}
              <strong>
                {pendingBatchAdjust.batch.qty_remaining} →{' '}
                {Math.max(0, pendingBatchAdjust.batch.qty_remaining - pendingBatchAdjust.qty)}{' '}
                {productUnit}
              </strong>
            </div>
            {canSeeCost && (
              <div>
                Estimasi nilai modal:{' '}
                <strong className="text-error">
                  Rp{' '}
                  {Math.round(
                    pendingBatchAdjust.qty * pendingBatchAdjust.batch.cost_price
                  ).toLocaleString('id-ID')}
                </strong>
              </div>
            )}
          </div>
        )
      }
      confirmLabel="Ya, Kurangi Batch"
      tone="danger"
      busy={savingBatch}
      onConfirm={executeConfirmedBatchAdjust}
      onCancel={() => setPendingBatchAdjust(null)}
    />

    <ModalDialog
      id="batch-proof-preview-dialog"
      open={Boolean(proofPreview)}
      onClose={() => setProofPreview(null)}
      title={`Bukti Penerimaan Batch ${proofPreview?.batchCode ?? ''}`}
      maxWidth="36rem"
      footer={
        <button
          type="button"
          onClick={() => setProofPreview(null)}
          className="px-4 py-2 rounded-lg bg-surface-container-highest border border-outline-variant text-on-surface text-xs font-semibold cursor-pointer"
        >
          Tutup
        </button>
      }
    >
      {proofPreview && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={proofPreview.dataUrl}
          alt={`Foto bukti batch ${proofPreview.batchCode}`}
          className="w-full max-h-[65dvh] object-contain rounded-lg border border-outline-variant bg-surface-dim"
        />
      )}
    </ModalDialog>
    </>
  );
}
