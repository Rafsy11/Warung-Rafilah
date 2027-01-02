"use client";

import { useDeferredEffect } from '@/lib/useDeferredEffect';
import React, { useState, useCallback } from 'react';
import {
  FileSpreadsheet, Loader2, RefreshCw, AlertTriangle,
} from 'lucide-react';
import { useStoreSettings } from '@/components/providers/StoreSettingsProvider';
import { slugifyStoreName } from '@/lib/store-settings-types';
import { jakartaDate } from '@/lib/date';
import { downloadServerFile } from '@/lib/download-file';
import { extractApiError } from '@/lib/api/client';
import { useToast } from '@/components/ui/ToastProvider';
import { SkeletonCardGrid } from '@/components/ui/Skeleton';
import FinancialCharts, {
  type ExpenseCategoryPoint,
  type FinancialSeriesPoint,
  type InventoryCategoryPoint,
} from './FinancialCharts';

interface FinancialData {
  startDate: string;
  endDate: string;
  granularity?: 'day' | 'week' | 'month';
  gross_revenue: number;
  total_cogs: number;
  gross_margin: number;
  total_discounts: number;
  tax_collected?: number;
  total_transactions: number;
  shrinkage_loss: number;
  shrinkage_details: Array<{
    type: string;
    product_name: string;
    qty: number;
    loss: number;
    created_at: string;
  }>;
  operating_expenses?: number;
  expense_details?: Array<{
    id: string;
    expense_date: string;
    category: string;
    description: string;
    amount: number;
    payment_source: string;
  }>;
  expense_by_category?: ExpenseCategoryPoint[];
  operating_profit?: number;
  consignment_cost: number;
  net_profit: number;
  time_series?: FinancialSeriesPoint[];
  unknown_shrinkage_cost_count: number;
  payment_methods: Array<{
    payment_method: string;
    total_amount: number;
    count: number;
  }>;
  balance_sheet: {
    total_inventory_valuation: number;
    total_active_items: number;
    low_stock_count: number;
    total_store_wealth: number;
    inventory_by_category?: InventoryCategoryPoint[];
  };
}

