"use client";

import React, { useState } from 'react';
import { Wallet, AlertCircle, CheckCircle2, Loader2, LogOut } from 'lucide-react';

interface CashSession {
  id: string;
  cashier_id: string;
  opened_at: string;
  starting_cash: string;
  status: 'open' | 'closed';
}

interface ClosedSessionSummary {
  expectedCash: number;
  actualCash: number;
  cashDifference: number;
}

interface CashSessionModalProps {
  mode: 'open' | 'close';
  onSuccess: (session: CashSession | null) => void;
  onClose?: () => void;
}

export default function CashSessionModal({ mode, onSuccess, onClose }: CashSessionModalProps) {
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
          // Tampilkan ringkasan rekonsiliasi kas secara inline sebelum menutup dialog & membuka shift baru
          setClosedSummary({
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

  return (
    <dialog id="cash-session-dialog" open aria-modal="true" aria-labelledby="cash-session-title" className="fixed inset-0 bg-black/75 backdrop-blur-md z-[9999] flex items-center justify-center p-4 w-full h-full border-none">
      <section id="cash-session-card" className="bg-surface-container rounded-2xl border border-outline-variant p-6 w-full max-w-md shadow-2xl animate-in zoom-in-95 duration-200">
        <header id="cash-session-header" className="flex items-center gap-2.5 mb-4 border-b border-outline-variant/30 pb-3">
          <div className={`p-2 rounded-lg ${closedSummary ? 'bg-success-container text-on-success-container' : 'bg-secondary-container text-on-secondary-container'}`}>
            {closedSummary ? <CheckCircle2 size={20} /> : <Wallet size={20} />}
          </div>
          <h3 id="cash-session-title" className="font-headline-sm text-headline-sm text-on-surface font-bold">
            {closedSummary
              ? 'Rekonsiliasi Penutupan Shift'
              : mode === 'open'
                ? 'Buka Sesi Kasir'
                : 'Tutup Sesi (Rekonsiliasi Kas)'}
          </h3>
        </header>

        {closedSummary ? (
          <div id="cash-session-close-summary" className="flex flex-col gap-4">
            <div
              role="status"
              className="flex items-center gap-2.5 rounded-xl border border-success/30 bg-success-container px-3.5 py-2.5 text-xs font-semibold text-on-success-container"
            >
              <CheckCircle2 size={16} className="shrink-0" aria-hidden="true" />
              <span>Shift kasir berhasil ditutup dan tercatat.</span>
            </div>

            <dl className="flex flex-col gap-2.5 rounded-xl border border-outline-variant bg-surface-dim p-4">
              <div className="flex items-center justify-between gap-4 text-sm">
                <dt className="text-on-surface-variant font-medium">Expected Cash</dt>
                <dd className="font-mono font-bold tabular-nums text-on-surface">
                  Rp {closedSummary.expectedCash.toLocaleString('id-ID')}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4 text-sm">
                <dt className="text-on-surface-variant font-medium">Actual Cash</dt>
                <dd className="font-mono font-bold tabular-nums text-on-surface">
                  Rp {closedSummary.actualCash.toLocaleString('id-ID')}
                </dd>
              </div>
              <div className="border-t border-outline-variant pt-2.5 flex items-center justify-between gap-4 text-sm">
                <dt className="text-on-surface font-semibold">Selisih</dt>
                <dd
                  className={`font-mono font-extrabold tabular-nums ${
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
            </dl>

            <footer id="cash-session-summary-footer" className="flex justify-end border-t border-outline-variant/30 pt-4">
              <button
                id="btn-confirm-close-summary"
                type="button"
                autoFocus
                onClick={() => onSuccess(null)}
                className="w-full bg-primary hover:bg-primary-hover text-on-primary font-semibold text-sm rounded-lg px-5 py-2.5 transition-colors cursor-pointer"
              >
                Selesai &amp; Buka Shift Baru
              </button>
            </footer>
          </div>
        ) : (
        <form id="cash-session-form" onSubmit={handleSubmit} className="flex flex-col gap-4">
          {mode === 'open' ? (
            <div className="flex flex-col gap-1.5">
              <label htmlFor="input-starting-cash" className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider">
                Modal Awal di Laci Kasir (Cash Float) *
              </label>
              <div className="relative">
                <span className="absolute left-3.5 top-3 text-sm text-on-surface-variant font-bold">Rp</span>
                <input
                  id="input-starting-cash"
                  type="text"
                  placeholder="Misal: 100.000"
                  value={amount ? Number(amount.replace(/[^0-9]/g, '')).toLocaleString('id-ID') : ''}
                  onChange={e => setAmount(e.target.value.replace(/[^0-9]/g, ''))}
                  className="w-full bg-surface-dim border border-outline-variant rounded-xl px-3.5 py-3 pl-10 text-on-surface font-label-md text-label-md focus:border-secondary focus:ring-1 focus:ring-secondary outline-none transition-all font-semibold"
                  required
                  disabled={loading}
                />
              </div>
              <p className="text-[11px] text-on-surface-variant/70 leading-relaxed">
                Masukkan jumlah uang kertas/logam awal di dalam laci kasir untuk modal kembalian.
              </p>
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="input-actual-cash" className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider">
                  Hitungan Uang Fisik Aktual di Laci *
                </label>
                <div className="relative">
                  <span className="absolute left-3.5 top-3 text-sm text-on-surface-variant font-bold">Rp</span>
                  <input
                    id="input-actual-cash"
                    type="text"
                    placeholder="Hitung semua uang tunai saat ini"
                    value={amount ? Number(amount.replace(/[^0-9]/g, '')).toLocaleString('id-ID') : ''}
                    onChange={e => setAmount(e.target.value.replace(/[^0-9]/g, ''))}
                    className="w-full bg-surface-dim border border-outline-variant rounded-xl px-3.5 py-3 pl-10 text-on-surface font-label-md text-label-md focus:border-secondary focus:ring-1 focus:ring-secondary outline-none transition-all font-semibold"
                    required
                    disabled={loading}
                  />
                </div>
                <p className="text-[11px] text-on-surface-variant/70 leading-relaxed">
                  Harap hitung semua uang tunai fisik yang ada di laci saat ini secara presisi.
                </p>
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="textarea-closing-notes" className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider">
                  Catatan / Keterangan
                </label>
                <textarea
                  id="textarea-closing-notes"
                  placeholder="Opsional: Tulis alasan jika terjadi selisih kas..."
                  value={notes}
                  onChange={e => setNotes(e.target.value)}
                  className="w-full bg-surface-dim border border-outline-variant rounded-xl px-3.5 py-2.5 text-on-surface font-label-md text-label-md focus:border-secondary focus:ring-1 focus:ring-secondary outline-none transition-all h-20 resize-none"
                  disabled={loading}
                />
              </div>
            </>
          )}

          {error && (
            <div id="cash-session-error" className="flex items-center gap-2 bg-error-container text-on-error-container rounded-lg p-3 font-body-md text-body-md">
              <AlertCircle size={16} className="shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <footer id="cash-session-footer" className="flex justify-end gap-2 border-t border-outline-variant/30 pt-4 mt-2">
            {mode === 'close' && onClose && (
              <button
                id="btn-cancel-cash-session"
                type="button"
                onClick={onClose}
                className="bg-surface-container-highest border border-outline-variant text-on-surface font-label-md text-label-md rounded-lg px-4 py-2 hover:bg-surface-container-high transition-colors cursor-pointer"
                disabled={loading}
              >
                Batal
              </button>
            )}
            <button
              id="btn-submit-cash-session"
              type="submit"
              disabled={loading}
              className="bg-secondary-container hover:bg-secondary-container/85 text-on-secondary-container font-label-md text-label-md font-bold rounded-lg px-5 py-2.5 flex items-center gap-1.5 transition-all shadow-md cursor-pointer ml-auto"
            >
              {loading ? (
                <Loader2 size={16} className="animate-spin" />
              ) : mode === 'open' ? (
                'BUKA SHIFT BARU'
              ) : (
                <>
                  <LogOut size={16} /> TUTUP SHIFT KASIR
                </>
              )}
            </button>
          </footer>
        </form>
        )}
      </section>
    </dialog>
  );
}
