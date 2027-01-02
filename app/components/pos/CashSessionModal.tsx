"use client";

import React, { useEffect, useState } from 'react';
import { Wallet, AlertCircle, AlertTriangle, CheckCircle2, Loader2, LogOut } from 'lucide-react';
import ModalDialog from '@/components/ui/ModalDialog';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import { sanitizeNumericFieldInput } from '@/lib/pos/product-input-validation';
import { extractHttpResponseError } from '@/lib/api/client';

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
  earlyCloseAlert?: {
    title?: string;
    message: string;
    minutes_early?: number;
  } | null;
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
  const [expectedCashPreview, setExpectedCashPreview] = useState<number | null>(null);
  const [pendingClose, setPendingClose] = useState<{ actualCash: number; notes: string } | null>(null);
  const [confirmOpenLogout, setConfirmOpenLogout] = useState(false);
  const [confirmClosedLogout, setConfirmClosedLogout] = useState(false);

  useEffect(() => {
    if (mode !== 'close') return;
    let active = true;
    fetch('/api/cashier-sessions/cash-status', { cache: 'no-store' })
      .then(async res => {
        if (!res.ok) return;
        const data = (await res.json().catch(() => null)) as {
          active_session?: boolean;
          current_cash?: number;
        } | null;
        if (active && data?.active_session && typeof data.current_cash === 'number') {
          setExpectedCashPreview(data.current_cash);
        }
      })
      .catch(() => {
        // Non-fatal preview fetch; backend still computes authoritative expected cash on close
      });
    return () => {
      active = false;
    };
  }, [mode]);

  const executeSessionSubmit = async (val: number, noteText: string) => {
    setLoading(true);
    setError('');

    try {
      const url = mode === 'open' ? '/api/cashier-sessions/open' : '/api/cashier-sessions/close';
      const payload = mode === 'open'
        ? { startingCash: val }
        : { actualCash: val, notes: noteText || undefined };

      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json().catch(() => ({}));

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
            earlyCloseAlert: data.early_close_alert ?? null,
          });
        }
      } else if (res.status === 401) {
        const msg = extractHttpResponseError(res, data, 'Sesi Anda telah berakhir.').message;
        setError(msg);
        if (typeof window !== 'undefined' && window.location.pathname !== '/login') {
          window.location.href = '/login?reason=session_expired';
        }
      } else {
        setError(extractHttpResponseError(res, data, 'Terjadi kesalahan sistem.').message);
      }
    } catch {
      setError('Koneksi ke server terputus. Periksa jaringan Anda.');
    } finally {
      setLoading(false);
      setPendingClose(null);
    }
  };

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

    if (mode === 'close') {
      setError('');
      setPendingClose({ actualCash: val, notes: notes.trim() });
      return;
    }

    await executeSessionSubmit(val, '');
  };

  const canDismiss = mode === 'close' && !closedSummary && !loading && Boolean(onClose);

  return (
    <>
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
            {onSwitchToAdmin && (
              <button
                id="btn-session-closed-admin"
                type="button"
                disabled={loggingOut}
                onClick={onSwitchToAdmin}
                className="font-semibold text-xs sm:text-sm rounded-lg px-4 py-2.5 bg-surface-container-highest border border-outline-variant text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer disabled:opacity-50"
              >
                Kembali ke Admin
              </button>
            )}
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
                onClick={() => {
                  if (logoutIntent) {
                    onLogout();
                  } else {
                    setConfirmClosedLogout(true);
                  }
                }}
                className={`font-semibold text-xs sm:text-sm rounded-lg px-4 py-2.5 inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 ${
                  logoutIntent
                    ? 'bg-primary hover:bg-primary-hover text-on-primary'
                    : 'bg-transparent border border-outline-variant text-on-surface-variant hover:bg-error-container hover:text-on-error-container'
                }`}
              >
                {loggingOut ? (
                  <Loader2 size={15} className="animate-spin" aria-hidden="true" />
                ) : (
                  <LogOut size={15} aria-hidden="true" />
                )}
                <span>Keluar Akun</span>
              </button>
            )}
          </div>
        ) : (
          <div className="w-full flex flex-wrap items-center justify-end gap-2">
            {mode === 'open' && onLogout && (
              <button
                id="btn-session-open-logout"
                type="button"
                onClick={() => setConfirmOpenLogout(true)}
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

          {closedSummary.earlyCloseAlert && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-warning/40 bg-warning-container/70 px-3.5 py-2.5 text-xs text-on-warning-container"
            >
              <AlertTriangle size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
              <div className="min-w-0">
                <p className="font-semibold">
                  {closedSummary.earlyCloseAlert.title || 'Notifikasi Tutup Shift Lebih Awal'}
                </p>
                <p className="text-[0.6875rem] leading-snug mt-0.5">
                  {closedSummary.earlyCloseAlert.message}
                </p>
              </div>
            </div>
          )}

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
                <dt className="text-on-surface-variant">Biaya Operasional Tunai Laci</dt>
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
                  onChange={e => {
                    const res = sanitizeNumericFieldInput(e.target.value, {
                      kind: 'currency',
                      previousValue: amount,
                    });
                    setAmount(res.digits);
                    setError(res.warning ?? '');
                  }}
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
                    onChange={e => {
                      const res = sanitizeNumericFieldInput(e.target.value, {
                        kind: 'currency',
                        previousValue: amount,
                      });
                      setAmount(res.digits);
                      setError(res.warning ?? '');
                    }}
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

    <ConfirmDialog
      id="cash-session-close-confirm-dialog"
      open={Boolean(pendingClose)}
      title="Konfirmasi Tutup Shift Permanen"
      description="Pastikan hitungan uang fisik di laci sudah sesuai. Setelah shift ditutup, rekonsiliasi tidak dapat diubah kembali."
      details={
        pendingClose && (() => {
          const diff =
            expectedCashPreview !== null
              ? pendingClose.actualCash - expectedCashPreview
              : null;
          return (
            <div className="rounded-lg border border-outline-variant bg-surface-container-low p-3 text-xs space-y-1.5 text-on-surface tabular-nums">
              <div className="flex justify-between gap-2">
                <span className="text-on-surface-variant">Kas Diharapkan</span>
                <strong className="font-mono">
                  {expectedCashPreview !== null
                    ? `Rp ${Math.round(expectedCashPreview).toLocaleString('id-ID')}`
                    : 'Dihitung saat tutup'}
                </strong>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-on-surface-variant">Kas Fisik</span>
                <strong className="font-mono">
                  Rp {Math.round(pendingClose.actualCash).toLocaleString('id-ID')}
                </strong>
              </div>
              {diff !== null && (
                <div className="flex justify-between gap-2 border-t border-outline-variant pt-1">
                  <span className="text-on-surface-variant">Selisih Kas</span>
                  <strong
                    className={`font-mono ${
                      diff === 0 ? 'text-success' : diff < 0 ? 'text-error' : 'text-warning'
                    }`}
                  >
                    {diff > 0 ? '+' : ''}Rp {Math.round(diff).toLocaleString('id-ID')}
                  </strong>
                </div>
              )}
              {pendingClose.notes && (
                <div className="text-[11px] text-on-surface-variant border-t border-outline-variant pt-1 break-words">
                  Catatan: {pendingClose.notes}
                </div>
              )}
            </div>
          );
        })()
      }
      confirmLabel="Ya, Tutup Shift"
      tone="danger"
      busy={loading}
      onConfirm={() => {
        if (!pendingClose) return;
        void executeSessionSubmit(pendingClose.actualCash, pendingClose.notes);
      }}
      onCancel={() => setPendingClose(null)}
    />

    <ConfirmDialog
      id="cash-session-open-logout-confirm-dialog"
      open={confirmOpenLogout}
      title="Keluar Akun Sebelum Buka Shift?"
      description="Anda belum membuka shift kasir. Sesi akun akan ditutup dan keranjang lokal sementara di perangkat ini dapat dibersihkan."
      confirmLabel="Ya, Keluar"
      tone="danger"
      busy={loggingOut}
      onConfirm={() => {
        setConfirmOpenLogout(false);
        onLogout?.();
      }}
      onCancel={() => setConfirmOpenLogout(false)}
    />

    <ConfirmDialog
      id="cash-session-closed-logout-confirm-dialog"
      open={confirmClosedLogout}
      title="Keluar dari Akun?"
      description="Shift kasir sudah ditutup. Sesi akun Anda akan diakhiri dan Anda akan diarahkan ke halaman masuk."
      confirmLabel="Ya, Keluar"
      tone="danger"
      busy={loggingOut}
      onConfirm={() => {
        setConfirmClosedLogout(false);
        onLogout?.();
      }}
      onCancel={() => setConfirmClosedLogout(false)}
    />
    </>
  );
}
