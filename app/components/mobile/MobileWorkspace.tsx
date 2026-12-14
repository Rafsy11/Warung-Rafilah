'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import dynamic from 'next/dynamic';
import { House, PackageSearch, ReceiptText, BookOpen, ScanBarcode, ArrowRight, RefreshCw, Sun, Moon, LogOut, Store, Download, ChevronLeft } from 'lucide-react';
import { InstallAppButton } from '@/components/pwa/PwaRegistration';
import { clearMobileSnapshot, saveMobileSnapshot } from '@/lib/mobile-snapshot';
import { jakartaDate, mobileGet, MobileApiError, rupiah, type MobileProduct, type MobileSummary } from '@/lib/mobile-api';
import MobileProducts from './MobileProducts';
import MobileRecords from './MobileRecords';
import FahinexLogo from '@/components/brand/FahinexLogo';
import { useStoreSettings } from '@/components/providers/StoreSettingsProvider';

const Scanner = dynamic(() => import('@/components/pos/CameraScannerModal'), { ssr: false });
type Tab = 'home' | 'products' | 'sales' | 'debts';
type User = { id: string; role: string };
const tabs = [
  { id: 'home', label: 'Beranda', icon: House },
  { id: 'products', label: 'Barang', icon: PackageSearch },
  { id: 'sales', label: 'Penjualan', icon: ReceiptText },
  { id: 'debts', label: 'Bon', icon: BookOpen },
] as const;

