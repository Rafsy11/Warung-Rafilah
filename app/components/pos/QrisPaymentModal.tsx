"use client";

import React, { useState, useCallback } from 'react';
import { Loader2, XCircle, CheckCircle, Smartphone, Banknote, AlertCircle, QrCode } from 'lucide-react';
import ModalDialog from '@/components/ui/ModalDialog';
import { useStoreSettings } from '@/components/providers/StoreSettingsProvider';

type QrisPaymentModalProps = {
  sale: {
    id: string;
    transaction_code: string;
    total_amount: number;
    original_amount: number;
    payment_received?: number;
    change_given?: number;
    split_cash_amount?: number;
    split_qris_amount?: number;
  };
  onSuccess: () => void;
  onCancel: (msg?: string) => void;
  showToast: (msg: string, type?: 'success' | 'error') => void;
};

export default function QrisPaymentModal({
  sale,
  onSuccess,
  onCancel,
  showToast,
}: QrisPaymentModalProps) {
  const { settings: storeSettings } = useStoreSettings();
  const [cancelling, setCancelling] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const handleConfirmManual = useCallback(async () => {
    if (confirming || cancelling) return;
    setConfirming(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/sales/confirm-manual', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ saleId: sale.id }),
      });
      if (res.ok) {
        showToast('Pembayaran berhasil dikonfirmasi secara manual!', 'success');
        onSuccess();
      } else {
        const data = await res.json().catch(() => ({}));
        setErrorMsg(data.details || data.error || 'Gagal mengonfirmasi pembayaran.');
        setConfirming(false);
      }
    } catch {
      setErrorMsg('Koneksi terputus. Gagal mengonfirmasi pembayaran.');
      setConfirming(false);
    }
  }, [confirming, cancelling, sale.id, onSuccess, showToast]);

  const handleCancel = useCallback(async () => {
    if (cancelling || confirming) return;
    setCancelling(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/sales/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ saleId: sale.id }),
      });
      if (res.ok) {
        showToast('Transaksi dibatalkan. Stok barang telah dikembalikan.', 'success');
        onCancel();
      } else {
        const data = await res.json().catch(() => ({}));
        setErrorMsg(data.details || data.error || 'Gagal membatalkan transaksi.');
        setCancelling(false);
      }
    } catch {
      setErrorMsg('Koneksi terputus. Gagal membatalkan transaksi.');
      setCancelling(false);
    }
  }, [cancelling, confirming, sale.id, onCancel, showToast]);

  return (
    <ModalDialog
      id="qris-payment-dialog"
      open
      onClose={() => {}}
      dismissible={false}
      title="Pembayaran QRIS"
      subtitle={`Kode Transaksi: ${sale.transaction_code}`}
      icon={<QrCode size={18} aria-hidden="true" />}
      maxWidth="28rem"
      footer={
        <div id="qris-modal-footer" className="w-full flex flex-col gap-2">
          <button
            id="btn-confirm-qris-manual"
            type="button"
            onClick={handleConfirmManual}
            disabled={confirming || cancelling}
            className="w-full min-h-11 bg-primary hover:bg-primary-hover text-on-primary text-sm font-semibold rounded-lg py-2.5 px-4 flex items-center justify-center gap-2 transition-colors disabled:opacity-50 cursor-pointer"
          >
            {confirming ? (
              <>
                <Loader2 size={18} className="animate-spin" aria-hidden="true" />
                <span>Mengonfirmasi pembayaran...</span>
              </>
            ) : (
              <>
                <CheckCircle size={18} aria-hidden="true" />
                <span>Konfirmasi Pembayaran Masuk</span>
              </>
            )}
          </button>

          <button
            id="btn-cancel-qris-transaction"
            type="button"
            onClick={handleCancel}
            disabled={cancelling || confirming}
            className="w-full min-h-11 bg-error-container hover:bg-error-container/85 text-on-error-container text-sm font-semibold rounded-lg py-2.5 px-4 flex items-center justify-center gap-2 border border-error/40 transition-colors disabled:opacity-50 cursor-pointer"
          >
            {cancelling ? (
              <>
                <Loader2 size={18} className="animate-spin" aria-hidden="true" />
                <span>Membatalkan transaksi...</span>
              </>
            ) : (
              <>
                <XCircle size={18} aria-hidden="true" />
                <span>Batalkan Transaksi</span>
              </>
            )}
          </button>
        </div>
      }
    >
      <section id="qris-payment-card" className="flex flex-col items-center gap-4">
        {/* QRIS Card Container (Adaptive Obsidian / Light Surface; white quiet-zone strictly on QR image) */}
        <article id="qris-code-article" className="w-full bg-surface-dim rounded-xl p-4 flex flex-col items-center border border-outline-variant text-on-surface">
          <header id="qris-brand-header" className="w-full flex justify-between items-center border-b border-outline-variant pb-2.5 mb-3">
            <div className="flex items-center gap-1">
              <span className="text-sm font-bold tracking-tight text-error">QR</span>
              <span className="text-sm font-bold tracking-tight text-on-surface">IS</span>
              <span className="text-[0.6875rem] bg-[#B91C1C] text-white font-semibold px-1.5 py-0.5 rounded ml-1 leading-none">GPN</span>
            </div>
            {storeSettings.qris_nmid && (
              <div className="text-right">
                <div id="qris-nmid" className="text-[0.6875rem] font-mono font-semibold text-on-surface-variant">
                  NMID: {storeSettings.qris_nmid}
                </div>
              </div>
            )}
          </header>

          <h3 id="qris-merchant-name" className="font-heading font-bold text-sm text-on-surface text-center w-full break-words">
            {storeSettings.store_name}
          </h3>
          {storeSettings.store_address && (
            <address
              id="qris-merchant-address"
              title={storeSettings.store_address}
              className="text-xs text-on-surface-variant text-center mt-0.5 mb-2 not-italic line-clamp-2 break-words"
            >
              {storeSettings.store_address}
            </address>
          )}

          {storeSettings.qris_image_data ? (
            <div className="my-2.5 p-3 rounded-xl border border-outline-variant bg-white">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                id="qris-merchant-image"
                src={storeSettings.qris_image_data}
                alt={`Kode QRIS ${storeSettings.store_name}`}
                className="w-48 h-48 object-contain"
              />
            </div>
          ) : (
            <p className="text-sm text-center text-on-surface-variant py-3">Gunakan QRIS fisik yang terpasang di kasir.</p>
          )}

          {/* Amount to pay */}
          <section id="qris-amount-summary-section" className="w-full text-center mt-2 border-t border-dashed border-outline-variant pt-3">
            {sale.split_qris_amount !== undefined && sale.split_qris_amount > 0 ? (
              <>
                <div className="flex justify-between items-center text-xs text-on-surface-variant mb-1">
                  <span>Nominal Tunai</span>
                  <output id="qris-split-cash-output" className="font-mono font-semibold text-on-surface">Rp {sale.split_cash_amount?.toLocaleString('id-ID')}</output>
                </div>
                <div className="flex justify-between items-center text-xs text-on-surface-variant border-b border-outline-variant pb-2 mb-2.5">
                  <span>Total Transaksi</span>
                  <output id="qris-split-total-output" className="font-mono font-semibold text-on-surface">Rp {sale.total_amount.toLocaleString('id-ID')}</output>
                </div>
                <div className="text-xs font-medium text-on-surface-variant">Nominal transfer QRIS</div>
                <output id="qris-split-transfer-output" className="font-mono text-3xl font-bold text-on-surface mt-1 tracking-tight tabular-nums block">
                  Rp {sale.split_qris_amount.toLocaleString('id-ID')}
                </output>
              </>
            ) : sale.change_given !== undefined && sale.change_given > 0 ? (
              <>
                <div className="flex justify-between items-center text-xs text-on-surface-variant mb-1.5">
                  <span>Total belanja</span>
                  <output id="qris-total-amount-output" className="font-mono font-semibold text-on-surface tabular-nums">Rp {sale.total_amount.toLocaleString('id-ID')}</output>
                </div>
                <div className="text-xs font-medium text-on-surface-variant mt-1">Nominal transfer QRIS</div>
                <output id="qris-transfer-amount-output" className="font-mono text-3xl font-bold text-on-surface mt-0.5 tracking-tight tabular-nums block">
                  Rp {(sale.payment_received || sale.total_amount).toLocaleString('id-ID')}
                </output>
                <div id="qris-cash-change-alert-card" className="mt-2.5 bg-success-container border border-success/30 rounded-lg p-2.5 flex flex-col items-center">
                  <div className="flex items-center justify-between w-full text-xs font-semibold text-on-success-container">
                    <span className="inline-flex items-center gap-1.5"><Banknote size={14} aria-hidden="true" /> Kembalian tunai</span>
                    <output id="qris-cash-change-amount-output" className="font-mono text-base font-bold text-on-success-container tabular-nums">Rp {sale.change_given.toLocaleString('id-ID')}</output>
                  </div>
                  <p id="qris-cash-change-instruction" className="text-xs text-on-success-container font-medium mt-1 text-left w-full">
                    Serahkan Rp {sale.change_given.toLocaleString('id-ID')} uang tunai dari laci kasir ke pelanggan.
                  </p>
                </div>
              </>
            ) : (
              <>
                <div className="text-xs font-medium text-on-surface-variant">Total nominal transfer</div>
                <output id="qris-direct-total-output" className="font-mono text-3xl font-bold text-on-surface mt-1 tracking-tight tabular-nums block">
                  Rp {sale.total_amount.toLocaleString('id-ID')}
                </output>
              </>
            )}

            <aside id="qris-customer-instruction-aside" className="bg-surface-container-low border border-outline-variant rounded-lg p-2.5 mt-3 text-xs text-on-surface-variant leading-relaxed">
              Minta pelanggan memindai QRIS kasir dan membayar sesuai nominal di atas.
            </aside>
          </section>
        </article>

        {/* Manual Verification Info */}
        <section id="qris-countdown-timer-section" className="flex flex-col items-center gap-1 text-center w-full">
          <div className="flex items-center gap-2 text-on-surface text-xs font-medium">
            <Smartphone size={15} className="text-on-surface-variant shrink-0" aria-hidden="true" />
            <span>Periksa mutasi di HP Anda sebelum menekan konfirmasi</span>
          </div>
          <p className="text-xs text-on-surface-variant leading-relaxed">
            Transaksi tetap tertunda sampai pembayaran dikonfirmasi atau dibatalkan.
          </p>
        </section>

        {errorMsg && (
          <div
            id="qris-error-banner"
            role="alert"
            className="w-full flex items-start gap-2 rounded-xl border border-error/30 bg-error-container px-3.5 py-2.5 text-xs font-semibold text-on-error-container"
          >
            <AlertCircle size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
        )}
      </section>
    </ModalDialog>
  );
}
