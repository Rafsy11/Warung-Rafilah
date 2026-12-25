"use client";

import React, { useCallback, useState } from 'react';
import { AlertTriangle, ChevronDown, Loader2, Plus, Receipt, RefreshCw, Trash2 } from 'lucide-react';
import ModalDialog from '@/components/ui/ModalDialog';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import { SkeletonTableRows } from '@/components/ui/Skeleton';
import { useDeferredEffect } from '@/lib/useDeferredEffect';
import { jakartaDate } from '@/lib/date';
import { extractApiError } from '@/lib/api/client';
import {
  OPEX_CATEGORIES,
  formatOpexCategoryLabel,
  type OpexCategoryId,
} from '@/lib/loyalty/whatsapp-receipt';

interface ExpenseRow {
  id: string;
  expense_date: string;
  category: OpexCategoryId;
  description: string;
  amount: number;
  payment_source: 'cash' | 'transfer' | 'qris';
  session_id?: string | null;
  created_by_name: string;
}

interface ExpenseCategorySummary {
  category: string;
  total_amount: number;
  count: number;
}

interface OperationalExpensesTabProps {
  onToast: (msg: string, type: 'success' | 'error' | 'info') => void;
}

function formatPaymentSource(src: string): string {
  switch (src) {
    case 'transfer':
      return 'Transfer Bank';
    case 'qris':
      return 'QRIS';
    default:
      return 'Kas Tunai';
  }
}

function formatRp(val: number): string {
  return `Rp ${Math.round(val || 0).toLocaleString('id-ID')}`;
}

/**
 * Owner back-office Operational Expenses (OPEX) ledger that feeds directly into
 * Net Profit reports (`/api/reports/net-profit`) and Financial Excel exports.
 *
 * @param props.onToast - App-level toast handler.
 * @example
 * <OperationalExpensesTab onToast={showToast} />
 */
