'use client';

import { useEffect, useState } from 'react';
import { BookOpen, ReceiptText, RefreshCw, UserRound } from 'lucide-react';
import { jakartaDate, mobileGet, rupiah, type MobileSummary } from '@/lib/mobile-api';

type Sale = { id: string; transaction_code: string; total_amount: string; payment_method: string; created_at: string };
type Customer = { id: string; name: string; phone: string | null; current_debt: string };

export default function MobileRecords({ kind, owner, refreshKey, onError }: { kind: 'sales' | 'debts'; owner: boolean; refreshKey: number; onError: (error: unknown) => string }) {
  const [sales, setSales] = useState<Sale[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [summary, setSummary] = useState<MobileSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setLoading(true);
      setError('');
      const task = kind === 'sales'
        ? Promise.all([mobileGet<{ items: Sale[] }>(`/api/sales?date=${jakartaDate()}&limit=30`, controller.signal), mobileGet<MobileSummary>(`/api/sales/daily-summary?date=${jakartaDate()}`, controller.signal)])
            .then(([list, daily]) => { setSales(list.items); setSummary(daily); })
        : mobileGet<{ items: Customer[] }>('/api/customers', controller.signal).then(data => setCustomers(data.items.filter(c => Number(c.current_debt) > 0).sort((a, b) => Number(b.current_debt) - Number(a.current_debt))));
      task.catch(caught => { if (!controller.signal.aborted) setError(onError(caught)); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [kind, refreshKey, onError]);
  if (!owner && kind === 'debts') return <div className="mobile-empty"><BookOpen size={28} /><p>Ringkasan bon hanya tersedia untuk pemilik.</p></div>;
  return <section className="mobile-section" aria-labelledby="mobile-records-title">
    <div className="mobile-section-heading"><h2 id="mobile-records-title">{kind === 'sales' ? 'Penjualan hari ini' : 'Bon pelanggan'}</h2>{kind === 'sales' ? <span className="mobile-caption">{jakartaDate()}</span> : <UserRound size={20} />}</div>
    {error && <div className="mobile-notice" role="alert">{error}</div>}
    {loading ? <div className="mobile-list-placeholder"><span className="mobile-spinner" /> Memuat…</div> : kind === 'sales' ? <>
      {summary && <dl className="mobile-summary"><div><dt>Nilai selesai</dt><dd>{rupiah(summary.gross_revenue)}</dd></div><div><dt>Jumlah transaksi</dt><dd>{summary.transaction_count}</dd></div></dl>}
      {sales.length === 0 ? <div className="mobile-empty"><ReceiptText size={28} /><p>Belum ada penjualan selesai hari ini.</p></div> : <div className="mobile-record-list">{sales.map(sale => <article key={sale.id} className="mobile-record-row"><div><strong>{sale.transaction_code}</strong><span>{new Date(sale.created_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })} · {sale.payment_method}</span></div><strong>{rupiah(sale.total_amount)}</strong></article>)}</div>}
    </> : customers.length === 0 ? <div className="mobile-empty"><BookOpen size={28} /><p>Tidak ada bon yang sedang berjalan.</p></div> : <div className="mobile-record-list">{customers.map(customer => <article key={customer.id} className="mobile-record-row"><div><strong>{customer.name}</strong><span>{customer.phone || 'Nomor telepon belum diisi'}</span></div><strong className="is-debt">{rupiah(customer.current_debt)}</strong></article>)}</div>}
    {kind === 'sales' && <p className="mobile-caption"><RefreshCw size={13} /> Data berasal dari server POS; transaksi offline tidak dibuat.</p>}
  </section>;
}
