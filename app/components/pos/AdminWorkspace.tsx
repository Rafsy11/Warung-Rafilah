"use client";

import React, { useState, useCallback, useEffect, useRef } from 'react';
import dynamic from 'next/dynamic';
import {
  Package,
  Plus,
  Trash2,
  AlertCircle,
  Loader2,
  History,
  Scale,
  Wallet,
  RefreshCw,
  UserCog,
  Tag,
  Truck,
  Percent,
  TrendingUp,
  Settings,
  PanelLeftClose,
  PanelLeftOpen,
  Award,
  Receipt,
  LayoutGrid,
} from 'lucide-react';
import type { PricingTier } from '@/types/api';
import {
  LOYALTY_SETTINGS_EVENT,
  LOYALTY_SETTINGS_STORAGE_KEY,
  type LoyaltyProgramConfig,
} from '@/lib/loyalty/whatsapp-receipt';
import { useDeferredEffect } from '@/lib/useDeferredEffect';
import {
  readAdminSidebarCollapsed,
  writeAdminSidebarCollapsed,
} from '@/lib/pos/admin-sidebar';
import ModalDialog from '@/components/ui/ModalDialog';
import { SkeletonWorkspaceTab } from '@/components/ui/Skeleton';

const PRODUCTS_FETCH_LIMIT = 1000;
const SIDEBAR_TOOLTIP_OFFSET_PX = 10;
const SIDEBAR_TOOLTIP_HIDE_DELAY_MS = 90;
const DESKTOP_SIDEBAR_MEDIA_QUERY = '(min-width: 1024px)';

function TabLoader({ label }: { label: string }) {
  return <SkeletonWorkspaceTab label={label} />;
}

const ProductManagementTab = dynamic(() => import('./admin/ProductManagementTab'), {
  ssr: false,
  loading: () => <TabLoader label="Memuat tab produk..." />,
});
const ProductConversionTab = dynamic(() => import('./admin/ProductConversionTab'), {
  ssr: false,
  loading: () => <TabLoader label="Memuat tab konversi..." />,
});
const FinancialAccountingTab = dynamic(() => import('./admin/FinancialAccountingTab'), {
  ssr: false,
  loading: () => <TabLoader label="Memuat laporan keuangan..." />,
});
const StoreSettingsTab = dynamic(() => import('./admin/StoreSettingsTab'), {
  ssr: false,
  loading: () => <TabLoader label="Memuat pengaturan toko..." />,
});
const StaffManagementTab = dynamic(() => import('./admin/StaffManagementTab'), {
  ssr: false,
  loading: () => <TabLoader label="Memuat manajemen karyawan..." />,
});
const DiscountsTab = dynamic(() => import('./admin/DiscountsTab'), {
  ssr: false,
  loading: () => <TabLoader label="Memuat manajemen diskon..." />,
});
const ConsignmentTab = dynamic(
  () => import('./admin/ConsignmentProcurementTabs').then(m => m.ConsignmentTab),
  { ssr: false, loading: () => <TabLoader label="Memuat data konsinyasi..." /> }
);
const ProcurementTab = dynamic(
  () => import('./admin/ConsignmentProcurementTabs').then(m => m.ProcurementTab),
  { ssr: false, loading: () => <TabLoader label="Memuat daftar kulakan..." /> }
);
const SessionsTab = dynamic(
  () => import('./admin/SessionsFloatTabs').then(m => m.SessionsTab),
  { ssr: false, loading: () => <TabLoader label="Memuat rekonsiliasi shift..." /> }
);
const StockAdjustTab = dynamic(
  () => import('./admin/StockAuditTabs').then(m => m.StockAdjustTab),
  { ssr: false, loading: () => <TabLoader label="Memuat penyesuaian stok..." /> }
);
const StockHistoryTab = dynamic(
  () => import('./admin/StockAuditTabs').then(m => m.StockHistoryTab),
  { ssr: false, loading: () => <TabLoader label="Memuat riwayat stok..." /> }
);
const LoyaltyMembersTab = dynamic(() => import('./admin/LoyaltyMembersTab'), {
  ssr: false,
  loading: () => <TabLoader label="Memuat data member & stempel..." />,
});
const OperationalExpensesTab = dynamic(() => import('./admin/OperationalExpensesTab'), {
  ssr: false,
  loading: () => <TabLoader label="Memuat buku pengeluaran OPEX..." />,
});

