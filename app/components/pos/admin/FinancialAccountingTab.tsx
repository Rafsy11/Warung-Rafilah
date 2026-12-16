"use client";

import { useDeferredEffect } from '@/lib/useDeferredEffect';
import React, { useState, useCallback } from 'react';
import {
  Download, Calendar, RefreshCw, AlertTriangle,
} from 'lucide-react';
import { useStoreSettings } from '@/components/providers/StoreSettingsProvider';
import { slugifyStoreName } from '@/lib/store-settings-types';
import { jakartaDate } from '@/lib/mobile-api';
import { SkeletonCardGrid } from '@/components/ui/Skeleton';

interface FinancialData {
  startDate: string;
  endDate: string;
  gross_revenue: number;
  total_cogs: number;
  gross_margin: number;
  total_discounts: number;
  total_transactions: number;
  agent_commission: number;
  agent_volume: number;
  total_agent_tx: number;
  shrinkage_loss: number;
  shrinkage_details: Array<{
    type: string;
    product_name: string;
    qty: number;
    loss: number;
    created_at: string;
  }>;
  consignment_cost: number;
  net_profit: number;
  unknown_shrinkage_cost_count: number;
  payment_methods: Array<{
    payment_method: string;
    total_amount: number;
    count: number;
  }>;
  balance_sheet: {
    current_float: number;
    total_receivable: number;
    total_inventory_valuation: number;
    total_active_items: number;
    low_stock_count: number;
    total_store_wealth: number;
  };
}

