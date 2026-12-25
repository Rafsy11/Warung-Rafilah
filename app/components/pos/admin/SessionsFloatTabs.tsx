"use client";

import React, { useState, useCallback } from 'react';
import { Wallet, Loader2 } from 'lucide-react';
import type { SessionHistory } from '@/types/api';
import { useDeferredEffect } from '@/lib/useDeferredEffect';

interface TabProps {
  onToast: (msg: string, type: 'success' | 'error' | 'info') => void;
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
                <th className="p-3">QRIS / Transfer</th>
                <th className="p-3">Kas +/- &amp; OPEX</th>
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
                  <td className="p-3 pl-4 text-on-surface-variant text-[0.6875rem] font-mono leading-snug tabular-nums whitespace-nowrap">
                    <div>
                      <span className="text-success font-semibold">Buka:</span> {new Date(s.opened_at).toLocaleDateString('id-ID')} {new Date(s.opened_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                    </div>
                    {s.closed_at && (
                      <div>
                        <span className="text-error font-semibold">Tutup:</span> {new Date(s.closed_at).toLocaleDateString('id-ID')} {new Date(s.closed_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                      </div>
                    )}
                  </td>
                  <td className="p-3 font-semibold text-on-surface">
                    <div className="max-w-[11rem] truncate" title={s.cashier_name}>{s.cashier_name}</div>
                  </td>
                  <td className="p-3 font-mono text-xs text-on-surface tabular-nums whitespace-nowrap">Rp {Number(s.starting_cash).toLocaleString('id-ID')}</td>
                  <td className="p-3 font-mono text-xs font-medium text-success tabular-nums whitespace-nowrap">
                    <div>Rp {Number(s.total_cash_sales).toLocaleString('id-ID')}</div>
                    {Number(s.total_voided_sales || 0) > 0 && (
                      <div className="text-[0.6875rem] text-error font-normal">
                        Void: Rp {Number(s.total_voided_sales).toLocaleString('id-ID')}
                      </div>
                    )}
                  </td>
                  <td className="p-3 font-mono text-[0.6875rem] text-on-surface-variant tabular-nums whitespace-nowrap">
                    <div>QRIS: <span className="text-on-surface">Rp {Number(s.total_qris_sales || 0).toLocaleString('id-ID')}</span></div>
                    <div>Transfer: <span className="text-on-surface">Rp {Number(s.total_transfer_sales || 0).toLocaleString('id-ID')}</span></div>
                  </td>
                  <td className="p-3 font-mono text-[0.6875rem] tabular-nums whitespace-nowrap">
                    <div className="text-success">+ Rp {Number(s.total_cash_in || 0).toLocaleString('id-ID')}</div>
                    <div className="text-error">- Rp {(Number(s.total_cash_out || 0) + Number(s.total_cash_opex || 0)).toLocaleString('id-ID')}</div>
                  </td>
                  <td className="p-3 font-mono text-xs text-on-surface tabular-nums whitespace-nowrap">Rp {Number(s.expected_cash).toLocaleString('id-ID')}</td>
                  <td className="p-3 font-mono text-xs text-on-surface tabular-nums whitespace-nowrap">
                    {s.status === 'open' ? '—' : `Rp ${Number(s.actual_cash).toLocaleString('id-ID')}`}
                  </td>
                  <td className="p-3 whitespace-nowrap">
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
                    <span className={`px-2 py-0.5 rounded text-[0.6875rem] font-medium border whitespace-nowrap ${
                      s.status === 'open'
                        ? 'bg-success-container text-on-success-container border-success/25'
                        : 'bg-surface-container-high text-on-surface-variant border-outline-variant'
                    }`}>
                      {s.status === 'open' ? 'Buka' : 'Tutup'}
                    </span>
                  </td>
                  <td className="p-3 text-on-surface-variant">
                    <div className="max-w-xs truncate" title={s.notes || undefined}>
                      {s.notes || '—'}
                    </div>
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