export interface Product {
  id: string;
  barcode: string;
  name: string;
  category: string;
  unit: string;
  cost_price: string;
  sell_price: string;
  stock_qty: string;
  reorder_threshold: string;
  pricing_tiers?: {
    id: string;
    product_id: string;
    min_qty: number;
    tier_price: number;
    name: string;
  }[];
  is_consignment?: boolean;
  consignment_supplier_name?: string | null;
  consignment_cost_share?: string | number | null;
  nearest_expiry_date?: string | null;
  latest_price_change?: {
    old_sell_price: number;
    new_sell_price: number;
    old_cost_price: number;
    new_cost_price: number;
    changed_at: string;
    source: string;
  } | null;
}

type AdminTab =
  | 'products'
  | 'adjust'
  | 'convert'
  | 'sessions'
  | 'consignment'
  | 'procurement'
  | 'discounts'
  | 'accounting'
  | 'expenses'
  | 'loyalty'
  | 'history'
  | 'staff'
  | 'settings';

interface AdminWorkspaceProps {
  onToast: (msg: string, type: 'success' | 'error' | 'info') => void;
  scannedBarcode?: { code: string; timestamp: number } | null;
  initialTab?: 'products' | 'settings' | 'staff' | 'procurement';
  tenantId?: string;
  outletId?: string;
  onSwitchOutlet?: (outletId: string) => void;
  onOutletsChanged?: () => void;
  refreshSignal?: number;
}

interface NavItem {
  id: AdminTab;
  label: string;
  icon: React.ReactNode;
  buttonId?: string;
}

/**
 * Owner back-office workspace with lazy-loaded domain tabs across
 * Katalog & Stok, Keuangan & Tim, and Pengaturan Toko.
 *
 * @param props.onToast Toast notification handler
 * @param props.scannedBarcode Latest barcode scanned from hardware/camera
 * @param props.initialTab Optional initial active tab
 * @param props.tenantId Active tenant identifier for device-scoped settings
 * @param props.outletId Active outlet identifier for device-scoped settings
 * @example <AdminWorkspace onToast={showToast} initialTab="products" />
 */
