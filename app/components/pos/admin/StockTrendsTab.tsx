'use client';

import React, { useCallback, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Flame,
  Loader2,
  PackageX,
  RefreshCw,
  Search,
  TrendingDown,
} from 'lucide-react';
import { useDeferredEffect } from '@/lib/useDeferredEffect';
import { extractApiError } from '@/lib/api/client';
import { jakartaDate } from '@/lib/date';
import type { StockTrendPeriodPreset, StockTrendsReport } from '@/lib/reports/stock-trends';

interface StockTrendsTabProps {
  isOwner: boolean;
  onToast: (msg: string, type: 'success' | 'error' | 'info' | 'warning') => void;
}

function formatRp(val: number): string {
  return `Rp ${Math.round(val || 0).toLocaleString('id-ID')}`;
}

/**
 * Full Trending Stock (top-selling) & Weakest Stock (slow-moving / zero-sales dead stock)
 * report tab (`QA2-12`). Accessible to Owner and Admin Toko; cost/margin/capital-tied-up
 * metrics render strictly for Owners.
 */
export default function StockTrendsTab({ isOwner, onToast }: StockTrendsTabProps) {
  const todayStr = jakartaDate();
  const [period, setPeriod] = useState<StockTrendPeriodPreset>('weekly');
  const [startDate, setStartDate] = useState(todayStr);
  const [endDate, setEndDate] = useState(todayStr);
  const [category, setCategory] = useState('');
  const [search, setSearch] = useState('');
  const [activeView, setActiveView] = useState<'trending' | 'weakest'>('trending');
  const [report, setReport] = useState<StockTrendsReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadReport = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const qs = new URLSearchParams({ period, limit: '50' });
        if (period === 'custom') {
          qs.set('startDate', startDate);
          qs.set('endDate', endDate);
        }
        if (category) qs.set('category', category);
        if (search.trim()) qs.set('search', search.trim());
        const res = await fetch(`/api/reports/stock-trends?${qs.toString()}`, {
          cache: 'no-store',
          signal,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          const msg = extractApiError(data, 'Gagal memuat laporan tren stok.').message;
          setError(msg);
          onToast(msg, 'error');
          return;
        }
        setReport(data as StockTrendsReport);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        const msg = 'Koneksi bermasalah saat memuat laporan tren stok.';
        setError(msg);
        onToast(msg, 'error');
      } finally {
        setLoading(false);
      }
    },
    [period, startDate, endDate, category, search, onToast]
  );

  useDeferredEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void loadReport(controller.signal);
    }, search.trim() ? 300 : 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [loadReport, search]);

  const rows = useMemo(() => {
    if (!report) return [];
    return activeView === 'trending' ? report.trending_products : report.weakest_products;
  }, [report, activeView]);

  const maxQty = useMemo(
    () => Math.max(1, ...rows.map(r => Number(r.total_qty) || 0)),
    [rows]
  );

  return (
    <div className="flex-1 min-w-0 flex flex-col gap-4 overflow-y-auto h-full w-full">
      {/* Header & Period Filters */}
      <div className="bg-surface-container border border-outline-variant rounded-xl p-4 flex flex-col gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="font-heading text-base sm:text-lg font-semibold text-on-surface flex items-center gap-2">
              <Flame size={18} className="text-signal-teal" aria-hidden="true" />
              <span>Laporan Tren &amp; Performa Stok</span>
            </h2>
            <p className="text-xs text-on-surface-variant mt-0.5">
              {report
                ? `Periode ${report.period.label} (${report.period.start_date} s/d ${report.period.end_date}) vs periode sebelumnya`
                : 'Ranking produk paling laris (Trending) dan kurang laku / tidak terjual (Weakest)'}
            </p>
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={() => void loadReport()}
            className="px-3 py-2 rounded-lg border border-outline-variant bg-surface-container-low hover:bg-surface-container-high text-xs font-semibold text-on-surface inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 self-start sm:self-auto"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
            <span>Muat Ulang</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-outline-variant/60">
          <div className="flex flex-wrap bg-surface-container-high p-0.5 rounded-lg border border-outline-variant text-xs">
            {(
              [
                { id: 'weekly', label: 'Mingguan' },
                { id: 'monthly', label: 'Bulanan' },
                { id: '7days', label: '7 Hari' },
                { id: 'custom', label: 'Kustom' },
              ] as Array<{ id: StockTrendPeriodPreset; label: string }>
            ).map(opt => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setPeriod(opt.id)}
                className={`px-2.5 py-1.5 rounded-md cursor-pointer transition-colors ${
                  period === opt.id
                    ? 'bg-surface-container-lowest text-on-surface font-semibold border border-outline-variant'
                    : 'text-on-surface-variant hover:text-on-surface border border-transparent font-medium'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {period === 'custom' && (
              <div className="flex items-center gap-1.5 bg-surface-container-low px-2.5 py-1.5 rounded-lg border border-outline-variant text-xs">
                <input
                  type="date"
                  aria-label="Tanggal mulai tren stok"
                  value={startDate}
                  max={endDate}
                  onChange={e => e.target.value && setStartDate(e.target.value)}
                  className="bg-transparent font-mono text-xs outline-none"
                />
                <span className="text-on-surface-variant">–</span>
                <input
                  type="date"
                  aria-label="Tanggal akhir tren stok"
                  value={endDate}
                  min={startDate}
                  max={todayStr}
                  onChange={e => e.target.value && setEndDate(e.target.value)}
                  className="bg-transparent font-mono text-xs outline-none"
                />
              </div>
            )}

            <select
              aria-label="Filter kategori"
              value={category}
              onChange={e => setCategory(e.target.value)}
              className="rounded-lg border border-outline-variant bg-surface-container-low px-2.5 py-1.5 text-xs text-on-surface"
            >
              <option value="">Semua Kategori</option>
              {(report?.categories ?? []).map(cat => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>

            <div className="relative">
              <Search
                size={13}
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-on-surface-variant"
                aria-hidden="true"
              />
              <input
                type="search"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Cari produk..."
                aria-label="Cari produk tren stok"
                className="rounded-lg border border-outline-variant bg-surface-container-low pl-7 pr-2.5 py-1.5 text-xs text-on-surface focus:border-primary outline-none w-40 sm:w-48"
              />
            </div>
          </div>
        </div>
      </div>

      {error && !report ? (
        <div role="alert" className="rounded-xl border border-error/30 bg-error-container/30 p-4 flex items-center gap-2.5 text-xs text-on-surface">
          <AlertTriangle size={16} className="text-error shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      ) : (
        <>
          {/* KPI Strip */}
          {report && (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-xl border border-outline-variant bg-surface-container-lowest p-3.5">
                <p className="text-xs text-on-surface-variant">SKU Terjual / Aktif</p>
                <p className="mt-1 font-mono text-lg font-bold tabular-nums text-on-surface">
                  {report.summary.sold_skus} / {report.summary.total_active_skus}
                </p>
              </div>
              <div className="rounded-xl border border-outline-variant bg-surface-container-lowest p-3.5">
                <p className="text-xs text-on-surface-variant">Total Unit Terjual</p>
                <p className="mt-1 font-mono text-lg font-bold tabular-nums text-on-surface">
                  {Math.round(report.summary.total_units_sold).toLocaleString('id-ID')}
                </p>
              </div>
              <div className="rounded-xl border border-outline-variant bg-surface-container-lowest p-3.5">
                <p className="text-xs text-on-surface-variant">Total Omzet Periode</p>
                <p className="mt-1 font-mono text-lg font-bold tabular-nums text-success">
                  {formatRp(report.summary.total_revenue)}
                </p>
                {isOwner && typeof report.summary.total_margin === 'number' && (
                  <p className="text-[0.6875rem] text-on-surface-variant font-mono mt-0.5">
                    Laba: {formatRp(report.summary.total_margin)}
                  </p>
                )}
              </div>
              <div className="rounded-xl border border-outline-variant bg-surface-container-lowest p-3.5">
                <p className="text-xs text-on-surface-variant">Dead Stock (0 Terjual)</p>
                <p className="mt-1 font-mono text-lg font-bold tabular-nums text-warning">
                  {report.summary.zero_sales_skus} SKU
                </p>
                {isOwner && typeof report.summary.dead_stock_capital === 'number' && (
                  <p className="text-[0.6875rem] text-on-surface-variant font-mono mt-0.5">
                    Modal tertahan: {formatRp(report.summary.dead_stock_capital)}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* View Switcher: Trending vs Weakest */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              id="btn-trends-view-trending"
              type="button"
              aria-pressed={activeView === 'trending'}
              onClick={() => setActiveView('trending')}
              className={`px-3.5 py-2 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                activeView === 'trending'
                  ? 'bg-primary text-on-primary border-primary'
                  : 'bg-surface-container-lowest border-outline-variant text-on-surface-variant hover:text-on-surface'
              }`}
            >
              <Flame size={14} aria-hidden="true" />
              <span>Trending Stock (Terlaris)</span>
            </button>
            <button
              id="btn-trends-view-weakest"
              type="button"
              aria-pressed={activeView === 'weakest'}
              onClick={() => setActiveView('weakest')}
              className={`px-3.5 py-2 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                activeView === 'weakest'
                  ? 'bg-warning-container text-on-warning-container border-warning/40'
                  : 'bg-surface-container-lowest border-outline-variant text-on-surface-variant hover:text-on-surface'
              }`}
            >
              <TrendingDown size={14} aria-hidden="true" />
              <span>Weakest Stock (Kurang Laku / 0 Terjual)</span>
            </button>
          </div>

          {/* Ranking Table */}
          <div className="rounded-xl border border-outline-variant bg-surface-container-lowest overflow-x-auto">
            {loading && !report ? (
              <div className="py-12 flex items-center justify-center gap-2 text-xs text-on-surface-variant">
                <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                <span>Menghitung peringkat penjualan produk...</span>
              </div>
            ) : rows.length === 0 ? (
              <div className="py-12 flex flex-col items-center gap-2 text-xs text-on-surface-variant">
                <PackageX size={20} aria-hidden="true" />
                <span>Tidak ada produk pada filter periode ini.</span>
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-surface-container border-b border-outline-variant text-on-surface-variant">
                  <tr>
                    <th className="py-2.5 px-3 w-12 text-center">#</th>
                    <th className="py-2.5 px-3">Produk</th>
                    <th className="py-2.5 px-3 text-right">Terjual</th>
                    <th className="py-2.5 px-3 min-w-[110px]">Volume</th>
                    <th className="py-2.5 px-3 text-right">Omzet</th>
                    <th className="py-2.5 px-3 text-right">Sisa Stok</th>
                    {isOwner && (
                      <th className="py-2.5 px-3 text-right">
                        {activeView === 'trending' ? 'Laba Kotor' : 'Modal Tertahan'}
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-outline-variant/50">
                  {rows.map((item, idx) => {
                    const barPct = maxQty > 0 ? Math.max(item.total_qty > 0 ? 4 : 0, (item.total_qty / maxQty) * 100) : 0;
                    const delta = item.qty_delta_pct;
                    return (
                      <tr key={item.product_id} className="hover:bg-surface-container-low/50">
                        <td className="py-2.5 px-3 text-center font-mono font-semibold text-on-surface-variant tabular-nums">
                          {idx + 1}
                        </td>
                        <td className="py-2.5 px-3 min-w-0">
                          <div className="font-semibold text-on-surface truncate max-w-[18rem]" title={item.name}>
                            {item.name}
                          </div>
                          <div className="text-[0.6875rem] text-on-surface-variant font-mono">
                            {item.barcode} · {item.category || 'Umum'}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          <div className="font-mono font-bold tabular-nums text-on-surface">
                            {item.total_qty} {item.unit}
                          </div>
                          {delta !== null && (
                            <span
                              className={`inline-flex items-center gap-0.5 text-[0.625rem] font-mono ${
                                delta > 0
                                  ? 'text-success'
                                  : delta < 0
                                    ? 'text-error'
                                    : 'text-on-surface-variant'
                              }`}
                            >
                              {delta > 0 ? (
                                <ArrowUpRight size={10} aria-hidden="true" />
                              ) : delta < 0 ? (
                                <ArrowDownRight size={10} aria-hidden="true" />
                              ) : null}
                              {delta > 0 ? `+${delta}%` : `${delta}%`}
                            </span>
                          )}
                          {item.total_qty === 0 && (
                            <span className="inline-block px-1.5 py-0.5 rounded bg-warning-container text-on-warning-container text-[0.625rem] font-semibold">
                              0 terjual
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="w-full h-2 rounded-full bg-surface-container-high overflow-hidden" aria-hidden="true">
                            <div
                              className={`h-full rounded-full ${
                                activeView === 'trending' ? 'bg-signal-teal' : 'bg-warning'
                              }`}
                              style={{ width: `${barPct}%` }}
                            />
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums whitespace-nowrap text-on-surface">
                          {formatRp(item.total_revenue)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap text-on-surface-variant">
                          {item.stock_qty} {item.unit}
                        </td>
                        {isOwner && (
                          <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums whitespace-nowrap text-on-surface">
                            {activeView === 'trending'
                              ? formatRp(item.total_margin ?? 0)
                              : formatRp(item.capital_tied_up ?? 0)}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
    </div>
  );
}