export default function OperationalExpensesTab({ onToast }: OperationalExpensesTabProps) {
  const todayStr = jakartaDate();
  const monthStart = `${todayStr.slice(0, 7)}-01`;

  const [rangeType, setRangeType] = useState<'today' | '7days' | 'month' | 'custom'>('month');
  const [startDate, setStartDate] = useState(monthStart);
  const [endDate, setEndDate] = useState(todayStr);

  const [items, setItems] = useState<ExpenseRow[]>([]);
  const [totalAmount, setTotalAmount] = useState(0);
  const [byCategory, setByCategory] = useState<ExpenseCategorySummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  // Add Expense modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [expenseDate, setExpenseDate] = useState(todayStr);
  const [category, setCategory] = useState<OpexCategoryId>('listrik_air');
  const [description, setDescription] = useState('');
  const [amountRaw, setAmountRaw] = useState('');
  const [paymentSource, setPaymentSource] = useState<'cash' | 'transfer' | 'qris'>('cash');
  const [deductFromDrawer, setDeductFromDrawer] = useState(false);
  const [hasOpenShift, setHasOpenShift] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  // Delete confirm
  const [deleteTarget, setDeleteTarget] = useState<ExpenseRow | null>(null);
  const [deleting, setDeleting] = useState(false);

  const fetchExpenses = useCallback(
    async (start: string, end: string, signal?: AbortSignal) => {
      setLoading(true);
      setLoadError('');
      try {
        const res = await fetch(
          `/api/expenses?startDate=${encodeURIComponent(start)}&endDate=${encodeURIComponent(end)}`,
          { cache: 'no-store', signal }
        );
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
          setItems(Array.isArray(data.items) ? data.items : []);
          setTotalAmount(Number(data.total_amount || 0));
          setByCategory(Array.isArray(data.by_category) ? data.by_category : []);
        } else {
          const msg = extractApiError(data, 'Gagal memuat pengeluaran operasional.').message;
          setLoadError(msg);
          onToast(msg, 'error');
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        const msg = 'Koneksi bermasalah saat memuat data pengeluaran.';
        setLoadError(msg);
        onToast(msg, 'error');
      } finally {
        setLoading(false);
      }
    },
    [onToast]
  );

  useDeferredEffect(() => {
    const controller = new AbortController();
    void fetchExpenses(startDate, endDate, controller.signal);
    return () => controller.abort();
  }, [startDate, endDate, fetchExpenses]);

  const handleRangeChange = (type: 'today' | '7days' | 'month') => {
    setRangeType(type);
    const now = new Date();
    const end = jakartaDate(now);
    let start = end;
    if (type === '7days') {
      start = jakartaDate(new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000));
    } else if (type === 'month') {
      start = `${end.slice(0, 7)}-01`;
    }
    setStartDate(start);
    setEndDate(end);
  };

  const handleCreateExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    const amountNum = Number(amountRaw.replace(/[^0-9]/g, ''));
    if (!Number.isFinite(amountNum) || amountNum <= 0) {
      setFormError('Masukkan nominal pengeluaran lebih besar dari Rp 0.');
      return;
    }
    if (description.trim().length < 2) {
      setFormError('Keterangan pengeluaran minimal 2 karakter.');
      return;
    }

    setSaving(true);
    try {
      const res = await fetch('/api/expenses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expense_date: expenseDate,
          category,
          description: description.trim(),
          amount: amountNum,
          payment_source: paymentSource,
          ...(paymentSource === 'cash' && expenseDate === todayStr
            ? { deduct_from_drawer: deductFromDrawer }
            : { deduct_from_drawer: false }),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setShowAddModal(false);
        setDescription('');
        setAmountRaw('');
        onToast('Pengeluaran operasional tercatat dan otomatis masuk ke Laba Bersih.', 'success');
        void fetchExpenses(startDate, endDate);
      } else {
        setFormError(extractApiError(data, 'Gagal mencatat pengeluaran.').message);
      }
    } catch {
      setFormError('Koneksi bermasalah saat menyimpan pengeluaran.');
    } finally {
      setSaving(false);
    }
  };

  const confirmDeleteExpense = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/expenses/${deleteTarget.id}`, { method: 'DELETE' });
      if (res.ok) {
        onToast('Catatan pengeluaran dihapus.', 'success');
        void fetchExpenses(startDate, endDate);
      } else {
        onToast('Gagal menghapus pengeluaran.', 'error');
      }
    } catch {
      onToast('Koneksi bermasalah saat menghapus pengeluaran.', 'error');
    } finally {
      setDeleting(false);
      setDeleteTarget(null);
    }
  };

  const topCategory = byCategory[0];

  return (
    <section id="operational-expenses-tab" className="flex flex-col gap-4">
      {/* Clean 2-Tier Header & Period Filter (Zero Awkward Wrapping) */}
      <div className="flex flex-col gap-3 bg-surface-container border border-outline-variant p-4 rounded-xl">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-heading font-semibold tracking-tight text-on-surface">
              Buku Pengeluaran Operasional (OPEX)
            </h2>
            <p className="text-xs text-on-surface-variant mt-0.5">
              Catat biaya listrik, sewa, gaji, dan operasional cabang agar Laporan Laba Rugi mencerminkan laba bersih riil.
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              setFormError('');
              setExpenseDate(todayStr);
              setDescription('');
              setAmountRaw('');
              setDeductFromDrawer(false);
              setHasOpenShift(false);
              setShowAddModal(true);
              void fetch('/api/cashier-sessions', { cache: 'no-store' })
                .then(r => (r.ok ? r.json() : null))
                .then(d => {
                  const openExists = Array.isArray(d?.items)
                    ? d.items.some((s: { status?: string }) => s.status === 'open')
                    : false;
                  setHasOpenShift(openExists);
                  setDeductFromDrawer(openExists);
                })
                .catch(() => {});
            }}
            className="px-3.5 py-2 rounded-lg bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors shrink-0"
          >
            <Plus size={14} aria-hidden="true" />
            <span>Catat Pengeluaran</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-outline-variant/60">
          <div className="flex bg-surface-container-high p-0.5 rounded-lg border border-outline-variant text-xs">
            {(['today', '7days', 'month'] as const).map(preset => (
              <button
                key={preset}
                type="button"
                onClick={() => handleRangeChange(preset)}
                className={`px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                  rangeType === preset
                    ? 'bg-surface-container-lowest text-on-surface font-semibold border border-outline-variant'
                    : 'text-on-surface-variant hover:text-on-surface font-medium border border-transparent'
                }`}
              >
                {preset === 'today' ? 'Hari Ini' : preset === '7days' ? '7 Hari' : 'Bulan Ini'}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="fahinex-input-group flex items-center gap-1.5 bg-surface-container-low px-2.5 py-1.5 rounded-lg border border-outline-variant text-xs">
              <input
                id="opex-start-date"
                name="opexStartDate"
                type="date"
                aria-label="Tanggal mulai pengeluaran"
                value={startDate}
                max={endDate && endDate < todayStr ? endDate : todayStr}
                onChange={e => {
                  const raw = e.target.value;
                  if (!raw) return;
                  const latest = jakartaDate();
                  const next = raw > latest ? latest : raw;
                  setRangeType('custom');
                  setStartDate(next);
                  if (endDate && next > endDate) setEndDate(next);
                }}
                className="bg-transparent text-on-surface outline-none font-mono text-xs"
              />
              <span className="text-on-surface-variant">–</span>
              <input
                id="opex-end-date"
                name="opexEndDate"
                type="date"
                aria-label="Tanggal akhir pengeluaran"
                value={endDate}
                min={startDate}
                max={todayStr}
                onChange={e => {
                  const raw = e.target.value;
                  if (!raw) return;
                  const latest = jakartaDate();
                  const next = raw > latest ? latest : raw;
                  setRangeType('custom');
                  setEndDate(next);
                  if (startDate && next < startDate) setStartDate(next);
                }}
                className="bg-transparent text-on-surface outline-none font-mono text-xs"
              />
            </div>

            <button
              type="button"
              onClick={() => void fetchExpenses(startDate, endDate)}
              aria-label="Muat ulang daftar pengeluaran"
              title="Muat ulang"
              className="p-2 rounded-lg bg-surface-container-low hover:bg-surface-container-high border border-outline-variant text-on-surface-variant hover:text-on-surface cursor-pointer"
            >
              <RefreshCw size={15} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {/* Flat 3-Column KPI Strip */}
      <div className="grid grid-cols-1 md:grid-cols-3 bg-surface-container border border-outline-variant rounded-xl divide-y md:divide-y-0 md:divide-x divide-outline-variant">
        <div className="p-4 flex flex-col gap-1">
          <span className="text-xs font-medium text-on-surface-variant">Total pengeluaran periode</span>
          <span className="font-mono text-xl font-bold text-error tabular-nums">{formatRp(totalAmount)}</span>
          <span className="text-xs text-on-surface-variant">Otomatis dikurangkan pada Laba Bersih</span>
        </div>

        <div className="p-4 flex flex-col gap-1">
          <span className="text-xs font-medium text-on-surface-variant">Jumlah catatan</span>
          <span className="font-mono text-xl font-bold text-on-surface tabular-nums">
            {items.length.toLocaleString('id-ID')}
          </span>
          <span className="text-xs text-on-surface-variant">
            {startDate} s/d {endDate}
          </span>
        </div>

        <div className="p-4 flex flex-col gap-1 min-w-0">
          <span className="text-xs font-medium text-on-surface-variant">Pos biaya terbesar</span>
          <span
            className="text-base font-semibold text-on-surface truncate"
            title={topCategory ? formatOpexCategoryLabel(topCategory.category) : undefined}
          >
            {topCategory ? formatOpexCategoryLabel(topCategory.category) : 'Belum ada data'}
          </span>
          <span className="font-mono text-xs text-on-surface-variant tabular-nums">
            {topCategory ? `${formatRp(topCategory.total_amount)} (${topCategory.count}x)` : '—'}
          </span>
        </div>
      </div>

      {/* Expenses Table */}
      <div className="bg-surface-container border border-outline-variant rounded-xl p-4">
        <div tabIndex={0} role="region" aria-label="Tabel daftar pengeluaran operasional" className="responsive-table-region max-h-[58dvh] border border-outline-variant rounded-lg bg-surface-dim">
          {loading ? (
            <SkeletonTableRows rows={5} label="Memuat catatan pengeluaran..." />
          ) : loadError ? (
            <div role="alert" className="py-10 px-4 flex flex-col items-center justify-center gap-3 text-center">
              <AlertTriangle size={20} className="text-error" aria-hidden="true" />
              <div className="flex flex-col gap-0.5">
                <p className="text-sm font-semibold text-on-surface">Gagal memuat pengeluaran operasional</p>
                <p className="text-xs text-on-surface-variant max-w-md">{loadError}</p>
              </div>
              <button
                type="button"
                onClick={() => void fetchExpenses(startDate, endDate)}
                className="px-3.5 py-2 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-xs font-semibold text-on-surface inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw size={13} aria-hidden="true" />
                <span>Muat Ulang</span>
              </button>
            </div>
          ) : items.length === 0 ? (
            <div className="py-12 text-center text-xs text-on-surface-variant">
              Belum ada pengeluaran operasional tercatat pada rentang tanggal ini.
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-xs sm:text-sm min-w-[640px]">
              <thead>
                <tr className="bg-surface-container border-b border-outline-variant text-xs font-medium text-on-surface-variant">
                  <th className="p-3 pl-4">Tanggal</th>
                  <th className="p-3">Kategori</th>
                  <th className="p-3">Keterangan</th>
                  <th className="p-3 text-center">Sumber Kas</th>
                  <th className="p-3 text-right">Nominal</th>
                  <th className="p-3 text-center w-16">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant/40">
                {items.map(item => (
                  <tr key={item.id} className="hover:bg-surface-container-high/50 transition-colors">
                    <td className="p-3 pl-4 font-mono text-xs text-on-surface-variant whitespace-nowrap">
                      {item.expense_date}
                    </td>
                    <td className="p-3">
                      <span className="px-2 py-0.5 rounded bg-surface-container-high border border-outline-variant text-[0.6875rem] font-medium text-on-surface">
                        {formatOpexCategoryLabel(item.category)}
                      </span>
                    </td>
                    <td className="p-3 text-on-surface font-medium">
                      <div className="max-w-[18rem] line-clamp-2 break-words" title={item.description}>
                        {item.description}
                      </div>
                      <div
                        className="max-w-[16rem] truncate text-[0.6875rem] text-on-surface-variant"
                        title={`Dicatat oleh ${item.created_by_name}`}
                      >
                        Dicatat oleh {item.created_by_name}
                      </div>
                    </td>
                    <td className="p-3 text-center text-xs text-on-surface-variant">
                      <div className="flex flex-col items-center gap-1">
                        <span>{formatPaymentSource(item.payment_source)}</span>
                        {item.session_id && (
                          <span className="px-1.5 py-0.5 rounded bg-warning-container text-on-warning-container text-[0.625rem] font-semibold border border-warning/30">
                            Laci Shift
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="p-3 text-right font-mono font-semibold text-error tabular-nums whitespace-nowrap">
                      - {formatRp(item.amount)}
                    </td>
                    <td className="p-3 text-center">
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(item)}
                        aria-label={`Hapus pengeluaran ${item.description}`}
                        className="p-1.5 rounded-md text-on-surface-variant hover:bg-error-container hover:text-on-error-container transition-colors cursor-pointer"
                        title="Hapus catatan"
                      >
                        <Trash2 size={13} aria-hidden="true" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Modal: Catat Pengeluaran */}
      <ModalDialog
        id="opex-add-dialog"
        open={showAddModal}
        onClose={() => setShowAddModal(false)}
        title="Catat Pengeluaran Operasional"
        subtitle="Biaya tercatat akan otomatis mengurangi Laba Bersih pada laporan keuangan & ekspor Excel."
        icon={<Receipt size={18} aria-hidden="true" />}
        maxWidth="30rem"
      >
        <form onSubmit={handleCreateExpense} className="flex flex-col gap-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <label htmlFor="opex-form-date" className="text-xs font-medium text-on-surface-variant">
                Tanggal *
              </label>
              <input
                id="opex-form-date"
                name="expense_date"
                type="date"
                required
                max={todayStr}
                value={expenseDate}
                onChange={e => setExpenseDate(e.target.value)}
                className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-xs font-mono text-on-surface focus:border-primary outline-none"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="opex-form-source" className="text-xs font-medium text-on-surface-variant">
                Sumber Kas *
              </label>
              <div className="relative">
                <select
                  id="opex-form-source"
                  name="payment_source"
                  value={paymentSource}
                  onChange={e => setPaymentSource(e.target.value as 'cash' | 'transfer' | 'qris')}
                  className="w-full appearance-none bg-surface-dim border border-outline-variant rounded-lg pl-3 pr-8 py-2 text-xs text-on-surface focus:border-primary outline-none cursor-pointer"
                >
                  <option value="cash">Kas Tunai</option>
                  <option value="transfer">Transfer Bank</option>
                  <option value="qris">QRIS / E-Wallet</option>
                </select>
                <ChevronDown
                  size={14}
                  className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-on-surface-variant"
                  aria-hidden="true"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="opex-form-category" className="text-xs font-medium text-on-surface-variant">
              Kategori Biaya *
            </label>
            <div className="relative">
              <select
                id="opex-form-category"
                name="category"
                value={category}
                onChange={e => setCategory(e.target.value as OpexCategoryId)}
                className="w-full appearance-none bg-surface-dim border border-outline-variant rounded-lg pl-3 pr-8 py-2 text-xs text-on-surface focus:border-primary outline-none cursor-pointer"
              >
                {OPEX_CATEGORIES.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
              <ChevronDown
                size={14}
                className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-on-surface-variant"
                aria-hidden="true"
              />
            </div>
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="opex-form-amount" className="text-xs font-medium text-on-surface-variant">
              Nominal (Rp) *
            </label>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-medium text-on-surface-variant pointer-events-none">
                Rp
              </span>
              <input
                id="opex-form-amount"
                name="amount"
                type="text"
                inputMode="numeric"
                required
                data-autofocus="true"
                autoFocus
                value={
                  amountRaw
                    ? Number(amountRaw.replace(/[^0-9]/g, '') || 0).toLocaleString('id-ID')
                    : ''
                }
                onChange={e => setAmountRaw(e.target.value.replace(/[^0-9]/g, ''))}
                placeholder="Contoh: 150.000"
                className="w-full bg-surface-dim border border-outline-variant rounded-lg pl-9 pr-3 py-2 text-sm font-mono font-semibold text-on-surface focus:border-primary outline-none"
              />
            </div>
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="opex-form-description" className="text-xs font-medium text-on-surface-variant">
              Keterangan *
            </label>
            <input
              id="opex-form-description"
              name="description"
              type="text"
              required
              minLength={2}
              maxLength={200}
              value={description}
              onChange={e => setDescription(e.target.value)}
              placeholder="Contoh: Token listrik toko bulan Desember"
              className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-xs text-on-surface focus:border-primary outline-none"
            />
          </div>

          {paymentSource === 'cash' && expenseDate === todayStr && (
            <label className="flex items-start gap-2.5 p-2.5 rounded-lg bg-surface-container-low border border-outline-variant cursor-pointer">
              <input
                id="opex-deduct-drawer"
                type="checkbox"
                checked={deductFromDrawer}
                disabled={!hasOpenShift}
                onChange={e => setDeductFromDrawer(e.target.checked)}
                className="mt-0.5 accent-primary"
              />
              <span className="text-xs leading-snug text-on-surface">
                <span className="font-semibold block">Potong dari kas laci shift aktif</span>
                <span className="text-[0.6875rem] text-on-surface-variant">
                  {hasOpenShift
                    ? 'Otomatis mengurangi Kas Seharusnya saat tutup shift hari ini.'
                    : 'Tidak ada shift kasir terbuka saat ini. Pengeluaran tidak akan memotong laci kasir.'}
                </span>
              </span>
            </label>
          )}

          {formError && (
            <div role="alert" className="text-xs font-medium text-error">
              {formError}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-3.5 mt-1 border-t border-outline-variant">
            <button
              type="button"
              onClick={() => setShowAddModal(false)}
              className="px-3.5 py-2 rounded-lg border border-outline-variant text-xs font-semibold text-on-surface-variant hover:text-on-surface cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {saving && <Loader2 size={13} className="animate-spin" aria-hidden="true" />}
              <span>Simpan Pengeluaran</span>
            </button>
          </div>
        </form>
      </ModalDialog>

      <ConfirmDialog
        id="opex-delete-confirm-dialog"
        open={Boolean(deleteTarget)}
        title="Hapus Catatan Pengeluaran?"
        description={
          deleteTarget
            ? `Pengeluaran "${deleteTarget.description}" sebesar ${formatRp(deleteTarget.amount)} akan dihapus dari buku OPEX dan Laba Bersih.`
            : ''
        }
        confirmLabel="Hapus Catatan"
        tone="danger"
        busy={deleting}
        onConfirm={confirmDeleteExpense}
        onCancel={() => setDeleteTarget(null)}
      />
    </section>
  );
}
