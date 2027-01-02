"use client";

import React, { useState, useCallback } from 'react';
import { ReceiptText, Printer, RefreshCw, Loader2, AlertCircle, MessageSquare, RotateCcw, Eye, Layers } from 'lucide-react';
import ModalDialog from '@/components/ui/ModalDialog';
import WhatsAppReceiptActions from '@/components/pos/WhatsAppReceiptActions';
import { useDeferredEffect } from '@/lib/useDeferredEffect';
import { useStoreSettings } from '@/components/providers/StoreSettingsProvider';
import { extractHttpResponseError } from '@/lib/api/client';
import { printReceipt, type WarungReceiptData } from '@/lib/print/receipt';
import { readDevicePreferences, resolveEffectivePrintSettings } from '@/lib/device/device-preferences';
import { isManagementRole } from '@/lib/roles';

interface SaleBatchAllocation {
  batch_id: string;
  batch_code: string;
  expiry_date: string | null;
  qty: number;
}

interface SaleDetailItem {
  id: number;
  product_id: string | null;
  name: string;
  qty: number;
  unit_price: number;
  subtotal: number;
  batches?: SaleBatchAllocation[];
}

interface SaleDetailState {
  saleId: string;
  transaction_code: string;
  items: SaleDetailItem[];
  total: number;
}

interface ShiftSaleRow {
  id: string;
  transaction_code: string;
  total_amount: string | number;
  payment_method: string;
  status: string;
  created_at: string;
  voided_at?: string | null;
  void_reason?: string | null;
}

interface ShiftSalesModalProps {
  open: boolean;
  onClose: () => void;
  onToast: (msg: string, type: 'success' | 'error' | 'info') => void;
  tenantId?: string;
  outletId?: string;
  userRole?: string;
  onSaleVoided?: () => void;
}

function formatPaymentMethodLabel(method: string): string {
  const map: Record<string, string> = {
    cash: 'Tunai',
    qris: 'QRIS',
    split: 'Gabungan',
    transfer: 'Transfer / EDC',
    debt: 'Bon (Arsip)',
    bon: 'Bon (Arsip)',
  };
  return map[method.toLowerCase()] ?? method;
}

function jakartaTodayISO(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
}

/**
 * Modal displaying today's completed POS transactions so cashiers can reprint
 * any recent receipt without leaving the counter screen.
 */