export default function AdminWorkspace({
  onToast,
  scannedBarcode,
  initialTab = 'products',
  tenantId,
  outletId,
  onSwitchOutlet,
  onOutletsChanged,
  refreshSignal = 0,
}: AdminWorkspaceProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>(initialTab);
  const [loyaltyEnabled, setLoyaltyEnabled] = useState(true);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [tooltip, setTooltip] = useState<{
    label: string;
    shortcut?: string;
    top: number;
    left: number;
  } | null>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const tooltipHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useDeferredEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  const fetchLoyaltyEnabled = useCallback(async () => {
    try {
      const res = await fetch('/api/loyalty/settings', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      if (data?.program && typeof data.program.enabled === 'boolean') {
        const nextEnabled = Boolean(data.program.enabled);
        setLoyaltyEnabled(nextEnabled);
        if (!nextEnabled) {
          setActiveTab(prev => (prev === 'loyalty' ? 'settings' : prev));
        }
      }
    } catch {
      // Keep previous loyalty toggle state on transient errors
    }
  }, []);

  useDeferredEffect(() => {
    void fetchLoyaltyEnabled();
  }, [fetchLoyaltyEnabled, outletId]);

  useEffect(() => {
    const onLoyaltyUpdated = (e: Event) => {
      const detail = (e as CustomEvent<Partial<LoyaltyProgramConfig> | undefined>).detail;
      if (detail && typeof detail.enabled === 'boolean') {
        setLoyaltyEnabled(detail.enabled);
        if (!detail.enabled) {
          setActiveTab(prev => (prev === 'loyalty' ? 'settings' : prev));
        }
      } else {
        void fetchLoyaltyEnabled();
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === LOYALTY_SETTINGS_STORAGE_KEY) {
        void fetchLoyaltyEnabled();
      }
    };
    window.addEventListener(LOYALTY_SETTINGS_EVENT, onLoyaltyUpdated);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(LOYALTY_SETTINGS_EVENT, onLoyaltyUpdated);
      window.removeEventListener('storage', onStorage);
    };
  }, [fetchLoyaltyEnabled]);

  useDeferredEffect(() => {
    setSidebarCollapsed(readAdminSidebarCollapsed());
  }, []);

  const clearTooltipHideTimer = useCallback(() => {
    if (tooltipHideTimerRef.current !== null) {
      clearTimeout(tooltipHideTimerRef.current);
      tooltipHideTimerRef.current = null;
    }
  }, []);

  const hideTooltipNow = useCallback(() => {
    clearTooltipHideTimer();
    const el = tooltipRef.current;
    if (el && typeof el.hidePopover === 'function') {
      try {
        if (el.matches(':popover-open')) {
          el.hidePopover();
        }
      } catch {
        // ignore unsupported popover selector errors
      }
    }
    setTooltip(null);
  }, [clearTooltipHideTimer]);

  const scheduleHideTooltip = useCallback(() => {
    clearTooltipHideTimer();
    tooltipHideTimerRef.current = setTimeout(() => {
      tooltipHideTimerRef.current = null;
      hideTooltipNow();
    }, SIDEBAR_TOOLTIP_HIDE_DELAY_MS);
  }, [clearTooltipHideTimer, hideTooltipNow]);

  const showTooltipFor = useCallback(
    (target: HTMLElement, label: string, shortcut?: string, onlyWhenCollapsed = true) => {
      if (onlyWhenCollapsed && !sidebarCollapsed) return;
      if (typeof window === 'undefined' || !window.matchMedia(DESKTOP_SIDEBAR_MEDIA_QUERY).matches) {
        return;
      }
      clearTooltipHideTimer();
      const rect = target.getBoundingClientRect();
      setTooltip({
        label,
        shortcut,
        top: Math.round(rect.top + rect.height / 2),
        left: Math.round(rect.right + SIDEBAR_TOOLTIP_OFFSET_PX),
      });
    },
    [sidebarCollapsed, clearTooltipHideTimer]
  );

  const toggleSidebar = useCallback(() => {
    hideTooltipNow();
    setSidebarCollapsed(prev => {
      const next = !prev;
      writeAdminSidebarCollapsed(next);
      return next;
    });
  }, [hideTooltipNow]);

  useEffect(() => {
    const el = tooltipRef.current;
    if (!el || typeof el.showPopover !== 'function' || typeof el.hidePopover !== 'function') {
      return;
    }
    try {
      if (tooltip) {
        if (!el.matches(':popover-open')) {
          el.showPopover();
        }
      } else if (el.matches(':popover-open')) {
        el.hidePopover();
      }
    } catch {
      // ignore popover state mismatch
    }
  }, [tooltip]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.repeat) return;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        toggleSidebar();
      } else if (e.key === 'Escape') {
        hideTooltipNow();
      }
    };
    const onCloseHeaderMenus = () => hideTooltipNow();
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pos-close-header-menus', onCloseHeaderMenus);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pos-close-header-menus', onCloseHeaderMenus);
    };
  }, [toggleSidebar, hideTooltipNow]);

  useEffect(() => {
    return () => clearTooltipHideTimer();
  }, [clearTooltipHideTimer]);

  // Shared product catalog state (used by ProductManagementTab & ProductConversionTab)
  const [products, setProducts] = useState<Product[]>([]);
  const [totalProductsCount, setTotalProductsCount] = useState<number>(0);
  const [loading, setLoading] = useState(true);

  // Pricing Tiers Modal states
  const [selectedTiersProduct, setSelectedTiersProduct] = useState<Product | null>(null);
  const [productTiers, setProductTiers] = useState<PricingTier[]>([]);
  const [loadingTiers, setLoadingTiers] = useState(false);
  const [tiersError, setTiersError] = useState('');
  const [savingTiers, setSavingTiers] = useState(false);

  const fetchProducts = useCallback(async (search = '') => {
    setLoading(true);
    try {
      const url = search
        ? `/api/products?search=${encodeURIComponent(search)}&limit=${PRODUCTS_FETCH_LIMIT}`
        : `/api/products?limit=${PRODUCTS_FETCH_LIMIT}`;

      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        setProducts(data.items || []);
        setTotalProductsCount(
          data.total !== undefined ? Number(data.total) : data.items ? data.items.length : 0
        );
      } else {
        onToast('Gagal memuat produk.', 'error');
      }
    } catch {
      onToast('Koneksi database bermasalah.', 'error');
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useDeferredEffect(() => {
    if (activeTab === 'products' || activeTab === 'convert') {
      fetchProducts();
    }
  }, [activeTab, fetchProducts, refreshSignal]);

  const handleOpenTiersModal = async (prod: Product) => {
    setSelectedTiersProduct(prod);
    setTiersError('');
    setLoadingTiers(true);
    try {
      const res = await fetch(`/api/products/${prod.id}/tiers`);
      if (res.ok) {
        const data = await res.json();
        setProductTiers(data.tiers || []);
      } else {
        setTiersError('Gagal memuat detail tingkatan harga.');
      }
    } catch {
      setTiersError('Koneksi internet atau server terganggu.');
    } finally {
      setLoadingTiers(false);
    }
  };

  const handleTierFieldChange = (idx: number, field: string, val: string) => {
    setProductTiers(prev => prev.map((t, i) => (i === idx ? { ...t, [field]: val } : t)));
  };

  const handleAddTierRow = () => {
    setProductTiers(prev => [...prev, { name: '', min_qty: '', tier_price: '' }]);
  };

  const handleRemoveTierRow = (idx: number) => {
    setProductTiers(prev => prev.filter((_, i) => i !== idx));
  };

  const handleSaveTiers = async () => {
    if (!selectedTiersProduct) return;
    setSavingTiers(true);
    setTiersError('');

    for (const t of productTiers) {
      if (!t.name || t.name.trim() === '') {
        setTiersError('Semua tingkatan wajib memiliki nama (misal: Grosir).');
        setSavingTiers(false);
        return;
      }
      if (!t.min_qty || Number.isNaN(Number(t.min_qty)) || Number(t.min_qty) <= 0) {
        setTiersError('Kuantitas minimum harus berupa angka positif.');
        setSavingTiers(false);
        return;
      }
      if (t.tier_price === '' || Number.isNaN(Number(t.tier_price)) || Number(t.tier_price) < 0) {
        setTiersError('Harga tingkatan harus berupa angka positif.');
        setSavingTiers(false);
        return;
      }
    }

    try {
      const res = await fetch(`/api/products/${selectedTiersProduct.id}/tiers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tiers: productTiers }),
      });
      if (res.ok) {
        onToast(`Harga grosir untuk ${selectedTiersProduct.name} berhasil diperbarui.`, 'success');
        setSelectedTiersProduct(null);
        fetchProducts();
      } else {
        const err = await res.json();
        setTiersError(err.error || 'Gagal menyimpan tingkatan harga.');
      }
    } catch {
      setTiersError('Koneksi database bermasalah.');
    } finally {
      setSavingTiers(false);
    }
  };

  const catalogNav: NavItem[] = [
    { id: 'products', label: 'Produk & Stok', icon: <Package size={16} /> },
    { id: 'discounts', label: 'Manajemen Diskon', icon: <Percent size={16} /> },
    { id: 'adjust', label: 'Penyesuaian Stok', icon: <Scale size={16} /> },
    { id: 'convert', label: 'Konversi Produk', icon: <RefreshCw size={15} /> },
    { id: 'history', label: 'Riwayat Stok', icon: <History size={16} /> },
    { id: 'procurement', label: 'Daftar Kulakan', icon: <Tag size={16} /> },
    { id: 'consignment', label: 'Barang Konsinyasi', icon: <Truck size={16} /> },
  ];

  const financeTeamNav: NavItem[] = [
    { id: 'accounting', label: 'Laba Rugi & Neraca', icon: <TrendingUp size={16} /> },
    { id: 'expenses', label: 'Pengeluaran (OPEX)', icon: <Receipt size={16} />, buttonId: 'btn-admin-tab-expenses' },
    ...(loyaltyEnabled
      ? [{ id: 'loyalty' as const, label: 'Member & Stempel', icon: <Award size={16} />, buttonId: 'btn-admin-tab-loyalty' }]
      : []),
    { id: 'sessions', label: 'Rekonsiliasi Shift', icon: <Wallet size={16} /> },
    { id: 'staff', label: 'Karyawan & Akses', icon: <UserCog size={16} />, buttonId: 'btn-admin-tab-staff' },
  ];

  const settingsNavItem: NavItem = {
    id: 'settings',
    label: 'Pengaturan Toko',
    icon: <Settings size={16} />,
    buttonId: 'btn-admin-tab-settings',
  };

  const renderNavButton = (item: NavItem) => (
    <button
      key={item.id}
      id={item.buttonId}
      type="button"
      aria-current={activeTab === item.id ? 'page' : undefined}
      aria-label={sidebarCollapsed ? item.label : undefined}
      onMouseEnter={e => showTooltipFor(e.currentTarget, item.label)}
      onMouseLeave={scheduleHideTooltip}
      onFocus={e => showTooltipFor(e.currentTarget, item.label)}
      onBlur={hideTooltipNow}
      onClick={(e) => {
        hideTooltipNow();
        setActiveTab(item.id);
        e.currentTarget.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
      }}
      className={`fahinex-tab-btn text-xs sm:text-[0.8125rem] px-3 md:px-3.5 py-2 lg:py-1.5 rounded-lg flex items-center gap-2.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap lg:whitespace-normal lg:w-full text-left border ${
        sidebarCollapsed ? 'lg:justify-center lg:px-0' : ''
      } ${
        activeTab === item.id
          ? 'bg-surface-container-high text-on-surface border-outline-variant font-semibold'
          : 'border-transparent text-on-surface-variant hover:bg-surface-container-high/50 hover:text-on-surface'
      }`}
    >
      <span className="shrink-0 flex items-center justify-center" aria-hidden="true">
        {item.icon}
      </span>
      <span className={sidebarCollapsed ? 'lg:hidden' : 'min-w-0 truncate'} title={!sidebarCollapsed ? item.label : undefined}>
        {item.label}
      </span>
    </button>
  );

  return (
    <section
      id="admin-workspace-section"
      aria-label="Operasional & Manajemen Toko Admin"
      className="flex-1 flex flex-col lg:flex-row gap-3.5 overflow-y-auto lg:overflow-hidden h-full w-full min-w-0"
    >
      {/* Collapsible Desktop Sidebar + Mobile Horizontal Scroller + Grouped Mobile Menu Picker */}
      <div className="relative flex flex-row lg:flex-row items-center lg:items-stretch gap-1.5 lg:gap-0 shrink-0 min-w-0 w-full lg:w-auto lg:h-full">
        <button
          id="btn-admin-mobile-menu"
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          aria-haspopup="dialog"
          aria-expanded={mobileMenuOpen}
          aria-label="Buka semua menu admin"
          className="lg:hidden min-h-[var(--target-size)] px-2.5 py-2 rounded-xl bg-surface-container-lowest border border-outline-variant text-on-surface text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer hover:bg-surface-container-high transition-colors"
        >
          <LayoutGrid size={15} className="text-signal-teal shrink-0" aria-hidden="true" />
          <span>Menu</span>
        </button>

        <nav
          id="admin-sidebar-nav"
          data-collapsed={sidebarCollapsed ? 'true' : 'false'}
          aria-label="Navigasi Menu Admin"
          onScroll={hideTooltipNow}
          className={`flex-1 lg:flex-none min-w-0 ${
            sidebarCollapsed ? 'lg:w-14' : 'lg:w-56 xl:w-60'
          } bg-surface-container-lowest border border-outline-variant rounded-xl p-1.5 lg:p-2 gap-1 flex flex-row lg:flex-col shrink-0 overflow-x-auto lg:overflow-y-auto no-scrollbar lg:h-full fahinex-tab-scroller fahinex-tab-scroller--mobile-fade`}
        >
          {/* Group 1 Header + Inline Collapse/Expand Toggle (0px added height when expanded) */}
          <div
            className={`hidden lg:flex items-center shrink-0 ${
              sidebarCollapsed ? 'justify-center' : 'justify-between px-3 pt-1.5 pb-1'
            }`}
          >
            {!sidebarCollapsed && (
              <span className="font-semibold text-xs text-on-surface-variant select-none truncate">
                Katalog &amp; Stok
              </span>
            )}
            <button
              id="btn-admin-sidebar-toggle"
              type="button"
              aria-expanded={!sidebarCollapsed}
              aria-controls="admin-sidebar-nav"
              aria-label={
                sidebarCollapsed
                  ? 'Perluas sidebar menu admin (Ctrl+B)'
                  : 'Ciutkan sidebar menu admin (Ctrl+B)'
              }
              onClick={toggleSidebar}
              onMouseEnter={e =>
                showTooltipFor(
                  e.currentTarget,
                  sidebarCollapsed ? 'Perluas sidebar' : 'Ciutkan sidebar',
                  'Ctrl+B',
                  false
                )
              }
              onMouseLeave={scheduleHideTooltip}
              onFocus={e =>
                showTooltipFor(
                  e.currentTarget,
                  sidebarCollapsed ? 'Perluas sidebar' : 'Ciutkan sidebar',
                  'Ctrl+B',
                  false
                )
              }
              onBlur={hideTooltipNow}
              className="admin-sidebar-toggle inline-flex items-center justify-center rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer shrink-0 border border-transparent hover:border-outline-variant"
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen size={16} aria-hidden="true" />
              ) : (
                <PanelLeftClose size={15} aria-hidden="true" />
              )}
            </button>
          </div>
          {sidebarCollapsed && (
            <div
              role="separator"
              aria-hidden="true"
              className="hidden lg:block h-px w-6 mx-auto my-1 bg-outline-variant/70 shrink-0"
            />
          )}
          {catalogNav.map(renderNavButton)}

          {sidebarCollapsed ? (
            <div
              role="separator"
              aria-hidden="true"
              className="hidden lg:block h-px w-6 mx-auto my-2 bg-outline-variant/70 shrink-0"
            />
          ) : (
            <span className="hidden lg:block font-semibold text-xs text-on-surface-variant px-3 pt-2.5 pb-1 select-none shrink-0 truncate">
              Keuangan &amp; Tim
            </span>
          )}
          {financeTeamNav.map(renderNavButton)}

          <div className="shrink-0 flex lg:flex-col lg:mt-auto lg:pt-1.5 lg:border-t lg:border-outline-variant">
            {renderNavButton(settingsNavItem)}
          </div>
        </nav>

        {/* Pointer-convenience right-edge rail trigger (desktop only) */}
        <button
          id="btn-admin-sidebar-rail"
          type="button"
          tabIndex={-1}
          aria-hidden="true"
          data-collapsed={sidebarCollapsed ? 'true' : 'false'}
          onClick={toggleSidebar}
          title={sidebarCollapsed ? 'Perluas sidebar (Ctrl+B)' : 'Ciutkan sidebar (Ctrl+B)'}
          className="fahinex-sidebar-rail hidden lg:block"
        />

        {/* Shared Top-Layer Popover Tooltip (never clipped by overflow-y: auto) */}
        <div
          id="admin-sidebar-tooltip"
          ref={tooltipRef}
          popover="manual"
          role="tooltip"
          onMouseEnter={clearTooltipHideTimer}
          onMouseLeave={scheduleHideTooltip}
          style={tooltip ? { top: `${tooltip.top}px`, left: `${tooltip.left}px` } : undefined}
          className="fahinex-sidebar-tooltip select-none"
        >
          {tooltip && (
            <>
              <span>{tooltip.label}</span>
              {tooltip.shortcut && (
                <kbd className="px-1.5 py-0.5 rounded bg-surface-dim border border-outline-variant font-mono text-[0.6875rem] font-semibold text-on-surface-variant">
                  {tooltip.shortcut}
                </kbd>
              )}
            </>
          )}
        </div>
      </div>

      {/* Lazy-Loaded Tab Contents */}
      <div
        id="admin-main-content-area"
        key={`admin-tab-${activeTab}-${refreshSignal}`}
        className="flex-1 min-w-0 flex flex-col lg:flex-row gap-3.5 lg:overflow-hidden lg:h-full max-w-[1440px] w-full"
      >
        {activeTab === 'settings' && (
          <StoreSettingsTab
            onToast={onToast}
            tenantId={tenantId}
            outletId={outletId}
            onSwitchOutlet={onSwitchOutlet}
            onOutletsChanged={onOutletsChanged}
          />
        )}

        {activeTab === 'staff' && <StaffManagementTab onToast={onToast} />}

        {activeTab === 'products' && (
          <ProductManagementTab
            products={products}
            totalProductsCount={totalProductsCount}
            loading={loading}
            fetchProducts={fetchProducts}
            onToast={onToast}
            handleOpenTiersModal={handleOpenTiersModal}
            scannedBarcode={scannedBarcode}
          />
        )}

        {activeTab === 'accounting' && (
          <div className="flex-1 min-w-0 overflow-y-auto h-full w-full">
            <FinancialAccountingTab />
          </div>
        )}

        {activeTab === 'expenses' && (
          <div className="flex-1 min-w-0 overflow-y-auto h-full w-full">
            <OperationalExpensesTab onToast={onToast} />
          </div>
        )}

        {activeTab === 'loyalty' && loyaltyEnabled && (
          <div className="flex-1 min-w-0 overflow-y-auto h-full w-full">
            <LoyaltyMembersTab onToast={onToast} />
          </div>
        )}

        {activeTab === 'adjust' && (
          <StockAdjustTab onToast={onToast} onStockAdjusted={fetchProducts} />
        )}

        {activeTab === 'convert' && (
          <ProductConversionTab
            products={products}
            fetchProducts={fetchProducts}
            onToast={onToast}
          />
        )}

        {activeTab === 'sessions' && <SessionsTab onToast={onToast} />}

        {activeTab === 'history' && <StockHistoryTab onToast={onToast} />}

        {activeTab === 'consignment' && <ConsignmentTab onToast={onToast} />}

        {activeTab === 'procurement' && <ProcurementTab onToast={onToast} />}

        {activeTab === 'discounts' && <DiscountsTab onToast={onToast} />}

        {/* Harga Grosir (Pricing Tiers) Modal */}
        <ModalDialog
          id="admin-pricing-tiers-dialog"
          open={Boolean(selectedTiersProduct)}
          onClose={() => { if (!savingTiers) setSelectedTiersProduct(null); }}
          title={selectedTiersProduct ? `Harga Grosir: ${selectedTiersProduct.name}` : 'Harga Grosir'}
          icon={<Tag size={18} aria-hidden="true" />}
          dismissible={!savingTiers}
          maxWidth="32rem"
          footer={
            <>
              <button
                type="button"
                onClick={() => setSelectedTiersProduct(null)}
                disabled={savingTiers}
                className="bg-surface-container-highest border border-outline-variant text-on-surface text-xs font-semibold rounded-lg px-4 py-2.5 hover:bg-surface-container-high transition-colors cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleSaveTiers}
                disabled={savingTiers || loadingTiers}
                className="bg-primary hover:bg-primary-hover text-on-primary text-xs font-bold rounded-lg px-5 py-2.5 flex items-center gap-1.5 transition-colors disabled:opacity-40 cursor-pointer"
              >
                {savingTiers ? <><Loader2 size={14} className="animate-spin" /> Menyimpan...</> : 'Simpan Perubahan'}
              </button>
            </>
          }
        >
          <div className="flex flex-col gap-4">
            {tiersError && (
              <div role="alert" className="flex items-center gap-2 bg-error-container text-on-error-container rounded-lg p-3 text-xs border border-error/25">
                <AlertCircle size={16} className="shrink-0" />
                <span>{tiersError}</span>
              </div>
            )}

            {loadingTiers ? (
              <div className="flex items-center justify-center py-12 text-on-surface-variant">
                <Loader2 size={24} className="animate-spin mr-2" /> Memuat detail...
              </div>
            ) : (
              <>
                <div className="flex flex-col gap-3 max-h-[300px] overflow-y-auto pr-1">
                  <div className="grid grid-cols-12 gap-2 text-xs text-on-surface-variant font-medium">
                    <div className="col-span-5">Nama tingkat</div>
                    <div className="col-span-3 text-center">Min. qty</div>
                    <div className="col-span-3 text-right">Harga (Rp)</div>
                    <div className="col-span-1"></div>
                  </div>

                  {productTiers.length === 0 ? (
                    <div className="text-center py-8 text-on-surface-variant text-sm">
                      Belum ada tingkatan harga grosir. Klik tambah untuk membuat.
                    </div>
                  ) : (
                    productTiers.map((t, idx) => (
                      <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                        <input
                          type="text"
                          placeholder="Grosir / Dus"
                          value={t.name}
                          onChange={e => handleTierFieldChange(idx, 'name', e.target.value)}
                          className="col-span-5 bg-surface-dim border border-outline-variant rounded px-2.5 py-2 text-on-surface text-xs focus:border-primary outline-none transition-colors"
                        />
                        <input
                          type="number"
                          placeholder="10"
                          min={1}
                          value={t.min_qty}
                          onChange={e => handleTierFieldChange(idx, 'min_qty', e.target.value)}
                          className="col-span-3 bg-surface-dim border border-outline-variant rounded px-2.5 py-2 text-on-surface font-mono text-xs text-center focus:border-primary outline-none transition-colors [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
                        />
                        <input
                          type="number"
                          placeholder="2800"
                          min={0}
                          value={t.tier_price}
                          onChange={e => handleTierFieldChange(idx, 'tier_price', e.target.value)}
                          className="col-span-3 bg-surface-dim border border-outline-variant rounded px-2.5 py-2 text-on-surface font-mono text-xs text-right focus:border-primary outline-none transition-colors [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
                        />
                        <button
                          type="button"
                          onClick={() => handleRemoveTierRow(idx)}
                          aria-label="Hapus tingkat harga"
                          className="col-span-1 p-1.5 hover:bg-error-container hover:text-on-error-container rounded text-on-surface-variant transition-colors flex items-center justify-center cursor-pointer"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    ))
                  )}
                </div>

                <button
                  type="button"
                  onClick={handleAddTierRow}
                  className="bg-surface-container-highest border border-outline-variant text-on-surface text-xs rounded-lg py-2.5 flex items-center justify-center gap-1.5 hover:bg-surface-container-high transition-colors cursor-pointer w-full font-bold"
                >
                  <Plus size={14} /> Tambah Tingkat Harga
                </button>
              </>
            )}
          </div>
        </ModalDialog>
        {/* Mobile Grouped Admin Menu Picker */}
        <ModalDialog
          id="admin-mobile-menu-dialog"
          open={mobileMenuOpen}
          onClose={() => setMobileMenuOpen(false)}
          title="Menu Kelola Toko"
          subtitle="Pilih tab administrasi secara langsung"
          icon={<LayoutGrid size={18} aria-hidden="true" />}
          maxWidth="28rem"
        >
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <span className="text-[0.6875rem] font-semibold uppercase tracking-wide text-on-surface-variant px-1">
                Katalog &amp; Stok
              </span>
              <div className="grid grid-cols-1 gap-1">
                {catalogNav.map(item => (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={activeTab === item.id ? 'page' : undefined}
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full px-3 py-2.5 rounded-lg flex items-center gap-2.5 text-sm text-left border transition-colors cursor-pointer ${
                      activeTab === item.id
                        ? 'bg-surface-container-high text-on-surface border-outline-variant font-semibold'
                        : 'border-transparent text-on-surface-variant hover:bg-surface-container-high/50 hover:text-on-surface'
                    }`}
                  >
                    <span className="shrink-0" aria-hidden="true">{item.icon}</span>
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-1.5 pt-3 border-t border-outline-variant/60">
              <span className="text-[0.6875rem] font-semibold uppercase tracking-wide text-on-surface-variant px-1">
                Keuangan &amp; Tim
              </span>
              <div className="grid grid-cols-1 gap-1">
                {financeTeamNav.map(item => (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={activeTab === item.id ? 'page' : undefined}
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full px-3 py-2.5 rounded-lg flex items-center gap-2.5 text-sm text-left border transition-colors cursor-pointer ${
                      activeTab === item.id
                        ? 'bg-surface-container-high text-on-surface border-outline-variant font-semibold'
                        : 'border-transparent text-on-surface-variant hover:bg-surface-container-high/50 hover:text-on-surface'
                    }`}
                  >
                    <span className="shrink-0" aria-hidden="true">{item.icon}</span>
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="pt-3 border-t border-outline-variant/60">
              <button
                type="button"
                aria-current={activeTab === settingsNavItem.id ? 'page' : undefined}
                onClick={() => {
                  setActiveTab(settingsNavItem.id);
                  setMobileMenuOpen(false);
                }}
                className={`w-full px-3 py-2.5 rounded-lg flex items-center gap-2.5 text-sm text-left border transition-colors cursor-pointer ${
                  activeTab === settingsNavItem.id
                    ? 'bg-surface-container-high text-on-surface border-outline-variant font-semibold'
                    : 'border-transparent text-on-surface-variant hover:bg-surface-container-high/50 hover:text-on-surface'
                }`}
              >
                <span className="shrink-0" aria-hidden="true">{settingsNavItem.icon}</span>
                <span>{settingsNavItem.label}</span>
              </button>
            </div>
          </div>
        </ModalDialog>
      </div>
    </section>
  );
}
