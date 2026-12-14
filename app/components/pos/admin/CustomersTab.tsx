"use client";

import React, { useState, useEffect, useCallback } from 'react';
import {
  Users,
  User,
  Plus,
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
import ModalDialog from '@/components/ui/ModalDialog';
import ConfirmDialog from '@/components/ui/ConfirmDialog';

const SEARCH_DEBOUNCE_MS = 300;
const DEFAULT_CREDIT_LIMIT = '500000';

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
  const [customerCreditLimit, setCustomerCreditLimit] = useState(DEFAULT_CREDIT_LIMIT);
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
    setCustomerCreditLimit(DEFAULT_CREDIT_LIMIT);
    setCustomerFormError('');
    setShowCustomerForm(true);
  };

  const handleOpenEditCustomerForm = (cust: Customer) => {
    setEditingCustomer(cust);
    setCustomerName(cust.name);
    setCustomerPhone(cust.phone || '');
    setCustomerAddress(cust.address || '');
    setCustomerCreditLimit(Number(cust.credit_limit).toString());
    setCustomerFormError('');
    setShowCustomerForm(true);
  };

  const handleSubmitCustomerForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerName.trim()) {
      setCustomerFormError('Nama pelanggan wajib diisi.');
      return;
    }
    const limitNum = Number(customerCreditLimit);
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
            ? `✓ Pelanggan "${customerName}" berhasil diperbarui.`
            : `✓ Pelanggan "${customerName}" berhasil ditambahkan.`,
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
        onToast(`✓ Pelanggan "${deleteTarget.name}" berhasil dinonaktifkan.`, 'success');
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
    const amountNum = parseFloat(payDebtAmount);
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
        onToast(`✓ Pembayaran hutang sebesar Rp ${amountNum.toLocaleString('id-ID')} berhasil dicatat.`, 'success');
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
        onToast(`✓ Pengingat WA berhasil dikirim ke ${cust.name}.`, 'success');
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
            <Users size={20} className="text-secondary" />
            <h2 className="font-headline-sm text-headline-sm text-on-surface font-bold">
              Kelola Pelanggan &amp; Bon
            </h2>
          </div>
          <button
            type="button"
            onClick={handleOpenAddCustomerForm}
            className="bg-secondary-container hover:bg-secondary-container/80 text-on-secondary-container font-label-md text-label-md rounded-lg px-4 py-2 flex items-center gap-1.5 transition-all shadow-md shadow-secondary/10 border border-secondary/20 cursor-pointer"
          >
            <Plus size={16} />
            TAMBAH PELANGGAN
          </button>
        </div>

        {/* Search Customer */}
        <div className="relative mb-4 shrink-0">
          <input
            type="text"
            placeholder="Cari pelanggan berdasarkan nama..."
            value={searchCustomerQuery}
            onChange={e => setSearchCustomerQuery(e.target.value)}
            className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 pl-10 text-on-surface font-label-md text-label-md focus:border-secondary focus:ring-1 focus:ring-secondary outline-none transition-colors placeholder:text-on-surface-variant/40"
          />
          <Search size={18} className="absolute left-3 top-2.5 text-on-surface-variant/60" />
        </div>

        {/* Customer Table */}
        <div tabIndex={0} role="region" aria-label="Tabel daftar pelanggan dan bon" className="flex-1 responsive-table-region border border-outline-variant rounded-lg bg-surface-dim">
          {loadingCustomers ? (
            <div className="flex items-center justify-center h-48 text-on-surface-variant">
              <Loader2 size={24} className="animate-spin mr-2" /> Memuat data pelanggan...
            </div>
          ) : customers.length === 0 ? (
            <div className="flex items-center justify-center h-48 text-on-surface-variant">
              Belum ada data pelanggan.
            </div>
          ) : (
            <table className="w-full text-left border-collapse font-label-md text-label-md">
              <thead>
                <tr className="bg-surface-container border-b border-outline-variant font-label-sm text-label-sm text-on-surface-variant uppercase tracking-wider sticky top-0 z-10">
                  <th className="p-3 pl-4">Nama</th>
                  <th className="p-3">Telepon</th>
                  <th className="p-3">Limit Kredit</th>
                  <th className="p-3">Sisa Hutang</th>
                  <th className="p-3 text-center">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant/20">
                {customers.map(c => (
                  <tr
                    key={c.id}
                    onClick={() => setSelectedCustomerDetail(c)}
                    className={`cursor-pointer transition-colors ${
                      selectedCustomerDetail?.id === c.id
                        ? 'bg-secondary-container/20 hover:bg-secondary-container/30'
                        : 'hover:bg-surface-container-high/40'
                    }`}
                  >
                    <td className="p-3 pl-4 font-semibold text-on-surface">{c.name}</td>
                    <td className="p-3 font-mono text-[11px] opacity-75">{c.phone || '—'}</td>
                    <td className="p-3 text-on-surface-variant">Rp {Number(c.credit_limit).toLocaleString('id-ID')}</td>
                    <td className="p-3 font-bold text-error">Rp {Number(c.current_debt).toLocaleString('id-ID')}</td>
                    <td className="p-3 text-center" onClick={e => e.stopPropagation()}>
                      <div className="flex items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleOpenEditCustomerForm(c)}
                          className="p-1.5 hover:bg-surface-container-high rounded text-on-surface-variant transition-colors cursor-pointer"
                          title="Edit Pelanggan"
                        >
                          <Edit2 size={14} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget({ id: c.id, name: c.name })}
                          className="p-1.5 hover:bg-error-container/20 rounded text-error transition-colors cursor-pointer"
                          title="Hapus Pelanggan"
                        >
                          <Trash2 size={14} />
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
            <div className="border-b border-outline-variant/30 pb-3 mb-4 shrink-0 flex justify-between items-start">
              <div>
                <h3 className="font-headline-sm text-lg font-bold text-on-surface">{selectedCustomerDetail.name}</h3>
                <p className="text-xs text-on-surface-variant font-mono mt-0.5">{selectedCustomerDetail.phone || 'Tidak ada nomor telepon'}</p>
                <p className="text-xs text-on-surface-variant mt-1 italic">{selectedCustomerDetail.address || 'Alamat tidak diisi'}</p>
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
            <div className="bg-surface-dim border border-outline-variant/60 rounded-xl p-4 mb-4 flex flex-col gap-2 shadow-inner shrink-0">
              <div className="flex justify-between items-center text-xs text-on-surface-variant uppercase tracking-wider">
                <span>Total Saldo Hutang</span>
                <span className="font-semibold text-error">Limit: Rp {Number(selectedCustomerDetail.credit_limit).toLocaleString('id-ID')}</span>
              </div>
              <div className="font-display-price text-2xl font-bold text-error tracking-tight">
                Rp {Number(selectedCustomerDetail.current_debt).toLocaleString('id-ID')}
              </div>
              <div className="text-xs text-on-surface-variant/75 flex justify-between mt-1">
                <span>Sisa Limit Kredit:</span>
                <span className="font-semibold text-emerald-400">
                  Rp {(Number(selectedCustomerDetail.credit_limit) - Number(selectedCustomerDetail.current_debt)).toLocaleString('id-ID')}
                </span>
              </div>

              {Number(selectedCustomerDetail.current_debt) > 0 && (
                <div className="flex flex-col gap-2 mt-2">
                  {!showPayDebtForm && (
                    <button
                      type="button"
                      onClick={() => {
                        setPayDebtAmount(Number(selectedCustomerDetail.current_debt).toString());
                        setPayDebtNote('');
                        setPayDebtError('');
                        setShowPayDebtForm(true);
                      }}
                      className="bg-primary hover:bg-primary-hover text-on-primary text-xs font-bold rounded-lg py-2 transition-colors cursor-pointer text-center w-full"
                    >
                      BAYAR HUTANG (BON)
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleSendWaReminder(selectedCustomerDetail)}
                    disabled={sendingWa}
                    className="bg-primary-container/20 hover:bg-primary-container/30 text-primary font-label-md text-label-md font-bold rounded-lg py-2 transition-all border border-primary/20 cursor-pointer text-center w-full flex items-center justify-center gap-1.5 disabled:opacity-40"
                  >
                    {sendingWa ? (
                      <>
                        <Loader2 size={14} className="animate-spin" /> Mengirim...
                      </>
                    ) : (
                      'KIRIM PENGINGAT WA'
                    )}
                  </button>
                </div>
              )}
            </div>

            {/* Pay Debt Form */}
            {showPayDebtForm && (
              <form onSubmit={handleSubmitPayDebt} className="bg-surface-container-highest border border-outline-variant rounded-xl p-4 mb-4 flex flex-col gap-3 shrink-0 animate-in fade-in slide-in-from-top-2 duration-150">
                <div className="flex justify-between items-center border-b border-outline-variant/20 pb-1.5">
                  <span className="font-bold text-sm text-secondary uppercase tracking-wider">Form Pembayaran Hutang</span>
                  <button
                    type="button"
                    onClick={() => setShowPayDebtForm(false)}
                    className="text-xs text-on-surface-variant hover:underline cursor-pointer"
                  >
                    Batal
                  </button>
                </div>

                <div className="flex flex-col gap-1">
                  <label className="text-[11px] text-on-surface-variant uppercase tracking-wider font-semibold">Nominal Pembayaran *</label>
                  <div className="relative">
                    <span className="absolute left-2.5 top-2.5 text-xs text-on-surface-variant">Rp</span>
                    <input
                      type="number"
                      value={payDebtAmount}
                      onChange={e => setPayDebtAmount(e.target.value)}
                      max={Number(selectedCustomerDetail.current_debt)}
                      className="w-full bg-surface-dim border border-outline-variant rounded-lg px-2.5 py-2 pl-8 text-sm focus:border-secondary focus:ring-1 focus:ring-secondary outline-none transition-colors"
                      required
                      disabled={saving}
                    />
                  </div>
                </div>

                <div className="flex flex-col gap-1">
                  <label className="text-[11px] text-on-surface-variant uppercase tracking-wider font-semibold">Catatan</label>
                  <input
                    type="text"
                    placeholder="Misal: Bayar tunai di kasir"
                    value={payDebtNote}
                    onChange={e => setPayDebtNote(e.target.value)}
                    className="w-full bg-surface-dim border border-outline-variant rounded-lg px-2.5 py-2 text-sm focus:border-secondary focus:ring-1 focus:ring-secondary outline-none transition-colors"
                    disabled={saving}
                  />
                </div>

                {payDebtError && (
                  <div className="text-xs text-error font-medium flex items-center gap-1">
                    <AlertCircle size={12} /> {payDebtError}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={saving}
                  className="bg-emerald-600 hover:bg-emerald-500 text-white font-label-md text-label-md font-bold rounded-lg py-2 flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  {saving ? <Loader2 size={14} className="animate-spin" /> : 'SIMPAN PEMBAYARAN'}
                </button>
              </form>
            )}

            {/* Ledger History */}
            <div className="flex-1 flex flex-col overflow-hidden min-h-[200px]">
              <span className="text-[11px] text-on-surface-variant uppercase tracking-wider font-bold mb-2 block shrink-0">Riwayat Mutasi Bon</span>
              <div className="flex-1 overflow-y-auto border border-outline-variant/30 rounded-lg bg-surface-dim p-2 flex flex-col gap-2">
                {loadingCustomerHistory ? (
                  <div className="flex items-center justify-center h-24 text-on-surface-variant text-xs">
                    <Loader2 size={16} className="animate-spin mr-1.5" /> Loading riwayat...
                  </div>
                ) : customerLedger.length === 0 ? (
                  <div className="flex items-center justify-center h-24 text-on-surface-variant text-xs">
                    Belum ada transaksi bon tercatat.
                  </div>
                ) : (
                  customerLedger.map(l => (
                    <div key={l.id} className="bg-surface-container/60 border border-outline-variant/20 rounded p-2 flex flex-col gap-1 text-[11px] hover:bg-surface-container-high/40 transition-colors">
                      <div className="flex justify-between items-center">
                        <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase ${
                          l.entry_type === 'debt_added'
                            ? 'bg-error-container/20 text-error'
                            : 'bg-success-container text-on-success-container'
                        }`}>
                          {l.entry_type === 'debt_added' ? 'Hutang Baru' : 'Bayar Hutang'}
                        </span>
                        <span className="text-[9px] text-on-surface-variant/60 font-mono">
                          {new Date(l.created_at).toLocaleDateString('id-ID')} {new Date(l.created_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>
                      <div className="flex justify-between items-baseline font-semibold mt-1">
                        <span className="text-on-surface-variant">Nominal:</span>
                        <span className={l.entry_type === 'debt_added' ? 'text-error' : 'text-emerald-400'}>
                          {l.entry_type === 'debt_added' ? `+ Rp ${Number(l.amount).toLocaleString('id-ID')}` : `- Rp ${Number(l.amount).toLocaleString('id-ID')}`}
                        </span>
                      </div>
                      <div className="flex justify-between items-baseline text-[10px] opacity-75">
                        <span>Saldo Akhir:</span>
                        <span>Rp {Number(l.balance_after).toLocaleString('id-ID')}</span>
                      </div>
                      <div className="text-[10px] text-on-surface-variant mt-0.5 border-t border-outline-variant/10 pt-0.5 max-w-full truncate" title={l.note || ''}>
                        {l.note || '—'} (Oleh: {l.created_by_name || 'Kasir'})
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center text-center text-on-surface-variant/60 border-2 border-dashed border-outline-variant/30 rounded-xl p-6 my-auto">
            <Users size={32} className="opacity-40 mb-2" />
            <p className="font-label-md text-label-md">Pilih pelanggan untuk melihat rincian bon, riwayat belanja, dan pembayaran.</p>
          </div>
        )}
      </div>

      {/* Customer Form Dialog */}
      <ModalDialog
        id="admin-customer-form-dialog"
        open={showCustomerForm}
        onClose={() => { if (!saving) setShowCustomerForm(false); }}
        title={editingCustomer ? 'Edit Pelanggan' : 'Tambah Pelanggan Baru'}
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
              className="bg-primary hover:bg-primary-hover text-on-primary text-xs font-bold rounded-lg px-5 py-2.5 flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            >
              {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
              Simpan
            </button>
          </>
        }
      >
        <form id="admin-customer-form" onSubmit={handleSubmitCustomerForm} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="admin-customer-name" className="text-xs font-semibold text-on-surface-variant">Nama Pelanggan *</label>
            <input
              id="admin-customer-name"
              type="text"
              value={customerName}
              onChange={e => setCustomerName(e.target.value)}
              className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2.5 text-on-surface text-sm focus:border-primary focus:ring-1 focus:ring-primary outline-none transition-colors"
              required
              disabled={saving}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="admin-customer-phone" className="text-xs font-semibold text-on-surface-variant">No. Telp / WA</label>
            <input
              id="admin-customer-phone"
              type="tel"
              inputMode="tel"
              placeholder="Misal: 08123456789"
              value={customerPhone}
              onChange={e => setCustomerPhone(e.target.value)}
              className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2.5 text-on-surface text-sm font-mono focus:border-primary focus:ring-1 focus:ring-primary outline-none transition-colors"
              disabled={saving}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="admin-customer-address" className="text-xs font-semibold text-on-surface-variant">Alamat</label>
            <textarea
              id="admin-customer-address"
              value={customerAddress}
              onChange={e => setCustomerAddress(e.target.value)}
              className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2.5 text-on-surface text-sm focus:border-primary focus:ring-1 focus:ring-primary outline-none transition-colors h-20 resize-y"
              disabled={saving}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="admin-customer-limit" className="text-xs font-semibold text-on-surface-variant">Batas Limit Kredit (Rp) *</label>
            <input
              id="admin-customer-limit"
              type="number"
              inputMode="numeric"
              value={customerCreditLimit}
              onChange={e => setCustomerCreditLimit(e.target.value)}
              className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2.5 text-on-surface text-sm font-mono focus:border-primary focus:ring-1 focus:ring-primary outline-none transition-colors"
              required
              disabled={saving}
            />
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
