"use client";

import React, { useState, useCallback } from 'react';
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
  Users,
  UserCog,
  Tag,
  Truck,
  Percent,
  TrendingUp,
  Settings,
} from 'lucide-react';
import type { PricingTier } from '@/types/api';
import { useDeferredEffect } from '@/lib/useDeferredEffect';
import ModalDialog from '@/components/ui/ModalDialog';
import { SkeletonWorkspaceTab } from '@/components/ui/Skeleton';
import { useStoreSettings } from '@/components/providers/StoreSettingsProvider';

const PRODUCTS_FETCH_LIMIT = 1000;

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
const CustomersTab = dynamic(() => import('./admin/CustomersTab'), {
  ssr: false,
  loading: () => <TabLoader label="Memuat data pelanggan..." />,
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
const FloatTab = dynamic(
  () => import('./admin/SessionsFloatTabs').then(m => m.FloatTab),
  { ssr: false, loading: () => <TabLoader label="Memuat saldo agen..." /> }
);
const StockAdjustTab = dynamic(
  () => import('./admin/StockAuditTabs').then(m => m.StockAdjustTab),
  { ssr: false, loading: () => <TabLoader label="Memuat penyesuaian stok..." /> }
);
const StockHistoryTab = dynamic(
  () => import('./admin/StockAuditTabs').then(m => m.StockHistoryTab),
  { ssr: false, loading: () => <TabLoader label="Memuat riwayat stok..." /> }
);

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
  | 'customers'
  | 'sessions'
  | 'float'
  | 'consignment'
  | 'procurement'
  | 'discounts'
  | 'accounting'
  | 'history'
  | 'staff'
  | 'settings';

interface AdminWorkspaceProps {
  onToast: (msg: string, type: 'success' | 'error' | 'info') => void;
  scannedBarcode?: { code: string; timestamp: number } | null;
  initialTab?: 'products' | 'settings' | 'staff';
}

interface NavItem {
  id: AdminTab;
  label: string;
  icon: React.ReactNode;
  buttonId?: string;
}

/**
 * Owner back-office workspace with lazy-loaded domain tabs across
 * Katalog & Stok, Pelanggan & Supplier, and Keuangan & Toko.
 *
 * @param props.onToast Toast notification handler
 * @param props.scannedBarcode Latest barcode scanned from hardware/camera
 * @param props.initialTab Optional initial active tab
 * @example <AdminWorkspace onToast={showToast} initialTab="products" />
 */
export default function AdminWorkspace({
  onToast,
  scannedBarcode,
  initialTab = 'products',
}: AdminWorkspaceProps) {
  const { settings: storeSettings } = useStoreSettings();
  const ppobEnabled = storeSettings.ppob_enabled;
  const [activeTab, setActiveTab] = useState<AdminTab>(initialTab);

  useDeferredEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  useDeferredEffect(() => {
    if (!ppobEnabled && activeTab === 'float') {
      setActiveTab('products');
    }
  }, [ppobEnabled, activeTab]);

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
  }, [activeTab, fetchProducts]);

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
        onToast(`✓ Berhasil memperbarui harga grosir untuk ${selectedTiersProduct.name}.`, 'success');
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
  ];

  const partnerNav: NavItem[] = [
    { id: 'customers', label: 'Pelanggan & Bon', icon: <Users size={16} /> },
    { id: 'consignment', label: 'Barang Konsinyasi', icon: <Truck size={16} /> },
  ];

  const financeStoreNav: NavItem[] = [
    { id: 'accounting', label: 'Laba Rugi & Neraca', icon: <TrendingUp size={16} /> },
    { id: 'sessions', label: 'Rekonsiliasi Shift', icon: <Wallet size={16} /> },
    { id: 'staff', label: 'Karyawan & Akses', icon: <UserCog size={16} />, buttonId: 'btn-admin-tab-staff' },
    { id: 'settings', label: 'Pengaturan Toko', icon: <Settings size={16} />, buttonId: 'btn-admin-tab-settings' },
    ...(ppobEnabled ? [{ id: 'float' as AdminTab, label: 'Kelola Saldo Agen', icon: <Wallet size={16} /> }] : []),
  ];

  const renderNavButton = (item: NavItem) => (
    <button
      key={item.id}
      id={item.buttonId}
      type="button"
      aria-current={activeTab === item.id ? 'page' : undefined}
      onClick={(e) => {
        setActiveTab(item.id);
        e.currentTarget.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
      }}
      className={`fahinex-tab-btn text-xs sm:text-[13px] px-3 md:px-3.5 py-2 rounded-lg flex items-center gap-2.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap lg:whitespace-normal lg:w-full text-left border ${
        activeTab === item.id
          ? 'bg-primary-container text-on-primary-container border-signal-teal/40 font-semibold'
          : 'border-transparent text-on-surface-variant hover:bg-surface-container-high/60 hover:text-on-surface'
      }`}
    >
      {item.icon}
      {item.label}
    </button>
  );

  return (
    <section
      id="admin-workspace-section"
      aria-label="Operasional & Manajemen Toko Admin"
      className="flex-1 flex flex-col lg:flex-row gap-3.5 overflow-y-auto lg:overflow-hidden h-full w-full min-w-0"
    >
      {/* Side Navbar — 3 Focused UMKM Domains (Mobile horizontal edge-fade scroller) */}
      <nav
        id="admin-sidebar-nav"
        aria-label="Navigasi Menu Admin"
        className="w-full lg:w-56 xl:w-60 bg-surface-container-lowest border border-outline-variant rounded-xl p-1.5 lg:p-2 gap-1 flex flex-row lg:flex-col shrink-0 overflow-x-auto lg:overflow-y-auto no-scrollbar lg:h-full fahinex-tab-scroller fahinex-tab-scroller--mobile-fade"
      >
        <span className="hidden lg:block font-semibold text-xs text-on-surface-variant px-3 pt-2 pb-1 select-none shrink-0">
          Katalog &amp; Stok
        </span>
        {catalogNav.map(renderNavButton)}

        <span className="hidden lg:block font-semibold text-xs text-on-surface-variant px-3 pt-3.5 pb-1 select-none shrink-0">
          Pelanggan &amp; Supplier
        </span>
        {partnerNav.map(renderNavButton)}

        <span className="hidden lg:block font-semibold text-xs text-on-surface-variant px-3 pt-3.5 pb-1 select-none shrink-0">
          Keuangan &amp; Toko
        </span>
        {financeStoreNav.map(renderNavButton)}
      </nav>

      {/* Lazy-Loaded Tab Contents */}
      <main
        id="admin-main-content-area"
        className="flex-1 min-w-0 flex flex-col lg:flex-row gap-3.5 overflow-y-auto lg:overflow-hidden h-full"
      >
        {activeTab === 'settings' && <StoreSettingsTab onToast={onToast} />}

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
          <div className="flex-1 bg-surface-container-low rounded-2xl border border-outline-variant/40 p-3 sm:p-5 overflow-y-auto h-full w-full">
            <FinancialAccountingTab />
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

        {activeTab === 'customers' && <CustomersTab onToast={onToast} />}

        {activeTab === 'sessions' && <SessionsTab onToast={onToast} />}

        {activeTab === 'history' && <StockHistoryTab onToast={onToast} />}

        {activeTab === 'float' && ppobEnabled && <FloatTab onToast={onToast} />}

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
                  <div className="grid grid-cols-12 gap-2 text-xs text-on-surface-variant uppercase tracking-wider font-semibold">
                    <div className="col-span-5">Nama Tingkat</div>
                    <div className="col-span-3 text-center">Min Qty</div>
                    <div className="col-span-3 text-right">Harga (Rp)</div>
                    <div className="col-span-1"></div>
                  </div>

                  {productTiers.length === 0 ? (
                    <div className="text-center py-8 text-on-surface-variant opacity-60 text-sm italic">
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
      </main>
    </section>
  );
}