export default function FinancialAccountingTab() {
  const { settings: storeSettings } = useStoreSettings();
  const { showToast } = useToast();
  const todayStr = jakartaDate();
  const [dateRangeType, setDateRangeType] = useState<'today' | '7days' | 'week' | 'month' | 'year' | 'custom'>('today');
  const [startDate, setStartDate] = useState(todayStr);
  const [endDate, setEndDate] = useState(todayStr);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [data, setData] = useState<FinancialData | null>(null);

  const fetchFinancialReport = useCallback(async (start: string, end: string, signal?: AbortSignal) => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch(`/api/reports/net-profit?startDate=${start}&endDate=${end}`, { signal });
      if (res.ok) {
        const json = await res.json();
        setData(json);
      } else {
        const errBody = await res.json().catch(() => ({}));
        const msg = extractApiError(errBody, 'Gagal memuat laporan keuangan.').message;
        setLoadError(msg);
        showToast(msg, 'error');
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      console.error('Error fetching financial report:', err);
      const msg = 'Koneksi bermasalah saat memuat laporan keuangan.';
      setLoadError(msg);
      showToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useDeferredEffect(() => {
    const controller = new AbortController();
    void fetchFinancialReport(startDate, endDate, controller.signal);
    return () => controller.abort();
  }, [startDate, endDate, fetchFinancialReport]);

  const handleRangeChange = (type: 'today' | '7days' | 'week' | 'month' | 'year') => {
    setDateRangeType(type);
    const now = new Date();
    const end = jakartaDate(now);
    let start = end;

    if (type === '7days') {
      const sevenDaysAgo = new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000);
      start = jakartaDate(sevenDaysAgo);
    } else if (type === 'week') {
      const dow = now.getDay(); // 0=Sun..6=Sat
      const diffToMonday = dow === 0 ? 6 : dow - 1;
      start = jakartaDate(new Date(now.getTime() - diffToMonday * 24 * 60 * 60 * 1000));
    } else if (type === 'month') {
      start = `${end.slice(0, 7)}-01`;
    } else if (type === 'year') {
      start = `${end.slice(0, 4)}-01-01`;
    }

    setStartDate(start);
    setEndDate(end);
  };

  const formatRp = (n: number) => {
    const rounded = Math.round(n || 0);
    return rounded < 0
      ? `-Rp ${Math.abs(rounded).toLocaleString('id-ID')}`
      : `Rp ${rounded.toLocaleString('id-ID')}`;
  };
  const formatPaymentMethod = (method: string) => {
    const map: Record<string, string> = {
      cash: 'Tunai',
      qris: 'QRIS',
      split: 'Gabungan',
      transfer: 'Transfer / EDC',
      debt: 'Bon (Arsip)',
      bon: 'Bon (Arsip)',
    };
    return map[method.toLowerCase()] ?? method;
  };

  const exportToExcel = async () => {
    if (exportingExcel) return;
    setExportingExcel(true);
    try {
      const s = data?.startDate || startDate;
      const e = data?.endDate || endDate;
      const fallbackName = `Laporan_Keuangan_${slugifyStoreName(storeSettings.store_name)}_${s}_sd_${e}.xlsx`;
      const result = await downloadServerFile(
        `/api/exports/financial?startDate=${encodeURIComponent(s)}&endDate=${encodeURIComponent(e)}`,
        fallbackName
      );
      if (!result.ok) {
        showToast(result.error, 'error');
        return;
      }
      showToast('Laporan keuangan Excel (.xlsx) berhasil diunduh.', 'success');
    } finally {
      setExportingExcel(false);
    }
  };


  const profitMarginPercent = data && data.gross_revenue > 0 
    ? ((data.net_profit / data.gross_revenue) * 100).toFixed(1) 
    : '0.0';

  return (
    <div className="flex flex-col gap-4">
      {/* Clean 2-Tier Header & Filter Controls */}
      <div className="flex flex-col gap-3 bg-surface-container border border-outline-variant p-4 rounded-xl">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-heading font-semibold tracking-tight text-on-surface">
              Laporan Akuntansi &amp; Laba Rugi
            </h2>
            <p className="text-xs text-on-surface-variant mt-0.5">
              Pembukuan keuangan riil, margin keuntungan, dan neraca aset {storeSettings.store_name}
            </p>
          </div>

          <button
            type="button"
            disabled={exportingExcel}
            onClick={() => void exportToExcel()}
            className="px-3.5 py-2 bg-primary hover:bg-primary-hover text-on-primary font-semibold text-xs rounded-lg inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60 shrink-0 whitespace-nowrap"
            title="Ekspor laporan akuntansi ke Excel (.xlsx)"
          >
            {exportingExcel ? (
              <Loader2 size={14} className="animate-spin" aria-hidden="true" />
            ) : (
              <FileSpreadsheet size={14} aria-hidden="true" />
            )}
            <span>{exportingExcel ? 'Menyiapkan...' : 'Ekspor Excel'}</span>
          </button>
        </div>

        {/* Period Presets & Date Range */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-outline-variant/60">
          <div className="flex flex-wrap bg-surface-container-high p-0.5 rounded-lg border border-outline-variant text-xs">
            {(
              [
                { id: 'today', label: 'Hari Ini' },
                { id: '7days', label: '7 Hari Terakhir' },
                { id: 'week', label: 'Mingguan' },
                { id: 'month', label: 'Bulanan' },
                { id: 'year', label: 'Tahunan' },
                { id: 'custom', label: 'Kustom' },
              ] as const
            ).map(opt => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  if (opt.id === 'custom') {
                    setDateRangeType('custom');
                    document.getElementById('report-start-date')?.focus();
                  } else {
                    handleRangeChange(opt.id);
                  }
                }}
                className={`px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                  dateRangeType === opt.id
                    ? 'bg-surface-container-lowest text-on-surface font-semibold border border-outline-variant'
                    : 'text-on-surface-variant hover:text-on-surface font-medium border border-transparent'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="fahinex-input-group flex items-center gap-1.5 bg-surface-container-low px-2.5 py-1.5 rounded-lg border border-outline-variant text-xs">
              <span className="text-[0.6875rem] font-medium text-on-surface-variant hidden sm:inline">Dari</span>
              <input
                id="report-start-date"
                name="startDate"
                type="date"
                aria-label="Tanggal mulai"
                value={startDate}
                max={endDate && endDate < todayStr ? endDate : todayStr}
                onChange={(e) => {
                  const raw = e.target.value;
                  if (!raw) return;
                  const latestToday = jakartaDate();
                  let nextStart = raw;
                  if (nextStart > latestToday) {
                    nextStart = latestToday;
                    showToast('Tanggal laporan tidak boleh melebihi hari ini.', 'error');
                  }
                  setDateRangeType('custom');
                  setStartDate(nextStart);
                  if (endDate && nextStart > endDate) {
                    setEndDate(nextStart);
                  }
                }}
                className="bg-transparent text-on-surface outline-none font-mono text-xs"
              />
              <span className="text-on-surface-variant text-xs">–</span>
              <input
                id="report-end-date"
                name="endDate"
                type="date"
                aria-label="Tanggal selesai"
                value={endDate}
                min={startDate}
                max={todayStr}
                onChange={(e) => {
                  const raw = e.target.value;
                  if (!raw) return;
                  const latestToday = jakartaDate();
                  let nextEnd = raw;
                  if (nextEnd > latestToday) {
                    nextEnd = latestToday;
                    showToast('Tanggal laporan tidak boleh melebihi hari ini.', 'error');
                  }
                  setDateRangeType('custom');
                  setEndDate(nextEnd);
                  if (startDate && nextEnd < startDate) {
                    setStartDate(nextEnd);
                  }
                }}
                className="bg-transparent text-on-surface outline-none font-mono text-xs"
              />
            </div>

            <button
              type="button"
              onClick={() => fetchFinancialReport(startDate, endDate)}
              className="min-w-[var(--target-size)] min-h-[var(--target-size)] p-2 inline-flex items-center justify-center bg-surface-container-low hover:bg-surface-container-high text-on-surface-variant hover:text-on-surface rounded-lg border border-outline-variant transition-colors cursor-pointer shrink-0"
              title="Muat ulang data"
              aria-label="Muat ulang laporan keuangan"
            >
              <RefreshCw size={15} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {loading && !data ? (
        <SkeletonCardGrid
          count={3}
          columnsClassName="grid-cols-1 md:grid-cols-3"
          label="Menghitung buku kas dan laporan keuangan..."
        />
      ) : loadError && !data ? (
        <div
          id="financial-report-error-card"
          role="alert"
          className="bg-error-container/30 border border-error/30 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle size={20} className="text-error shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <h3 className="text-sm font-semibold text-on-surface">
                Laporan keuangan gagal dimuat
              </h3>
              <p className="text-xs text-on-surface-variant mt-0.5">
                {loadError}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void fetchFinancialReport(startDate, endDate)}
            className="px-3.5 py-2 bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0"
          >
            <RefreshCw size={14} aria-hidden="true" />
            <span>Coba Muat Ulang</span>
          </button>
        </div>
      ) : data ? (
        <>
          {/* Top KPI Metrics — Flat Stripe-style strip (3 columns from 768px tablet up) */}
          <div className="grid grid-cols-1 md:grid-cols-3 bg-surface-container border border-outline-variant rounded-xl divide-y md:divide-y-0 md:divide-x divide-outline-variant print-surface">
            {/* Omzet Penjualan */}
            <div className="p-4 flex flex-col justify-between gap-2">
              <span className="text-xs font-medium text-on-surface-variant">Omzet penjualan</span>
              <div>
                <div className="text-xl font-bold text-on-surface font-mono tracking-tight tabular-nums">{formatRp(data.gross_revenue)}</div>
                <div className="text-xs text-on-surface-variant mt-0.5 tabular-nums">
                  {data.total_transactions} transaksi kasir
                </div>
              </div>
            </div>

            {/* Laba Bersih */}
            <div className="p-4 flex flex-col justify-between gap-2">
              <span className="text-xs font-medium text-on-surface-variant">Laba bersih tercatat</span>
              <div>
                <div className={`text-xl font-bold font-mono tracking-tight tabular-nums ${data.net_profit < 0 ? 'text-error' : 'text-success'}`}>
                  {formatRp(data.net_profit)}
                </div>
                <div className="flex items-center gap-1.5 text-xs text-on-surface-variant mt-0.5 tabular-nums">
                  <span>Margin:</span>
                  <span className={`font-semibold font-mono ${data.net_profit < 0 ? 'text-error' : 'text-success'}`}>{profitMarginPercent}%</span>
                </div>
              </div>
            </div>

            {/* Total Valuasi Aset */}
            <div className="p-4 flex flex-col justify-between gap-2">
              <span className="text-xs font-medium text-on-surface-variant">Total aset toko</span>
              <div>
                <div className="text-xl font-bold text-on-surface font-mono tracking-tight tabular-nums">{formatRp(data.balance_sheet.total_store_wealth)}</div>
                <div className="text-xs text-on-surface-variant mt-0.5">
                  Valuasi persediaan stok aktif
                </div>
              </div>
            </div>
          </div>

          {/* Visual Charts (Tren Laba Rugi, Komposisi OPEX, Neraca Persediaan) */}
          <FinancialCharts
            timeSeries={data.time_series ?? []}
            grossRevenue={data.gross_revenue}
            totalCogs={data.total_cogs}
            shrinkageLoss={data.shrinkage_loss}
            operatingExpenses={data.operating_expenses || 0}
            netProfit={data.net_profit}
            expenseByCategory={data.expense_by_category ?? []}
            inventoryByCategory={data.balance_sheet.inventory_by_category ?? []}
            totalActiveItems={data.balance_sheet.total_active_items}
            lowStockCount={data.balance_sheet.low_stock_count}
          />

          {/* Main 2-Column Content Layout */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Left Column: Laporan Laba Rugi Standar Akuntansi (Single-Rail Xero Pattern) */}
            <div
              id="operational-pnl-card"
              className="lg:col-span-2 bg-surface-container border border-outline-variant p-4 sm:p-5 rounded-xl flex flex-col justify-between"
            >
              <div>
                <h3 className="font-semibold text-sm text-on-surface pb-3 border-b border-outline-variant">
                  Rincian Laba Rugi Operasional
                </h3>

                <div className="mt-2 text-xs">
                  {/* Pendapatan */}
                  <div className="py-2.5 flex justify-between items-center gap-4 border-b border-outline-variant/40">
                    <span className="font-medium text-on-surface">Penjualan kotor</span>
                    <span className="font-mono font-semibold text-on-surface tabular-nums shrink-0">{formatRp(data.gross_revenue)}</span>
                  </div>

                  {/* HPP */}
                  <div className="py-2.5 flex justify-between items-center gap-4">
                    <span className="text-on-surface-variant">Harga pokok penjualan (HPP)</span>
                    <span className="font-mono font-medium text-error tabular-nums shrink-0">- {formatRp(data.total_cogs)}</span>
                  </div>

                  {/* Subtotal: Laba Kotor (Full-bleed subtle band with -mx-2.5 px-2.5 + inset ring so label & amount stay on exact 0.00px rail) */}
                  <div className="-mx-2.5 px-2.5 py-2.5 flex justify-between items-center gap-4 bg-surface-container-low rounded-lg ring-1 ring-inset ring-outline-variant/50 font-semibold">
                    <span className="text-on-surface">Laba kotor ritel</span>
                    <span className={`font-mono tabular-nums shrink-0 ${data.gross_margin < 0 ? 'text-error' : 'text-success'}`}>
                      {formatRp(data.gross_margin)}
                    </span>
                  </div>

                  {/* Beban Penyusutan */}
                  <div className="py-2.5 flex justify-between items-center gap-4">
                    <span className="text-on-surface-variant">Beban barang rusak / kedaluwarsa / hilang</span>
                    <span className="font-mono font-medium text-error tabular-nums shrink-0">- {formatRp(data.shrinkage_loss)}</span>
                  </div>

                  {/* Beban Operasional (OPEX) */}
                  <div className="py-2.5 flex justify-between items-center gap-4 border-t border-outline-variant/40">
                    <span className="text-on-surface-variant">Biaya operasional (listrik, sewa, gaji, dll.)</span>
                    <span className="font-mono font-medium text-error tabular-nums shrink-0">- {formatRp(data.operating_expenses || 0)}</span>
                  </div>
                </div>

                {/* Accounting Net Profit Total Row */}
                <div className="pt-3 mt-1 border-t-2 border-outline flex justify-between items-center gap-4 text-sm font-bold">
                  <span className="text-on-surface">Laba bersih tercatat</span>
                  <span className={`font-mono text-base tabular-nums shrink-0 ${data.net_profit < 0 ? 'text-error' : 'text-success'}`}>
                    {formatRp(data.net_profit)}
                  </span>
                </div>

                {/* Separated Non-Additive Cashflow Memo */}
                {(data.tax_collected || 0) > 0 && (
                  <div className="mt-3 pt-3 border-t border-outline-variant/50 flex justify-between items-center gap-4 text-xs">
                    <span className="text-on-surface-variant">
                      Pajak terkumpul (PPN / PB1) <span className="text-on-surface-variant/75">(titipan setor, tidak masuk laba bersih)</span>
                    </span>
                    <span className="font-mono font-medium text-on-surface tabular-nums shrink-0">
                      {formatRp(data.tax_collected || 0)}
                    </span>
                  </div>
                )}
                <div className="mt-3 pt-3 border-t border-outline-variant/50 flex justify-between items-center gap-4 text-xs">
                  <span className="text-on-surface-variant">
                    Setoran konsinyasi <span className="text-on-surface-variant/75">(informasi arus kas, sudah tercakup di HPP)</span>
                  </span>
                  <span className="font-mono font-medium text-on-surface tabular-nums shrink-0">
                    {formatRp(data.consignment_cost)}
                  </span>
                </div>
              </div>

              <p className="text-xs text-on-surface-variant mt-4 leading-relaxed">
                Sudah memperhitungkan HPP, penyusutan stok, dan biaya operasional yang tercatat pada periode ini. {data.unknown_shrinkage_cost_count > 0 ? `Ada ${data.unknown_shrinkage_cost_count} mutasi kerugian lama tanpa catatan harga modal; nominalnya belum masuk perhitungan.` : ''}
              </p>

              {/* Shrinkage Details Alert if any */}
              {data.shrinkage_details.length > 0 && (
                <div className="mt-4 bg-error-container border border-error/25 rounded-lg p-3 text-xs text-on-error-container">
                  <div className="font-semibold mb-1.5 flex items-center gap-1.5">
                    <AlertTriangle size={14} aria-hidden="true" />
                    Catatan kerugian barang ({data.shrinkage_details.length} item)
                  </div>
                  <div className="space-y-1 text-xs font-mono tabular-nums">
                    {data.shrinkage_details.slice(0, 3).map((s, idx) => (
                      <div key={idx} className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1 min-w-0">
                          <span className="min-w-0 truncate" title={s.product_name}>{s.product_name}</span>
                          <span className="shrink-0 whitespace-nowrap">({s.qty} unit · {s.type})</span>
                        </div>
                        <span className="font-semibold shrink-0 whitespace-nowrap">-{formatRp(s.loss)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Right Column: Neraca Likuiditas & Breakdown Metode Pembayaran */}
            <div className="flex flex-col gap-4">
              {/* Neraca Aset Toko */}
              <div className="bg-surface-container border border-outline-variant p-4 rounded-xl">
                <h3 className="font-semibold text-sm text-on-surface pb-2.5 border-b border-outline-variant">
                  Neraca Aset &amp; Persediaan
                </h3>

                <div className="divide-y divide-outline-variant/40 mt-2 text-xs">
                  <div className="py-2 flex justify-between items-center gap-2">
                    <span className="text-on-surface-variant">SKU aktif tercatat</span>
                    <span className="font-mono font-semibold text-on-surface tabular-nums">
                      {data.balance_sheet.total_active_items.toLocaleString('id-ID')} produk
                    </span>
                  </div>
                  <div className="py-2 flex justify-between items-center gap-2">
                    <span className="text-on-surface-variant">Produk stok menipis</span>
                    <span className={`font-mono font-semibold tabular-nums ${data.balance_sheet.low_stock_count > 0 ? 'text-warning' : 'text-on-surface'}`}>
                      {data.balance_sheet.low_stock_count.toLocaleString('id-ID')} SKU
                    </span>
                  </div>
                  <div className="py-2 flex justify-between items-center gap-2">
                    <span className="text-on-surface-variant">Valuasi stok barang</span>
                    <span className="font-mono font-semibold text-on-surface tabular-nums">{formatRp(data.balance_sheet.total_inventory_valuation)}</span>
                  </div>
                  <div className="pt-2.5 flex justify-between items-center gap-2 font-semibold text-on-surface">
                    <span>Total kekayaan aset</span>
                    <span className="font-mono text-sm font-bold tabular-nums">{formatRp(data.balance_sheet.total_store_wealth)}</span>
                  </div>
                </div>
              </div>

              {/* Breakdown Metode Pembayaran */}
              <div className="bg-surface-container border border-outline-variant p-4 rounded-xl">
                <h3 className="font-semibold text-sm text-on-surface pb-2.5 border-b border-outline-variant">
                  Penerimaan per Metode Bayar
                </h3>

                <div className="space-y-2 mt-3">
                  {data.payment_methods.length === 0 ? (
                    <div className="text-center py-4 text-xs text-on-surface-variant">Belum ada transaksi pada periode ini.</div>
                  ) : (
                    data.payment_methods.map((pm, idx) => (
                      <div key={idx} className="bg-surface-container-low border border-outline-variant/60 px-3 py-2 rounded-lg flex items-center justify-between text-xs">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-on-surface">{formatPaymentMethod(pm.payment_method)}</span>
                          <span className="text-xs text-on-surface-variant tabular-nums">({pm.count}x)</span>
                        </div>
                        <span className="font-mono font-semibold text-on-surface tabular-nums">{formatRp(pm.total_amount)}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