export default function MobileWorkspace() {
  const router = useRouter();
  const { settings: storeSettings } = useStoreSettings();
  const [tab, setTab] = useState<Tab>('home');
  const [user, setUser] = useState<User | null>(null);
  const [products, setProducts] = useState<MobileProduct[]>([]);
  const [productCount, setProductCount] = useState(0);
  const [summary, setSummary] = useState<MobileSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [scanner, setScanner] = useState(false);
  const [barcode, setBarcode] = useState('');
  const [dark, setDark] = useState(true);
  const [logoutBusy, setLogoutBusy] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const request = useRef<AbortController | null>(null);

  const handleError = useCallback((caught: unknown) => {
    if (caught instanceof MobileApiError && caught.status === 401) {
      clearMobileSnapshot();
      setUser(null); setProducts([]); setSummary(null);
      router.replace('/login?next=/mobile');
    }
    return caught instanceof Error && caught.name !== 'AbortError' ? caught.message : 'Koneksi ke POS terlalu lama. Coba perbarui data.';
  }, [router]);

  const refresh = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const timeout = setTimeout(() => controller.abort(), 15000);
    setLoading(true); setError('');
    try {
      const who = await mobileGet<User>('/api/auth/me', controller.signal);
      const date = jakartaDate();
      const [catalog, daily] = await Promise.all([
        mobileGet<{ items: MobileProduct[]; total: number }>('/api/products?limit=1000', controller.signal),
        mobileGet<MobileSummary>(`/api/sales/daily-summary?date=${date}`, controller.signal),
      ]);
      if (controller.signal.aborted) return;
      setUser(who); setProducts(catalog.items); setProductCount(catalog.total); setSummary(daily); setUpdatedAt(new Date());
      saveMobileSnapshot(who.id, {
        products: catalog.items.map(p => ({ id: p.id, name: p.name, barcode: p.barcode, unit: p.unit, sell_price: Number(p.sell_price), stock_qty: Number(p.stock_qty) })),
        summary: { date, transaction_count: Number(daily.transaction_count), gross_revenue: Number(daily.gross_revenue) },
      });
      setRefreshKey(key => key + 1);
    } catch (caught) {
      if (request.current === controller) setError(handleError(caught));
    } finally {
      clearTimeout(timeout);
      if (request.current === controller) setLoading(false);
    }
  }, [handleError]);

  useEffect(() => {
    const timer = setTimeout(() => {
      const initialTab = new URLSearchParams(window.location.search).get('tab');
      if (tabs.some(t => t.id === initialTab)) setTab(initialTab as Tab);
      setDark(document.documentElement.classList.contains('dark'));
      void refresh();
    }, 0);
    const online = () => void refresh();
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'theme') {
        const nextDark = e.newValue !== 'light';
        document.documentElement.classList.toggle('dark', nextDark);
        document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', nextDark ? 'dark' : 'light');
        setDark(nextDark);
      }
    };
    window.addEventListener('online', online);
    window.addEventListener('storage', onStorage);
    return () => {
      clearTimeout(timer);
      request.current?.abort();
      request.current = null;
      window.removeEventListener('online', online);
      window.removeEventListener('storage', onStorage);
    };
  }, [refresh]);

  function changeTab(next: Tab) {
    setTab(next);
    window.history.replaceState(null, '', next === 'home' ? '/mobile' : `/mobile?tab=${next}`);
    window.scrollTo({ top: 0 });
  }

  async function logout() {
    if (logoutBusy) return;
    setLogoutBusy(true);
    try {
      const response = await fetch('/api/auth/logout', { method: 'POST' });
      if (!response.ok) throw new Error('Belum berhasil keluar. Coba lagi saat koneksi pulih.');
      request.current?.abort(); request.current = null;
      clearMobileSnapshot();
      router.replace('/login'); router.refresh();
    } catch (caught) { setError(handleError(caught)); }
    finally { setLogoutBusy(false); }
  }

  const heading = tabs.find(t => t.id === tab)!.label;
  return (
    <div className="mobile-workspace">
      <header className="mobile-header">
        <Link href="/mobile" className="mobile-brand" aria-label={`Fahinex POS — ${storeSettings.store_name}`}>
          <FahinexLogo variant="horizontal" tone="auto" size="xs" />
          <span className="mobile-brand-sub">{storeSettings.store_name}</span>
        </Link>
        <div className="mobile-header-actions">
          <button aria-label={dark ? 'Gunakan tema terang' : 'Gunakan tema gelap'} onClick={() => { const next = !dark; document.documentElement.classList.toggle('dark', next); document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', next ? 'dark' : 'light'); try { localStorage.setItem('theme', next ? 'dark' : 'light'); } catch {} setDark(next); }}>{dark ? <Sun size={20} /> : <Moon size={20} />}</button>
          <button aria-label="Perbarui data" disabled={loading} onClick={() => void refresh()}><RefreshCw size={20} className={loading ? 'animate-spin' : ''} /></button>
        </div>
      </header>
      <main id="mobile-content" className="mobile-content">
        <div className="mobile-page-heading"><h1>{heading}</h1><span className="mobile-muted" aria-live="polite">{loading ? 'Memuat…' : updatedAt ? `Diperbarui ${updatedAt.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}` : 'Belum tersambung'}</span></div>
        {error && <div className="mobile-notice" role="alert"><p>{error}</p>{updatedAt && <p>Data di bawah adalah hasil pembaruan terakhir.</p>}<a href="/offline.html">Buka data tersimpan</a></div>}
        {tab === 'home' && <>
          <section className="mobile-section" aria-labelledby="mobile-quick-title">
            <h2 id="mobile-quick-title">Mulai bekerja</h2>
            <div className="mobile-primary-actions">
              <Link href="/?mode=warung" className="mobile-primary"><Store size={20} /> Buka kasir <ArrowRight size={18} /></Link>
              <button onClick={() => setScanner(true)} className="mobile-secondary"><ScanBarcode size={20} /> Cek barcode</button>
            </div>
            <div className="mobile-link-list">
              <button onClick={() => changeTab('products')}><PackageSearch size={20} /><span>Harga & stok barang</span><ArrowRight size={18} /></button>
              {user?.role === 'owner' && <button onClick={() => changeTab('debts')}><BookOpen size={20} /><span>Bon pelanggan</span><ArrowRight size={18} /></button>}
            </div>
          </section>
          <section className="mobile-section" aria-labelledby="mobile-summary-title">
            <div className="mobile-section-heading"><h2 id="mobile-summary-title">Penjualan hari ini</h2><button onClick={() => changeTab('sales')}>Rincian <ArrowRight size={16} /></button></div>
            {summary ? <dl className="mobile-summary"><div><dt>Total penjualan selesai</dt><dd>{rupiah(summary.gross_revenue)}</dd></div><div><dt>Transaksi selesai</dt><dd>{summary.transaction_count}</dd></div></dl> : <p className="mobile-muted">{loading ? 'Memuat penjualan hari ini…' : 'Ringkasan belum tersedia.'}</p>}
            <p className="mobile-caption">Tanggal mengikuti waktu Jakarta.{storeSettings.ppob_enabled ? ' Transaksi agen dicatat terpisah.' : ''}</p>
          </section>
          <section className="mobile-section" aria-labelledby="mobile-app-title">
            <h2 id="mobile-app-title">Aplikasi di HP</h2>
            <InstallAppButton />
            <a href="/offline.html" className="mobile-text-link"><Download size={18} /> Lihat data tersimpan</a>
            <p className="mobile-caption">Produk dan ringkasan terakhir disimpan di perangkat ini selama 24 jam. Penjualan tetap membutuhkan sambungan ke server POS.</p>
            <button className="mobile-text-link" onClick={() => { clearMobileSnapshot(); setError('Data tersimpan di HP sudah dihapus. Pembaruan berikutnya akan menyimpannya kembali.'); }}>Hapus data tersimpan</button>
          </section>
          <footer className="mobile-account"><Link href="/"><ChevronLeft size={16} /> Ruang kerja lengkap</Link><button disabled={logoutBusy} onClick={() => void logout()}><LogOut size={17} />{logoutBusy ? 'Keluar…' : 'Keluar'}</button></footer>
        </>}
        {tab === 'products' && <MobileProducts products={products} total={productCount} loading={loading} userRole={user?.role} scannedBarcode={barcode} refreshKey={refreshKey} onScan={() => setScanner(true)} onRefresh={refresh} onError={handleError} />}
        {(tab === 'sales' || tab === 'debts') && user && <MobileRecords kind={tab} owner={user.role === 'owner'} refreshKey={refreshKey} onError={handleError} />}
        {!user && tab !== 'home' && !loading && <p className="mobile-empty">Hubungkan kembali ke POS untuk memuat data.</p>}
      </main>
      <nav className="mobile-nav" aria-label="Navigasi operasional">
        {tabs.filter(t => t.id !== 'debts' || user?.role === 'owner').map(t => <button key={t.id} aria-current={tab === t.id ? 'page' : undefined} onClick={() => changeTab(t.id)}><t.icon size={21} /><span>{t.label}</span></button>)}
      </nav>
      {scanner && <Scanner onClose={() => setScanner(false)} onScanSuccess={code => { setBarcode(code); changeTab('products'); setScanner(false); }} />}
    </div>
  );
}
