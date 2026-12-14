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
            className="w-full bg-accent-green hover:bg-accent-green/90 text-white font-label-lg text-label-lg font-bold rounded-xl py-3 flex items-center justify-center gap-2 border border-emerald-600/30 transition-all active:scale-[0.98] disabled:opacity-50 cursor-pointer"
          >
            {confirming ? (
              <>
                <Loader2 size={20} className="animate-spin" />
                MENGONFIRMASI...
              </>
            ) : (
              <>
                <CheckCircle size={20} />
                KONFIRMASI MANUAL (SUDAH BAYAR)
              </>
            )}
          </button>

          <button
            id="btn-cancel-qris-transaction"
            type="button"
            onClick={handleCancel}
            disabled={cancelling || confirming}
            className="w-full bg-error-container hover:bg-error-container/90 text-on-error-container font-label-lg text-label-lg font-bold rounded-xl py-3 flex items-center justify-center gap-2 border border-error transition-all disabled:opacity-50 cursor-pointer"
          >
            {cancelling ? (
              <>
                <Loader2 size={20} className="animate-spin" />
                MEMBATALKAN...
              </>
            ) : (
              <>
                <XCircle size={20} />
                BATALKAN TRANSAKSI
              </>
            )}
          </button>
        </div>
      }
    >
      <section id="qris-payment-card" className="flex flex-col items-center gap-4">
        {/* QRIS Card Container */}
        <article id="qris-code-article" className="w-full bg-white rounded-xl p-4 flex flex-col items-center shadow-inner border border-outline/10 text-black">
          <header id="qris-brand-header" className="w-full flex justify-between items-center border-b border-gray-100 pb-2 mb-3">
            <div className="flex items-center gap-1">
              <span className="text-[14px] font-black tracking-tighter text-red-600">QR</span>
              <span className="text-[14px] font-black tracking-tighter text-slate-900">IS</span>
              <span className="text-[9px] bg-red-600 text-white font-bold px-1 rounded ml-1">GPN</span>
            </div>
            {storeSettings.qris_nmid && (
              <div className="text-right">
                <div id="qris-nmid" className="text-[10px] font-bold text-gray-500">
                  NMID : {storeSettings.qris_nmid}
                </div>
              </div>
            )}
          </header>

          <h3 id="qris-merchant-name" className="font-bold text-sm uppercase tracking-wide text-gray-800 text-center w-full">
            {storeSettings.store_name.toUpperCase()}
          </h3>
          {storeSettings.store_address && (
            <address id="qris-merchant-address" className="text-xs text-gray-500 text-center mt-0.5 mb-2 not-italic">
              {storeSettings.store_address}
            </address>
          )}

          {storeSettings.qris_image_data ? (
            <div className="my-2 p-2 rounded-xl border border-gray-200 bg-white">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                id="qris-merchant-image"
                src={storeSettings.qris_image_data}
                alt={`Kode QRIS ${storeSettings.store_name}`}
                className="w-48 h-48 object-contain"
              />
            </div>
          ) : (
            <p className="text-sm text-center text-gray-700 py-3">Gunakan QRIS fisik yang terpasang di kasir.</p>
          )}

          {/* Amount to pay */}
          <section id="qris-amount-summary-section" className="w-full text-center mt-3 border-t border-dashed border-gray-200 pt-3">
            {sale.split_qris_amount !== undefined && sale.split_qris_amount > 0 ? (
              <>
                <div className="flex justify-between items-center text-xs text-gray-600 mb-1">
                  <span>Nominal Tunai:</span>
                  <output id="qris-split-cash-output" className="font-bold text-gray-800">Rp {sale.split_cash_amount?.toLocaleString('id-ID')}</output>
                </div>
                <div className="flex justify-between items-center text-xs text-gray-600 border-b border-gray-100 pb-2 mb-2">
                  <span>Total Transaksi:</span>
                  <output id="qris-split-total-output" className="font-semibold text-gray-800">Rp {sale.total_amount.toLocaleString('id-ID')}</output>
                </div>
                <div className="text-xs text-gray-500 uppercase tracking-wide">Nominal Transfer QRIS</div>
                <output id="qris-split-transfer-output" className="font-mono text-3xl font-extrabold text-[#008080] mt-1 tracking-tight block">
                  Rp {sale.split_qris_amount.toLocaleString('id-ID')}
                </output>
              </>
            ) : sale.change_given !== undefined && sale.change_given > 0 ? (
              <>
                <div className="flex justify-between items-center text-xs text-gray-600 mb-1">
                  <span>Total Belanja:</span>
                  <output id="qris-total-amount-output" className="font-bold text-gray-800">Rp {sale.total_amount.toLocaleString('id-ID')}</output>
                </div>
                <div className="text-xs text-gray-500 uppercase tracking-wide mt-1">Nominal Transfer QRIS</div>
                <output id="qris-transfer-amount-output" className="font-mono text-3xl font-extrabold text-[#008080] mt-0.5 tracking-tight block">
                  Rp {(sale.payment_received || sale.total_amount).toLocaleString('id-ID')}
                </output>
                <div id="qris-cash-change-alert-card" className="mt-2 bg-[#DCFCE7] border border-[#0F766E]/25 rounded-lg p-2.5 flex flex-col items-center">
                  <div className="flex items-center justify-between w-full text-xs font-bold text-[#065F46]">
                    <span className="inline-flex items-center gap-1.5"><Banknote size={14} /> Kembalian Tunai:</span>
                    <output id="qris-cash-change-amount-output" className="font-mono text-base font-extrabold text-[#065F46]">Rp {sale.change_given.toLocaleString('id-ID')}</output>
                  </div>
                  <p id="qris-cash-change-instruction" className="text-xs text-[#065F46] font-medium mt-0.5 text-center">
                    Serahkan Rp {sale.change_given.toLocaleString('id-ID')} uang tunai dari laci kasir ke pelanggan.
                  </p>
                </div>
              </>
            ) : (
              <>
                <div className="text-xs text-gray-500 uppercase tracking-wide">Total Nominal Transfer</div>
                <output id="qris-direct-total-output" className="font-mono text-3xl font-extrabold text-[#008080] mt-1 tracking-tight block">
                  Rp {sale.total_amount.toLocaleString('id-ID')}
                </output>
              </>
            )}

            <aside id="qris-customer-instruction-aside" className="bg-[#E0F2F2] border border-[#14B8A6]/40 rounded-lg p-2.5 mt-2 text-xs text-[#044A4D] font-semibold leading-relaxed">
              Minta pelanggan untuk men-scan QRIS statis di kasir dan bayar sesuai nominal di atas.
            </aside>
          </section>
        </article>

        {/* Manual Verification Info */}
        <section id="qris-countdown-timer-section" className="flex flex-col items-center gap-1 text-center w-full">
          <div className="flex items-center gap-2 text-on-surface-variant text-xs font-semibold">
            <Smartphone size={16} className="text-primary" />
            <span>Periksa mutasi di HP Anda, kemudian klik konfirmasi:</span>
          </div>
          <p className="text-body-sm text-on-surface-variant">Transaksi tetap tertunda sampai pembayaran dikonfirmasi atau dibatalkan. Periksa mutasi sebelum membatalkan.</p>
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
