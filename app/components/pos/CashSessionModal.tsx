"use client";

import React, { useState } from 'react';
import { Wallet, AlertCircle, CheckCircle2, Loader2, LogOut } from 'lucide-react';
import ModalDialog from '@/components/ui/ModalDialog';

interface CashSession {
  id: string;
  cashier_id: string;
  opened_at: string;
  starting_cash: string;
  status: 'open' | 'closed';
}

interface ClosedSessionSummary {
  startingCash: number;
  cashSales: number;
  qrisSales: number;
  transferSales: number;
  totalCashIn: number;
  totalCashOut: number;
  totalCashOpex: number;
  totalVoidedSales: number;
  expectedCash: number;
  actualCash: number;
  cashDifference: number;
}

interface CashSessionModalProps {
  mode: 'open' | 'close';
  onSuccess: (session: CashSession | null) => void;
  onClose?: () => void;
  onSwitchToAdmin?: () => void;
  onLogout?: () => void;
  logoutIntent?: boolean;
  loggingOut?: boolean;
}

export default function CashSessionModal({
  mode,
  onSuccess,
  onClose,
  onSwitchToAdmin,
  onLogout,
  logoutIntent = false,
  loggingOut = false,
}: CashSessionModalProps) {
  const [amount, setAmount] = useState('');
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [closedSummary, setClosedSummary] = useState<ClosedSessionSummary | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const val = parseFloat(amount);
    if (isNaN(val) || val < 0) {
      setError(
        mode === 'open'
          ? 'Modal awal harus berupa angka valid dan tidak negatif.'
          : 'Uang fisik laci harus berupa angka valid dan tidak negatif.'
      );
      return;
    }

    setLoading(true);
    setError('');

    try {
      const url = mode === 'open' ? '/api/cashier-sessions/open' : '/api/cashier-sessions/close';
      const payload = mode === 'open'
        ? { startingCash: val }
        : { actualCash: val, notes: notes.trim() || undefined };

      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json();

      if (res.ok) {
        if (mode === 'open') {
          onSuccess(data.session);
        } else {
          setClosedSummary({
            startingCash: Number(data.session?.starting_cash ?? 0),
            cashSales: Number(data.session?.total_cash_sales ?? 0),
            qrisSales: Number(data.session?.total_qris_sales ?? 0),
            transferSales: Number(data.session?.total_transfer_sales ?? 0),
            totalCashIn: Number(data.session?.total_cash_in ?? 0),
            totalCashOut: Number(data.session?.total_cash_out ?? 0),
            totalCashOpex: Number(data.session?.total_cash_opex ?? 0),
            totalVoidedSales: Number(data.session?.total_voided_sales ?? 0),
            expectedCash: Number(data.session?.expected_cash ?? 0),
            actualCash: Number(data.session?.actual_cash ?? val),
            cashDifference: Number(data.session?.cash_difference ?? 0),
          });
        }
      } else {
        setError(data.error || 'Terjadi kesalahan sistem.');
      }
    } catch {
      setError('Koneksi bermasalah dengan server.');
    } finally {
      setLoading(false);
    }
  };

  const canDismiss = mode === 'close' && !closedSummary && !loading && Boolean(onClose);

  return (
    <ModalDialog
      id="cash-session-dialog"
      open
      onClose={() => {
        if (canDismiss && onClose) onClose();
      }}
      dismissible={canDismiss}
      title={
        closedSummary
          ? 'Rekonsiliasi Penutupan Shift'
          : mode === 'open'
            ? 'Buka Sesi Kasir'
            : 'Tutup Sesi (Rekonsiliasi Kas)'
      }
      icon={closedSummary ? <CheckCircle2 size={18} className="text-success" aria-hidden="true" /> : <Wallet size={18} aria-hidden="true" />}
      maxWidth="28rem"
      footer={
        closedSummary ? (
          <div className="w-full flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <button
              id="btn-session-closed-open-new"
              type="button"
              disabled={loggingOut}
              onClick={() => onSuccess(null)}
              className={`font-semibold text-xs sm:text-sm rounded-lg px-4 py-2.5 transition-colors cursor-pointer disabled:opacity-50 ${
                logoutIntent && onLogout
                  ? 'bg-surface-container-highest border border-outline-variant text-on-surface hover:bg-surface-container-high'
                  : 'bg-primary hover:bg-primary-hover text-on-primary'
              }`}
            >
              Buka Shift Baru
            </button>
            {onLogout && (
              <button
                id="btn-session-closed-logout"
                type="button"
                autoFocus={logoutIntent}
                disabled={loggingOut}
                onClick={onLogout}
                className={`font-semibold text-xs sm:text-sm rounded-lg px-4 py-2.5 inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 ${
                  logoutIntent
                    ? 'bg-primary hover:bg-primary-hover text-on-primary'
                    : 'bg-surface-container-highest border border-outline-variant text-on-surface hover:bg-surface-container-high'
                }`}
              >
                {loggingOut ? (
                  <Loader2 size={15} className="animate-spin" aria-hidden="true" />
                ) : (
                  <LogOut size={15} aria-hidden="true" />
                )}
                <span>Selesai &amp; Keluar Akun</span>
              </button>
            )}
          </div>
        ) : (
          <div className="w-full flex flex-wrap items-center justify-end gap-2">
            {mode === 'open' && onLogout && (
              <button
                id="btn-session-open-logout"
                type="button"
                onClick={onLogout}
                disabled={loading || loggingOut}
                className="mr-auto inline-flex items-center gap-1.5 bg-transparent hover:bg-error-container hover:text-on-error-container border border-outline-variant text-on-surface-variant text-xs font-semibold rounded-lg px-3.5 py-2.5 transition-colors cursor-pointer disabled:opacity-50"
              >
                {loggingOut ? (
                  <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                ) : (
                  <LogOut size={14} aria-hidden="true" />
                )}
                <span>Keluar Akun</span>
              </button>
            )}
            {mode === 'open' && onSwitchToAdmin && (
              <button
                id="btn-open-admin-without-shift"
                type="button"
                onClick={onSwitchToAdmin}
                disabled={loading || loggingOut}
                className="bg-surface-container-highest border border-outline-variant text-on-surface text-xs font-semibold rounded-lg px-4 py-2.5 hover:bg-surface-container-high transition-colors cursor-pointer"
              >
                Kelola Admin Saja
              </button>
            )}
            {mode === 'close' && onClose && (
              <button
                id="btn-cancel-cash-session"
                type="button"
                onClick={onClose}
                className="bg-surface-container-highest border border-outline-variant text-on-surface text-xs font-semibold rounded-lg px-4 py-2.5 hover:bg-surface-container-high transition-colors cursor-pointer"
                disabled={loading || loggingOut}
              >
                Batal
              </button>
            )}
            <button
              id="btn-submit-cash-session"
              type="submit"
              form="cash-session-form"
              disabled={loading || loggingOut}
              className="bg-primary hover:bg-primary-hover text-on-primary text-xs font-bold rounded-lg px-5 py-2.5 flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            >
              {loading ? (
                <Loader2 size={16} className="animate-spin" />
              ) : mode === 'open' ? (
                'Buka Shift Baru'
              ) : (
                <>
                  <LogOut size={15} /> Tutup Shift Kasir
                </>
              )}
            </button>
          </div>
        )
      }
    >
      {closedSummary ? (
        <div id="cash-session-close-summary" className="flex flex-col gap-4">
          <div
            role="status"
            className="flex items-center gap-2.5 rounded-xl border border-success/30 bg-success-container px-3.5 py-2.5 text-xs font-semibold text-on-success-container"
          >
            <CheckCircle2 size={16} className="shrink-0" aria-hidden="true" />
            <span>Shift kasir berhasil ditutup dan tercatat.</span>
          </div>

          <dl className="flex flex-col gap-2 rounded-xl border border-outline-variant bg-surface-dim p-4 text-xs">
            <div className="flex items-center justify-between gap-4">
              <dt className="text-on-surface-variant">Modal Awal</dt>
              <dd className="font-mono tabular-nums text-on-surface">
                Rp {closedSummary.startingCash.toLocaleString('id-ID')}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt className="text-on-surface-variant">Penjualan Tunai</dt>
              <dd className="font-mono tabular-nums text-success">
                + Rp {closedSummary.cashSales.toLocaleString('id-ID')}
              </dd>
            </div>
            {closedSummary.totalCashIn > 0 && (
              <div className="flex items-center justify-between gap-4">
                <dt className="text-on-surface-variant">Kas Masuk Laci</dt>
                <dd className="font-mono tabular-nums text-success">
                  + Rp {closedSummary.totalCashIn.toLocaleString('id-ID')}
                </dd>
              </div>
            )}
            {closedSummary.totalCashOut > 0 && (
              <div className="flex items-center justify-between gap-4">
                <dt className="text-on-surface-variant">Kas Keluar Laci</dt>
                <dd className="font-mono tabular-nums text-error">
                  - Rp {closedSummary.totalCashOut.toLocaleString('id-ID')}
                </dd>
              </div>
            )}
            {closedSummary.totalCashOpex > 0 && (
              <div className="flex items-center justify-between gap-4">
                <dt className="text-on-surface-variant">OPEX Tunai Laci</dt>
                <dd className="font-mono tabular-nums text-error">
                  - Rp {closedSummary.totalCashOpex.toLocaleString('id-ID')}
                </dd>
              </div>
            )}
            <div className="border-t border-outline-variant/70 pt-2 flex items-center justify-between gap-4 text-sm">
              <dt className="text-on-surface-variant font-medium">Kas Seharusnya</dt>
              <dd className="font-mono font-semibold tabular-nums text-on-surface">
                Rp {closedSummary.expectedCash.toLocaleString('id-ID')}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4 text-sm">
              <dt className="text-on-surface-variant font-medium">Kas Fisik Aktual</dt>
              <dd className="font-mono font-semibold tabular-nums text-on-surface">
                Rp {closedSummary.actualCash.toLocaleString('id-ID')}
              </dd>
            </div>
            <div className="border-t border-outline-variant pt-2 flex items-center justify-between gap-4 text-sm">
              <dt className="text-on-surface font-semibold">Selisih Kas</dt>
              <dd
                className={`font-mono font-bold tabular-nums ${
                  closedSummary.cashDifference === 0
                    ? 'text-success'
                    : closedSummary.cashDifference < 0
                      ? 'text-error'
                      : 'text-warning'
                }`}
              >
                {closedSummary.cashDifference > 0 ? '+' : ''}
                Rp {closedSummary.cashDifference.toLocaleString('id-ID')}
              </dd>
            </div>
            <div className="border-t border-outline-variant/70 pt-2 mt-1 flex flex-col gap-1.5 text-xs">
              <div className="flex items-center justify-between gap-4">
                <dt className="text-on-surface-variant">Penjualan QRIS</dt>
                <dd className="font-mono tabular-nums text-on-surface">
                  Rp {closedSummary.qrisSales.toLocaleString('id-ID')}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-on-surface-variant">Penjualan Transfer / EDC</dt>
                <dd className="font-mono tabular-nums text-on-surface">
                  Rp {closedSummary.transferSales.toLocaleString('id-ID')}
                </dd>
              </div>
              {closedSummary.totalVoidedSales > 0 && (
                <div className="flex items-center justify-between gap-4">
                  <dt className="text-on-surface-variant">Total Void / Retur</dt>
                  <dd className="font-mono tabular-nums text-error">
                    Rp {closedSummary.totalVoidedSales.toLocaleString('id-ID')}
                  </dd>
                </div>
              )}
            </div>
          </dl>
        </div>
      ) : (
        <form id="cash-session-form" onSubmit={handleSubmit} className="flex flex-col gap-4">
          {mode === 'open' ? (
            <div className="flex flex-col gap-1.5">
              <label htmlFor="input-starting-cash" className="text-xs font-semibold text-on-surface-variant">
                Modal Awal di Laci Kasir *
              </label>
              <div className="relative">
                <span className="absolute left-3.5 top-3 text-sm text-on-surface-variant font-bold">Rp</span>
                <input
                  id="input-starting-cash"
                  type="text"
                  inputMode="numeric"
                  placeholder="Misal: 100.000"
                  value={amount ? Number(amount.replace(/[^0-9]/g, '')).toLocaleString('id-ID') : ''}
                  onChange={e => setAmount(e.target.value.replace(/[^0-9]/g, ''))}
                  className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3.5 py-2.5 pl-10 text-on-surface text-sm font-mono focus:border-primary outline-none transition-colors font-semibold"
                  autoFocus
                  required
                  disabled={loading}
                />
              </div>
              <p className="text-[0.6875rem] text-on-surface-variant leading-relaxed">
                Masukkan jumlah uang tunai awal di laci kasir untuk modal kembalian.
              </p>
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="input-actual-cash" className="text-xs font-semibold text-on-surface-variant">
                  Hitungan Uang Fisik Aktual di Laci *
                </label>
                <div className="relative">
                  <span className="absolute left-3.5 top-3 text-sm text-on-surface-variant font-bold">Rp</span>
                  <input
                    id="input-actual-cash"
                    type="text"
                    inputMode="numeric"
                    placeholder="Hitung semua uang tunai saat ini"
                    value={amount ? Number(amount.replace(/[^0-9]/g, '')).toLocaleString('id-ID') : ''}
                    onChange={e => setAmount(e.target.value.replace(/[^0-9]/g, ''))}
                    className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3.5 py-2.5 pl-10 text-on-surface text-sm font-mono focus:border-primary outline-none transition-colors font-semibold"
                    autoFocus
                    required
                    disabled={loading}
                  />
                </div>
                <p className="text-[0.6875rem] text-on-surface-variant leading-relaxed">
                  Hitung seluruh uang tunai fisik di laci kasir saat ini secara presisi.
                </p>
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="textarea-closing-notes" className="text-xs font-semibold text-on-surface-variant">
                  Catatan / Keterangan
                </label>
                <textarea
                  id="textarea-closing-notes"
                  placeholder="Opsional: Tulis alasan jika terjadi selisih kas..."
                  value={notes}
                  onChange={e => setNotes(e.target.value)}
                  className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3.5 py-2.5 text-on-surface text-sm focus:border-primary outline-none transition-colors h-20 resize-y"
                  disabled={loading}
                />
              </div>
            </>
          )}

          {error && (
            <div id="cash-session-error" role="alert" className="flex items-center gap-2 bg-error-container text-on-error-container rounded-lg p-3 text-xs border border-error/25">
              <AlertCircle size={16} className="shrink-0" />
              <span>{error}</span>
            </div>
          )}
        </form>
      )}
    </ModalDialog>
  );
}
