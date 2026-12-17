"use client";

import React, { useState, useEffect, useCallback } from 'react';
import {
  Users,
  User,
  Plus,
  Minus,
  Search,
  Edit2,
  Trash2,
  X,
  Save,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import type { DebtEntry } from '@/types/api';
import { useDeferredEffect } from '@/lib/useDeferredEffect';
import {
  CREDIT_LIMIT_DEFAULT_IDR,
  CREDIT_LIMIT_LARGE_STEP_IDR,
  CREDIT_LIMIT_PRESETS_IDR,
  CREDIT_LIMIT_STEP_IDR,
  formatCurrencyInput,
  parseCurrencyDigits,
  stepCurrencyAmount,
  stripNonDigits,
} from '@/lib/format-currency-input';
import ModalDialog from '@/components/ui/ModalDialog';
import ConfirmDialog from '@/components/ui/ConfirmDialog';

const SEARCH_DEBOUNCE_MS = 300;
const DEFAULT_CREDIT_LIMIT_DIGITS = String(CREDIT_LIMIT_DEFAULT_IDR);

interface Customer {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
  credit_limit: string;
  current_debt: string;
}

interface CustomersTabProps {
  onToast: (msg: string, type: 'success' | 'error' | 'info') => void;
}

/**
 * Customer & credit-tab (bon) management panel with debt repayment,
 * mutation ledger history, and WhatsApp reminder actions.
 *
 * @param props.onToast Toast notification handler
 * @example <CustomersTab onToast={showToast} />
 */
export default function CustomersTab({ onToast }: CustomersTabProps) {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [searchCustomerQuery, setSearchCustomerQuery] = useState('');
  const [loadingCustomers, setLoadingCustomers] = useState(false);
  const [saving, setSaving] = useState(false);

  const [showCustomerForm, setShowCustomerForm] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerAddress, setCustomerAddress] = useState('');
  const [customerCreditLimit, setCustomerCreditLimit] = useState(DEFAULT_CREDIT_LIMIT_DIGITS);
  const [customerFormError, setCustomerFormError] = useState('');

  const [selectedCustomerDetail, setSelectedCustomerDetail] = useState<Customer | null>(null);
  const [customerLedger, setCustomerLedger] = useState<DebtEntry[]>([]);
  const [loadingCustomerHistory, setLoadingCustomerHistory] = useState(false);
  const [showPayDebtForm, setShowPayDebtForm] = useState(false);
  const [payDebtAmount, setPayDebtAmount] = useState('');
  const [payDebtNote, setPayDebtNote] = useState('');
  const [payDebtError, setPayDebtError] = useState('');
  const [sendingWa, setSendingWa] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null);
  const [deleting, setDeleting] = useState(false);

  const fetchCustomers = useCallback(async (search = '') => {
    setLoadingCustomers(true);
    try {
      const url = search
        ? `/api/customers?search=${encodeURIComponent(search)}`
        : '/api/customers';
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        setCustomers(data.items || []);
      } else {
        onToast('Gagal memuat daftar pelanggan.', 'error');
      }
    } catch {
      onToast('Koneksi database bermasalah.', 'error');
    } finally {
      setLoadingCustomers(false);
    }
  }, [onToast]);

  const fetchCustomerHistory = useCallback(async (id: string) => {
    setLoadingCustomerHistory(true);
    try {
      const res = await fetch(`/api/customers/${id}/history`);
      if (res.ok) {
        const data = await res.json();
        setCustomerLedger(data.ledger || []);
      } else {
        onToast('Gagal memuat riwayat pelanggan.', 'error');
      }
    } catch {
      onToast('Koneksi database bermasalah.', 'error');
    } finally {
      setLoadingCustomerHistory(false);
    }
  }, [onToast]);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchCustomers(searchCustomerQuery);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchCustomerQuery, fetchCustomers]);

  useDeferredEffect(() => {
    if (selectedCustomerDetail) {
      fetchCustomerHistory(selectedCustomerDetail.id);
    }
  }, [selectedCustomerDetail, fetchCustomerHistory]);

  const handleOpenAddCustomerForm = () => {
    setEditingCustomer(null);
    setCustomerName('');
    setCustomerPhone('');
    setCustomerAddress('');
    setCustomerCreditLimit(DEFAULT_CREDIT_LIMIT_DIGITS);
    setCustomerFormError('');
    setShowCustomerForm(true);
  };

  const handleOpenEditCustomerForm = (cust: Customer) => {
    setEditingCustomer(cust);
    setCustomerName(cust.name);
    setCustomerPhone(cust.phone || '');
    setCustomerAddress(cust.address || '');
    setCustomerCreditLimit(String(Math.round(Number(cust.credit_limit) || 0)));
    setCustomerFormError('');
    setShowCustomerForm(true);
  };

  const handleStepCreditLimit = (direction: 1 | -1, step = CREDIT_LIMIT_STEP_IDR) => {
    const current = parseCurrencyDigits(customerCreditLimit);
    const next = stepCurrencyAmount(current, direction, step);
    setCustomerCreditLimit(String(next));
  };

  const handleCreditLimitKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      handleStepCreditLimit(1, e.shiftKey ? CREDIT_LIMIT_LARGE_STEP_IDR : CREDIT_LIMIT_STEP_IDR);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      handleStepCreditLimit(-1, e.shiftKey ? CREDIT_LIMIT_LARGE_STEP_IDR : CREDIT_LIMIT_STEP_IDR);
    }
  };

  const handleSubmitCustomerForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerName.trim()) {
      setCustomerFormError('Nama pelanggan wajib diisi.');
      return;
    }
    if (customerCreditLimit === '') {
      setCustomerFormError('Batas limit kredit wajib diisi.');
      return;
    }
    const limitNum = parseCurrencyDigits(customerCreditLimit);
    if (Number.isNaN(limitNum) || limitNum < 0) {
      setCustomerFormError('Limit kredit harus berupa angka positif.');
      return;
    }

    setSaving(true);
    setCustomerFormError('');

    const payload = {
      name: customerName.trim(),
      phone: customerPhone.trim(),
      address: customerAddress.trim(),
      credit_limit: limitNum,
    };

    try {
      const url = editingCustomer ? `/api/customers/${editingCustomer.id}` : '/api/customers';
      const method = editingCustomer ? 'PATCH' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (res.ok) {
        onToast(
          editingCustomer
            ? `Pelanggan "${customerName}" berhasil diperbarui.`
            : `Pelanggan "${customerName}" berhasil ditambahkan.`,
          'success'
        );
        setShowCustomerForm(false);
        fetchCustomers(searchCustomerQuery);
      } else {
        const err = await res.json();
        setCustomerFormError(err.error || 'Gagal menyimpan pelanggan.');
      }
    } catch {
      setCustomerFormError('Koneksi bermasalah. Coba lagi.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDeleteCustomer = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/customers/${deleteTarget.id}`, { method: 'DELETE' });
      if (res.ok) {
        onToast(`Pelanggan "${deleteTarget.name}" berhasil dinonaktifkan.`, 'success');
        fetchCustomers(searchCustomerQuery);
        if (selectedCustomerDetail?.id === deleteTarget.id) {
          setSelectedCustomerDetail(null);
        }
      } else {
        const err = await res.json();
        onToast(err.error || 'Gagal menghapus pelanggan.', 'error');
      }
    } catch {
      onToast('Koneksi bermasalah saat menghapus.', 'error');
    } finally {
      setDeleting(false);
      setDeleteTarget(null);
    }
  };

  const handleSubmitPayDebt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCustomerDetail) return;
    const amountNum = parseCurrencyDigits(payDebtAmount);
    if (Number.isNaN(amountNum) || amountNum <= 0) {
      setPayDebtError('Jumlah pembayaran harus berupa angka valid dan lebih dari 0.');
      return;
    }
    if (amountNum > Number(selectedCustomerDetail.current_debt)) {
      setPayDebtError('Jumlah pembayaran tidak boleh melebihi sisa hutang.');
      return;
    }

    setSaving(true);
    setPayDebtError('');

    try {
      const res = await fetch(`/api/customers/${selectedCustomerDetail.id}/pay-debt`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: amountNum,
          note: payDebtNote.trim() || undefined,
        }),
      });

      if (res.ok) {
        const data = await res.json();
        onToast(`Pembayaran hutang sebesar Rp ${amountNum.toLocaleString('id-ID')} berhasil dicatat.`, 'success');
        setPayDebtAmount('');
        setPayDebtNote('');
        setShowPayDebtForm(false);
        setSelectedCustomerDetail(prev => (prev ? { ...prev, current_debt: data.newDebt } : null));
        fetchCustomerHistory(selectedCustomerDetail.id);
        fetchCustomers(searchCustomerQuery);
      } else {
        const err = await res.json();
        setPayDebtError(err.error || 'Gagal menyimpan pembayaran hutang.');
      }
    } catch {
      setPayDebtError('Koneksi database bermasalah.');
    } finally {
      setSaving(false);
    }
  };

  const handleSendWaReminder = async (cust: Customer) => {
    if (!cust.phone || cust.phone.trim() === '') {
      onToast('Pelanggan tidak memiliki nomor telepon terdaftar.', 'error');
      return;
    }
    setSendingWa(true);
    try {
      const res = await fetch(`/api/customers/${cust.id}/send-debt-alert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'reminder' }),
      });
      const data = await res.json();
      if (res.ok) {
        onToast(`Pengingat WA berhasil dikirim ke ${cust.name}.`, 'success');
      } else {
        onToast(data.warning || data.error || 'Gagal mengirim pengingat WA.', 'error');
      }
    } catch {
      onToast('Koneksi bermasalah dengan server.', 'error');
    } finally {
      setSendingWa(false);
    }
  };

  return (
    <div className="flex-1 min-w-0 flex flex-col lg:flex-row gap-3.5 overflow-y-auto lg:overflow-hidden h-full">
      {/* LEFT: Customer List */}
      <div className="flex-1 min-w-0 flex flex-col bg-surface-container-lowest rounded-xl border border-outline-variant p-3.5 sm:p-4 overflow-hidden">
        <div className="flex flex-wrap justify-between items-center gap-2 mb-4 shrink-0">
          <div className="flex items-center gap-2">
            <Users size={18} className="text-on-surface-variant" aria-hidden="true" />
            <h2 className="text-base sm:text-lg font-heading font-semibold text-on-surface">
              Kelola Pelanggan &amp; Bon
            </h2>
          </div>
          <button
            type="button"
            onClick={handleOpenAddCustomerForm}
            className="bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold rounded-lg px-3.5 py-2 flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Plus size={15} aria-hidden="true" />
            Tambah Pelanggan
          </button>
        </div>

        {/* Search Customer */}
        <div className="relative mb-4 shrink-0">
          <input
            type="text"
            placeholder="Cari pelanggan berdasarkan nama..."
            value={searchCustomerQuery}
            onChange={e => setSearchCustomerQuery(e.target.value)}
            className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 pl-9 text-on-surface text-sm focus:border-primary outline-none transition-colors placeholder:text-on-surface-variant/70"
          />
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant" aria-hidden="true" />
        </div>

        {/* Customer Table */}
        <div tabIndex={0} role="region" aria-label="Tabel daftar pelanggan dan bon" className="flex-1 responsive-table-region border border-outline-variant rounded-lg bg-surface-dim">
          {loadingCustomers ? (
            <div className="flex items-center justify-center h-48 text-on-surface-variant text-xs">
              <Loader2 size={20} className="animate-spin mr-2" aria-hidden="true" /> Memuat data pelanggan...
            </div>
          ) : customers.length === 0 ? (
            <div className="flex items-center justify-center h-48 text-on-surface-variant text-sm">
              Belum ada data pelanggan.
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-surface-container border-b border-outline-variant text-xs font-medium text-on-surface-variant sticky top-0 z-10">
                  <th className="p-3 pl-4">Nama</th>
                  <th className="p-3">Telepon</th>
                  <th className="p-3">Limit kredit</th>
                  <th className="p-3">Sisa hutang</th>
                  <th className="p-3 text-center">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant/40">
                {customers.map(c => (
                  <tr
                    key={c.id}
                    tabIndex={0}
                    onClick={() => setSelectedCustomerDetail(c)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedCustomerDetail(c);
                      }
                    }}
                    className={`cursor-pointer transition-colors ${
                      selectedCustomerDetail?.id === c.id
                        ? 'bg-surface-container-high'
                        : 'hover:bg-surface-container-high/50'
                    }`}
                  >
                    <td className="p-3 pl-4 font-semibold text-on-surface">{c.name}</td>
                    <td className="p-3 font-mono text-xs text-on-surface-variant">{c.phone || '—'}</td>
                    <td className="p-3 font-mono text-on-surface-variant tabular-nums">Rp {Number(c.credit_limit).toLocaleString('id-ID')}</td>
                    <td className={`p-3 font-mono font-semibold tabular-nums ${Number(c.current_debt) > 0 ? 'text-error' : 'text-on-surface-variant'}`}>
                      Rp {Number(c.current_debt).toLocaleString('id-ID')}
                    </td>
                    <td className="p-3 text-center" onClick={e => e.stopPropagation()}>
                      <div className="flex items-center justify-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleOpenEditCustomerForm(c)}
                          aria-label={`Edit ${c.name}`}
                          className="p-1.5 hover:bg-surface-container-high hover:text-on-surface rounded-md text-on-surface-variant transition-colors cursor-pointer"
                          title="Edit Pelanggan"
                        >
                          <Edit2 size={14} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget({ id: c.id, name: c.name })}
                          aria-label={`Nonaktifkan ${c.name}`}
                          className="p-1.5 hover:bg-error-container hover:text-on-error-container rounded-md text-on-surface-variant transition-colors cursor-pointer"
                          title="Hapus Pelanggan"
                        >
                          <Trash2 size={14} aria-hidden="true" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* RIGHT: Customer Detail, Ledger & Pay Debt */}
      <div className="w-full lg:w-96 shrink-0 flex flex-col bg-surface-container rounded-xl border border-outline-variant p-4 overflow-hidden">
        {selectedCustomerDetail ? (
          <div className="flex-1 flex flex-col overflow-hidden">
            <div className="border-b border-outline-variant pb-3 mb-4 shrink-0 flex justify-between items-start">
              <div>
                <h3 className="text-base font-semibold text-on-surface">{selectedCustomerDetail.name}</h3>
                <p className="text-xs text-on-surface-variant font-mono mt-0.5">{selectedCustomerDetail.phone || 'Tidak ada nomor telepon'}</p>
                <p className="text-xs text-on-surface-variant mt-1">{selectedCustomerDetail.address || 'Alamat belum diisi'}</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedCustomerDetail(null);
                  setCustomerLedger([]);
                }}
                aria-label="Tutup detail pelanggan"
                className="p-1 hover:bg-surface-container-high rounded text-on-surface-variant transition-colors cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {/* Summary Card */}
            <div className="bg-surface-dim border border-outline-variant rounded-xl p-4 mb-4 flex flex-col gap-2 shrink-0">
              <div className="flex justify-between items-center text-xs text-on-surface-variant">
                <span>Total saldo hutang</span>
                <span className="font-mono font-medium text-on-surface-variant tabular-nums">Limit: Rp {Number(selectedCustomerDetail.credit_limit).toLocaleString('id-ID')}</span>
              </div>
              <div className={`font-mono text-2xl font-bold tracking-tight tabular-nums ${Number(selectedCustomerDetail.current_debt) > 0 ? 'text-error' : 'text-on-surface'}`}>
                Rp {Number(selectedCustomerDetail.current_debt).toLocaleString('id-ID')}
              </div>
              <div className="text-xs text-on-surface-variant flex justify-between mt-1 tabular-nums">
                <span>Sisa limit kredit</span>
                <span className="font-mono font-semibold text-success">
                  Rp {(Number(selectedCustomerDetail.credit_limit) - Number(selectedCustomerDetail.current_debt)).toLocaleString('id-ID')}
                </span>
              </div>

              {Number(selectedCustomerDetail.current_debt) > 0 && (
                <div className="flex flex-col gap-2 mt-2">
                  {!showPayDebtForm && (
                    <button
                      type="button"
                      onClick={() => {
                        setPayDebtAmount(String(Math.round(Number(selectedCustomerDetail.current_debt) || 0)));
                        setPayDebtNote('');
                        setPayDebtError('');
                        setShowPayDebtForm(true);
                      }}
                      className="bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold rounded-lg py-2 transition-colors cursor-pointer text-center w-full"
                    >
                      Bayar Hutang
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleSendWaReminder(selectedCustomerDetail)}
                    disabled={sendingWa}
                    className="bg-surface-container-high hover:bg-surface-container-highest text-on-surface text-xs font-semibold rounded-lg py-2 transition-colors border border-outline-variant cursor-pointer text-center w-full flex items-center justify-center gap-1.5 disabled:opacity-40"
                  >
                    {sendingWa ? (
                      <>
                        <Loader2 size={14} className="animate-spin" /> Mengirim...
                      </>
                    ) : (
                      'Kirim Pengingat WA'
                    )}
                  </button>
                </div>
              )}
            </div>

            {/* Pay Debt Form */}
            {showPayDebtForm && (
              <form onSubmit={handleSubmitPayDebt} className="bg-surface-container-low border border-outline-variant rounded-xl p-4 mb-4 flex flex-col gap-3 shrink-0">
                <div className="flex justify-between items-center border-b border-outline-variant pb-2">
                  <span className="font-semibold text-xs text-on-surface">Pembayaran hutang</span>
                  <button
                    type="button"
                    onClick={() => setShowPayDebtForm(false)}
                    className="text-xs text-on-surface-variant hover:text-on-surface cursor-pointer"
                  >
                    Batal
                  </button>
                </div>

                <div className="flex flex-col gap-1">
                  <label htmlFor="admin-pay-debt-amount" className="text-xs text-on-surface-variant font-medium">Nominal pembayaran *</label>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs text-on-surface-variant font-medium">Rp</span>
                    <input
                      id="admin-pay-debt-amount"
                      type="text"
                      inputMode="numeric"
                      placeholder="Contoh: 50.000"
                      value={formatCurrencyInput(payDebtAmount)}
                      onChange={e => setPayDebtAmount(stripNonDigits(e.target.value))}
                      className="w-full bg-surface-dim border border-outline-variant rounded-lg px-2.5 py-2 pl-9 text-sm font-mono tabular-nums focus:border-primary outline-none transition-colors placeholder:text-on-surface-variant/50"
                      required
                      disabled={saving}
                    />
                  </div>
                </div>

                <div className="flex flex-col gap-1">
                  <label htmlFor="admin-pay-debt-note" className="text-xs text-on-surface-variant font-medium">Catatan</label>
                  <input
                    id="admin-pay-debt-note"
                    type="text"
                    placeholder="Misal: Bayar tunai di kasir"
                    value={payDebtNote}
                    onChange={e => setPayDebtNote(e.target.value)}
                    className="w-full bg-surface-dim border border-outline-variant rounded-lg px-2.5 py-2 text-sm focus:border-primary outline-none transition-colors placeholder:text-on-surface-variant/50"
                    disabled={saving}
                  />
                </div>

                {payDebtError && (
                  <div role="alert" className="text-xs text-error font-medium flex items-center gap-1">
                    <AlertCircle size={12} /> {payDebtError}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={saving}
                  className="bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold rounded-lg py-2 flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  {saving ? <Loader2 size={14} className="animate-spin" /> : 'Simpan Pembayaran'}
                </button>
              </form>
            )}

            {/* Ledger History */}
            <div className="flex-1 flex flex-col overflow-hidden min-h-[200px]">
              <span className="text-xs text-on-surface-variant font-medium mb-2 block shrink-0">Riwayat mutasi bon</span>
              <div className="flex-1 overflow-y-auto border border-outline-variant rounded-lg bg-surface-dim p-2 flex flex-col gap-2">
                {loadingCustomerHistory ? (
                  <div className="flex items-center justify-center h-24 text-on-surface-variant text-xs">
                    <Loader2 size={15} className="animate-spin mr-1.5" aria-hidden="true" /> Memuat riwayat...
                  </div>
                ) : customerLedger.length === 0 ? (
                  <div className="flex items-center justify-center h-24 text-on-surface-variant text-xs">
                    Belum ada transaksi bon tercatat.
                  </div>
                ) : (
                  customerLedger.map(l => (
                    <div key={l.id} className="bg-surface-container border border-outline-variant/60 rounded-lg p-2.5 flex flex-col gap-1 text-xs">
                      <div className="flex justify-between items-center gap-2">
                        <span className={`px-1.5 py-0.5 rounded text-[0.6875rem] font-medium ${
                          l.entry_type === 'debt_added'
                            ? 'bg-error-container text-on-error-container'
                            : 'bg-success-container text-on-success-container'
                        }`}>
                          {l.entry_type === 'debt_added' ? 'Hutang baru' : 'Bayar hutang'}
                        </span>
                        <span className="text-[0.6875rem] text-on-surface-variant font-mono tabular-nums">
                          {new Date(l.created_at).toLocaleDateString('id-ID')} {new Date(l.created_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>
                      <div className="flex justify-between items-baseline font-semibold mt-1 tabular-nums">
                        <span className="text-on-surface-variant font-normal">Nominal</span>
                        <span className={`font-mono ${l.entry_type === 'debt_added' ? 'text-error' : 'text-success'}`}>
                          {l.entry_type === 'debt_added' ? `+ Rp ${Number(l.amount).toLocaleString('id-ID')}` : `- Rp ${Number(l.amount).toLocaleString('id-ID')}`}
                        </span>
                      </div>
                      <div className="flex justify-between items-baseline text-[0.6875rem] text-on-surface-variant tabular-nums">
                        <span>Saldo akhir</span>
                        <span className="font-mono">Rp {Number(l.balance_after).toLocaleString('id-ID')}</span>
                      </div>
                      <div className="text-[0.6875rem] text-on-surface-variant mt-0.5 border-t border-outline-variant/40 pt-1 max-w-full truncate" title={l.note || ''}>
                        {l.note || '—'} · {l.created_by_name || 'Kasir'}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center text-center text-on-surface-variant bg-surface-dim border border-outline-variant rounded-xl p-6">
            <Users size={22} className="text-on-surface-variant mb-2" aria-hidden="true" />
            <p className="text-xs leading-relaxed max-w-[220px]">Pilih pelanggan untuk melihat rincian bon, riwayat belanja, dan pembayaran.</p>
          </div>
        )}
      </div>

      {/* Customer Form Dialog */}
      <ModalDialog
        id="admin-customer-form-dialog"
        open={showCustomerForm}
        onClose={() => { if (!saving) setShowCustomerForm(false); }}
        title={editingCustomer ? 'Edit Pelanggan' : 'Tambah Pelanggan Baru'}
        subtitle={editingCustomer ? 'Perbarui data kontak dan batas kredit pelanggan' : 'Daftarkan pelanggan tetap untuk pencatatan transaksi bon'}
        icon={<User size={18} aria-hidden="true" />}
        dismissible={!saving}
        maxWidth="28rem"
        footer={
          <>
            <button
              type="button"
              onClick={() => setShowCustomerForm(false)}
              className="bg-surface-container-highest border border-outline-variant text-on-surface text-xs font-semibold rounded-lg px-4 py-2.5 hover:bg-surface-container-high transition-colors cursor-pointer"
              disabled={saving}
            >
              Batal
            </button>
            <button
              type="submit"
              form="admin-customer-form"
              disabled={saving}
              className="bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold rounded-lg px-5 py-2.5 flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            >
              {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
              Simpan
            </button>
          </>
        }
      >
        <form id="admin-customer-form" onSubmit={handleSubmitCustomerForm} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="admin-customer-name" className="text-xs font-medium text-on-surface-variant">Nama pelanggan *</label>
            <input
              id="admin-customer-name"
              type="text"
              autoFocus
              autoComplete="name"
              placeholder="Contoh: Ibu Siti Rahayu"
              value={customerName}
              onChange={e => setCustomerName(e.target.value)}
              className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2.5 text-on-surface text-sm focus:border-primary outline-none transition-colors placeholder:text-on-surface-variant/50"
              required
              disabled={saving}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="admin-customer-phone" className="text-xs font-medium text-on-surface-variant">No. telp / WhatsApp</label>
            <input
              id="admin-customer-phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder="Contoh: 0812-3456-7890"
              value={customerPhone}
              onChange={e => setCustomerPhone(e.target.value)}
              className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2.5 text-on-surface text-sm font-mono focus:border-primary outline-none transition-colors placeholder:text-on-surface-variant/50"
              disabled={saving}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="admin-customer-address" className="text-xs font-medium text-on-surface-variant">Alamat</label>
            <textarea
              id="admin-customer-address"
              autoComplete="street-address"
              placeholder="Contoh: Jl. Melati No. 12, RT 02/RW 04"
              value={customerAddress}
              onChange={e => setCustomerAddress(e.target.value)}
              className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2.5 text-on-surface text-sm focus:border-primary outline-none transition-colors h-20 resize-y placeholder:text-on-surface-variant/50"
              disabled={saving}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="admin-customer-limit" className="text-xs font-medium text-on-surface-variant">Batas limit kredit (Rp) *</label>
            <div className="flex items-stretch gap-1.5">
              <div className="relative flex-1 min-w-0">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-on-surface-variant select-none">
                  Rp
                </span>
                <input
                  id="admin-customer-limit"
                  type="text"
                  inputMode="numeric"
                  placeholder="500.000"
                  aria-describedby="admin-customer-limit-hint"
                  value={formatCurrencyInput(customerCreditLimit)}
                  onChange={e => setCustomerCreditLimit(stripNonDigits(e.target.value))}
                  onKeyDown={handleCreditLimitKeyDown}
                  className="w-full bg-surface-dim border border-outline-variant rounded-lg pl-9 pr-3 py-2.5 text-on-surface text-sm font-mono font-semibold tabular-nums focus:border-primary outline-none transition-colors placeholder:text-on-surface-variant/50"
                  required
                  disabled={saving}
                />
              </div>
              <button
                id="btn-admin-customer-limit-dec"
                type="button"
                onClick={() => handleStepCreditLimit(-1)}
                disabled={saving || parseCurrencyDigits(customerCreditLimit) <= 0}
                aria-label="Kurangi limit Rp 50.000"
                title="Kurangi Rp 50.000"
                className="w-10 shrink-0 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-on-surface flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Minus size={15} aria-hidden="true" />
              </button>
              <button
                id="btn-admin-customer-limit-inc"
                type="button"
                onClick={() => handleStepCreditLimit(1)}
                disabled={saving}
                aria-label="Tambah limit Rp 50.000"
                title="Tambah Rp 50.000"
                className="w-10 shrink-0 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-on-surface flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Plus size={15} aria-hidden="true" />
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {CREDIT_LIMIT_PRESETS_IDR.map(preset => {
                const isSelected = parseCurrencyDigits(customerCreditLimit) === preset.value && customerCreditLimit !== '';
                return (
                  <button
                    key={preset.value}
                    type="button"
                    disabled={saving}
                    onClick={() => setCustomerCreditLimit(String(preset.value))}
                    className={`px-2.5 py-1 rounded-md text-[0.6875rem] font-mono transition-colors cursor-pointer border ${
                      isSelected
                        ? 'bg-surface-container-highest border-outline text-on-surface font-semibold'
                        : 'bg-surface-dim border-outline-variant text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
            <p id="admin-customer-limit-hint" className="text-[0.6875rem] text-on-surface-variant">
              Tombol −/+ dan panah naik/turun mengubah kelipatan Rp 50.000 (Shift + panah: Rp 100.000).
            </p>
          </div>

          {customerFormError && (
            <div role="alert" className="flex items-center gap-2 bg-error-container text-on-error-container rounded-lg p-3 text-xs border border-error/25">
              <AlertCircle size={16} className="shrink-0" />
              <span>{customerFormError}</span>
            </div>
          )}
        </form>
      </ModalDialog>

      <ConfirmDialog
        id="customers-delete-confirm-dialog"
        open={Boolean(deleteTarget)}
        title="Nonaktifkan Pelanggan?"
        description={deleteTarget ? `Pelanggan "${deleteTarget.name}" akan dinonaktifkan dari daftar aktif toko.` : ''}
        confirmLabel="Nonaktifkan"
        tone="danger"
        busy={deleting}
        onConfirm={handleConfirmDeleteCustomer}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
