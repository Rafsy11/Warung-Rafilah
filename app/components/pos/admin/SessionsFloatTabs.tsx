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
    <div className="flex-1 min-w-0 flex flex-col bg-surface-container rounded-xl border border-outline-variant p-3.5 sm:p-4 lg:overflow-hidden">
      <div className="flex justify-between items-center gap-2 mb-3.5 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Wallet size={18} className="text-on-surface-variant shrink-0" aria-hidden="true" />
          <h2 className="text-base sm:text-lg font-heading font-semibold text-on-surface truncate">
            Riwayat Shift &amp; Rekonsiliasi Kasir
          </h2>
        </div>
        <button
          type="button"
          onClick={fetchSessions}
          disabled={loadingSessions}
          className="bg-surface-container-high border border-outline-variant text-on-surface text-xs font-semibold rounded-lg px-3.5 py-2 hover:bg-surface-container-highest transition-colors disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
        >
          {loadingSessions ? 'Memuat...' : 'Muat Ulang'}
        </button>
      </div>

      <div className="lg:flex-1 lg:min-h-0 flex flex-col border border-outline-variant rounded-lg bg-surface-dim lg:overflow-hidden">
        {loadingSessions ? (
          <div className="flex items-center justify-center h-48 text-on-surface-variant text-xs">
            <Loader2 size={20} className="animate-spin mr-2" aria-hidden="true" /> Memuat riwayat sesi...
          </div>
        ) : sessions.length === 0 ? (
          <div className="flex items-center justify-center h-48 text-on-surface-variant text-sm">
            Belum ada catatan sesi kasir.
          </div>
        ) : (
          <>
            {/* Mobile Stacked Cards (<768px) */}
            <div className="md:hidden flex flex-col divide-y divide-outline-variant/40">
              {sessions.map(s => {
                const diff = Number(s.cash_difference);
                const cashOutTotal = Number(s.total_cash_out || 0) + Number(s.total_cash_opex || 0);
                return (
                  <article key={s.id} className="p-3.5 flex flex-col gap-2.5 bg-surface-container-low/40">
                    <div className="flex items-start justify-between gap-2 min-w-0">
                      <div className="min-w-0">
                        <div className="font-semibold text-sm text-on-surface truncate" title={s.cashier_name}>
                          {s.cashier_name}
                        </div>
                        <div className="text-[0.6875rem] font-mono text-on-surface-variant mt-0.5 tabular-nums leading-snug">
                          <div>
                            <span className="text-success font-semibold">Buka:</span>{' '}
                            {new Date(s.opened_at).toLocaleDateString('id-ID')}{' '}
                            {new Date(s.opened_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                          </div>
                          {s.closed_at && (
                            <div>
                              <span className="text-error font-semibold">Tutup:</span>{' '}
                              {new Date(s.closed_at).toLocaleDateString('id-ID')}{' '}
                              {new Date(s.closed_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                            </div>
                          )}
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded text-[0.6875rem] font-medium border whitespace-nowrap shrink-0 ${
                          s.status === 'open'
                            ? 'bg-success-container text-on-success-container border-success/25'
                            : 'bg-surface-container-high text-on-surface-variant border-outline-variant'
                        }`}
                      >
                        {s.status === 'open' ? 'Buka' : 'Tutup'}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-x-3 gap-y-2 pt-2 border-t border-outline-variant/40 text-xs font-mono tabular-nums">
                      <div>
                        <span className="font-sans text-[0.6875rem] text-on-surface-variant block">Modal awal</span>
                        <span className="text-on-surface font-semibold">Rp {Number(s.starting_cash).toLocaleString('id-ID')}</span>
                      </div>
                      <div>
                        <span className="font-sans text-[0.6875rem] text-on-surface-variant block">Penjualan tunai</span>
                        <span className="text-success font-semibold">Rp {Number(s.total_cash_sales).toLocaleString('id-ID')}</span>
                        {Number(s.total_voided_sales || 0) > 0 && (
                          <span className="block text-[0.6875rem] text-error font-normal">
                            Void: Rp {Number(s.total_voided_sales).toLocaleString('id-ID')}
                          </span>
                        )}
                      </div>
                      <div>
                        <span className="font-sans text-[0.6875rem] text-on-surface-variant block">QRIS / Transfer</span>
                        <span className="text-on-surface block text-[0.6875rem]">QRIS: Rp {Number(s.total_qris_sales || 0).toLocaleString('id-ID')}</span>
                        <span className="text-on-surface-variant block text-[0.6875rem]">Trf: Rp {Number(s.total_transfer_sales || 0).toLocaleString('id-ID')}</span>
                      </div>
                      <div>
                        <span className="font-sans text-[0.6875rem] text-on-surface-variant block">Kas +/- &amp; OPEX</span>
                        <span className="text-success block text-[0.6875rem]">+ Rp {Number(s.total_cash_in || 0).toLocaleString('id-ID')}</span>
                        <span className="text-error block text-[0.6875rem]">- Rp {cashOutTotal.toLocaleString('id-ID')}</span>
                      </div>
                      <div>
                        <span className="font-sans text-[0.6875rem] text-on-surface-variant block">Sistem / Fisik</span>
                        <span className="text-on-surface block text-[0.6875rem]">Sis: Rp {Number(s.expected_cash).toLocaleString('id-ID')}</span>
                        <span className="text-on-surface-variant block text-[0.6875rem]">
                          Fsk: {s.status === 'open' ? '—' : `Rp ${Number(s.actual_cash).toLocaleString('id-ID')}`}
                        </span>
                      </div>
                      <div>
                        <span className="font-sans text-[0.6875rem] text-on-surface-variant block">Selisih</span>
                        {s.status === 'open' ? (
                          <span className="text-on-surface-variant">—</span>
                        ) : (
                          <span
                            className={`font-semibold ${
                              diff === 0 ? 'text-success' : diff > 0 ? 'text-warning' : 'text-error'
                            }`}
                          >
                            {diff === 0
                              ? 'Pas'
                              : diff > 0
                                ? `+ Rp ${diff.toLocaleString('id-ID')}`
                                : `- Rp ${Math.abs(diff).toLocaleString('id-ID')}`}
                          </span>
                        )}
                      </div>
                    </div>

                    {s.notes && (
                      <p className="text-[0.6875rem] text-on-surface-variant break-words border-t border-outline-variant/30 pt-1.5">
                        {s.notes}
                      </p>
                    )}
                  </article>
                );
              })}
            </div>

            {/* Desktop & Tablet Compact 7-Column Table (>=768px) — zero overflow at 1280px */}
            <div tabIndex={0} role="region" aria-label="Tabel riwayat shift dan rekonsiliasi kasir" className="hidden md:block flex-1 responsive-table-region h-full">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-surface-container text-[0.6875rem] xl:text-xs font-medium text-on-surface-variant">
                    <th className="py-2.5 pl-3.5 pr-2 whitespace-nowrap">Kasir &amp; Shift</th>
                    <th className="py-2.5 px-2 whitespace-nowrap text-right">Modal &amp; Kas +/-</th>
                    <th className="py-2.5 px-2 whitespace-nowrap text-right">Tunai / Void</th>
                    <th className="py-2.5 px-2 whitespace-nowrap text-right">QRIS / Transfer</th>
                    <th className="py-2.5 px-2 whitespace-nowrap text-right">Sistem / Fisik</th>
                    <th className="py-2.5 px-2 whitespace-nowrap text-right">Selisih</th>
                    <th className="py-2.5 pl-2 pr-3.5 whitespace-nowrap">Catatan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-outline-variant/40">
                  {sessions.map(s => {
                    const diff = Number(s.cash_difference);
                    const cashOutTotal = Number(s.total_cash_out || 0) + Number(s.total_cash_opex || 0);
                    return (
                      <tr key={s.id} className="hover:bg-surface-container-high/50 transition-colors align-top">
                        <td className="py-2.5 pl-3.5 pr-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="font-semibold text-on-surface truncate max-w-[7.5rem]" title={s.cashier_name}>
                              {s.cashier_name}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[0.625rem] font-semibold border whitespace-nowrap shrink-0 leading-none ${
                                s.status === 'open'
                                  ? 'bg-success-container text-on-success-container border-success/25'
                                  : 'bg-surface-container-high text-on-surface-variant border-outline-variant'
                              }`}
                            >
                              {s.status === 'open' ? 'Buka' : 'Tutup'}
                            </span>
                          </div>
                          <div className="text-[0.6875rem] font-mono text-on-surface-variant mt-0.5 leading-snug tabular-nums whitespace-nowrap">
                            <div>
                              <span className="text-success font-semibold">B:</span>{' '}
                              {new Date(s.opened_at).toLocaleDateString('id-ID', { day: '2-digit', month: '2-digit' })}{' '}
                              {new Date(s.opened_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                            </div>
                            {s.closed_at && (
                              <div>
                                <span className="text-error font-semibold">T:</span>{' '}
                                {new Date(s.closed_at).toLocaleDateString('id-ID', { day: '2-digit', month: '2-digit' })}{' '}
                                {new Date(s.closed_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                              </div>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums whitespace-nowrap">
                          <div className="text-xs font-medium text-on-surface">
                            Rp {Number(s.starting_cash).toLocaleString('id-ID')}
                          </div>
                          <div className="text-[0.6875rem] leading-snug mt-0.5">
                            <span className="text-success">+{Number(s.total_cash_in || 0).toLocaleString('id-ID')}</span>
                            <span className="text-on-surface-variant mx-1">/</span>
                            <span className="text-error">-{cashOutTotal.toLocaleString('id-ID')}</span>
                          </div>
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums whitespace-nowrap">
                          <div className="text-xs font-semibold text-success">
                            Rp {Number(s.total_cash_sales).toLocaleString('id-ID')}
                          </div>
                          {Number(s.total_voided_sales || 0) > 0 && (
                            <div className="text-[0.6875rem] text-error mt-0.5">
                              Void: Rp {Number(s.total_voided_sales).toLocaleString('id-ID')}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono text-[0.6875rem] text-on-surface-variant tabular-nums whitespace-nowrap leading-snug">
                          <div>
                            Q: <span className="text-on-surface">Rp {Number(s.total_qris_sales || 0).toLocaleString('id-ID')}</span>
                          </div>
                          <div>
                            T: <span className="text-on-surface">Rp {Number(s.total_transfer_sales || 0).toLocaleString('id-ID')}</span>
                          </div>
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono text-[0.6875rem] tabular-nums whitespace-nowrap leading-snug">
                          <div className="text-on-surface font-medium">
                            Sis: Rp {Number(s.expected_cash).toLocaleString('id-ID')}
                          </div>
                          <div className="text-on-surface-variant">
                            Fsk: {s.status === 'open' ? '—' : `Rp ${Number(s.actual_cash).toLocaleString('id-ID')}`}
                          </div>
                        </td>
                        <td className="py-2.5 px-2 text-right whitespace-nowrap">
                          {s.status === 'open' ? (
                            <span className="text-on-surface-variant">—</span>
                          ) : (
                            <span
                              className={`inline-flex px-1.5 py-0.5 rounded font-mono text-[0.6875rem] font-semibold tabular-nums border ${
                                diff === 0
                                  ? 'bg-success-container/60 text-on-success-container border-success/25'
                                  : diff > 0
                                    ? 'bg-warning-container/70 text-on-warning-container border-warning/30'
                                    : 'bg-error-container/70 text-on-error-container border-error/30'
                              }`}
                            >
                              {diff === 0
                                ? 'Pas'
                                : diff > 0
                                  ? `+Rp ${diff.toLocaleString('id-ID')}`
                                  : `-Rp ${Math.abs(diff).toLocaleString('id-ID')}`}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 pl-2 pr-3.5 text-on-surface-variant">
                          <div className="max-w-[9rem] truncate" title={s.notes || undefined}>
                            {s.notes || '—'}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