export default function FinancialAccountingTab() {
  const { settings: storeSettings } = useStoreSettings();
  const ppobEnabled = storeSettings.ppob_enabled;
  const todayStr = jakartaDate();
  const [dateRangeType, setDateRangeType] = useState<'today' | '7days' | 'month' | 'custom'>('today');
  const [startDate, setStartDate] = useState(todayStr);
  const [endDate, setEndDate] = useState(todayStr);
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<FinancialData | null>(null);

  const fetchFinancialReport = useCallback(async (start: string, end: string) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/reports/net-profit?startDate=${start}&endDate=${end}`);
      if (res.ok) {
        const json = await res.json();
        setData(json);
      }
    } catch (err) {
      console.error('Error fetching financial report:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useDeferredEffect(() => {
    fetchFinancialReport(startDate, endDate);
  }, [startDate, endDate, fetchFinancialReport]);

  const handleRangeChange = (type: 'today' | '7days' | 'month') => {
    setDateRangeType(type);
    const now = new Date();
    const end = jakartaDate(now);
    let start = end;

    if (type === '7days') {
      const sevenDaysAgo = new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000);
      start = jakartaDate(sevenDaysAgo);
    } else if (type === 'month') {
      start = `${end.slice(0, 7)}-01`;
    }

    setStartDate(start);
    setEndDate(end);
  };

  const formatRp = (n: number) => `Rp ${Math.round(n || 0).toLocaleString('id-ID')}`;
  const formatPaymentMethod = (method: string) => {
    const map: Record<string, string> = {
      cash: 'Tunai',
      qris: 'QRIS',
      split: 'Gabungan',
      bon: 'Bon',
    };
    return map[method.toLowerCase()] ?? method;
  };

  const exportToCsv = () => {
    if (!data) return;
    const rows: Array<Array<string | number>> = [
      [`LAPORAN AKUNTANSI & LABA RUGI - ${storeSettings.store_name.toUpperCase()}`],
      ['Periode', `${data.startDate} s/d ${data.endDate}`],
      [''],
      ['KOMPONEN LABA RUGI', 'JUMLAH (IDR)'],
      ['Pendapatan Penjualan Ritel (Gross Revenue)', data.gross_revenue],
      ['Harga Pokok Penjualan (HPP / COGS)', data.total_cogs],
      ['Laba Kotor Penjualan Ritel (Gross Margin)', data.gross_margin],
      ...(ppobEnabled ? [['Pendapatan Komisi Agen PPOB', data.agent_commission]] : []),
      ['Beban Kerugian Barang Rusak / Kadaluarsa (Shrinkage)', -data.shrinkage_loss],
      ['Mutasi kerugian lama tanpa catatan modal (belum dihitung)', data.unknown_shrinkage_cost_count],
      ['Setoran Konsinyasi (informasi arus kas, tidak dikurangi lagi)', data.consignment_cost],
      ['TOTAL LABA BERSIH OPERASIONAL (NET PROFIT)', data.net_profit],
      [''],
      ['NERACA ASET & LIKUIDITAS TOKO', 'NILAI (IDR)'],
      ...(ppobEnabled ? [['Saldo Digital Float PPOB', data.balance_sheet.current_float]] : []),
      ['Total Piutang Kasbon Pelanggan (Receivables)', data.balance_sheet.total_receivable],
      ['Estimasi Nilai Total Persediaan Stok Toko', data.balance_sheet.total_inventory_valuation],
      ['TOTAL ESTIMASI KEKAYAAN ASET TOKO', data.balance_sheet.total_store_wealth],
    ];

    const csvContent = "data:text/csv;charset=utf-8," + rows.map(e => e.join(",")).join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `Laporan_Keuangan_${slugifyStoreName(storeSettings.store_name)}_${data.startDate}_sd_${data.endDate}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };


  const profitMarginPercent = data && data.gross_revenue > 0 
    ? ((data.net_profit / data.gross_revenue) * 100).toFixed(1) 
    : '0.0';

  return (
    <div className="flex flex-col gap-4">
      {/* Header & Filter Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-surface-container border border-outline-variant p-4 rounded-xl">
        <div>
          <h2 className="text-base sm:text-lg font-heading font-semibold tracking-tight text-on-surface">
            Laporan Akuntansi &amp; Laba Rugi
          </h2>
          <p className="text-xs text-on-surface-variant mt-0.5">
            Pembukuan keuangan riil, margin keuntungan, dan neraca aset {storeSettings.store_name}
          </p>
        </div>

        {/* Action Controls & Date Picker */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex bg-surface-container-high p-0.5 rounded-lg border border-outline-variant text-xs">
            <button
              type="button"
              onClick={() => handleRangeChange('today')}
              className={`px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                dateRangeType === 'today' ? 'bg-surface-container-lowest text-on-surface font-semibold border border-outline-variant' : 'text-on-surface-variant hover:text-on-surface font-medium border border-transparent'
              }`}
            >
              Hari Ini
            </button>
            <button
              type="button"
              onClick={() => handleRangeChange('7days')}
              className={`px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                dateRangeType === '7days' ? 'bg-surface-container-lowest text-on-surface font-semibold border border-outline-variant' : 'text-on-surface-variant hover:text-on-surface font-medium border border-transparent'
              }`}
            >
              7 Hari
            </button>
            <button
              type="button"
              onClick={() => handleRangeChange('month')}
              className={`px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                dateRangeType === 'month' ? 'bg-surface-container-lowest text-on-surface font-semibold border border-outline-variant' : 'text-on-surface-variant hover:text-on-surface font-medium border border-transparent'
              }`}
            >
              Bulan Ini
            </button>
          </div>

          <div className="fahinex-input-group flex items-center gap-1.5 bg-surface-container-low px-2.5 py-1.5 rounded-lg border border-outline-variant text-xs">
            <Calendar size={14} className="text-on-surface-variant" aria-hidden="true" />
            <input
              type="date"
              aria-label="Tanggal mulai"
              value={startDate}
              onChange={(e) => {
                setDateRangeType('custom');
                setStartDate(e.target.value);
              }}
              className="bg-transparent text-on-surface outline-none font-mono text-xs"
            />
            <span className="text-on-surface-variant text-xs">–</span>
            <input
              type="date"
              aria-label="Tanggal selesai"
              value={endDate}
              onChange={(e) => {
                setDateRangeType('custom');
                setEndDate(e.target.value);
              }}
              className="bg-transparent text-on-surface outline-none font-mono text-xs"
            />
          </div>

          <button
            type="button"
            onClick={() => fetchFinancialReport(startDate, endDate)}
            className="p-2 bg-surface-container-low hover:bg-surface-container-high text-on-surface-variant hover:text-on-surface rounded-lg border border-outline-variant transition-colors cursor-pointer"
            title="Muat ulang data"
            aria-label="Muat ulang laporan keuangan"
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={exportToCsv}
            className="px-3.5 py-2 bg-primary hover:bg-primary-hover text-on-primary font-semibold text-xs rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer"
            title="Ekspor ke Excel (CSV)"
          >
            <Download size={14} aria-hidden="true" />
            <span>Ekspor CSV</span>
          </button>
        </div>
      </div>

      {loading && !data ? (
        <SkeletonCardGrid
          count={ppobEnabled ? 4 : 3}
          columnsClassName={`grid-cols-1 sm:grid-cols-2 ${ppobEnabled ? 'lg:grid-cols-4' : 'lg:grid-cols-3'}`}
          label="Menghitung buku kas dan laporan keuangan..."
        />
      ) : data ? (
        <>
          {/* Top KPI Metrics — Flat Stripe-style strip */}
          <div className={`grid grid-cols-1 sm:grid-cols-2 ${ppobEnabled ? 'lg:grid-cols-4' : 'lg:grid-cols-3'} bg-surface-container border border-outline-variant rounded-xl divide-y sm:divide-y-0 sm:divide-x divide-outline-variant`}>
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
              <span className="text-xs font-medium text-on-surface-variant">Laba operasional</span>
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

            {/* Komisi Agen PPOB (Opt-in) */}
            {ppobEnabled && (
              <div className="p-4 flex flex-col justify-between gap-2">
                <span className="text-xs font-medium text-on-surface-variant">Profit agen PPOB</span>
                <div>
                  <div className="text-xl font-bold text-on-surface font-mono tracking-tight tabular-nums">{formatRp(data.agent_commission)}</div>
                  <div className="text-xs text-on-surface-variant mt-0.5 tabular-nums">
                    {data.total_agent_tx} transaksi · Vol: {formatRp(data.agent_volume)}
                  </div>
                </div>
              </div>
            )}

            {/* Total Valuasi Aset */}
            <div className="p-4 flex flex-col justify-between gap-2">
              <span className="text-xs font-medium text-on-surface-variant">Total aset toko</span>
              <div>
                <div className="text-xl font-bold text-on-surface font-mono tracking-tight tabular-nums">{formatRp(data.balance_sheet.total_store_wealth)}</div>
                <div className="text-xs text-on-surface-variant mt-0.5">
                  {ppobEnabled ? 'Inventori + Float + Piutang' : 'Inventori + Piutang pelanggan'}
                </div>
              </div>
            </div>
          </div>

          {/* Main 2-Column Content Layout */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Left Column: Laporan Laba Rugi Standar Akuntansi */}
            <div className="lg:col-span-2 bg-surface-container border border-outline-variant p-4 sm:p-5 rounded-xl flex flex-col justify-between">
              <div>
                <h3 className="font-semibold text-sm text-on-surface pb-3 border-b border-outline-variant">
                  Rincian Laba Rugi Operasional
                </h3>

                <div className="divide-y divide-outline-variant/40 mt-2 text-xs">
                  {/* Pendapatan */}
                  <div className="py-2.5 flex justify-between items-center gap-3">
                    <span className="font-medium text-on-surface">1. Penjualan kotor</span>
                    <span className="font-mono font-semibold text-on-surface tabular-nums">{formatRp(data.gross_revenue)}</span>
                  </div>

                  {/* HPP */}
                  <div className="py-2.5 flex justify-between items-center gap-3">
                    <span className="text-on-surface-variant">2. Harga pokok penjualan (HPP)</span>
                    <span className="font-mono font-medium text-error tabular-nums">- {formatRp(data.total_cogs)}</span>
                  </div>

                  {/* Laba Kotor */}
                  <div className="py-2.5 flex justify-between items-center gap-3 bg-surface-container-low px-2.5 rounded-lg font-semibold">
                    <span className="text-on-surface">3. Laba kotor ritel</span>
                    <span className="font-mono text-success tabular-nums">{formatRp(data.gross_margin)}</span>
                  </div>

                  {/* Komisi PPOB (Opt-in) */}
                  {ppobEnabled && (
                    <div className="py-2.5 flex justify-between items-center gap-3">
                      <span className="text-on-surface-variant">Komisi layanan agen PPOB</span>
                      <span className="font-mono font-medium text-success tabular-nums">+ {formatRp(data.agent_commission)}</span>
                    </div>
                  )}

                  {/* Kerugian Shrinkage */}
                  <div className="py-2.5 flex justify-between items-center gap-3">
                    <span className="text-on-surface-variant">Beban barang rusak / kedaluwarsa / hilang</span>
                    <span className="font-mono font-medium text-error tabular-nums">- {formatRp(data.shrinkage_loss)}</span>
                  </div>

                  {/* Konsinyasi */}
                  <div className="py-2.5 flex justify-between items-center gap-3">
                    <span className="text-on-surface-variant">Setoran konsinyasi (informasi arus kas)</span>
                    <span className="font-mono font-medium text-on-surface tabular-nums">{formatRp(data.consignment_cost)}</span>
                  </div>
                </div>

                {/* Accounting Net Profit Total Row */}
                <div className="pt-3 mt-2 border-t-2 border-outline flex justify-between items-center gap-3 text-sm font-bold">
                  <span className="text-on-surface">Laba operasional tercatat</span>
                  <span className={`font-mono text-base tabular-nums ${data.net_profit < 0 ? 'text-error' : 'text-success'}`}>
                    {formatRp(data.net_profit)}
                  </span>
                </div>
              </div>

              <p className="text-xs text-on-surface-variant mt-4 leading-relaxed">
                Belum termasuk biaya umum seperti listrik dan sewa. {data.unknown_shrinkage_cost_count > 0 ? `Ada ${data.unknown_shrinkage_cost_count} mutasi kerugian lama tanpa catatan harga modal; nominalnya belum masuk perhitungan.` : ''}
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
                      <div key={idx} className="flex justify-between gap-2">
                        <span className="truncate">{s.product_name} ({s.qty} unit · {s.type})</span>
                        <span className="font-semibold shrink-0">-{formatRp(s.loss)}</span>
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
                  Neraca Aset &amp; Likuiditas
                </h3>

                <div className="divide-y divide-outline-variant/40 mt-2 text-xs">
                  {ppobEnabled && (
                    <div className="py-2 flex justify-between items-center gap-2">
                      <span className="text-on-surface-variant">Saldo float digital PPOB</span>
                      <span className="font-mono font-semibold text-on-surface tabular-nums">{formatRp(data.balance_sheet.current_float)}</span>
                    </div>
                  )}
                  <div className="py-2 flex justify-between items-center gap-2">
                    <span className="text-on-surface-variant">Piutang bon pelanggan</span>
                    <span className={`font-mono font-semibold tabular-nums ${data.balance_sheet.total_receivable > 0 ? 'text-warning' : 'text-on-surface'}`}>
                      {formatRp(data.balance_sheet.total_receivable)}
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
