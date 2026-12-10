'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { PackageSearch, Search, ScanBarcode, ChevronRight, AlertCircle } from 'lucide-react';
import type { MobileProduct } from '@/lib/mobile-api';
import { rupiah } from '@/lib/mobile-api';

export default function MobileProducts({ products, total, loading, userRole, scannedBarcode, onScan }: {
  products: MobileProduct[]; total: number; loading: boolean; userRole?: string; scannedBarcode: string; refreshKey: number;
  onScan: () => void; onRefresh: () => void; onError: (error: unknown) => string;
}) {
  const [query, setQuery] = useState('');
  const normalized = query.trim().toLocaleLowerCase('id-ID');
  const visible = useMemo(() => {
    const list = normalized ? products.filter(p => p.name.toLocaleLowerCase('id-ID').includes(normalized) || p.barcode.includes(normalized)) : products;
    if (!scannedBarcode) return list;
    return [...list].sort((a, b) => Number(b.barcode === scannedBarcode) - Number(a.barcode === scannedBarcode));
  }, [products, normalized, scannedBarcode]);

  return <section className="mobile-section mobile-products" aria-labelledby="mobile-products-title">
    <div className="mobile-section-heading"><div><h2 id="mobile-products-title">Harga & stok barang</h2><p className="mobile-caption">{total.toLocaleString('id-ID')} barang aktif</p></div><button className="mobile-icon-button" aria-label="Scan barcode" onClick={onScan}><ScanBarcode size={21} /></button></div>
    <label className="mobile-search"><Search size={18} /><span className="sr-only">Cari barang</span><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Cari nama atau barcode" inputMode="search" /></label>
    {loading ? <div className="mobile-list-placeholder"><span className="mobile-spinner" /> Memuat daftar barang…</div> : visible.length === 0 ? <div className="mobile-empty"><PackageSearch size={28} /><p>{query ? 'Barang tidak ditemukan.' : 'Belum ada data barang.'}</p></div> : <div className="mobile-product-list">{visible.slice(0, 150).map(product => {
      const stock = Number(product.stock_qty);
      const low = product.reorder_threshold !== undefined && stock <= Number(product.reorder_threshold);
      return <article key={product.id} className={`mobile-product-row ${product.barcode === scannedBarcode ? 'is-scanned' : ''}`}>
        <div className="mobile-product-main"><strong>{product.name}</strong><span>{product.barcode} · {product.unit}</span></div>
        <div className="mobile-product-values"><strong>{rupiah(product.sell_price)}</strong><span className={low ? 'is-low' : ''}>{stock.toLocaleString('id-ID')} {low && <AlertCircle size={13} aria-label="Stok rendah" />}</span></div>
      </article>;
    })}</div>}
    {visible.length > 150 && <p className="mobile-caption">Menampilkan 150 hasil pertama. Gunakan pencarian untuk menemukan barang lain.</p>}
    {userRole === 'owner' && <Link href="/?mode=admin" className="mobile-text-link"><PackageSearch size={18} /> Kelola barang di ruang lengkap <ChevronRight size={16} /></Link>}
  </section>;
}
