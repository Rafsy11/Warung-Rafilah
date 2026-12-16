"use client";

import React, { useState, useCallback } from 'react';
import { Wallet, History, AlertCircle, Loader2 } from 'lucide-react';
import type { SessionHistory } from '@/types/api';
import { useDeferredEffect } from '@/lib/useDeferredEffect';

interface TabProps {
  onToast: (msg: string, type: 'success' | 'error' | 'info') => void;
}

interface FloatLedgerEntry {
  id: string;
  entry_type: string;
  amount: string;
  balance_after: string;
  note: string | null;
  created_at: string;
}

/**
 * Cashier shift reconciliation table displaying starting cash, expected cash,
 * physical drawer count, and variance per shift.
 *
 * @param props.onToast Toast notification handler
 * @example <SessionsTab onToast={showToast} />
 */
export function SessionsTab({ onToast }: TabProps) {
  const [sessions, setSessions] = useState<SessionHistory[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(false);

  const fetchSessions = useCallback(async () => {
    setLoadingSessions(true);
    try {
      const res = await fetch('/api/cashier-sessions');
      if (res.ok) {
        const data = await res.json();
        setSessions(data.items || []);
      } else {
        onToast('Gagal memuat riwayat sesi kasir.', 'error');
      }
    } catch {
      onToast('Koneksi database bermasalah.', 'error');
    } finally {
      setLoadingSessions(false);
    }
  }, [onToast]);

  useDeferredEffect(() => {
    fetchSessions();
  }, [fetchSessions]);

  return (
    <div className="flex-1 flex flex-col bg-surface-container rounded-xl border border-outline-variant p-4 overflow-hidden">
      <div className="flex justify-between items-center mb-4 shrink-0">
        <div className="flex items-center gap-2">
          <Wallet size={18} className="text-on-surface-variant" aria-hidden="true" />
          <h2 className="text-base sm:text-lg font-heading font-semibold text-on-surface">
            Riwayat Shift &amp; Rekonsiliasi Kasir
          </h2>
        </div>
        <button
          type="button"
          onClick={fetchSessions}
          disabled={loadingSessions}
          className="bg-surface-container-high border border-outline-variant text-on-surface text-xs font-semibold rounded-lg px-3.5 py-2 hover:bg-surface-container-highest transition-colors disabled:opacity-40 cursor-pointer"
        >
          {loadingSessions ? 'Memuat...' : 'Muat Ulang'}
        </button>
      </div>

      <div tabIndex={0} role="region" aria-label="Tabel riwayat shift dan rekonsiliasi kasir" className="flex-1 responsive-table-region border border-outline-variant rounded-lg bg-surface-dim">
        {loadingSessions ? (
          <div className="flex items-center justify-center h-48 text-on-surface-variant text-xs">
            <Loader2 size={20} className="animate-spin mr-2" aria-hidden="true" /> Memuat riwayat sesi...
          </div>
        ) : sessions.length === 0 ? (
          <div className="flex items-center justify-center h-48 text-on-surface-variant text-sm">
            Belum ada catatan sesi kasir.
          </div>
        ) : (
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-surface-container border-b border-outline-variant text-xs font-medium text-on-surface-variant sticky top-0 z-10">
                <th className="p-3 pl-4">Waktu buka / tutup</th>
                <th className="p-3">Kasir</th>
                <th className="p-3">Modal awal</th>
                <th className="p-3">Penjualan tunai</th>
                <th className="p-3">Kas seharusnya</th>
                <th className="p-3">Uang fisik</th>
                <th className="p-3">Selisih</th>
                <th className="p-3">Status</th>
                <th className="p-3">Catatan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-outline-variant/40">
              {sessions.map(s => (
                <tr key={s.id} className="hover:bg-surface-container-high/50 transition-colors">
                  <td className="p-3 pl-4 text-on-surface-variant text-[11px] font-mono leading-snug tabular-nums whitespace-nowrap">
                    <div>
                      <span className="text-success font-semibold">Buka:</span> {new Date(s.opened_at).toLocaleDateString('id-ID')} {new Date(s.opened_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                    </div>
                    {s.closed_at && (
                      <div>
                        <span className="text-error font-semibold">Tutup:</span> {new Date(s.closed_at).toLocaleDateString('id-ID')} {new Date(s.closed_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                      </div>
                    )}
                  </td>
                  <td className="p-3 font-semibold text-on-surface">{s.cashier_name}</td>
                  <td className="p-3 font-mono text-xs text-on-surface tabular-nums">Rp {Number(s.starting_cash).toLocaleString('id-ID')}</td>
                  <td className="p-3 font-mono text-xs font-medium text-success tabular-nums">Rp {Number(s.total_cash_sales).toLocaleString('id-ID')}</td>
                  <td className="p-3 font-mono text-xs text-on-surface tabular-nums">Rp {Number(s.expected_cash).toLocaleString('id-ID')}</td>
                  <td className="p-3 font-mono text-xs text-on-surface tabular-nums">
                    {s.status === 'open' ? '—' : `Rp ${Number(s.actual_cash).toLocaleString('id-ID')}`}
                  </td>
                  <td className="p-3">
                    {s.status === 'open' ? (
                      <span className="text-on-surface-variant">—</span>
                    ) : (
                      <span className={`font-mono text-xs font-semibold tabular-nums ${
                        Number(s.cash_difference) === 0
                          ? 'text-success'
                          : Number(s.cash_difference) > 0
                            ? 'text-warning'
                            : 'text-error'
                      }`}>
                        {Number(s.cash_difference) === 0
                          ? 'Pas'
                          : Number(s.cash_difference) > 0
                            ? `+ Rp ${Number(s.cash_difference).toLocaleString('id-ID')}`
                            : `- Rp ${Math.abs(Number(s.cash_difference)).toLocaleString('id-ID')}`}
                      </span>
                    )}
                  </td>
                  <td className="p-3">
                    <span className={`px-2 py-0.5 rounded text-[11px] font-medium border ${
                      s.status === 'open'
                        ? 'bg-success-container text-on-success-container border-success/25'
                        : 'bg-surface-container-high text-on-surface-variant border-outline-variant'
                    }`}>
                      {s.status === 'open' ? 'Buka' : 'Tutup'}
                    </span>
                  </td>
                  <td className="p-3 text-on-surface-variant max-w-xs truncate" title={s.notes || ''}>
                    {s.notes || '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

/**
 * Opt-in PPOB/digital agent float deposit, withdrawal, and ledger history panel.
 *
 * @param props.onToast Toast notification handler
 * @example <FloatTab onToast={showToast} />
 */
export function FloatTab({ onToast }: TabProps) {
  const [floatBalance, setFloatBalance] = useState<number | null>(null);
  const [loadingFloat, setLoadingFloat] = useState(false);
  const [adjustFloatAmount, setAdjustFloatAmount] = useState('');
  const [adjustFloatType, setAdjustFloatType] = useState<'deposit_in' | 'deposit_out'>('deposit_in');
  const [adjustFloatNote, setAdjustFloatNote] = useState('');
  const [adjustFloatError, setAdjustFloatError] = useState('');
  const [floatLedger, setFloatLedger] = useState<FloatLedgerEntry[]>([]);
  const [loadingLedger, setLoadingLedger] = useState(false);
  const [saving, setSaving] = useState(false);

  const fetchFloatBalance = useCallback(async () => {
    setLoadingFloat(true);
    try {
      const res = await fetch('/api/agent/float-balance');
      if (res.ok) {
        const data = await res.json();
        setFloatBalance(Number(data.balance));
      }
    } catch {
      onToast('Gagal memuat saldo float.', 'error');
    } finally {
      setLoadingFloat(false);
    }
  }, [onToast]);

  const fetchFloatLedger = useCallback(async () => {
    setLoadingLedger(true);
    try {
      const res = await fetch('/api/agent/float-ledger');
      if (res.ok) {
        const data = await res.json();
        setFloatLedger(data.items || []);
      }
    } catch {
      // silent ledger refresh
    } finally {
      setLoadingLedger(false);
    }
  }, []);

  useDeferredEffect(() => {
    fetchFloatBalance();
    fetchFloatLedger();
  }, [fetchFloatBalance, fetchFloatLedger]);

  const handleSubmitFloatAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    const amountNum = parseFloat(adjustFloatAmount);
    if (Number.isNaN(amountNum) || amountNum <= 0) {
      setAdjustFloatError('Nominal penyesuaian harus valid dan lebih dari 0.');
      return;
    }

    setSaving(true);
    setAdjustFloatError('');

    const finalAmount = adjustFloatType === 'deposit_in' ? amountNum : -amountNum;

    try {
      const res = await fetch('/api/agent/float-balance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: finalAmount,
          note: adjustFloatNote.trim() || undefined,
        }),
      });

      if (res.ok) {
        const data = await res.json();
        onToast(
          adjustFloatType === 'deposit_in'
            ? `Berhasil menambah saldo float sebesar Rp ${amountNum.toLocaleString('id-ID')}.`
            : `Berhasil mengurangi saldo float sebesar Rp ${amountNum.toLocaleString('id-ID')}.`,
          'success'
        );
        setAdjustFloatAmount('');
        setAdjustFloatNote('');
        setFloatBalance(data.newBalance);
        fetchFloatLedger();
      } else {
        const err = await res.json();
        setAdjustFloatError(err.error?.message || 'Gagal menyimpan penyesuaian saldo.');
      }
    } catch {
      setAdjustFloatError('Koneksi database bermasalah.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex-1 min-w-0 flex flex-col lg:flex-row gap-3.5 overflow-y-auto lg:overflow-hidden h-full">
      {/* LEFT: Float adjustment form */}
      <div className="w-full lg:w-96 shrink-0 flex flex-col bg-surface-container-lowest rounded-xl border border-outline-variant p-4 overflow-y-auto">
        <div className="flex items-center gap-2 mb-4 shrink-0">
          <Wallet size={18} className="text-on-surface-variant" aria-hidden="true" />
          <h2 className="text-base font-heading font-semibold text-on-surface">
            Kelola Saldo Agen
          </h2>
        </div>

        <div className="bg-surface-dim border border-outline-variant rounded-xl p-4 mb-4 flex flex-col gap-1">
          <span className="text-xs font-medium text-on-surface-variant">Saldo float saat ini</span>
          <div className="flex items-baseline gap-1 text-on-surface">
            <span className="text-xs font-medium text-on-surface-variant">Rp</span>
            <span className="font-mono text-2xl font-bold leading-none tracking-tight tabular-nums">
              {loadingFloat ? '...' : floatBalance === null ? '—' : floatBalance.toLocaleString('id-ID')}
            </span>
          </div>
        </div>

        <form onSubmit={handleSubmitFloatAdjustment} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-medium text-on-surface-variant">
              Tipe penyesuaian saldo *
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setAdjustFloatType('deposit_in')}
                className={`border rounded-lg py-2 px-2 text-xs transition-colors cursor-pointer ${
                  adjustFloatType === 'deposit_in'
                    ? 'bg-surface-container-highest border-outline text-on-surface font-semibold'
                    : 'bg-surface-dim border-outline-variant text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface font-medium'
                }`}
              >
                Tambah saldo
              </button>
              <button
                type="button"
                onClick={() => setAdjustFloatType('deposit_out')}
                className={`border rounded-lg py-2 px-2 text-xs transition-colors cursor-pointer ${
                  adjustFloatType === 'deposit_out'
                    ? 'bg-surface-container-highest border-outline text-on-surface font-semibold'
                    : 'bg-surface-dim border-outline-variant text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface font-medium'
                }`}
              >
                Tarik saldo
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-medium text-on-surface-variant">
              Nominal perubahan saldo *
            </label>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant text-xs font-medium">Rp</span>
              <input
                type="number"
                placeholder="0"
                min={0}
                step={1000}
                value={adjustFloatAmount}
                onChange={e => setAdjustFloatAmount(e.target.value)}
                className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 pl-9 text-on-surface text-sm font-mono focus:border-primary outline-none transition-colors [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
                required
                disabled={saving}
              />
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-medium text-on-surface-variant">
              Catatan mutasi
            </label>
            <textarea
              placeholder="Contoh: Deposit bank tunai, tarik kas darurat, koreksi selisih, dll."
              value={adjustFloatNote}
              onChange={e => setAdjustFloatNote(e.target.value)}
              className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-on-surface text-sm focus:border-primary outline-none transition-colors h-20 resize-none"
              disabled={saving}
            />
          </div>

          {adjustFloatError && (
            <div role="alert" className="flex items-center gap-2 bg-error-container text-on-error-container border border-error/25 rounded-lg p-3 text-xs font-medium">
              <AlertCircle size={15} className="shrink-0" aria-hidden="true" />
              <span>{adjustFloatError}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={saving || !adjustFloatAmount}
            className="bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold rounded-lg py-2.5 flex items-center justify-center gap-2 transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          >
            {saving ? (
              <><Loader2 size={16} className="animate-spin" /> Menyimpan...</>
            ) : (
              'Simpan Perubahan'
            )}
          </button>
        </form>
      </div>

      {/* RIGHT: Ledger history */}
      <div className="flex-1 flex flex-col bg-surface-container rounded-xl border border-outline-variant p-4 overflow-hidden">
        <div className="flex justify-between items-center mb-4 shrink-0">
          <div className="flex items-center gap-2">
            <History size={18} className="text-on-surface-variant" aria-hidden="true" />
            <h2 className="text-base sm:text-lg font-heading font-semibold text-on-surface">
              Riwayat Mutasi Saldo Float
            </h2>
          </div>
          <button
            type="button"
            onClick={fetchFloatLedger}
            disabled={loadingLedger}
            className="bg-surface-container-high border border-outline-variant text-on-surface text-xs font-semibold rounded-lg px-3.5 py-2 hover:bg-surface-container-highest transition-colors disabled:opacity-40 cursor-pointer"
          >
            {loadingLedger ? 'Memuat...' : 'Muat Ulang'}
          </button>
        </div>

        <div tabIndex={0} role="region" aria-label="Tabel riwayat mutasi saldo float" className="flex-1 responsive-table-region border border-outline-variant rounded-lg bg-surface-dim">
          {loadingLedger ? (
            <div className="flex items-center justify-center h-48 text-on-surface-variant text-xs">
              <Loader2 size={20} className="animate-spin mr-2" aria-hidden="true" /> Memuat riwayat mutasi...
            </div>
          ) : floatLedger.length === 0 ? (
            <div className="flex items-center justify-center h-48 text-on-surface-variant text-sm">
              Belum ada catatan mutasi saldo float.
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-surface-container border-b border-outline-variant text-xs font-medium text-on-surface-variant sticky top-0 z-10">
                  <th className="p-3 pl-4">Waktu</th>
                  <th className="p-3">Tipe</th>
                  <th className="p-3 text-right">Jumlah</th>
                  <th className="p-3 text-right">Saldo akhir</th>
                  <th className="p-3">Keterangan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant/40">
                {floatLedger.map(e => (
                  <tr key={e.id} className="hover:bg-surface-container-high/50 transition-colors">
                    <td className="p-3 pl-4 text-on-surface-variant text-[11px] font-mono leading-snug tabular-nums whitespace-nowrap">
                      <div>{new Date(e.created_at).toLocaleDateString('id-ID')}</div>
                      <div>{new Date(e.created_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}</div>
                    </td>
                    <td className="p-3">
                      <span className={`px-2 py-0.5 rounded text-[11px] font-medium border ${
                        e.entry_type === 'deposit_in' || e.entry_type === 'commission_earned'
                          ? 'bg-success-container text-on-success-container border-success/25'
                          : 'bg-warning-container text-on-warning-container border-warning/25'
                      }`}>
                        {e.entry_type === 'deposit_in'
                          ? 'Deposit masuk'
                          : e.entry_type === 'deposit_out'
                            ? 'Penarikan'
                            : e.entry_type === 'commission_earned'
                              ? 'Komisi'
                              : e.entry_type === 'settlement'
                                ? 'Pelunasan'
                                : 'Penyesuaian'}
                      </span>
                    </td>
                    <td className={`p-3 text-right font-semibold font-mono tabular-nums ${
                      e.entry_type === 'deposit_in' || e.entry_type === 'commission_earned' ? 'text-success' : 'text-error'
                    }`}>
                      {e.entry_type === 'deposit_in' || e.entry_type === 'commission_earned' ? '+' : '-'}{Number(e.amount).toLocaleString('id-ID')}
                    </td>
                    <td className="p-3 text-right font-mono font-semibold text-on-surface tabular-nums">
                      Rp {Number(e.balance_after).toLocaleString('id-ID')}
                    </td>
                    <td className="p-3 text-on-surface-variant max-w-xs truncate" title={e.note || ''}>
                      {e.note || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
