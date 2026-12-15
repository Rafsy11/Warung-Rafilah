"use client";

import React, { useState, useEffect, useCallback } from 'react';
import {
  BarChart3, TrendingUp, Wallet, ShoppingCart, ArrowLeft,
  RefreshCw, ChevronDown, ChevronUp, AlertCircle,
  Smartphone, FileText, QrCode, ArrowDownCircle, ArrowRightLeft,
  DollarSign, PackageSearch, Download, History, Award, Banknote,
  AlertTriangle, PackageX, ShieldAlert, TrendingDown, Package,
  Sun, Moon, Printer
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import FahinexLogo from '@/components/brand/FahinexLogo';
import { useStoreSettings } from '@/components/providers/StoreSettingsProvider';
import { slugifyStoreName } from '@/lib/store-settings-types';
import { jakartaDate } from '@/lib/mobile-api';
import { SkeletonCardGrid, SkeletonTableRows } from '@/components/ui/Skeleton';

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

interface AgentSummaryBreakdown {
  service_type: string;
  count:        number;
  volume:       string;
  commission:   string;
}

interface AgentSummary {
  date:              string;
  transaction_count: number;
  gross_volume:      string;
  total_commission:  string;
  total_admin_fee:   string;
  breakdown:         AgentSummaryBreakdown[];
  closing:           { status: string; closing_float: string; total_commission: string } | null;
}

interface WarungTx {
  id:               string;
  transaction_code: string;
  total_amount:     string;
  payment_method:   string;
  created_at:       string;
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

interface AgentClosingLog {
  id:                 string;
  closing_date:       string;
  opening_float:      string;
  closing_float:      string;
  total_transactions: number;
  total_commission:   string;
  total_admin_fee:    string;
  status:             string;
  created_at:         string;
  closed_by_name:     string | null;
}

interface NetProfitData {
  date:               string;
  gross_revenue:      number;
  total_cogs:         number;
  gross_margin:       number;
  agent_commission:   number;
  shrinkage_loss:     number;
  shrinkage_details:  { type: string; product_name: string; qty: number; loss: number }[];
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

const SERVICE_LABEL: Record<string, string> = {
  e_wallet_topup:  'E-Wallet Topup',
  bill_payment:    'Bayar Tagihan',
  qris_deposit:    'QRIS Deposit',
  cash_withdrawal: 'Tarik Tunai',
  transfer:        'Transfer Dana',
};

const SERVICE_ICON: Record<string, React.ElementType> = {
  e_wallet_topup:  Smartphone,
  bill_payment:    FileText,
  qris_deposit:    QrCode,
  cash_withdrawal: ArrowDownCircle,
  transfer:        ArrowRightLeft,
};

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
    { key: 'qris', label: 'QRIS', amount: Math.max(0, qris), colorClass: 'bg-signal-teal' },
    { key: 'transfer', label: 'Transfer', amount: Math.max(0, transfer), colorClass: 'bg-warning' },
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
  label, value, sub, icon: Icon, accent = 'secondary',
}: {
  label: string;
  value: string;
  sub?: string;
  icon: React.ElementType;
  accent?: 'primary' | 'secondary' | 'accentGreen' | 'tertiary';
}) {
  const colors: Record<string, string> = {
    primary:     'bg-surface-container-lowest border-outline-variant text-on-surface',
    secondary:   'bg-surface-container-lowest border-outline-variant text-on-surface',
    accentGreen: 'bg-surface-container-lowest border-signal-teal/40 text-on-surface',
    tertiary:    'bg-surface-container-lowest border-outline-variant text-on-surface',
  };
  const iconColors: Record<string, string> = {
    primary:     'bg-primary-container text-on-primary-container',
    secondary:   'bg-secondary-container text-on-secondary-container',
    accentGreen: 'bg-success-container text-on-success-container',
    tertiary:    'bg-tertiary-container text-on-tertiary-container',
  };
  return (
    <div className={`rounded-xl border p-4 flex gap-3 items-start print-surface ${colors[accent]}`}>
      <div className={`p-2 rounded-lg shrink-0 ${iconColors[accent]}`}>
        <Icon size={18} aria-hidden="true" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-xs font-medium text-on-surface-variant truncate">{label}</div>
        <div className="font-mono text-lg sm:text-xl text-on-surface font-bold leading-tight mt-1">{value}</div>
        {sub && <div className="text-xs text-on-surface-variant mt-1">{sub}</div>}
      </div>
    </div>
  );
}

// ─── Main ────────────────────────────────────────────────────────────────────

export default function ReportsPage() {
  const router = useRouter();
  const { settings: storeSettings } = useStoreSettings();
  const ppobEnabled = storeSettings.ppob_enabled;

  const [date, setDate]                     = useState(todayISO());
  const [activeTab, setActiveTab]           = useState<'financial' | 'profit' | 'closings' | 'net-profit'>('financial');
  
  // Data States
  const [warung, setWarung]                 = useState<WarungSummary | null>(null);
  const [agent, setAgent]                   = useState<AgentSummary | null>(null);
  const [transactions, setTransactions]     = useState<WarungTx[]>([]);
  const [performance, setPerformance]       = useState<ProductPerformance[]>([]);
  const [closings, setClosings]             = useState<AgentClosingLog[]>([]);
  const [netProfit, setNetProfit]           = useState<NetProfitData | null>(null);
  const [expiringProducts, setExpiringProducts] = useState<ExpiringProduct[]>([]);

  // Load States
  const [loadingWarung, setLoadingWarung]   = useState(true);
  const [loadingAgent, setLoadingAgent]     = useState(true);
  const [loadingTxs, setLoadingTxs]         = useState(true);
  const [loadingPerformance, setLoadingPerformance] = useState(false);
  const [loadingClosings, setLoadingClosings]       = useState(false);
  const [loadingNetProfit, setLoadingNetProfit]     = useState(false);
  const [loadingExpiring, setLoadingExpiring]       = useState(false);
  
  const [showTxs, setShowTxs]               = useState(false);
  const [userRole, setUserRole]             = useState('');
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

  // Auth guard
  useEffect(() => {
    fetch('/api/auth/me')
      .then(r => r.json())
      .then(d => {
        setUserRole(d.role ?? '');
        if (d.role !== 'owner') router.replace('/');
      })
      .catch(() => router.replace('/'));
  }, [router]);

  const fetchWarung = useCallback(async (d: string) => {
    setLoadingWarung(true);
    try {
      const res = await fetch(`/api/sales/daily-summary?date=${d}`);
      if (res.ok) setWarung(await res.json());
    } catch { /* silent */ } finally {
      setLoadingWarung(false);
    }
  }, []);

  const fetchAgent = useCallback(async (d: string) => {
    setLoadingAgent(true);
    try {
      const res = await fetch(`/api/agent/daily-summary?date=${d}`);
      if (res.ok) setAgent(await res.json());
    } catch { /* silent */ } finally {
      setLoadingAgent(false);
    }
  }, []);

  const fetchTransactions = useCallback(async (d: string) => {
    setLoadingTxs(true);
    try {
      const res = await fetch(`/api/sales?date=${d}&limit=50`);
      if (res.ok) {
        const data = await res.json();
        setTransactions(data.items ?? []);
      }
    } catch { /* silent */ } finally {
      setLoadingTxs(false);
    }
  }, []);

  const fetchPerformance = useCallback(async (d: string) => {
    setLoadingPerformance(true);
    try {
      const res = await fetch(`/api/sales/product-performance?date=${d}`);
      if (res.ok) {
        const data = await res.json();
        setPerformance(data.items ?? []);
      }
    } catch { /* silent */ } finally {
      setLoadingPerformance(false);
    }
  }, []);

  const fetchClosings = useCallback(async () => {
    setLoadingClosings(true);
    try {
      const res = await fetch('/api/agent/closings');
      if (res.ok) {
        const data = await res.json();
        setClosings(data.items ?? []);
      }
    } catch { /* silent */ } finally {
      setLoadingClosings(false);
    }
  }, []);

  const fetchNetProfit = useCallback(async (d: string) => {
    setLoadingNetProfit(true);
    try {
      const res = await fetch(`/api/reports/net-profit?date=${d}`);
      if (res.ok) setNetProfit(await res.json());
    } catch { /* silent */ } finally {
      setLoadingNetProfit(false);
    }
  }, []);

  const fetchExpiringProducts = useCallback(async () => {
    setLoadingExpiring(true);
    try {
      const res = await fetch('/api/products/expiring-soon?days=7');
      if (res.ok) {
        const data = await res.json();
        setExpiringProducts(data.items ?? []);
      }
    } catch { /* silent */ } finally {
      setLoadingExpiring(false);
    }
  }, []);

  const reload = useCallback((d: string) => {
    fetchWarung(d);
    if (ppobEnabled) fetchAgent(d);
    else setLoadingAgent(false);
    fetchTransactions(d);
    fetchExpiringProducts();
    if (activeTab === 'profit') fetchPerformance(d);
    if (activeTab === 'closings' && ppobEnabled) fetchClosings();
    if (activeTab === 'net-profit') fetchNetProfit(d);
  }, [fetchWarung, fetchAgent, fetchTransactions, fetchPerformance, fetchClosings, fetchNetProfit, fetchExpiringProducts, activeTab, ppobEnabled]);

  useEffect(() => {
    const timer = setTimeout(() => {
      reload(date);
    }, 0);
    return () => clearTimeout(timer);
  }, [date, reload]);

  useEffect(() => {
    if (activeTab === 'profit') {
      const timer = setTimeout(() => {
        fetchPerformance(date);
      }, 0);
      return () => clearTimeout(timer);
    } else if (activeTab === 'closings') {
      const timer = setTimeout(() => {
        fetchClosings();
      }, 0);
      return () => clearTimeout(timer);
    } else if (activeTab === 'net-profit') {
      const timer = setTimeout(() => {
        fetchNetProfit(date);
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [activeTab, date, fetchPerformance, fetchClosings, fetchNetProfit]);

  // Export CSV logic
  const handleExportCSV = () => {
    let csvContent = "data:text/csv;charset=utf-8,";
    
    // Header
    csvContent += `LAPORAN HARIAN POS ${storeSettings.store_name.toUpperCase()} - TANGGAL: ${date}\n\n`;
    
    // Penjualan Ritel Section
    csvContent += "--- LAPORAN PENJUALAN RITEL ---\n";
    if (warung) {
      csvContent += `Total Transaksi,${warung.transaction_count}\n`;
      csvContent += `Gross Revenue,Rp ${Number(warung.gross_revenue).toLocaleString('id-ID')}\n`;
      csvContent += `Pendapatan Tunai (Cash),Rp ${Number(warung.cash_revenue || 0).toLocaleString('id-ID')}\n`;
      csvContent += `Pendapatan QRIS,Rp ${Number(warung.qris_revenue || 0).toLocaleString('id-ID')}\n`;
      csvContent += `Pendapatan Transfer,Rp ${Number(warung.transfer_revenue || 0).toLocaleString('id-ID')}\n`;
      csvContent += `Gross Margin,Rp ${Number(warung.gross_margin).toLocaleString('id-ID')}\n\n`;
      
      // Transactions List
      csvContent += "KODE TRANSAKSI,TOTAL,METODE BAYAR,JAM\n";
      transactions.forEach(t => {
        const jam = new Date(t.created_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
        csvContent += `"${t.transaction_code}",${t.total_amount},"${t.payment_method}","${jam}"\n`;
      });
      csvContent += "\n";
    } else {
      csvContent += "Tidak ada data penjualan ritel.\n\n";
    }

    // Agent Section (only when PPOB enabled)
    if (ppobEnabled) {
      csvContent += "--- LAPORAN TRANSAKSI AGEN ---\n";
      if (agent) {
        csvContent += `Total Transaksi Agen,${agent.transaction_count}\n`;
        csvContent += `Volume Transaksi,Rp ${Number(agent.gross_volume).toLocaleString('id-ID')}\n`;
        csvContent += `Total Komisi Agen,Rp ${Number(agent.total_commission).toLocaleString('id-ID')}\n`;
        csvContent += `Total Admin Fee,Rp ${Number(agent.total_admin_fee).toLocaleString('id-ID')}\n\n`;
        
        // Agent breakdown
        csvContent += "LAYANAN,JUMLAH TX,VOLUME,KOMISI\n";
        agent.breakdown.forEach(b => {
          csvContent += `"${SERVICE_LABEL[b.service_type] || b.service_type}",${b.count},${b.volume},${b.commission}\n`;
        });
      } else {
        csvContent += "Tidak ada data transaksi agen.\n";
      }
    }

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `Laporan_POS_${slugifyStoreName(storeSettings.store_name)}_${date}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const isLoading = loadingWarung || loadingAgent;

  if (userRole && userRole !== 'owner') return null; // guarded by auth check redirect

  return (
    <div className="bg-background text-on-background min-h-[100dvh] w-full flex flex-col font-body-md select-none">

      {/* Header */}
      <header className="bg-surface-container flex flex-wrap items-center gap-2.5 sm:gap-4 px-3 sm:px-6 py-2.5 min-h-14 border-b border-outline-variant shrink-0 z-50 print-hidden">
        <button
          type="button"
          onClick={() => router.push('/')}
          className="p-2 hover:bg-surface-container-highest rounded-lg text-on-surface-variant hover:text-primary transition-colors cursor-pointer"
          aria-label="Kembali ke Kasir"
        >
          <ArrowLeft size={18} />
        </button>
        <div className="flex items-center gap-2.5 min-w-0">
          <FahinexLogo variant="mark" tone="auto" size="xs" />
          <div className="h-5 w-px bg-outline-variant" aria-hidden="true" />
          <BarChart3 size={18} className="text-primary shrink-0" aria-hidden="true" />
          <h1 className="font-heading text-base sm:text-lg font-bold text-on-surface truncate">Laporan Detail · {storeSettings.store_name}</h1>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <input
            type="date"
            aria-label="Pilih tanggal laporan"
            value={date}
            max={todayISO()}
            onChange={e => setDate(e.target.value)}
            className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-1.5 text-on-surface font-mono text-xs font-medium focus:border-signal-teal outline-none transition-colors"
          />
          <button
            type="button"
            onClick={() => reload(date)}
            disabled={isLoading}
            className="p-2 hover:bg-surface-container-highest rounded-lg text-on-surface-variant hover:text-on-surface transition-colors disabled:opacity-40 cursor-pointer"
            aria-label="Muat ulang data laporan"
            title="Muat ulang"
          >
            <RefreshCw size={16} className={isLoading ? 'animate-spin' : ''} />
          </button>
          <button
            type="button"
            onClick={toggleTheme}
            className="p-2 hover:bg-surface-container-highest rounded-lg text-on-surface-variant hover:text-on-surface transition-colors cursor-pointer"
            aria-label={dark ? 'Gunakan mode terang' : 'Gunakan mode gelap'}
            title={dark ? 'Mode Terang' : 'Mode Gelap'}
          >
            {dark ? <Sun size={16} className="text-warning" /> : <Moon size={16} className="text-secondary" />}
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="bg-surface-container-low hover:bg-surface-container-high text-on-surface border border-outline-variant text-xs font-semibold rounded-lg px-3 py-2 flex items-center gap-1.5 transition-colors cursor-pointer"
            title="Cetak laporan"
          >
            <Printer size={14} aria-hidden="true" />
            <span className="hidden sm:inline">Cetak</span>
          </button>
          <button
            type="button"
            onClick={handleExportCSV}
            className="bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold rounded-lg px-3.5 py-2 flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Download size={14} aria-hidden="true" />
            <span>Ekspor CSV</span>
          </button>
        </div>
      </header>

      {/* Print-only Report Masthead */}
      <div className="hidden print:block px-6 pt-4 pb-2 border-b border-slate-300">
        <h1 className="font-heading text-lg font-bold">Laporan Harian — {storeSettings.store_name}</h1>
        <p className="text-xs font-mono">Tanggal: {date} (WIB)</p>
      </div>

      {/* Accessible Tab Switcher (Modern Web Guidance: role=tablist + non-color indicator + edge fade) */}
      <div
        role="tablist"
        aria-label="Kategori Laporan"
        className="bg-surface-container-lowest border-b border-outline-variant px-3 sm:px-6 pt-1.5 shrink-0 flex gap-1.5 overflow-x-auto no-scrollbar fahinex-tab-scroller fahinex-tab-scroller--always-fade print-hidden"
      >
        {(
          [
            { id: 'financial', label: 'Ringkasan Finansial' },
            { id: 'profit', label: 'Laba Produk' },
            ...(ppobEnabled ? [{ id: 'closings' as const, label: 'Histori Tutup Kas Agen' }] : []),
            { id: 'net-profit', label: 'Laba Rugi Bersih' },
          ] as Array<{ id: 'financial' | 'profit' | 'closings' | 'net-profit'; label: string }>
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
              className={`fahinex-tab-btn text-xs sm:text-[13px] px-3.5 py-2.5 rounded-t-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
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

      <main className="flex-1 p-3.5 sm:p-6 overflow-y-auto flex flex-col gap-5 sm:gap-6 max-w-5xl mx-auto w-full">
        {activeTab === 'financial' && (
          <>
            {/* ── WARUNG SECTION ────────────────────────────────────────────── */}
            <section className="flex flex-col gap-3">
              <div className="flex items-center gap-2">
                <ShoppingCart size={16} className="text-primary" aria-hidden="true" />
                <h2 className="font-heading text-sm font-bold text-on-surface">Penjualan Ritel</h2>
              </div>

              {loadingWarung ? (
                <SkeletonCardGrid count={6} label="Memuat ringkasan penjualan..." />
              ) : !warung || Number(warung.transaction_count) === 0 ? (
                <div className="bg-surface-container-lowest rounded-xl border border-outline-variant p-6 flex items-center gap-3 text-on-surface-variant">
                  <PackageSearch size={20} aria-hidden="true" />
                  <span className="text-sm">Tidak ada transaksi penjualan pada tanggal ini.</span>
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <StatCard
                        label="Total Transaksi"
                        value={String(warung.transaction_count)}
                        icon={ShoppingCart}
                        accent="secondary"
                      />
                      <StatCard
                        label="Omzet Kotor (Gross)"
                        value={formatRp(warung.gross_revenue)}
                        icon={TrendingUp}
                        accent="secondary"
                      />
                      <StatCard
                        label="Laba Kotor (Margin)"
                        value={formatRp(warung.gross_margin)}
                        sub={
                          Number(warung.gross_revenue) > 0
                            ? `${((Number(warung.gross_margin) / Number(warung.gross_revenue)) * 100).toFixed(1)}% profitabilitas`
                            : undefined
                        }
                        icon={DollarSign}
                        accent="tertiary"
                      />
                    </div>
                    <PaymentMixBar
                      cash={Number(warung.cash_revenue || 0)}
                      qris={Number(warung.qris_revenue || 0)}
                      transfer={Number(warung.transfer_revenue || 0)}
                    />
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <StatCard
                        label="Pendapatan Tunai (Cash)"
                        value={formatRp(warung.cash_revenue || 0)}
                        icon={Banknote}
                        accent="primary"
                      />
                      <StatCard
                        label="Pendapatan QRIS"
                        value={formatRp(warung.qris_revenue || 0)}
                        icon={QrCode}
                        accent="accentGreen"
                      />
                      <StatCard
                        label="Pendapatan Transfer"
                        value={formatRp(warung.transfer_revenue || 0)}
                        icon={ArrowRightLeft}
                        accent="primary"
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
                          <thead className="bg-surface-container-low text-on-surface-variant text-xs font-semibold">
                            <tr>
                              <th className="p-3 pl-4">Kode Transaksi</th>
                              <th className="p-3 text-right">Total</th>
                              <th className="p-3 text-center">Metode</th>
                              <th className="p-3 text-right">Waktu</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-outline-variant/20 bg-surface-dim">
                            {transactions.map(tx => (
                              <tr key={tx.id} className="hover:bg-surface-container-high/40 transition-colors">
                                <td className="p-3 pl-4 font-mono text-[11px] text-on-surface-variant">{tx.transaction_code}</td>
                                <td className="p-3 text-right font-semibold">{formatRp(tx.total_amount)}</td>
                                <td className="p-3 text-center">
                                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                    tx.payment_method === 'cash'
                                      ? 'bg-secondary-container/60 text-on-secondary-container'
                                      : tx.payment_method === 'split'
                                      ? 'bg-tertiary-container/60 text-on-tertiary-container border border-tertiary/20'
                                      : 'bg-primary-container/60 text-on-primary-container'
                                  }`}>
                                    {tx.payment_method}
                                  </span>
                                </td>
                                <td className="p-3 text-right text-on-surface-variant text-[11px] font-mono">
                                  {new Date(tx.created_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* ── AGENT SECTION (Opt-in PPOB Only) ─────────────────────────── */}
            {ppobEnabled && (
            <section className="flex flex-col gap-3">
              <div className="flex items-center gap-2">
                <Wallet size={16} className="text-primary" />
                <h2 className="font-heading text-sm font-bold text-on-surface">Layanan Agen</h2>
                {agent?.closing && (
                  <span className={`ml-2 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                    agent.closing.status === 'closed'
                      ? 'bg-secondary-container text-on-secondary-container'
                      : 'bg-warning-container text-on-warning-container border border-warning/25'
                  }`}>
                    KAS {agent.closing.status === 'closed' ? 'SUDAH DITUTUP' : 'OPEN'}
                  </span>
                )}
              </div>

              {loadingAgent ? (
                <SkeletonCardGrid count={4} columnsClassName="grid-cols-1 sm:grid-cols-2 lg:grid-cols-4" label="Memuat data agen..." />
              ) : !agent || agent.transaction_count === 0 ? (
                <div className="bg-surface-container rounded-xl border border-outline-variant p-6 flex items-center gap-3 text-on-surface-variant">
                  <PackageSearch size={20} />
                  <span className="font-body-md text-body-md">Tidak ada transaksi agen pada tanggal ini.</span>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <StatCard
                      label="Total Transaksi"
                      value={String(agent.transaction_count)}
                      icon={BarChart3}
                      accent="primary"
                    />
                    <StatCard
                      label="Gross Volume"
                      value={formatRp(agent.gross_volume)}
                      icon={TrendingUp}
                      accent="primary"
                    />
                    <StatCard
                      label="Total Komisi"
                      value={formatRp(agent.total_commission)}
                      icon={Award}
                      accent="accentGreen"
                    />
                    <StatCard
                      label="Total Admin Fee"
                      value={formatRp(agent.total_admin_fee)}
                      icon={Wallet}
                      accent="secondary"
                    />
                  </div>

                  {/* Per-service breakdown */}
                  {agent.breakdown.length > 0 && (
                    <div className="bg-surface-container rounded-xl border border-outline-variant p-4">
                      <div className="text-xs text-on-surface-variant mb-3 font-semibold">
                        Rincian per Layanan Agen
                      </div>
                      <div className="flex flex-col gap-2">
                        {agent.breakdown.map(b => {
                          const Icon = SERVICE_ICON[b.service_type] ?? Wallet;
                          return (
                            <div key={b.service_type} className="flex items-center gap-3 bg-surface-dim border border-outline-variant/20 rounded-lg px-3 py-2">
                              <Icon size={16} className="text-on-surface-variant shrink-0" />
                              <span className="font-label-md text-label-md text-on-surface flex-1">
                                {SERVICE_LABEL[b.service_type] ?? b.service_type}
                              </span>
                              <span className="text-on-surface-variant font-label-sm text-label-sm text-[11px] font-semibold">
                                {b.count}x
                              </span>
                              <span className="font-label-md text-label-md text-on-surface font-semibold">
                                {formatRp(b.volume)}
                              </span>
                              <span className="text-success font-label-sm text-label-sm font-semibold text-[11px] font-mono">
                                +{formatRp(b.commission)}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </>
              )}

              {/* Closing info */}
              {agent?.closing && agent.closing.status === 'closed' && (
                <div className="bg-success-container border border-success/25 rounded-xl p-4 flex items-center gap-3 text-on-success-container">
                  <AlertCircle size={16} className="text-success shrink-0" />
                  <span className="text-sm">
                    Kas agen sudah diverifikasi dan ditutup hari ini. Komisi agen yang dibukukan: <strong className="font-mono">{formatRp(agent.closing.total_commission)}</strong>
                  </span>
                </div>
              )}
            </section>
            )}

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
                      <div key={p.id} className="flex items-center justify-between bg-surface-dim border border-outline-variant/20 rounded-lg px-3 py-2">
                        <div className="flex items-center gap-3">
                          <ShieldAlert size={16} className={`shrink-0 ${p.days_until_expiry <= 0 ? 'text-error' : 'text-warning'}`} />
                          <div>
                            <span className="font-semibold text-on-surface text-sm">{p.name}</span>
                            <span className="text-on-surface-variant text-xs ml-2">({Number(p.stock_qty)} {p.unit})</span>
                          </div>
                        </div>
                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                          p.days_until_expiry <= 0
                            ? 'bg-error-container text-on-error-container border border-error/25'
                            : 'bg-warning-container text-on-warning-container border border-warning/25'
                        }`}>
                          {p.days_until_expiry <= 0 ? 'SUDAH EXPIRED' : `${p.days_until_expiry} hari lagi`}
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
            <div className="flex justify-between items-center shrink-0 border-b border-outline-variant/40 pb-3">
              <div className="flex items-center gap-2">
                <DollarSign size={18} className="text-primary" aria-hidden="true" />
                <h2 className="font-heading text-base text-on-surface font-bold">Analisis Kinerja &amp; Laba Produk</h2>
              </div>
            </div>

            <div tabIndex={0} role="region" aria-label="Tabel rincian laporan" className="flex-1 responsive-table-region border border-outline-variant rounded-lg bg-surface-dim">
              {loadingPerformance ? (
                <SkeletonTableRows rows={6} label="Memuat analisis produk..." />
              ) : performance.length === 0 ? (
                <div className="flex items-center justify-center h-48 text-on-surface-variant text-sm">
                  Tidak ada barang terjual pada tanggal ini.
                </div>
              ) : (
                <table className="w-full text-left border-collapse text-xs sm:text-sm">
                  <thead>
                    <tr className="bg-surface-container-low border-b border-outline-variant text-xs font-semibold text-on-surface-variant sticky top-0 z-10">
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
                    {performance.map(p => {
                      const omzet = Number(p.total_revenue);
                      const untung = Number(p.total_margin);
                      const marginNum = omzet > 0 ? Math.max(0, Math.min(100, (untung / omzet) * 100)) : 0;
                      const marginPct = omzet > 0 ? ((untung / omzet) * 100).toFixed(1) : '0.0';
                      return (
                        <tr key={p.barcode} className="hover:bg-surface-container-high/40 transition-colors">
                          <td className="p-3 pl-4 font-mono text-[11px] text-on-surface-variant">{p.barcode}</td>
                          <td className="p-3 font-semibold text-on-surface">{p.name}</td>
                          <td className="p-3 capitalize text-on-surface-variant">{p.category}</td>
                          <td className="p-3 text-center font-mono font-bold">{Number(p.total_qty)} {p.unit}</td>
                          <td className="p-3 text-right font-semibold font-mono">{formatRp(p.total_revenue)}</td>
                          <td className="p-3 text-right font-bold text-success font-mono">{formatRp(p.total_margin)}</td>
                          <td className="p-3">
                            <div className="flex flex-col items-center gap-1 min-w-20">
                              <span className="bg-success-container text-on-success-container border border-success/25 px-2 py-0.5 rounded text-[11px] font-bold font-mono">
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
              )}
            </div>
          </section>
        )}

        {/* Tab Histori Tutup Kas (Opt-in PPOB Only) */}
        {ppobEnabled && activeTab === 'closings' && (
          <section className="flex flex-col gap-4 bg-surface-container-lowest rounded-xl border border-outline-variant p-4 overflow-hidden print-surface">
            <div className="flex justify-between items-center shrink-0 border-b border-outline-variant/40 pb-3">
              <div className="flex items-center gap-2">
                <History size={18} className="text-primary" aria-hidden="true" />
                <h2 className="font-heading text-base text-on-surface font-bold">Histori Tutup Kas Harian Agen</h2>
              </div>
            </div>

            <div tabIndex={0} role="region" aria-label="Tabel rincian laporan" className="flex-1 responsive-table-region border border-outline-variant rounded-lg bg-surface-dim">
              {loadingClosings ? (
                <SkeletonTableRows rows={5} label="Memuat histori tutup kas..." />
              ) : closings.length === 0 ? (
                <div className="flex items-center justify-center h-48 text-on-surface-variant text-sm">
                  Belum ada catatan tutup kas agen.
                </div>
              ) : (
                <table className="w-full text-left border-collapse text-xs sm:text-sm">
                  <thead>
                    <tr className="bg-surface-container-low border-b border-outline-variant text-xs font-semibold text-on-surface-variant sticky top-0 z-10">
                      <th className="p-3 pl-4">Tanggal Closing</th>
                      <th className="p-3 text-right">Saldo Float Awal</th>
                      <th className="p-3 text-right">Saldo Float Akhir</th>
                      <th className="p-3 text-center">Total Tx</th>
                      <th className="p-3 text-right text-success">Total Komisi</th>
                      <th className="p-3 text-right">Total Admin Fee</th>
                      <th className="p-3">Penanggung Jawab</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-outline-variant/20">
                    {closings.map(c => (
                      <tr key={c.id} className="hover:bg-surface-container-high/40 transition-colors">
                        <td className="p-3 pl-4 font-mono text-[11px] font-bold text-on-surface">
                          {new Date(c.closing_date).toLocaleDateString('id-ID', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}
                        </td>
                        <td className="p-3 text-right font-mono font-semibold">{formatRp(c.opening_float)}</td>
                        <td className="p-3 text-right font-mono font-semibold">{formatRp(c.closing_float)}</td>
                        <td className="p-3 text-center font-bold">{c.total_transactions}x</td>
                        <td className="p-3 text-right font-bold text-success font-mono">{formatRp(c.total_commission)}</td>
                        <td className="p-3 text-right font-mono font-semibold">{formatRp(c.total_admin_fee)}</td>
                        <td className="p-3 text-on-surface-variant">{c.closed_by_name || 'Operator'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </section>
        )}

        {/* Tab Laba Rugi Bersih */}
        {activeTab === 'net-profit' && (
          <section className="flex flex-col gap-4">
            <div className="flex items-center gap-2">
              <TrendingDown size={16} className="text-primary" aria-hidden="true" />
              <h2 className="font-heading text-sm font-bold text-on-surface">Laporan Laba Rugi Bersih — {date}</h2>
            </div>

            {loadingNetProfit ? (
              <SkeletonCardGrid count={2} columnsClassName="grid-cols-1 sm:grid-cols-2" label="Menghitung laba rugi bersih..." />
            ) : !netProfit ? (
              <div className="bg-surface-container-lowest rounded-xl border border-outline-variant p-6 text-on-surface-variant text-center text-sm">
                Tidak ada data untuk tanggal ini.
              </div>
            ) : (
              <>
                {/* Summary Cards */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <StatCard
                    label="Omzet Ritel (Gross Revenue)"
                    value={formatRp(netProfit.gross_revenue)}
                    icon={TrendingUp}
                    accent="secondary"
                  />
                  <StatCard
                    label="HPP (Harga Pokok Penjualan)"
                    value={formatRp(netProfit.total_cogs)}
                    sub={`Margin: ${netProfit.gross_revenue > 0 ? ((netProfit.gross_margin / netProfit.gross_revenue) * 100).toFixed(1) : 0}%`}
                    icon={Package}
                    accent="primary"
                  />
                </div>

                {/* Breakdown */}
                <div className="bg-surface-container-lowest rounded-xl border border-outline-variant p-5 flex flex-col gap-4 print-surface">
                  <h3 className="font-heading text-sm text-on-surface font-semibold border-b border-outline-variant/40 pb-2">Rincian Perhitungan</h3>
                  
                  <div className="flex flex-col gap-2.5 text-sm">
                    <div className="flex justify-between items-center">
                      <span className="text-on-surface-variant">Laba Kotor Ritel (Jual − Modal)</span>
                      <span className="font-bold text-success font-mono">+ {formatRp(netProfit.gross_margin)}</span>
                    </div>
                    {ppobEnabled && (
                      <div className="flex justify-between items-center">
                        <span className="text-on-surface-variant">Komisi Agen PPOB</span>
                        <span className="font-bold text-success font-mono">+ {formatRp(netProfit.agent_commission)}</span>
                      </div>
                    )}
                    <div className="h-px bg-outline-variant/40 my-1" />
                    <div className="flex justify-between items-center">
                      <span className="text-on-surface-variant flex items-center gap-1.5">
                        <PackageX size={15} className="text-error shrink-0" aria-hidden="true" /> Kerugian Penyusutan (Rusak/Expired/Hilang)
                      </span>
                      <span className="font-bold text-error font-mono">− {formatRp(netProfit.shrinkage_loss)}</span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="text-on-surface-variant flex items-center gap-1.5">
                        <Package size={15} className="text-warning shrink-0" aria-hidden="true" /> Biaya Setoran Konsinyasi
                      </span>
                      <span className="font-bold text-warning font-mono">− {formatRp(netProfit.consignment_cost)}</span>
                    </div>
                    <div className="h-px bg-outline-variant/40 my-1" />
                    <div className={`flex justify-between items-center p-3.5 rounded-lg border ${
                      netProfit.net_profit >= 0 
                        ? 'bg-success-container border-success/30 text-on-success-container' 
                        : 'bg-error-container border-error/30 text-on-error-container'
                    }`}>
                      <span className="font-heading font-bold text-base">Laba Bersih (Net Profit)</span>
                      <span className="font-black text-lg font-mono">
                        {netProfit.net_profit >= 0 ? '+' : ''}{formatRp(netProfit.net_profit)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Shrinkage Details */}
                {netProfit.shrinkage_details && netProfit.shrinkage_details.length > 0 && (
                  <div className="bg-surface-container-lowest rounded-xl border border-outline-variant p-4 print-surface">
                    <div className="text-xs text-on-surface font-semibold mb-3 flex items-center gap-1.5">
                      <AlertTriangle size={14} className="text-warning" aria-hidden="true" /> Detail Kerugian Penyusutan Hari Ini
                    </div>
                    <div className="flex flex-col gap-1.5">
                      {netProfit.shrinkage_details.map((d, i) => (
                        <div key={i} className="flex items-center justify-between bg-surface-dim border border-outline-variant/20 rounded-lg px-3 py-2 text-sm">
                          <div className="flex items-center gap-2">
                            <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase ${
                              d.type === 'expired' ? 'bg-warning-container text-on-warning-container border border-warning/25'
                              : d.type === 'stolen' ? 'bg-error-container text-on-error-container border border-error/25'
                              : 'bg-warning-container text-on-warning-container border border-warning/25'
                            }`}>{d.type}</span>
                            <span className="text-on-surface font-medium">{d.product_name}</span>
                            <span className="text-on-surface-variant text-xs">({d.qty} unit)</span>
                          </div>
                          <span className="text-error font-bold font-mono text-xs">−{formatRp(d.loss)}</span>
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
    </div>
  );
}