export default function ShiftSalesModal({
  open,
  onClose,
  onToast,
  tenantId,
  outletId,
  userRole,
  onSaleVoided,
}: ShiftSalesModalProps) {
  const { settings: storeSettings } = useStoreSettings();
  const canDirectVoid = isManagementRole(userRole);
  const [sales, setSales] = useState<ShiftSaleRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [printingId, setPrintingId] = useState<string | null>(null);
  const [waLoadingId, setWaLoadingId] = useState<string | null>(null);
  const [selectedWaReceipt, setSelectedWaReceipt] = useState<WarungReceiptData | null>(null);
  const [detailLoadingId, setDetailLoadingId] = useState<string | null>(null);
  const [saleDetail, setSaleDetail] = useState<SaleDetailState | null>(null);
  const [voidTarget, setVoidTarget] = useState<ShiftSaleRow | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [ownerUsername, setOwnerUsername] = useState('');
  const [ownerPin, setOwnerPin] = useState('');
  const [voiding, setVoiding] = useState(false);
  const [voidError, setVoidError] = useState('');
  const [error, setError] = useState('');

  const fetchTodaySales = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError('');
    try {
      const date = jakartaTodayISO();
      const res = await fetch(`/api/sales?date=${date}&limit=50&includeVoided=true`, { cache: 'no-store', signal });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(extractHttpResponseError(res, data, 'Gagal memuat riwayat transaksi hari ini.').message);
        return;
      }
      setSales(data.items || []);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setError('Koneksi ke server terputus. Periksa jaringan Anda.');
    } finally {
      setLoading(false);
    }
  }, []);

  useDeferredEffect(() => {
    if (!open) {
      setSelectedWaReceipt(null);
      setSaleDetail(null);
      setVoidTarget(null);
      setVoidReason('');
      setOwnerUsername('');
      setOwnerPin('');
      setVoidError('');
      return;
    }
    const controller = new AbortController();
    void fetchTodaySales(controller.signal);
    return () => controller.abort();
  }, [open, fetchTodaySales]);

  const handleConfirmVoid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voidTarget || voiding) return;
    if (voidReason.trim().length < 5) {
      setVoidError('Alasan pembatalan/retur minimal 5 karakter.');
      return;
    }
    if (!canDirectVoid && (!ownerUsername.trim() || !ownerPin)) {
      setVoidError('Username dan PIN Owner / Admin Cabang wajib diisi untuk otorisasi void.');
      return;
    }

    setVoiding(true);
    setVoidError('');
    try {
      const res = await fetch(`/api/sales/${voidTarget.id}/void`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reason: voidReason.trim(),
          ...(!canDirectVoid
            ? { owner_username: ownerUsername.trim(), owner_pin: ownerPin }
            : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setVoidError(extractHttpResponseError(res, data, 'Gagal membatalkan transaksi.').message);
        return;
      }
      onToast(`Transaksi ${voidTarget.transaction_code} berhasil di-void & stok dikembalikan.`, 'success');
      setVoidTarget(null);
      setVoidReason('');
      setOwnerUsername('');
      setOwnerPin('');
      void fetchTodaySales();
      onSaleVoided?.();
    } catch {
      setVoidError('Koneksi ke server terputus. Periksa jaringan Anda.');
    } finally {
      setVoiding(false);
    }
  };

  const handleOpenDetailRow = async (saleId: string, code: string) => {
    if (saleDetail?.saleId === saleId) {
      setSaleDetail(null);
      return;
    }
    setDetailLoadingId(saleId);
    try {
      const res = await fetch(`/api/sales/${saleId}`, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onToast(extractHttpResponseError(res, data, `Gagal memuat detail transaksi ${code}.`).message, 'error');
        return;
      }
      setSaleDetail({
        saleId,
        transaction_code: code,
        items: Array.isArray(data.items) ? (data.items as SaleDetailItem[]) : [],
        total: Number(data.receipt?.total ?? 0),
      });
    } catch {
      onToast('Koneksi ke server terputus. Periksa jaringan Anda.', 'error');
    } finally {
      setDetailLoadingId(null);
    }
  };

  const handleOpenWhatsAppRow = async (saleId: string, code: string) => {
    setWaLoadingId(saleId);
    try {
      const res = await fetch(`/api/sales/${saleId}`, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onToast(extractHttpResponseError(res, data, `Gagal memuat detail struk ${code}.`).message, 'error');
        return;
      }
      if (data.receipt) {
        setSelectedWaReceipt(data.receipt as WarungReceiptData);
      }
    } catch {
      onToast('Koneksi ke server terputus. Periksa jaringan Anda.', 'error');
    } finally {
      setWaLoadingId(null);
    }
  };

  const handleReprintRow = async (saleId: string, code: string) => {
    setPrintingId(saleId);
    try {
      const res = await fetch(`/api/sales/${saleId}`, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onToast(extractHttpResponseError(res, data, `Gagal memuat detail struk ${code}.`).message, 'error');
        return;
      }
      if (data.receipt) {
        const effectiveSettings = resolveEffectivePrintSettings(
          storeSettings,
          readDevicePreferences({ tenantId, outletId })
        );
        printReceipt(data.receipt as WarungReceiptData, effectiveSettings);
        onToast(`Struk ${code} dikirim ke printer.`, 'success');
      }
    } catch {
      onToast('Koneksi ke server terputus. Periksa jaringan Anda.', 'error');
    } finally {
      setPrintingId(null);
    }
  };

  return (
    <ModalDialog
      id="shift-sales-dialog"
      open={open}
      onClose={onClose}
      title="Riwayat Transaksi Hari Ini"
      subtitle="Cetak ulang struk transaksi terbaru langsung dari layar kasir"
      icon={<ReceiptText size={18} aria-hidden="true" />}
      maxWidth="40rem"
      footer={
        <div className="w-full flex items-center justify-between gap-2">
          <button
            type="button"
            disabled={loading}
            onClick={() => void fetchTodaySales()}
            className="px-3.5 py-2 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-xs font-semibold text-on-surface flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
            <span>Perbarui</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 rounded-lg bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold cursor-pointer"
          >
            Tutup
          </button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        {selectedWaReceipt && (
          <WhatsAppReceiptActions
            key={selectedWaReceipt.transaction_code}
            receipt={selectedWaReceipt}
            store={storeSettings}
            compact
            onToast={onToast}
          />
        )}

        {saleDetail && (
          <div
            id="shift-sale-detail-panel"
            className="rounded-xl border border-outline-variant bg-surface-container-low p-3.5 flex flex-col gap-2"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-on-surface">
                <Layers size={14} className="text-signal-teal shrink-0" aria-hidden="true" />
                <span>Detail Item &amp; Asal Batch — <span className="font-mono">{saleDetail.transaction_code}</span></span>
              </div>
              <button
                type="button"
                onClick={() => setSaleDetail(null)}
                className="text-[0.6875rem] font-semibold text-on-surface-variant hover:text-on-surface cursor-pointer"
              >
                Tutup
              </button>
            </div>
            <ul className="divide-y divide-outline-variant/50 text-xs">
              {saleDetail.items.map((item, idx) => (
                <li key={`${item.id}-${idx}`} className="py-2 flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-on-surface truncate">
                      {item.name} <span className="font-mono font-normal text-on-surface-variant">× {item.qty}</span>
                    </span>
                    <span className="font-mono font-semibold tabular-nums text-on-surface shrink-0">
                      Rp {Number(item.subtotal).toLocaleString('id-ID')}
                    </span>
                  </div>
                  {Array.isArray(item.batches) && item.batches.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {item.batches.map(b => (
                        <span
                          key={`${item.id}-${b.batch_id}`}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-surface-container-high border border-outline-variant font-mono text-[0.625rem] text-on-surface-variant"
                        >
                          <strong className="text-on-surface">{b.batch_code}</strong>
                          <span>· {b.qty} unit</span>
                          {b.expiry_date && <span>· Exp {b.expiry_date}</span>}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <span className="text-[0.625rem] text-on-surface-variant">
                      Stok tanpa catatan batch terpisah
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        {voidTarget && (
          <form
            id="shift-void-form"
            onSubmit={handleConfirmVoid}
            className="flex flex-col gap-2.5 rounded-xl border border-error/40 bg-error-container/25 p-3.5"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-xs font-bold text-on-surface">
                  Void / Retur Penuh: <span className="font-mono">{voidTarget.transaction_code}</span>
                </h3>
                <p className="text-[0.6875rem] text-on-surface-variant mt-0.5 leading-snug">
                  Seluruh transaksi (Rp {Number(voidTarget.total_amount).toLocaleString('id-ID')}) akan dibatalkan dan stok dikembalikan ke SKU terjual.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setVoidTarget(null);
                  setVoidError('');
                }}
                className="text-xs text-on-surface-variant hover:text-on-surface cursor-pointer"
              >
                Batal
              </button>
            </div>

            <input
              id="void-reason-input"
              type="text"
              required
              minLength={5}
              maxLength={250}
              value={voidReason}
              onChange={e => setVoidReason(e.target.value)}
              placeholder="Alasan void / retur (min. 5 karakter, misal: salah input qty)"
              className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-xs text-on-surface focus:border-primary outline-none"
              disabled={voiding}
            />

            {!canDirectVoid && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  id="void-owner-username"
                  type="text"
                  required
                  value={ownerUsername}
                  onChange={e => setOwnerUsername(e.target.value)}
                  placeholder="Username / Email Owner atau Admin Cabang"
                  className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-xs text-on-surface focus:border-primary outline-none"
                  disabled={voiding}
                />
                <input
                  id="void-owner-pin"
                  type="password"
                  required
                  value={ownerPin}
                  onChange={e => setOwnerPin(e.target.value)}
                  placeholder="PIN / Password Owner atau Admin Cabang"
                  className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-xs text-on-surface focus:border-primary outline-none"
                  disabled={voiding}
                />
              </div>
            )}

            {voidError && (
              <div role="alert" className="text-xs font-medium text-error">
                {voidError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2">
              <button
                type="submit"
                disabled={voiding}
                className="px-3.5 py-1.5 rounded-lg bg-error hover:bg-error/90 text-on-error text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {voiding && <Loader2 size={12} className="animate-spin" aria-hidden="true" />}
                <span>Konfirmasi Void</span>
              </button>
            </div>
          </form>
        )}

        {error && (
          <div role="alert" className="flex items-center gap-2 bg-error-container text-on-error-container border border-error/25 rounded-lg p-3 text-xs">
            <AlertCircle size={15} className="shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {loading && sales.length === 0 ? (
          <div className="py-10 flex items-center justify-center gap-2 text-xs text-on-surface-variant">
            <Loader2 size={18} className="animate-spin text-on-surface-variant" aria-hidden="true" />
            <span>Memuat transaksi hari ini...</span>
          </div>
        ) : sales.length === 0 ? (
          <div className="py-10 text-center text-sm text-on-surface-variant">
            Belum ada transaksi selesai pada hari ini.
          </div>
        ) : (
          <div className="max-h-[55dvh] overflow-y-auto divide-y divide-outline-variant border border-outline-variant rounded-xl bg-surface-dim">
            {sales.map(row => {
              const isVoided = row.status === 'voided';
              return (
              <div
                key={row.id}
                className={`flex items-center justify-between gap-3 px-3.5 py-2.5 transition-colors ${
                  isVoided ? 'bg-surface-container-low/60 opacity-80' : 'hover:bg-surface-container-high/50'
                }`}
              >
                <div className="flex flex-col min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className={`font-mono text-xs font-semibold truncate min-w-0 ${isVoided ? 'line-through text-on-surface-variant' : 'text-on-surface'}`} title={row.transaction_code}>
                      {row.transaction_code}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-surface-container-high border border-outline-variant text-[0.6875rem] font-medium text-on-surface-variant shrink-0 whitespace-nowrap">
                      {formatPaymentMethodLabel(row.payment_method)}
                    </span>
                    {isVoided && (
                      <span className="px-1.5 py-0.5 rounded bg-error-container text-on-error-container border border-error/30 text-[0.6875rem] font-semibold shrink-0">
                        Void
                      </span>
                    )}
                  </div>
                  <div className="font-mono text-[0.6875rem] text-on-surface-variant mt-0.5 tabular-nums flex items-center gap-1 min-w-0">
                    <span className="shrink-0">
                      {new Date(row.created_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                    </span>
                    {isVoided && row.void_reason && (
                      <span className="min-w-0 truncate" title={row.void_reason}>
                        · {row.void_reason}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span className={`font-mono text-xs sm:text-sm font-semibold tabular-nums ${isVoided ? 'line-through text-on-surface-variant' : 'text-on-surface'}`}>
                    Rp {Number(row.total_amount).toLocaleString('id-ID')}
                  </span>
                  {!isVoided && (
                    <button
                      type="button"
                      onClick={() => {
                        setVoidTarget(row);
                        setVoidReason('');
                        setVoidError('');
                      }}
                      className="px-2 py-1.5 rounded-lg bg-error-container/50 hover:bg-error-container text-on-error-container border border-error/30 text-xs font-medium flex items-center gap-1 cursor-pointer transition-colors"
                      title="Void / retur penuh transaksi ini"
                    >
                      <RotateCcw size={12} aria-hidden="true" />
                      <span className="hidden sm:inline">Void</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={detailLoadingId === row.id}
                    onClick={() => void handleOpenDetailRow(row.id, row.transaction_code)}
                    className="px-2 py-1.5 rounded-lg bg-surface-container-low hover:bg-surface-container-high text-on-surface border border-outline-variant text-xs font-medium flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-50"
                    title="Lihat detail item dan batch FEFO transaksi ini"
                  >
                    {detailLoadingId === row.id ? (
                      <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                    ) : (
                      <Eye size={13} className="text-on-surface-variant" aria-hidden="true" />
                    )}
                    <span className="hidden sm:inline">Detail</span>
                  </button>
                  <button
                    type="button"
                    disabled={waLoadingId === row.id}
                    onClick={() => void handleOpenWhatsAppRow(row.id, row.transaction_code)}
                    className="px-2 py-1.5 rounded-lg bg-surface-container-low hover:bg-surface-container-high text-on-surface border border-outline-variant text-xs font-medium flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-50"
                    title="Kirim struk ini via WhatsApp"
                  >
                    {waLoadingId === row.id ? (
                      <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                    ) : (
                      <MessageSquare size={13} className="text-success" aria-hidden="true" />
                    )}
                    <span className="hidden sm:inline">WA</span>
                  </button>
                  <button
                    type="button"
                    disabled={printingId === row.id}
                    onClick={() => void handleReprintRow(row.id, row.transaction_code)}
                    className="px-2 py-1.5 rounded-lg bg-surface-container-low hover:bg-surface-container-high text-on-surface border border-outline-variant text-xs font-medium flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-50"
                    title="Cetak ulang struk ini"
                  >
                    {printingId === row.id ? (
                      <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                    ) : (
                      <Printer size={13} className="text-on-surface-variant" aria-hidden="true" />
                    )}
                    <span className="hidden sm:inline">Cetak</span>
                  </button>
                </div>
              </div>
              );
            })}
          </div>
        )}
      </div>
    </ModalDialog>
  );
}
