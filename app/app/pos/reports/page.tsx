"use client";

import React, { useState, useEffect, useCallback } from 'react';
import {
  ArrowLeft,
  RefreshCw, ChevronDown, ChevronUp,
  PackageSearch, FileSpreadsheet, Loader2,
  AlertTriangle, ShieldAlert,
  Sun, Moon, Printer, RotateCcw, Eye, Layers
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import FahinexLogo from '@/components/brand/FahinexLogo';
import { useStoreSettings } from '@/components/providers/StoreSettingsProvider';
import { slugifyStoreName } from '@/lib/store-settings-types';
import { jakartaDate } from '@/lib/date';
import { downloadServerFile } from '@/lib/download-file';
import { extractApiError } from '@/lib/api/client';
import { useToast } from '@/components/ui/ToastProvider';
import { useDeferredEffect } from '@/lib/useDeferredEffect';
import { SkeletonCardGrid, SkeletonTableRows } from '@/components/ui/Skeleton';
import ModalDialog from '@/components/ui/ModalDialog';

// ─── Types ───────────────────────────────────────────────────────────────────

interface WarungSummary {
  sale_date:         string;
  transaction_count: number;
  gross_revenue:     string;
  gross_margin:      string;
  cash_revenue?:     string;
  qris_revenue?:     string;
  transfer_revenue?: string;
}

interface WarungTx {
  id:               string;
  transaction_code: string;
  total_amount:     string;
  payment_method:   string;
  status?:          string;
  void_reason?:     string | null;
  created_at:       string;
}

interface ReportSaleDetailItem {
  id: number;
  name: string;
  qty: number;
  unit_price: number;
  subtotal: number;
  batches?: Array<{
    batch_id: string;
    batch_code: string;
    expiry_date: string | null;
    qty: number;
  }>;
}

interface ReportSaleDetail {
  transaction_code: string;
  total: number;
  items: ReportSaleDetailItem[];
}

interface ProductPerformance {
  name:          string;
  barcode:       string;
  category:      string;
  unit:          string;
  total_qty:     string;
  total_revenue: string;
  total_margin:  string;
}

interface NetProfitData {
  date:               string;
  gross_revenue:      number;
  total_cogs:         number;
  gross_margin:       number;
  shrinkage_loss:     number;
  shrinkage_details:  { type: string; product_name: string; qty: number; loss: number }[];
  operating_expenses?: number;
  consignment_cost:   number;
  net_profit:         number;
}

interface ExpiringProduct {
  id:                   string;
  barcode:              string;
  name:                 string;
  category:             string;
  unit:                 string;
  stock_qty:            string;
  nearest_expiry_date:  string;
  days_until_expiry:    number;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function formatPaymentMethod(method: string): string {
  const map: Record<string, string> = {
    cash: 'Tunai',
    qris: 'QRIS',
    split: 'Gabungan',
    transfer: 'Transfer / EDC',
    debt: 'Bon (Arsip)',
    bon: 'Bon (Arsip)',
  };
  return map[method.toLowerCase()] ?? method;
}

function formatShrinkageType(type: string): string {
  const map: Record<string, string> = {
    damaged: 'Rusak',
    expired: 'Kedaluwarsa',
    stolen: 'Hilang',
  };
  return map[type.toLowerCase()] ?? type;
}

function formatRp(val: string | number): string {
  return `Rp ${Number(val).toLocaleString('id-ID')}`;
}

function todayISO(): string {
  return jakartaDate();
}

// ─── Sub-components ──────────────────────────────────────────────────────────

function PaymentMixBar({
  cash,
  qris,
  transfer,
}: {
  cash: number;
  qris: number;
  transfer: number;
}) {
  const total = Math.max(0, cash) + Math.max(0, qris) + Math.max(0, transfer);
  if (total <= 0) return null;

  const segments = [
    { key: 'cash', label: 'Tunai', amount: Math.max(0, cash), colorClass: 'bg-primary' },
    { key: 'qris', label: 'QRIS', amount: Math.max(0, qris), colorClass: 'bg-sky-500' },
    { key: 'transfer', label: 'Transfer / EDC', amount: Math.max(0, transfer), colorClass: 'bg-warning' },
  ].filter(s => s.amount > 0);

  return (
    <div className="rounded-xl border border-outline-variant bg-surface-container-lowest p-4 flex flex-col gap-3 print-surface">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-on-surface">Komposisi Metode Pembayaran</span>
        <span className="font-mono text-xs text-on-surface-variant">{formatRp(total)}</span>
      </div>
      <div
        role="img"
        aria-label={`Komposisi pembayaran: ${segments.map(s => `${s.label} ${((s.amount / total) * 100).toFixed(1)}%`).join(', ')}`}
        className="w-full h-2.5 rounded-full bg-surface-container-high overflow-hidden flex gap-0.5"
      >
        {segments.map(seg => {
          const pct = (seg.amount / total) * 100;
          return (
            <div
              key={seg.key}
              className={`h-full ${seg.colorClass} transition-all`}
              style={{ width: `${Math.max(pct, 2)}%` }}
              title={`${seg.label}: ${formatRp(seg.amount)} (${pct.toFixed(1)}%)`}
            />
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs">
        {segments.map(seg => {
          const pct = ((seg.amount / total) * 100).toFixed(1);
          return (
            <div key={seg.key} className="inline-flex items-center gap-2">
              <span className={`w-2.5 h-2.5 rounded-sm ${seg.colorClass}`} aria-hidden="true" />
              <span className="text-on-surface-variant font-medium">{seg.label}</span>
              <span className="font-mono font-semibold text-on-surface">{pct}%</span>
              <span className="font-mono text-on-surface-variant">({formatRp(seg.amount)})</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function StatCard({
  label, value, sub, tone = 'default',
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: 'default' | 'success';
}) {
  return (
    <div className="rounded-xl border border-outline-variant bg-surface-container-lowest p-4 flex flex-col gap-1 min-w-0 print-surface">
      <div className="text-xs font-medium text-on-surface-variant truncate" title={label}>{label}</div>
      <div className={`font-mono text-lg sm:text-xl font-bold leading-tight tabular-nums mt-0.5 ${tone === 'success' ? 'text-success' : 'text-on-surface'}`}>
        {value}
      </div>
      {sub && <div className="text-xs text-on-surface-variant mt-0.5">{sub}</div>}
    </div>
  );
}

// ─── Main ────────────────────────────────────────────────────────────────────

export default function ReportsPage() {
  const router = useRouter();
  const { settings: storeSettings } = useStoreSettings();
  const { showToast } = useToast();
  const [exportingExcel, setExportingExcel] = useState(false);

  const [date, setDate]                     = useState(todayISO());
  const [activeTab, setActiveTab]           = useState<'financial' | 'profit' | 'net-profit'>('financial');

  // Data States
  const [warung, setWarung]                 = useState<WarungSummary | null>(null);
  const [transactions, setTransactions]     = useState<WarungTx[]>([]);
  const [performance, setPerformance]       = useState<ProductPerformance[]>([]);
  const [netProfit, setNetProfit]           = useState<NetProfitData | null>(null);
  const [expiringProducts, setExpiringProducts] = useState<ExpiringProduct[]>([]);

  // Load States
  const [loadingWarung, setLoadingWarung]   = useState(true);
  const [loadingTxs, setLoadingTxs]         = useState(true);
  const [loadingPerformance, setLoadingPerformance] = useState(false);
  const [loadingNetProfit, setLoadingNetProfit]     = useState(false);
  const [netProfitError, setNetProfitError]         = useState<string | null>(null);
  
  const [showTxs, setShowTxs]               = useState(false);
  const [detailLoadingId, setDetailLoadingId] = useState<string | null>(null);
  const [saleDetail, setSaleDetail]         = useState<ReportSaleDetail | null>(null);
  const [voidTarget, setVoidTarget]         = useState<WarungTx | null>(null);
  const [voidReason, setVoidReason]         = useState('');
  const [voidRefundFromShift, setVoidRefundFromShift] = useState(false);
  const [voiding, setVoiding]               = useState(false);
  const [voidError, setVoidError]           = useState('');
  const [userRole, setUserRole]             = useState('');
  const [authChecked, setAuthChecked]       = useState(false);
  const [dark, setDark]                     = useState(true);

  useEffect(() => {
    const syncTheme = () => setDark(document.documentElement.classList.contains('dark'));
    syncTheme();
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'theme') {
        const nextDark = e.newValue !== 'light';
        document.documentElement.classList.toggle('dark', nextDark);
        document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', nextDark ? 'dark' : 'light');
        setDark(nextDark);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const toggleTheme = () => {
    const nextDark = !dark;
    document.documentElement.classList.toggle('dark', nextDark);
    document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', nextDark ? 'dark' : 'light');
    try { localStorage.setItem('theme', nextDark ? 'dark' : 'light'); } catch { /* noop */ }
    setDark(nextDark);
  };

  // Auth guard — gate report fetches until owner role is confirmed
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/auth/me', { signal: controller.signal })
      .then(r => r.json())
      .then(d => {
        const role = d.role ?? '';
        setUserRole(role);
        setAuthChecked(true);
        if (role !== 'owner') router.replace('/');
      })
      .catch(err => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        router.replace('/');
      });
    return () => controller.abort();
  }, [router]);

  const fetchWarung = useCallback(async (d: string, signal?: AbortSignal) => {
    setLoadingWarung(true);
    try {
      const res = await fetch(`/api/sales/daily-summary?date=${d}`, { signal });
      if (res.ok) setWarung(await res.json());
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
    } finally {
      setLoadingWarung(false);
    }
  }, []);

  const fetchTransactions = useCallback(async (d: string, signal?: AbortSignal) => {
    setLoadingTxs(true);
    try {
      const res = await fetch(`/api/sales?date=${d}&limit=100&includeVoided=true`, { signal });
      if (res.ok) {
        const data = await res.json();
        setTransactions(data.items ?? []);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
    } finally {
      setLoadingTxs(false);
    }
  }, []);

  const fetchPerformance = useCallback(async (d: string, signal?: AbortSignal) => {
    setLoadingPerformance(true);
    try {
      const res = await fetch(`/api/sales/product-performance?date=${d}`, { signal });
      if (res.ok) {
        const data = await res.json();
        setPerformance(data.items ?? []);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
    } finally {
      setLoadingPerformance(false);
    }
  }, []);

  const fetchNetProfit = useCallback(async (d: string, signal?: AbortSignal) => {
    setLoadingNetProfit(true);
    setNetProfitError(null);
    try {
      const res = await fetch(`/api/reports/net-profit?date=${d}`, { signal });
      if (res.ok) {
        setNetProfit(await res.json());
      } else {
        const errBody = await res.json().catch(() => ({}));
        setNetProfitError(extractApiError(errBody, 'Gagal memuat laporan laba rugi bersih.').message);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setNetProfitError('Koneksi bermasalah saat memuat laporan laba rugi bersih.');
    } finally {
      setLoadingNetProfit(false);
    }
  }, []);

  const fetchExpiringProducts = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await fetch('/api/products/expiring-soon?days=7', { signal });
      if (res.ok) {
        const data = await res.json();
        setExpiringProducts(data.items ?? []);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
    }
  }, []);

  const reload = useCallback((d: string) => {
    void fetchWarung(d);
    void fetchTransactions(d);
    void fetchExpiringProducts();
    if (activeTab === 'profit') void fetchPerformance(d);
    if (activeTab === 'net-profit') void fetchNetProfit(d);
  }, [fetchWarung, fetchTransactions, fetchPerformance, fetchNetProfit, fetchExpiringProducts, activeTab]);

  const handleOpenSaleDetail = async (tx: WarungTx) => {
    setDetailLoadingId(tx.id);
    try {
      const res = await fetch(`/api/sales/${tx.id}`, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(extractApiError(data, `Gagal memuat detail transaksi ${tx.transaction_code}.`).message, 'error');
        return;
      }
      setSaleDetail({
        transaction_code: tx.transaction_code,
        total: Number(data.receipt?.total ?? tx.total_amount),
        items: Array.isArray(data.items) ? (data.items as ReportSaleDetailItem[]) : [],
      });
    } catch {
      showToast('Koneksi bermasalah saat memuat detail transaksi.', 'error');
    } finally {
      setDetailLoadingId(null);
    }
  };

  const handleConfirmVoid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voidTarget || voiding) return;
    if (voidReason.trim().length < 5) {
      setVoidError('Alasan void / retur minimal 5 karakter.');
      return;
    }
    setVoiding(true);
    setVoidError('');
    try {
      const res = await fetch(`/api/sales/${voidTarget.id}/void`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reason: voidReason.trim(),
          refund_from_active_shift: voidRefundFromShift,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setVoidError(extractApiError(data, 'Gagal membatalkan transaksi.').message);
        return;
      }
      showToast(`Transaksi ${voidTarget.transaction_code} berhasil di-void.`, 'success');
      setVoidTarget(null);
      setVoidReason('');
      setVoidRefundFromShift(false);
      reload(date);
    } catch {
      setVoidError('Koneksi bermasalah saat memproses void.');
    } finally {
      setVoiding(false);
    }
  };

  // Base date-bound fetches (only run after owner auth confirmed; NOT re-triggered by tab switches)
  useDeferredEffect(() => {
    if (!authChecked || userRole !== 'owner') return;
    const controller = new AbortController();
    void fetchWarung(date, controller.signal);
    void fetchTransactions(date, controller.signal);
    return () => controller.abort();
  }, [authChecked, userRole, date, fetchWarung, fetchTransactions]);

  // Expiring products alert is date-independent — fetch once after auth confirmed
  useDeferredEffect(() => {
    if (!authChecked || userRole !== 'owner') return;
    const controller = new AbortController();
    void fetchExpiringProducts(controller.signal);
    return () => controller.abort();
  }, [authChecked, userRole, fetchExpiringProducts]);

  // Tab-specific fetch (only runs for active secondary tab)
  useDeferredEffect(() => {
    if (!authChecked || userRole !== 'owner') return;
    if (activeTab !== 'profit' && activeTab !== 'net-profit') return;
    const controller = new AbortController();
    if (activeTab === 'profit') {
      void fetchPerformance(date, controller.signal);
    } else if (activeTab === 'net-profit') {
      void fetchNetProfit(date, controller.signal);
    }
    return () => controller.abort();
  }, [authChecked, userRole, activeTab, date, fetchPerformance, fetchNetProfit]);

  // Export multi-sheet ergonomic Excel workbook via RLS-enforced server endpoint
  const handleExportExcel = async () => {
    if (exportingExcel) return;
    setExportingExcel(true);
    try {
      const fallbackName = `Laporan_POS_${slugifyStoreName(storeSettings.store_name)}_${date}.xlsx`;
      const result = await downloadServerFile(
        `/api/exports/daily-report?date=${encodeURIComponent(date)}`,
        fallbackName
      );
      if (!result.ok) {
        showToast(result.error, 'error');
        return;
      }
      showToast('Laporan harian Excel (.xlsx) berhasil diunduh.', 'success');
    } finally {
      setExportingExcel(false);
    }
  };

  const isLoading = loadingWarung;
  const hasReportData = Boolean(warung && Number(warung.transaction_count) > 0);

  if (userRole && userRole !== 'owner') return null; // guarded by auth check redirect

  return (
    <div className="bg-background text-on-background min-h-[100dvh] w-full flex flex-col text-sm select-none">

      {/* Header */}
      <header className="bg-surface-container border-b border-outline-variant shrink-0 z-50 print-hidden">
        <div className="max-w-5xl mx-auto w-full flex flex-wrap items-center justify-between gap-2 px-3 sm:px-6 py-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => router.push('/')}
              className="min-w-[var(--target-size)] min-h-[var(--target-size)] inline-flex items-center justify-center p-2 hover:bg-surface-container-highest rounded-lg text-on-surface-variant hover:text-on-surface transition-colors cursor-pointer shrink-0"
              aria-label="Kembali ke Kasir"
            >
              <ArrowLeft size={18} aria-hidden="true" />
            </button>
            <FahinexLogo variant="mark" tone="auto" size="xs" />
            <div className="h-5 w-px bg-outline-variant shrink-0" aria-hidden="true" />
            <h1 className="font-heading text-sm sm:text-lg font-semibold text-on-surface truncate" title={`Laporan · ${storeSettings.store_name}`}>
              Laporan · {storeSettings.store_name}
            </h1>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar max-w-full">
            <input
              id="daily-report-date"
              name="reportDate"
              type="date"
              aria-label="Pilih tanggal laporan"
              value={date}
              max={todayISO()}
              onChange={e => {
                const raw = e.target.value;
                if (!raw) return;
                const latestToday = todayISO();
                if (raw > latestToday) {
                  setDate(latestToday);
                  showToast('Tanggal laporan tidak boleh melebihi hari ini.', 'error');
                  return;
                }
                setDate(raw);
              }}
              className="bg-surface-dim border border-outline-variant rounded-lg px-2.5 py-1.5 text-on-surface font-mono text-xs font-medium focus:border-primary outline-none transition-colors shrink-0"
            />
            <button
              type="button"
              onClick={() => reload(date)}
              disabled={isLoading}
              className="min-w-[var(--target-size)] min-h-[var(--target-size)] inline-flex items-center justify-center p-2 hover:bg-surface-container-highest rounded-lg text-on-surface-variant hover:text-on-surface transition-colors disabled:opacity-40 cursor-pointer shrink-0"
              aria-label="Muat ulang data laporan"
              title="Muat ulang"
            >
              <RefreshCw size={16} className={isLoading ? 'animate-spin' : ''} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              className="min-w-[var(--target-size)] min-h-[var(--target-size)] inline-flex items-center justify-center p-2 hover:bg-surface-container-highest rounded-lg text-on-surface-variant hover:text-on-surface transition-colors cursor-pointer shrink-0"
              aria-label={dark ? 'Gunakan mode terang' : 'Gunakan mode gelap'}
              title={dark ? 'Mode Terang' : 'Mode Gelap'}
            >
              {dark ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
            </button>
            <button
              type="button"
              disabled={isLoading || !hasReportData}
              onClick={() => window.print()}
              aria-label="Cetak laporan"
              className="min-w-[var(--target-size)] min-h-[var(--target-size)] bg-surface-container-low hover:bg-surface-container-high text-on-surface border border-outline-variant text-xs font-semibold rounded-lg px-2.5 sm:px-3 py-2 inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0 disabled:opacity-45 disabled:cursor-not-allowed"
              title={hasReportData ? 'Cetak laporan' : 'Belum ada transaksi pada tanggal ini'}
            >
              <Printer size={14} aria-hidden="true" />
              <span className="hidden sm:inline">Cetak</span>
            </button>
            <button
              type="button"
              disabled={exportingExcel || isLoading || !hasReportData}
              onClick={() => void handleExportExcel()}
              aria-label="Ekspor laporan Excel"
              title={hasReportData ? 'Ekspor laporan Excel (.xlsx)' : 'Belum ada transaksi pada tanggal ini'}
              className="min-h-[var(--target-size)] bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold rounded-lg px-3 sm:px-3.5 py-2 inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0 disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {exportingExcel ? (
                <Loader2 size={14} className="animate-spin" aria-hidden="true" />
              ) : (
                <FileSpreadsheet size={14} aria-hidden="true" />
              )}
              <span className="hidden sm:inline">{exportingExcel ? 'Menyiapkan...' : 'Ekspor Excel'}</span>
              <span className="sm:hidden">Excel</span>
            </button>
          </div>
        </div>
      </header>

      {/* Print-only Report Masthead */}
      <div className="hidden print:block px-6 pt-4 pb-2 border-b border-slate-300">
        <h1 className="font-heading text-lg font-bold">Laporan Harian — {storeSettings.store_name}</h1>
        <p className="text-xs font-mono">Tanggal: {date} (WIB)</p>
      </div>

      {/* Accessible Tab Switcher (Modern Web Guidance: role=tablist + non-color indicator + edge fade) */}
      <div className="bg-surface-container-lowest border-b border-outline-variant shrink-0 print-hidden">
        <div
          role="tablist"
          aria-label="Kategori Laporan"
          className="max-w-5xl mx-auto w-full px-3 sm:px-6 pt-1.5 flex gap-1.5 overflow-x-auto no-scrollbar fahinex-tab-scroller fahinex-tab-scroller--always-fade"
        >
          {(
            [
              { id: 'financial', label: 'Ringkasan Finansial' },
              { id: 'profit', label: 'Laba Produk' },
              { id: 'net-profit', label: 'Laba Rugi Bersih' },
            ] as Array<{ id: 'financial' | 'profit' | 'net-profit'; label: string }>
          ).map(tab => {
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                id={`reports-tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={e => {
                  setActiveTab(tab.id);
                  e.currentTarget.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
                }}
                className={`fahinex-tab-btn text-xs sm:text-[0.8125rem] px-3.5 py-2.5 rounded-t-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  selected
                    ? 'text-on-surface font-semibold bg-surface-container-low/70'
                    : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high/40 font-medium'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      <main className="flex-1 p-3.5 sm:p-6 overflow-y-auto flex flex-col gap-5 sm:gap-6 max-w-5xl mx-auto w-full">
        {activeTab === 'financial' && (
          <>
            {/* ── WARUNG SECTION ────────────────────────────────────────────── */}
            <section className="flex flex-col gap-3">
              <h2 className="font-heading text-sm font-semibold text-on-surface">Penjualan Ritel</h2>

              {loadingWarung ? (
                <SkeletonCardGrid count={6} label="Memuat ringkasan penjualan..." />
              ) : !warung || Number(warung.transaction_count) === 0 ? (
                <div className="bg-surface-container-lowest rounded-xl border border-outline-variant p-6 flex items-center gap-3 text-on-surface-variant">
                  <PackageSearch size={18} aria-hidden="true" />
                  <span className="text-sm">Tidak ada transaksi penjualan pada tanggal ini.</span>
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <StatCard
                      label="Total transaksi"
                      value={String(warung.transaction_count)}
                    />
                    <StatCard
                      label="Omzet kotor"
                      value={formatRp(warung.gross_revenue)}
                    />
                    <StatCard
                      label="Laba kotor"
                      value={formatRp(warung.gross_margin)}
                      tone="success"
                      sub={
                        Number(warung.gross_revenue) > 0
                          ? `${((Number(warung.gross_margin) / Number(warung.gross_revenue)) * 100).toFixed(1)}% margin`
                          : undefined
                      }
                    />
                  </div>
                  <PaymentMixBar
                    cash={Number(warung.cash_revenue || 0)}
                    qris={Number(warung.qris_revenue || 0)}
                    transfer={Number(warung.transfer_revenue || 0)}
                  />
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <StatCard
                      label="Pendapatan tunai"
                      value={formatRp(warung.cash_revenue || 0)}
                    />
                    <StatCard
                      label="Pendapatan QRIS"
                      value={formatRp(warung.qris_revenue || 0)}
                    />
                    <StatCard
                      label="Pendapatan transfer / EDC"
                      value={formatRp(warung.transfer_revenue || 0)}
                    />
                  </div>
                </div>
              )}

              {/* Transaction list toggle */}
              {!loadingWarung && (warung?.transaction_count ?? 0) > 0 && (
                <div className="bg-surface-container-lowest rounded-xl border border-outline-variant overflow-hidden print-surface">
                  <button
                    type="button"
                    aria-expanded={showTxs}
                    onClick={() => setShowTxs(v => !v)}
                    className="w-full flex items-center justify-between px-4 py-3 hover:bg-surface-container-high transition-colors cursor-pointer"
                  >
                    <span className="text-xs sm:text-sm text-on-surface font-semibold">Daftar Transaksi Kasir ({transactions.length})</span>
                    {showTxs ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                  </button>
                  {showTxs && (
                    <div className="border-t border-outline-variant/40 overflow-x-auto">
                      {loadingTxs ? (
                        <SkeletonTableRows rows={4} label="Memuat daftar transaksi..." />
                      ) : transactions.length === 0 ? (
                        <div className="p-4 text-on-surface-variant text-sm text-center">Tidak ada data.</div>
                      ) : (
                        <table className="w-full text-left border-collapse text-xs sm:text-sm">
                          <thead className="bg-surface-container-low text-on-surface-variant text-xs font-medium">
                            <tr>
                              <th className="p-3 pl-4">Kode transaksi</th>
                              <th className="p-3 text-right">Total</th>
                              <th className="p-3 text-center">Metode</th>
                              <th className="p-3 text-right">Waktu</th>
                              {userRole === 'owner' && <th className="p-3 text-center w-24">Aksi</th>}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-outline-variant/40 bg-surface-dim">
                            {transactions.map(tx => {
                              const isVoided = tx.status === 'voided';
                              return (
                              <tr key={tx.id} className={isVoided ? 'bg-surface-container-low/50 opacity-80' : 'hover:bg-surface-container-high/50 transition-colors'}>
                                <td className="p-3 pl-4 font-mono text-[0.6875rem] text-on-surface-variant">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className={isVoided ? 'line-through' : ''} title={tx.transaction_code}>{tx.transaction_code}</span>
                                    {isVoided && (
                                      <span className="px-1.5 py-0.5 rounded bg-error-container text-on-error-container border border-error/30 text-[0.625rem] font-semibold">
                                        Void
                                      </span>
                                    )}
                                  </div>
                                  {isVoided && tx.void_reason && (
                                    <div className="font-sans text-[0.6875rem] text-on-surface-variant mt-0.5 max-w-[16rem] line-clamp-2 break-words" title={tx.void_reason}>{tx.void_reason}</div>
                                  )}
                                </td>
                                <td className={`p-3 text-right font-mono font-semibold tabular-nums whitespace-nowrap ${isVoided ? 'line-through text-on-surface-variant' : ''}`}>{formatRp(tx.total_amount)}</td>
                                <td className="p-3 text-center whitespace-nowrap">
                                  <span className="px-2 py-0.5 rounded-full text-[0.6875rem] font-medium bg-surface-container-high text-on-surface border border-outline-variant">
                                    {formatPaymentMethod(tx.payment_method)}
                                  </span>
                                </td>
                                <td className="p-3 text-right text-on-surface-variant text-[0.6875rem] font-mono tabular-nums whitespace-nowrap">
                                  {new Date(tx.created_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                                </td>
                                {userRole === 'owner' && (
                                  <td className="p-3 text-center whitespace-nowrap">
                                    <div className="inline-flex items-center gap-1">
                                      <button
                                        type="button"
                                        disabled={detailLoadingId === tx.id}
                                        onClick={() => void handleOpenSaleDetail(tx)}
                                        className="px-2 py-1 rounded-md bg-surface-container-low hover:bg-surface-container-high text-on-surface border border-outline-variant text-[0.6875rem] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                        title="Lihat detail item dan batch FEFO"
                                      >
                                        {detailLoadingId === tx.id ? (
                                          <Loader2 size={11} className="animate-spin" aria-hidden="true" />
                                        ) : (
                                          <Eye size={11} aria-hidden="true" />
                                        )}
                                        <span>Detail</span>
                                      </button>
                                      {!isVoided && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setVoidTarget(tx);
                                            setVoidReason('');
                                            setVoidRefundFromShift(false);
                                            setVoidError('');
                                          }}
                                          className="px-2 py-1 rounded-md bg-error-container/50 hover:bg-error-container text-on-error-container border border-error/30 text-[0.6875rem] font-semibold inline-flex items-center gap-1 cursor-pointer"
                                        >
                                          <RotateCcw size={11} aria-hidden="true" />
                                          <span>Void</span>
                                        </button>
                                      )}
                                    </div>
                                  </td>
                                )}
                              </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      )}
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* Expiry warning */}
            {expiringProducts.length > 0 && (
              <section className="flex flex-col gap-3">
                <div className="flex items-center gap-2">
                  <AlertTriangle size={16} className="text-error" />
                  <h2 className="font-heading text-sm font-bold text-error">Peringatan Kedaluwarsa ({expiringProducts.length} Produk)</h2>
                </div>
                <div className="bg-error-container/20 border border-error/20 rounded-xl p-4">
                  <div className="flex flex-col gap-2">
                    {expiringProducts.map(p => (
                      <div key={p.id} className="flex items-center justify-between gap-2 bg-surface-dim border border-outline-variant/20 rounded-lg px-3 py-2">
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <ShieldAlert size={16} className={`shrink-0 ${p.days_until_expiry <= 0 ? 'text-error' : 'text-warning'}`} />
                          <div className="flex items-baseline gap-2 min-w-0 flex-1">
                            <span className="font-semibold text-on-surface text-sm min-w-0 truncate" title={p.name}>{p.name}</span>
                            <span className="text-on-surface-variant text-xs shrink-0 whitespace-nowrap">({Number(p.stock_qty)} {p.unit})</span>
                          </div>
                        </div>
                        <span className={`px-2 py-0.5 rounded text-[0.6875rem] font-medium border shrink-0 whitespace-nowrap ${
                          p.days_until_expiry <= 0
                            ? 'bg-error-container text-on-error-container border-error/25'
                            : 'bg-warning-container text-on-warning-container border-warning/25'
                        }`}>
                          {p.days_until_expiry <= 0 ? 'Kedaluwarsa' : `${p.days_until_expiry} hari lagi`}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </section>
            )}
          </>
        )}

        {/* Tab Laba Produk */}
        {activeTab === 'profit' && (
          <section className="flex flex-col gap-4 bg-surface-container-lowest rounded-xl border border-outline-variant p-4 overflow-hidden print-surface">
            <div className="flex justify-between items-center shrink-0 border-b border-outline-variant pb-3">
              <h2 className="font-heading text-base text-on-surface font-semibold">Analisis Kinerja &amp; Laba Produk</h2>
            </div>

            <div className="flex-1 min-h-0">
              {loadingPerformance ? (
                <SkeletonTableRows rows={6} label="Memuat analisis produk..." />
              ) : performance.length === 0 ? (
                <div className="flex items-center justify-center h-48 text-on-surface-variant text-sm border border-outline-variant rounded-lg bg-surface-dim">
                  Tidak ada barang terjual pada tanggal ini.
                </div>
              ) : (
                <>
                  {/* Mobile Stacked Cards (<768px) — zero horizontal overflow */}
                  <div className="md:hidden flex flex-col divide-y divide-outline-variant/40 border border-outline-variant rounded-lg bg-surface-dim overflow-hidden">
                    {performance.map((p, idx) => {
                      const omzet = Number(p.total_revenue);
                      const untung = Number(p.total_margin);
                      const marginNum = omzet > 0 ? Math.max(0, Math.min(100, (untung / omzet) * 100)) : 0;
                      const marginPct = omzet > 0 ? ((untung / omzet) * 100).toFixed(1) : '0.0';
                      return (
                        <article key={`${p.barcode}-${p.name}-${idx}`} className="p-3.5 flex flex-col gap-2.5 bg-surface-container-low/40">
                          <div className="flex items-start justify-between gap-2 min-w-0">
                            <div className="min-w-0 flex-1">
                              <div className="font-semibold text-sm text-on-surface leading-snug line-clamp-2 break-words" title={p.name}>
                                {p.name}
                              </div>
                              <div className="mt-0.5 text-[0.6875rem] text-on-surface-variant flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                                <span className="font-mono">{p.barcode}</span>
                                <span aria-hidden="true">·</span>
                                <span className="capitalize">{p.category}</span>
                              </div>
                            </div>
                            <span className="bg-success-container text-on-success-container border border-success/25 px-2 py-0.5 rounded text-[0.6875rem] font-bold font-mono shrink-0 tabular-nums">
                              {marginPct}%
                            </span>
                          </div>

                          <div className="grid grid-cols-3 gap-2 pt-2 border-t border-outline-variant/40 text-xs">
                            <div className="min-w-0">
                              <span className="block text-[0.6875rem] text-on-surface-variant">Terjual</span>
                              <span className="font-mono font-bold text-on-surface tabular-nums whitespace-nowrap">
                                {Number(p.total_qty)} {p.unit}
                              </span>
                            </div>
                            <div className="min-w-0">
                              <span className="block text-[0.6875rem] text-on-surface-variant">Omzet</span>
                              <span className="font-mono font-semibold text-on-surface tabular-nums whitespace-nowrap">
                                {formatRp(p.total_revenue)}
                              </span>
                            </div>
                            <div className="min-w-0 text-right">
                              <span className="block text-[0.6875rem] text-on-surface-variant">Profit</span>
                              <span className="font-mono font-bold text-success tabular-nums whitespace-nowrap">
                                {formatRp(p.total_margin)}
                              </span>
                            </div>
                          </div>

                          <div className="w-full h-1.5 rounded-full bg-surface-container-high overflow-hidden" aria-hidden="true">
                            <div className="h-full bg-signal-teal rounded-full" style={{ width: `${Math.max(marginNum, 4)}%` }} />
                          </div>
                        </article>
                      );
                    })}
                  </div>

                  {/* Desktop & Tablet Table (>=768px) */}
                  <div tabIndex={0} role="region" aria-label="Tabel analisis kinerja dan laba produk" className="hidden md:block responsive-table-region max-h-[65dvh] border border-outline-variant rounded-lg bg-surface-dim">
                    <table className="w-full text-left border-collapse text-xs sm:text-sm">
                      <thead>
                        <tr className="bg-surface-container-low border-b border-outline-variant text-xs font-semibold text-on-surface-variant">
                          <th className="p-3 pl-4">Barcode</th>
                          <th className="p-3">Nama Produk</th>
                          <th className="p-3">Kategori</th>
                          <th className="p-3 text-center">Terjual</th>
                          <th className="p-3 text-right">Omzet Penjualan</th>
                          <th className="p-3 text-right text-success">Total Profit</th>
                          <th className="p-3 text-center">Margin %</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-outline-variant/20">
                        {performance.map((p, idx) => {
                          const omzet = Number(p.total_revenue);
                          const untung = Number(p.total_margin);
                          const marginNum = omzet > 0 ? Math.max(0, Math.min(100, (untung / omzet) * 100)) : 0;
                          const marginPct = omzet > 0 ? ((untung / omzet) * 100).toFixed(1) : '0.0';
                          return (
                            <tr key={`${p.barcode}-${p.name}-${idx}`} className="hover:bg-surface-container-high/40 transition-colors">
                              <td className="p-3 pl-4 font-mono text-[0.6875rem] text-on-surface-variant whitespace-nowrap">{p.barcode}</td>
                              <td className="p-3 font-semibold text-on-surface">
                                <div className="min-w-[140px] max-w-[240px] line-clamp-2 break-words" title={p.name}>{p.name}</div>
                              </td>
                              <td className="p-3 capitalize text-on-surface-variant">
                                <div className="max-w-[9rem] truncate" title={p.category}>{p.category}</div>
                              </td>
                              <td className="p-3 text-center font-mono font-bold whitespace-nowrap">{Number(p.total_qty)} {p.unit}</td>
                              <td className="p-3 text-right font-semibold font-mono whitespace-nowrap">{formatRp(p.total_revenue)}</td>
                              <td className="p-3 text-right font-bold text-success font-mono whitespace-nowrap">{formatRp(p.total_margin)}</td>
                              <td className="p-3">
                                <div className="flex flex-col items-center gap-1 min-w-20">
                                  <span className="bg-success-container text-on-success-container border border-success/25 px-2 py-0.5 rounded text-[0.6875rem] font-bold font-mono">
                                    {marginPct}%
                                  </span>
                                  <div className="w-full h-1.5 rounded-full bg-surface-container-high overflow-hidden" aria-hidden="true">
                                    <div className="h-full bg-signal-teal rounded-full" style={{ width: `${Math.max(marginNum, 4)}%` }} />
                                  </div>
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
          </section>
        )}

        {/* Tab Laba Rugi Bersih */}
        {activeTab === 'net-profit' && (
          <section className="flex flex-col gap-4">
            <h2 className="font-heading text-sm font-semibold text-on-surface">Laporan Laba Rugi Bersih — {date}</h2>

            {loadingNetProfit ? (
              <SkeletonCardGrid count={2} columnsClassName="grid-cols-1 sm:grid-cols-2" label="Menghitung laba rugi bersih..." />
            ) : netProfitError && !netProfit ? (
              <div
                id="reports-net-profit-error"
                role="alert"
                className="bg-error-container/30 border border-error/30 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="flex items-start gap-3">
                  <AlertTriangle size={18} className="text-error shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <p className="text-sm font-semibold text-on-surface">Laba rugi bersih gagal dimuat</p>
                    <p className="text-xs text-on-surface-variant mt-0.5">{netProfitError}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void fetchNetProfit(date)}
                  className="px-3.5 py-2 bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0"
                >
                  <RefreshCw size={14} aria-hidden="true" />
                  <span>Coba Muat Ulang</span>
                </button>
              </div>
            ) : !netProfit ? (
              <div className="bg-surface-container-lowest rounded-xl border border-outline-variant p-6 text-on-surface-variant text-center text-sm">
                Tidak ada data untuk tanggal ini.
              </div>
            ) : (
              <>
                {/* Summary Cards */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <StatCard
                    label="Omzet ritel"
                    value={formatRp(netProfit.gross_revenue)}
                  />
                  <StatCard
                    label="HPP (Harga pokok penjualan)"
                    value={formatRp(netProfit.total_cogs)}
                    sub={`Margin: ${netProfit.gross_revenue > 0 ? ((netProfit.gross_margin / netProfit.gross_revenue) * 100).toFixed(1) : 0}%`}
                  />
                </div>

                {/* Breakdown — Single-Rail Accounting Statement */}
                <div className="bg-surface-container-lowest rounded-xl border border-outline-variant p-5 flex flex-col print-surface">
                  <h3 className="font-heading text-sm text-on-surface font-semibold border-b border-outline-variant pb-3">
                    Rincian Perhitungan Laba Rugi
                  </h3>

                  <div className="mt-2 text-xs sm:text-sm">
                    <div className="py-2.5 flex justify-between items-center gap-4 border-b border-outline-variant/40">
                      <span className="font-medium text-on-surface">Penjualan kotor</span>
                      <span className="font-mono font-semibold text-on-surface tabular-nums shrink-0">{formatRp(netProfit.gross_revenue)}</span>
                    </div>
                    <div className="py-2.5 flex justify-between items-center gap-4">
                      <span className="text-on-surface-variant">Harga pokok penjualan (HPP)</span>
                      <span className="font-mono font-medium text-error tabular-nums shrink-0">- {formatRp(netProfit.total_cogs)}</span>
                    </div>
                    <div className="-mx-2.5 px-2.5 py-2.5 flex justify-between items-center gap-4 bg-surface-container-low rounded-lg ring-1 ring-inset ring-outline-variant/50 font-semibold">
                      <span className="text-on-surface">Laba kotor ritel</span>
                      <span className={`font-mono tabular-nums shrink-0 ${netProfit.gross_margin < 0 ? 'text-error' : 'text-success'}`}>
                        {formatRp(netProfit.gross_margin)}
                      </span>
                    </div>
                    <div className="py-2.5 flex justify-between items-center gap-4">
                      <span className="text-on-surface-variant">Beban penyusutan (rusak / kedaluwarsa / hilang)</span>
                      <span className="font-mono font-medium text-error tabular-nums shrink-0">- {formatRp(netProfit.shrinkage_loss)}</span>
                    </div>
                    <div className="py-2.5 flex justify-between items-center gap-4 border-t border-outline-variant/40">
                      <span className="text-on-surface-variant">Biaya operasional</span>
                      <span className="font-mono font-medium text-error tabular-nums shrink-0">- {formatRp(netProfit.operating_expenses || 0)}</span>
                    </div>
                  </div>

                  <div className="border-t-2 border-outline pt-3 mt-1 flex justify-between items-center gap-4">
                    <span className="font-heading font-bold text-sm sm:text-base text-on-surface">Laba bersih tercatat</span>
                    <span className={`font-bold text-base sm:text-lg font-mono tabular-nums shrink-0 ${netProfit.net_profit >= 0 ? 'text-success' : 'text-error'}`}>
                      {formatRp(netProfit.net_profit)}
                    </span>
                  </div>

                  <div className="mt-3 pt-3 border-t border-outline-variant/50 flex justify-between items-center gap-4 text-xs">
                    <span className="text-on-surface-variant">
                      Setoran konsinyasi <span className="text-on-surface-variant/75">(informasi arus kas, sudah tercakup di HPP)</span>
                    </span>
                    <span className="font-mono font-medium text-on-surface tabular-nums shrink-0">
                      {formatRp(netProfit.consignment_cost)}
                    </span>
                  </div>
                </div>

                {/* Shrinkage Details */}
                {netProfit.shrinkage_details && netProfit.shrinkage_details.length > 0 && (
                  <div className="bg-surface-container-lowest rounded-xl border border-outline-variant p-4 print-surface">
                    <div className="text-xs text-on-surface font-semibold mb-3 flex items-center gap-1.5">
                      <AlertTriangle size={14} className="text-warning" aria-hidden="true" /> Detail kerugian penyusutan hari ini
                    </div>
                    <div className="flex flex-col gap-1.5">
                      {netProfit.shrinkage_details.map((d, i) => (
                        <div key={i} className="flex items-center justify-between gap-2 bg-surface-dim border border-outline-variant/60 rounded-lg px-3 py-2 text-sm">
                          <div className="flex items-center gap-2 min-w-0 flex-1">
                            <span className={`px-1.5 py-0.5 rounded text-[0.6875rem] font-medium border shrink-0 whitespace-nowrap ${
                              d.type === 'expired' ? 'bg-warning-container text-on-warning-container border-warning/25'
                              : d.type === 'stolen' ? 'bg-error-container text-on-error-container border-error/25'
                              : 'bg-warning-container text-on-warning-container border-warning/25'
                            }`}>{formatShrinkageType(d.type)}</span>
                            <span className="text-on-surface font-medium min-w-0 truncate" title={d.product_name}>{d.product_name}</span>
                            <span className="text-on-surface-variant text-xs shrink-0 whitespace-nowrap">({d.qty} unit)</span>
                          </div>
                          <span className="text-error font-semibold font-mono text-xs tabular-nums shrink-0 whitespace-nowrap">−{formatRp(d.loss)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </section>
        )}
      </main>

      <ModalDialog
        id="reports-sale-detail-dialog"
        open={Boolean(saleDetail)}
        onClose={() => setSaleDetail(null)}
        title={`Detail Transaksi & Batch — ${saleDetail?.transaction_code ?? ''}`}
        subtitle={saleDetail ? `Total: ${formatRp(saleDetail.total)}` : undefined}
        icon={<Layers size={18} aria-hidden="true" />}
        maxWidth="34rem"
        footer={
          <button
            type="button"
            onClick={() => setSaleDetail(null)}
            className="px-4 py-2 rounded-lg bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold cursor-pointer"
          >
            Tutup
          </button>
        }
      >
        {saleDetail && (
          <ul className="divide-y divide-outline-variant/50 text-xs">
            {saleDetail.items.map((item, idx) => (
              <li key={`${item.id}-${idx}`} className="py-2.5 flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-on-surface">
                    {item.name} <span className="font-mono font-normal text-on-surface-variant">× {item.qty}</span>
                  </span>
                  <span className="font-mono font-semibold tabular-nums text-on-surface shrink-0">
                    {formatRp(item.subtotal)}
                  </span>
                </div>
                {Array.isArray(item.batches) && item.batches.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {item.batches.map(b => (
                      <span
                        key={`${item.id}-${b.batch_id}`}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-surface-container-high border border-outline-variant font-mono text-[0.625rem] text-on-surface-variant"
                      >
                        <strong className="text-on-surface">{b.batch_code}</strong>
                        <span>· {b.qty} unit</span>
                        {b.expiry_date && <span>· Exp {b.expiry_date}</span>}
                      </span>
                    ))}
                  </div>
                ) : (
                  <span className="text-[0.625rem] text-on-surface-variant">
                    Stok tanpa catatan batch terpisah
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </ModalDialog>

      <ModalDialog
        id="reports-void-dialog"
        open={Boolean(voidTarget)}
        onClose={() => {
          if (!voiding) setVoidTarget(null);
        }}
        title="Void / Retur Transaksi Penuh"
        subtitle={voidTarget ? `${voidTarget.transaction_code} · ${formatRp(voidTarget.total_amount)}` : undefined}
        icon={<RotateCcw size={18} className="text-error" aria-hidden="true" />}
        maxWidth="28rem"
      >
        {voidTarget && (
          <form onSubmit={handleConfirmVoid} className="flex flex-col gap-3">
            <p className="text-xs text-on-surface-variant leading-relaxed">
              Seluruh item transaksi akan dibatalkan, stok dikembalikan ke SKU terjual, dan stempel loyalty (jika ada) dibalik. Void ditolak bila setoran konsinyasi sudah dibayar.
            </p>
            <div className="flex flex-col gap-1">
              <label htmlFor="reports-void-reason" className="text-xs font-medium text-on-surface-variant">
                Alasan Void / Retur *
              </label>
              <input
                id="reports-void-reason"
                type="text"
                required
                minLength={5}
                maxLength={250}
                value={voidReason}
                onChange={e => setVoidReason(e.target.value)}
                placeholder="Contoh: pelanggan membatalkan belanja / salah input qty"
                className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-xs text-on-surface focus:border-primary outline-none"
                disabled={voiding}
              />
            </div>

            {['cash', 'split'].includes(String(voidTarget.payment_method).toLowerCase()) && (
              <label className="flex items-start gap-2.5 p-2.5 rounded-lg bg-surface-container-low border border-outline-variant cursor-pointer">
                <input
                  id="reports-void-refund-shift"
                  type="checkbox"
                  checked={voidRefundFromShift}
                  onChange={e => setVoidRefundFromShift(e.target.checked)}
                  className="mt-0.5 accent-primary"
                  disabled={voiding}
                />
                <span className="text-xs leading-snug text-on-surface">
                  <span className="font-semibold block">Potong refund tunai dari kas laci shift aktif</span>
                  <span className="text-[0.6875rem] text-on-surface-variant">
                    Hanya berlaku bila transaksi berasal dari shift yang sudah ditutup. Shift lama tidak diubah.
                  </span>
                </span>
              </label>
            )}

            {voidError && (
              <p role="alert" className="text-xs font-medium text-error">{voidError}</p>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-outline-variant">
              <button
                type="button"
                onClick={() => setVoidTarget(null)}
                disabled={voiding}
                className="px-3.5 py-2 rounded-lg border border-outline-variant text-xs font-semibold text-on-surface-variant hover:text-on-surface cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={voiding}
                className="px-4 py-2 rounded-lg bg-error hover:bg-error/90 text-on-error text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {voiding && <Loader2 size={12} className="animate-spin" aria-hidden="true" />}
                <span>Konfirmasi Void</span>
              </button>
            </div>
          </form>
        )}
      </ModalDialog>
    </div>
  );
}
