"use client";

import React, { useState, useCallback } from 'react';
import { ReceiptText, Printer, RefreshCw, Loader2, AlertCircle, MessageSquare } from 'lucide-react';
import ModalDialog from '@/components/ui/ModalDialog';
import WhatsAppReceiptActions from '@/components/pos/WhatsAppReceiptActions';
import { useDeferredEffect } from '@/lib/useDeferredEffect';
import { useStoreSettings } from '@/components/providers/StoreSettingsProvider';
import { printReceipt, type WarungReceiptData } from '@/lib/print/receipt';
import { readDevicePreferences, resolveEffectivePrintSettings } from '@/lib/device/device-preferences';

interface ShiftSaleRow {
  id: string;
  transaction_code: string;
  total_amount: string | number;
  payment_method: string;
  status: string;
  created_at: string;
}

interface ShiftSalesModalProps {
  open: boolean;
  onClose: () => void;
  onToast: (msg: string, type: 'success' | 'error' | 'info') => void;
  tenantId?: string;
  outletId?: string;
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
export default function ShiftSalesModal({ open, onClose, onToast, tenantId, outletId }: ShiftSalesModalProps) {
  const { settings: storeSettings } = useStoreSettings();
  const [sales, setSales] = useState<ShiftSaleRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [printingId, setPrintingId] = useState<string | null>(null);
  const [waLoadingId, setWaLoadingId] = useState<string | null>(null);
  const [selectedWaReceipt, setSelectedWaReceipt] = useState<WarungReceiptData | null>(null);
  const [error, setError] = useState('');

  const fetchTodaySales = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError('');
    try {
      const date = jakartaTodayISO();
      const res = await fetch(`/api/sales?date=${date}&limit=30`, { cache: 'no-store', signal });
      if (!res.ok) {
        setError('Gagal memuat riwayat transaksi hari ini.');
        return;
      }
      const data = await res.json();
      setSales(data.items || []);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setError('Koneksi bermasalah saat memuat riwayat transaksi.');
    } finally {
      setLoading(false);
    }
  }, []);

  useDeferredEffect(() => {
    if (!open) {
      setSelectedWaReceipt(null);
      return;
    }
    const controller = new AbortController();
    void fetchTodaySales(controller.signal);
    return () => controller.abort();
  }, [open, fetchTodaySales]);

  const handleOpenWhatsAppRow = async (saleId: string, code: string) => {
    setWaLoadingId(saleId);
    try {
      const res = await fetch(`/api/sales/${saleId}`, { cache: 'no-store' });
      if (!res.ok) {
        onToast(`Gagal memuat detail struk ${code}.`, 'error');
        return;
      }
      const data = await res.json();
      if (data.receipt) {
        setSelectedWaReceipt(data.receipt as WarungReceiptData);
      }
    } catch {
      onToast('Koneksi bermasalah saat memuat struk WhatsApp.', 'error');
    } finally {
      setWaLoadingId(null);
    }
  };

  const handleReprintRow = async (saleId: string, code: string) => {
    setPrintingId(saleId);
    try {
      const res = await fetch(`/api/sales/${saleId}`, { cache: 'no-store' });
      if (!res.ok) {
        onToast(`Gagal memuat detail struk ${code}.`, 'error');
        return;
      }
      const data = await res.json();
      if (data.receipt) {
        const effectiveSettings = resolveEffectivePrintSettings(
          storeSettings,
          readDevicePreferences({ tenantId, outletId })
        );
        printReceipt(data.receipt as WarungReceiptData, effectiveSettings);
        onToast(`Struk ${code} dikirim ke printer.`, 'success');
      }
    } catch {
      onToast('Koneksi bermasalah saat mencetak ulang struk.', 'error');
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
      maxWidth="36rem"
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
          <div className="divide-y divide-outline-variant border border-outline-variant rounded-xl overflow-hidden bg-surface-dim">
            {sales.map(row => (
              <div
                key={row.id}
                className="flex items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-surface-container-high/50 transition-colors"
              >
                <div className="flex flex-col min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-on-surface truncate">
                      {row.transaction_code}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-surface-container-high border border-outline-variant text-[0.6875rem] font-medium text-on-surface-variant shrink-0">
                      {formatPaymentMethodLabel(row.payment_method)}
                    </span>
                  </div>
                  <span className="font-mono text-[0.6875rem] text-on-surface-variant mt-0.5 tabular-nums">
                    {new Date(row.created_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  <span className="font-mono text-xs sm:text-sm font-semibold text-on-surface tabular-nums">
                    Rp {Number(row.total_amount).toLocaleString('id-ID')}
                  </span>
                  <button
                    type="button"
                    disabled={waLoadingId === row.id}
                    onClick={() => void handleOpenWhatsAppRow(row.id, row.transaction_code)}
                    className="px-2.5 py-1.5 rounded-lg bg-surface-container-low hover:bg-surface-container-high text-on-surface border border-outline-variant text-xs font-medium flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50"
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
                    className="px-2.5 py-1.5 rounded-lg bg-surface-container-low hover:bg-surface-container-high text-on-surface border border-outline-variant text-xs font-medium flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50"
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
            ))}
          </div>
        )}
      </div>
    </ModalDialog>
  );
}
