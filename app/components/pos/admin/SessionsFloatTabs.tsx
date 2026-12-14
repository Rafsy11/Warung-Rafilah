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
          <Wallet size={20} className="text-secondary" />
          <h2 className="font-headline-sm text-headline-sm text-on-surface font-bold">
            Riwayat Shift &amp; Rekonsiliasi Kasir
          </h2>
        </div>
        <button
          type="button"
          onClick={fetchSessions}
          disabled={loadingSessions}
          className="bg-surface-container-highest border border-outline-variant text-on-surface font-label-md text-label-md rounded-lg px-4 py-2 hover:bg-surface-container-high transition-colors disabled:opacity-40 cursor-pointer"
        >
          {loadingSessions ? 'Loading...' : 'Refresh'}
        </button>
      </div>

      <div tabIndex={0} role="region" aria-label="Tabel riwayat shift dan rekonsiliasi kasir" className="flex-1 responsive-table-region border border-outline-variant/30 rounded-lg bg-surface-dim">
        {loadingSessions ? (
          <div className="flex items-center justify-center h-48 text-on-surface-variant">
            <Loader2 size={24} className="animate-spin mr-2" /> Memuat riwayat sesi...
          </div>
        ) : sessions.length === 0 ? (
          <div className="flex items-center justify-center h-48 text-on-surface-variant">
            Belum ada catatan sesi kasir.
          </div>
        ) : (
          <table className="w-full text-left border-collapse font-label-md text-label-md">
            <thead>
              <tr className="bg-surface-container border-b border-outline-variant font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider sticky top-0 z-10">
                <th className="p-3 pl-4">Waktu Buka / Tutup</th>
                <th className="p-3">Kasir</th>
                <th className="p-3">Modal Awal</th>
                <th className="p-3">Penjualan Cash</th>
                <th className="p-3">Expected Cash</th>
                <th className="p-3">Uang Fisik</th>
                <th className="p-3">Selisih</th>
                <th className="p-3">Status</th>
                <th className="p-3">Catatan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-outline-variant/20">
              {sessions.map(s => (
                <tr key={s.id} className="hover:bg-surface-container-high/40 transition-colors">
                  <td className="p-3 pl-4 text-on-surface-variant text-[11px] font-mono leading-none">
                    <span className="text-emerald-400 font-bold">Buka:</span> {new Date(s.opened_at).toLocaleDateString('id-ID')} {new Date(s.opened_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                    {s.closed_at && (
                      <>
                        <br />
                        <span className="text-error font-bold">Tutup:</span> {new Date(s.closed_at).toLocaleDateString('id-ID')} {new Date(s.closed_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                      </>
                    )}
                  </td>
                  <td className="p-3 font-semibold text-on-surface">{s.cashier_name}</td>
                  <td className="p-3 font-mono text-[11px]">Rp {Number(s.starting_cash).toLocaleString('id-ID')}</td>
                  <td className="p-3 font-mono text-[11px] text-emerald-400">Rp {Number(s.total_cash_sales).toLocaleString('id-ID')}</td>
                  <td className="p-3 font-mono text-[11px]">Rp {Number(s.expected_cash).toLocaleString('id-ID')}</td>
                  <td className="p-3 font-mono text-[11px]">
                    {s.status === 'open' ? '—' : `Rp ${Number(s.actual_cash).toLocaleString('id-ID')}`}
                  </td>
                  <td className="p-3">
                    {s.status === 'open' ? (
                      '—'
                    ) : (
                      <span className={`font-mono text-[11px] font-bold ${
                        Number(s.cash_difference) === 0
                          ? 'text-emerald-400'
                          : Number(s.cash_difference) > 0
                            ? 'text-primary'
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
                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                      s.status === 'open'
                        ? 'bg-primary-container/20 text-primary border border-primary/25'
                        : 'bg-surface-container-highest/60 text-on-surface-variant border border-outline-variant/30'
                    }`}>
                      {s.status}
                    </span>
                  </td>
                  <td className="p-3 text-on-surface-variant max-w-[150px] truncate" title={s.notes || ''}>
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
            ? `✓ Berhasil menambah saldo float sebesar Rp ${amountNum.toLocaleString('id-ID')}`
            : `✓ Berhasil mengurangi saldo float sebesar Rp ${amountNum.toLocaleString('id-ID')}`,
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
          <Wallet size={20} className="text-secondary" />
          <h2 className="font-headline-sm text-headline-sm text-on-surface font-bold">
            Kelola Saldo Agen
          </h2>
        </div>

        <div className="bg-surface-dim border border-outline-variant/60 rounded-xl p-4 mb-4 flex flex-col gap-1.5 shadow-inner">
          <span className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider">Saldo Float Saat Ini</span>
          <div className="flex items-baseline gap-1 text-primary">
            <span className="font-label-md text-label-md">Rp</span>
            <span className="font-display-price text-3xl font-bold leading-none tracking-tight">
              {loadingFloat ? '...' : floatBalance === null ? '—' : floatBalance.toLocaleString('id-ID')}
            </span>
          </div>
        </div>

        <form onSubmit={handleSubmitFloatAdjustment} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <label className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider">
              Tipe Penyesuaian Saldo *
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setAdjustFloatType('deposit_in')}
                className={`border rounded-lg py-2.5 font-label-md text-label-md font-bold transition-all cursor-pointer ${
                  adjustFloatType === 'deposit_in'
                    ? 'bg-primary-container border-primary text-on-primary-container shadow-sm'
                    : 'bg-surface-dim border-outline-variant text-on-surface-variant hover:bg-surface-container-high'
                }`}
              >
                Top Up (Tambah Saldo)
              </button>
              <button
                type="button"
                onClick={() => setAdjustFloatType('deposit_out')}
                className={`border rounded-lg py-2.5 font-label-md text-label-md font-bold transition-all cursor-pointer ${
                  adjustFloatType === 'deposit_out'
                    ? 'bg-secondary-container border-secondary text-on-secondary-container shadow-sm'
                    : 'bg-surface-dim border-outline-variant text-on-surface-variant hover:bg-surface-container-high'
                }`}
              >
                Withdraw (Kurang Saldo)
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider">
              Nominal Perubahan Saldo *
            </label>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant font-label-md text-label-md">Rp</span>
              <input
                type="number"
                placeholder="0"
                min={0}
                step={1000}
                value={adjustFloatAmount}
                onChange={e => setAdjustFloatAmount(e.target.value)}
                className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3 py-2.5 pl-10 text-on-surface font-label-md text-label-md focus:border-secondary focus:ring-1 focus:ring-secondary outline-none transition-colors [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
                required
                disabled={saving}
              />
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider">
              Catatan Mutasi
            </label>
            <textarea
              placeholder="Contoh: Deposit bank tunai, Tarik kas darurat, Koreksi selisih ledger, dll."
              value={adjustFloatNote}
              onChange={e => setAdjustFloatNote(e.target.value)}
              className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2.5 text-on-surface font-body-md text-body-md focus:border-secondary focus:ring-1 focus:ring-secondary outline-none transition-colors h-20 resize-none"
              disabled={saving}
            />
          </div>

          {adjustFloatError && (
            <div role="alert" className="flex items-center gap-2 bg-error-container text-on-error-container rounded-lg p-3 font-body-md text-body-md">
              <AlertCircle size={16} className="shrink-0" />
              <span>{adjustFloatError}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={saving || !adjustFloatAmount}
            className="bg-secondary-container hover:bg-secondary-container/80 text-on-secondary-container font-label-lg text-label-lg font-bold rounded-xl py-3.5 flex items-center justify-center gap-2 transition-all active:scale-[0.98] shadow-md border border-secondary/30 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          >
            {saving ? (
              <><Loader2 size={18} className="animate-spin" /> Menyimpan...</>
            ) : (
              'SIMPAN PERUBAHAN SALDO'
            )}
          </button>
        </form>
      </div>

      {/* RIGHT: Ledger history */}
      <div className="flex-1 flex flex-col bg-surface-container rounded-xl border border-outline-variant p-4 overflow-hidden">
        <div className="flex justify-between items-center mb-4 shrink-0">
          <div className="flex items-center gap-2">
            <History size={20} className="text-secondary" />
            <h2 className="font-headline-sm text-headline-sm text-on-surface font-bold">
              Riwayat Mutasi Saldo Float
            </h2>
          </div>
          <button
            type="button"
            onClick={fetchFloatLedger}
            disabled={loadingLedger}
            className="bg-surface-container-highest border border-outline-variant text-on-surface font-label-md text-label-md rounded-lg px-4 py-2 hover:bg-surface-container-high transition-colors disabled:opacity-40 cursor-pointer"
          >
            {loadingLedger ? 'Loading...' : 'Refresh'}
          </button>
        </div>

        <div tabIndex={0} role="region" aria-label="Tabel riwayat mutasi saldo float" className="flex-1 responsive-table-region border border-outline-variant rounded-lg bg-surface-dim">
          {loadingLedger ? (
            <div className="flex items-center justify-center h-48 text-on-surface-variant">
              <Loader2 size={24} className="animate-spin mr-2" /> Memuat riwayat mutasi...
            </div>
          ) : floatLedger.length === 0 ? (
            <div className="flex items-center justify-center h-48 text-on-surface-variant">
              Belum ada catatan mutasi saldo float.
            </div>
          ) : (
            <table className="w-full text-left border-collapse font-label-md text-label-md">
              <thead>
                <tr className="bg-surface-container border-b border-outline-variant font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider sticky top-0 z-10">
                  <th className="p-3 pl-4">Waktu</th>
                  <th className="p-3">Tipe</th>
                  <th className="p-3 text-right">Jumlah</th>
                  <th className="p-3 text-right">Saldo Akhir</th>
                  <th className="p-3">Keterangan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant/20">
                {floatLedger.map(e => (
                  <tr key={e.id} className="hover:bg-surface-container-high/40 transition-colors">
                    <td className="p-3 pl-4 text-on-surface-variant text-[11px] font-mono leading-none">
                      {new Date(e.created_at).toLocaleDateString('id-ID')}<br />
                      <span className="opacity-55 text-[9px]">{new Date(e.created_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}</span>
                    </td>
                    <td className="p-3">
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                        e.entry_type === 'deposit_in' || e.entry_type === 'commission_earned'
                          ? 'bg-success-container text-on-success-container border border-success/25'
                          : 'bg-warning-container text-on-warning-container border border-warning/25'
                      }`}>
                        {e.entry_type === 'deposit_in'
                          ? 'Deposit In'
                          : e.entry_type === 'deposit_out'
                            ? 'Deposit Out'
                            : e.entry_type === 'commission_earned'
                              ? 'Komisi'
                              : e.entry_type === 'settlement'
                                ? 'Settlement'
                                : 'Manual Adj'}
                      </span>
                    </td>
                    <td className={`p-3 text-right font-bold font-mono ${
                      e.entry_type === 'deposit_in' || e.entry_type === 'commission_earned' ? 'text-emerald-400' : 'text-error'
                    }`}>
                      {e.entry_type === 'deposit_in' || e.entry_type === 'commission_earned' ? '+' : '-'}{Number(e.amount).toLocaleString('id-ID')}
                    </td>
                    <td className="p-3 text-right font-mono font-semibold text-on-surface">
                      Rp {Number(e.balance_after).toLocaleString('id-ID')}
                    </td>
                    <td className="p-3 text-on-surface-variant max-w-[200px] truncate" title={e.note || ''}>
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
