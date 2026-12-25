"use client";

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Gift,
  History,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Search,
  Settings2,
  Trash2,
} from 'lucide-react';
import ModalDialog from '@/components/ui/ModalDialog';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import { SkeletonTableRows } from '@/components/ui/Skeleton';
import { useDeferredEffect } from '@/lib/useDeferredEffect';
import { extractApiError } from '@/lib/api/client';
import {
  DEFAULT_LOYALTY_PROGRAM,
  LOYALTY_SETTINGS_EVENT,
  LOYALTY_SETTINGS_STORAGE_KEY,
  formatPhoneDisplay,
  type LoyaltyCustomerRecord,
  type LoyaltyProgramConfig,
} from '@/lib/loyalty/whatsapp-receipt';

interface StampLedgerRow {
  id: number;
  entry_type: 'earn' | 'redeem' | 'void_reversal' | 'manual_adjust';
  stamps_delta: number;
  balance_after: number;
  note: string | null;
  actor_name: string;
  transaction_code: string | null;
  created_at: string;
}

interface LoyaltyMembersTabProps {
  onToast: (msg: string, type: 'success' | 'error' | 'info') => void;
}

const SEARCH_DEBOUNCE_MS = 300;

function formatLedgerType(type: StampLedgerRow['entry_type']): string {
  switch (type) {
    case 'earn':
      return 'Transaksi';
    case 'redeem':
      return 'Tukar Hadiah';
    case 'void_reversal':
      return 'Pembatalan';
    case 'manual_adjust':
      return 'Penyesuaian';
    default:
      return type;
  }
}

/**
 * Owner back-office tab for managing non-debt Loyalty Stamp members,
 * viewing append-only stamp audit ledgers, and configuring store stamp rules.
 *
 * @param props.onToast - App-level toast handler.
 * @example
 * <LoyaltyMembersTab onToast={showToast} />
 */
export default function LoyaltyMembersTab({ onToast }: LoyaltyMembersTabProps) {
  const [program, setProgram] = useState<LoyaltyProgramConfig>(DEFAULT_LOYALTY_PROGRAM);
  const [programDraft, setProgramDraft] = useState<LoyaltyProgramConfig>(DEFAULT_LOYALTY_PROGRAM);
  const [programError, setProgramError] = useState('');
  const [savingProgram, setSavingProgram] = useState(false);
  const [showProgramModal, setShowProgramModal] = useState(false);

  const [customers, setCustomers] = useState<LoyaltyCustomerRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [search, setSearch] = useState('');

  // Add Member modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [addingMember, setAddingMember] = useState(false);
  const [addError, setAddError] = useState('');

  // Detail & manual stamp adjust modal
  const [detailMember, setDetailMember] = useState<LoyaltyCustomerRecord | null>(null);
  const [detailLedger, setDetailLedger] = useState<StampLedgerRow[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [adjustDelta, setAdjustDelta] = useState('1');
  const [adjustNote, setAdjustNote] = useState('');
  const [adjusting, setAdjusting] = useState(false);

  // Deactivate confirm
  const [deleteTarget, setDeleteTarget] = useState<LoyaltyCustomerRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const fetchProgram = useCallback(async () => {
    setProgramError('');
    try {
      const res = await fetch('/api/loyalty/settings', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setProgramError(extractApiError(data, 'Gagal memuat aturan program stempel.').message);
        return;
      }
      if (data.program) {
        setProgram(data.program);
        setProgramDraft(data.program);
      }
    } catch {
      setProgramError('Koneksi bermasalah saat memuat aturan stempel.');
    }
  }, []);

  const fetchCustomers = useCallback(async (q = '') => {
    setLoading(true);
    setLoadError('');
    try {
      const url = q.trim()
        ? `/api/customers?search=${encodeURIComponent(q.trim())}&limit=100`
        : '/api/customers?limit=100';
      const res = await fetch(url, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setCustomers(Array.isArray(data.items) ? data.items : []);
      } else {
        const msg = extractApiError(data, 'Gagal memuat data member.').message;
        setLoadError(msg);
        onToast(msg, 'error');
      }
    } catch {
      const msg = 'Koneksi bermasalah saat memuat member.';
      setLoadError(msg);
      onToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useDeferredEffect(() => {
    void fetchProgram();
    void fetchCustomers('');
  }, [fetchProgram, fetchCustomers]);

  useEffect(() => {
    if (!search.trim()) return;
    const timer = setTimeout(() => {
      void fetchCustomers(search);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search, fetchCustomers]);

  const handleSaveProgram = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProgram(true);
    try {
      const res = await fetch('/api/loyalty/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(programDraft),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.program) {
        const saved = data.program as LoyaltyProgramConfig;
        setProgram(saved);
        setProgramDraft(saved);
        setShowProgramModal(false);
        window.dispatchEvent(new CustomEvent<LoyaltyProgramConfig>(LOYALTY_SETTINGS_EVENT, { detail: saved }));
        try {
          localStorage.setItem(LOYALTY_SETTINGS_STORAGE_KEY, String(Date.now()));
        } catch {
          // Ignore storage write restrictions
        }
        onToast('Aturan program stempel berhasil disimpan.', 'success');
      } else {
        onToast(extractApiError(data, 'Gagal menyimpan aturan program stempel.').message, 'error');
      }
    } catch {
      onToast('Koneksi bermasalah saat menyimpan pengaturan.', 'error');
    } finally {
      setSavingProgram(false);
    }
  };

  const handleCreateMember = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddError('');
    setAddingMember(true);
    try {
      const res = await fetch('/api/customers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newName.trim() || undefined,
          phone: newPhone.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.customer) {
        setShowAddModal(false);
        setNewName('');
        setNewPhone('');
        onToast(`Member "${data.customer.name}" berhasil didaftarkan.`, 'success');
        void fetchCustomers(search);
      } else {
        setAddError(extractApiError(data, 'Gagal mendaftarkan member baru.').message);
      }
    } catch {
      setAddError('Koneksi bermasalah saat menyimpan member.');
    } finally {
      setAddingMember(false);
    }
  };

  const openMemberDetail = async (member: LoyaltyCustomerRecord) => {
    setDetailMember(member);
    setDetailLedger([]);
    setAdjustDelta('1');
    setAdjustNote('');
    setLoadingDetail(true);
    try {
      const res = await fetch(`/api/customers/${member.id}`, { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        if (data.customer) setDetailMember(data.customer);
        setDetailLedger(Array.isArray(data.ledger) ? data.ledger : []);
      }
    } catch {
      onToast('Gagal memuat riwayat stempel member.', 'error');
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleManualAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detailMember) return;
    const delta = parseInt(adjustDelta, 10);
    if (!Number.isInteger(delta) || delta === 0) {
      onToast('Masukkan jumlah perubahan stempel selain 0.', 'error');
      return;
    }
    setAdjusting(true);
    try {
      const res = await fetch(`/api/customers/${detailMember.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stamp_delta: delta,
          stamp_note: adjustNote.trim() || 'Penyesuaian manual pemilik',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.customer) {
        onToast('Saldo stempel member diperbarui.', 'success');
        await openMemberDetail(data.customer);
        void fetchCustomers(search);
      } else {
        onToast(extractApiError(data, 'Gagal menyesuaikan stempel.').message, 'error');
      }
    } catch {
      onToast('Koneksi bermasalah saat menyesuaikan stempel.', 'error');
    } finally {
      setAdjusting(false);
    }
  };

  const confirmDeactivate = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/customers/${deleteTarget.id}`, { method: 'DELETE' });
      if (res.ok) {
        onToast(`Member "${deleteTarget.name}" dinonaktifkan.`, 'success');
        void fetchCustomers(search);
      } else {
        onToast('Gagal menonaktifkan member.', 'error');
      }
    } catch {
      onToast('Koneksi bermasalah saat menonaktifkan member.', 'error');
    } finally {
      setDeleting(false);
      setDeleteTarget(null);
    }
  };

  const readyToRedeemCount = customers.filter(c => c.stamp_balance >= program.stamps_target).length;
  const totalActiveStamps = customers.reduce((acc, c) => acc + c.stamp_balance, 0);

  return (
    <section id="loyalty-members-tab" className="flex flex-col gap-4">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-surface-container border border-outline-variant p-4 rounded-xl">
        <div className="min-w-0">
          <h2 className="text-base sm:text-lg font-heading font-semibold tracking-tight text-on-surface">
            Member &amp; Kartu Stempel
          </h2>
          <p className="text-xs text-on-surface-variant mt-0.5">
            Program loyalitas pelanggan tanpa hutang/bon — kumpulkan stempel tiap belanja dan tukar potongan langsung di kasir.
          </p>
        </div>

        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setProgramDraft(program);
              setShowProgramModal(true);
            }}
            className="px-3 py-2 rounded-lg bg-surface-container-low hover:bg-surface-container-high border border-outline-variant text-xs font-semibold text-on-surface inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0"
          >
            <Settings2 size={14} aria-hidden="true" />
            <span>Aturan Stempel</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setAddError('');
              setNewName('');
              setNewPhone('');
              setShowAddModal(true);
            }}
            className="px-3.5 py-2 rounded-lg bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0"
          >
            <Plus size={14} aria-hidden="true" />
            <span>Tambah Member</span>
          </button>
        </div>
      </div>

      {/* KPI Strip + Active Rule Summary */}
      <div className="grid grid-cols-1 md:grid-cols-3 bg-surface-container border border-outline-variant rounded-xl divide-y md:divide-y-0 md:divide-x divide-outline-variant">
        <div className="p-4 flex flex-col gap-1">
          <span className="text-xs font-medium text-on-surface-variant">Total member aktif</span>
          <span className="font-mono text-xl font-bold text-on-surface tabular-nums">
            {customers.length.toLocaleString('id-ID')}
          </span>
          <span className="text-xs text-on-surface-variant">
            {readyToRedeemCount} member siap tukar hadiah
          </span>
        </div>

        <div className="p-4 flex flex-col gap-1">
          <span className="text-xs font-medium text-on-surface-variant">Stempel beredar</span>
          <span className="font-mono text-xl font-bold text-on-surface tabular-nums">
            {totalActiveStamps.toLocaleString('id-ID')}
          </span>
          <span className="text-xs text-on-surface-variant">
            Target tukar: {program.stamps_target} stempel
          </span>
        </div>

        <div className="p-4 flex flex-col gap-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-on-surface-variant">Aturan aktif</span>
            {programError ? (
              <span className="px-2 py-0.5 rounded text-[0.6875rem] font-semibold border bg-error-container text-on-error-container border-error/30">
                Gagal memuat
              </span>
            ) : (
              <span
                className={`px-2 py-0.5 rounded text-[0.6875rem] font-semibold border ${
                  program.enabled
                    ? 'bg-success-container text-on-success-container border-success/30'
                    : 'bg-surface-container-high text-on-surface-variant border-outline-variant'
                }`}
              >
                {program.enabled ? 'Aktif' : 'Nonaktif'}
              </span>
            )}
          </div>
          {programError ? (
            <>
              <span className="text-sm font-semibold text-error">Aturan belum dimuat</span>
              <span className="text-xs text-on-surface-variant break-words">{programError}</span>
            </>
          ) : (
            <>
              <span className="font-mono text-sm font-bold text-on-surface tabular-nums">
                {program.stamps_target} stempel = Rp {program.reward_discount_amount.toLocaleString('id-ID')}
              </span>
              <span className="text-xs text-on-surface-variant">
                Min. belanja Rp {program.min_spend_per_stamp.toLocaleString('id-ID')} / stempel
              </span>
            </>
          )}
        </div>
      </div>

      {/* Search & Directory Table */}
      <div className="bg-surface-container border border-outline-variant rounded-xl p-4 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search
              size={14}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant pointer-events-none"
              aria-hidden="true"
            />
            <input
              id="loyalty-member-search-admin"
              name="loyalty_member_search_admin"
              type="text"
              value={search}
              onChange={e => {
                const v = e.target.value;
                setSearch(v);
                if (!v.trim()) void fetchCustomers('');
              }}
              placeholder="Cari nama atau nomor HP member..."
              aria-label="Cari member"
              className="w-full bg-surface-dim border border-outline-variant rounded-lg pl-9 pr-3 py-2 text-xs text-on-surface focus:border-primary outline-none"
            />
          </div>
          <button
            type="button"
            onClick={() => void fetchCustomers(search)}
            className="p-2 rounded-lg bg-surface-container-low hover:bg-surface-container-high border border-outline-variant text-on-surface-variant hover:text-on-surface cursor-pointer"
            aria-label="Muat ulang daftar member"
            title="Muat ulang"
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
          </button>
        </div>

        <div tabIndex={0} role="region" aria-label="Tabel daftar member stempel" className="responsive-table-region max-h-[58dvh] border border-outline-variant rounded-lg bg-surface-dim">
          {loading ? (
            <SkeletonTableRows rows={5} label="Memuat daftar member..." />
          ) : loadError ? (
            <div role="alert" className="py-10 px-4 flex flex-col items-center justify-center gap-3 text-center">
              <AlertTriangle size={20} className="text-error" aria-hidden="true" />
              <div className="flex flex-col gap-0.5">
                <p className="text-sm font-semibold text-on-surface">Gagal memuat daftar member</p>
                <p className="text-xs text-on-surface-variant max-w-md">{loadError}</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  void fetchProgram();
                  void fetchCustomers(search);
                }}
                className="px-3.5 py-2 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-xs font-semibold text-on-surface inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw size={13} aria-hidden="true" />
                <span>Muat Ulang</span>
              </button>
            </div>
          ) : customers.length === 0 ? (
            <div className="py-12 text-center text-xs text-on-surface-variant">
              Belum ada member terdaftar. Daftarkan langsung saat transaksi kasir atau klik &ldquo;Tambah Member&rdquo;.
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-xs sm:text-sm min-w-[620px]">
              <thead>
                <tr className="bg-surface-container border-b border-outline-variant text-xs font-medium text-on-surface-variant">
                  <th className="p-3 pl-4">Member</th>
                  <th className="p-3">Nomor WA / HP</th>
                  <th className="p-3 text-center">Progres Stempel</th>
                  <th className="p-3 text-center">Kunjungan</th>
                  <th className="p-3 text-right pr-4">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant/40">
                {customers.map(c => {
                  const eligible = c.stamp_balance >= program.stamps_target;
                  return (
                    <tr key={c.id} className="hover:bg-surface-container-high/50 transition-colors">
                      <td className="p-3 pl-4">
                        <div className="max-w-[15rem] truncate font-semibold text-on-surface" title={c.name}>{c.name}</div>
                        <div className="text-[0.6875rem] text-on-surface-variant">
                          Total seumur hidup: {c.lifetime_stamps} stempel
                        </div>
                      </td>
                      <td className="p-3 font-mono text-xs text-on-surface-variant">
                        {formatPhoneDisplay(c.phone_normalized || c.phone)}
                      </td>
                      <td className="p-3 text-center">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-mono text-xs font-semibold border tabular-nums ${
                            eligible
                              ? 'bg-success-container text-on-success-container border-success/30'
                              : 'bg-surface-container-high text-on-surface border-outline-variant'
                          }`}
                        >
                          {eligible && <Gift size={11} aria-hidden="true" />}
                          {c.stamp_balance}/{program.stamps_target}
                        </span>
                      </td>
                      <td className="p-3 text-center font-mono text-xs text-on-surface-variant tabular-nums">
                        {c.total_visits}x
                      </td>
                      <td className="p-3 pr-4">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => void openMemberDetail(c)}
                            className="px-2.5 py-1.5 rounded-md bg-surface-container-low hover:bg-surface-container-high border border-outline-variant text-xs font-medium text-on-surface inline-flex items-center gap-1 cursor-pointer"
                          >
                            <History size={12} aria-hidden="true" />
                            <span>Riwayat</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(c)}
                            aria-label={`Nonaktifkan member ${c.name}`}
                            className="p-1.5 rounded-md text-on-surface-variant hover:bg-error-container hover:text-on-error-container cursor-pointer transition-colors"
                            title="Nonaktifkan member"
                          >
                            <Trash2 size={13} aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Modal: Tambah Member */}
      <ModalDialog
        id="loyalty-add-member-dialog"
        open={showAddModal}
        onClose={() => setShowAddModal(false)}
        title="Tambah Member Stempel"
        subtitle="Nomor HP/WA menjadi identitas unik member untuk stempel dan kirim struk digital."
        icon={<Award size={18} aria-hidden="true" />}
        maxWidth="28rem"
      >
        <form onSubmit={handleCreateMember} className="flex flex-col gap-3.5">
          <div className="flex flex-col gap-1">
            <label htmlFor="loyalty-new-phone" className="text-xs font-medium text-on-surface-variant">
              Nomor HP / WhatsApp *
            </label>
            <input
              id="loyalty-new-phone"
              name="phone"
              type="tel"
              required
              autoFocus
              value={newPhone}
              onChange={e => setNewPhone(e.target.value)}
              placeholder="Contoh: 081234567890"
              className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-sm font-mono text-on-surface focus:border-primary outline-none"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="loyalty-new-name" className="text-xs font-medium text-on-surface-variant">
              Nama member (opsional)
            </label>
            <input
              id="loyalty-new-name"
              name="name"
              type="text"
              value={newName}
              onChange={e => setNewName(e.target.value)}
              placeholder="Contoh: Ibu Rina"
              className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-sm text-on-surface focus:border-primary outline-none"
            />
          </div>

          {addError && (
            <div role="alert" className="text-xs font-medium text-error">
              {addError}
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
              disabled={addingMember || !newPhone.trim()}
              className="px-4 py-2 rounded-lg bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {addingMember && <Loader2 size={13} className="animate-spin" aria-hidden="true" />}
              <span>Simpan Member</span>
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* Modal: Aturan Program Stempel */}
      <ModalDialog
        id="loyalty-program-settings-dialog"
        open={showProgramModal}
        onClose={() => setShowProgramModal(false)}
        title="Aturan Program Stempel"
        subtitle="Berlaku untuk seluruh cabang dalam tenant ini."
        icon={<Settings2 size={18} aria-hidden="true" />}
        maxWidth="30rem"
      >
        <form onSubmit={handleSaveProgram} className="flex flex-col gap-3.5">
          <label
            htmlFor="loyalty-rule-enabled"
            className="flex items-center justify-between gap-4 p-3 rounded-lg bg-surface-dim border border-outline-variant cursor-pointer min-h-[44px]"
          >
            <div className="flex flex-col">
              <span className="text-xs font-semibold text-on-surface">Aktifkan program stempel</span>
              <span className="text-[0.6875rem] text-on-surface-variant">
                Tampilkan pilihan member stempel di layar kasir.
              </span>
            </div>
            <input
              id="loyalty-rule-enabled"
              name="loyalty_enabled"
              type="checkbox"
              role="switch"
              aria-checked={programDraft.enabled}
              checked={programDraft.enabled}
              onChange={e => setProgramDraft(prev => ({ ...prev, enabled: e.target.checked }))}
              disabled={savingProgram}
              className="fahinex-switch shrink-0"
            />
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <label htmlFor="loyalty-rule-target" className="text-xs font-medium text-on-surface-variant">
                Target stempel tukar (2–50)
              </label>
              <input
                id="loyalty-rule-target"
                name="stamps_target"
                type="number"
                min={2}
                max={50}
                required
                data-autofocus="true"
                value={programDraft.stamps_target}
                onChange={e => setProgramDraft(prev => ({ ...prev, stamps_target: Number(e.target.value) || 2 }))}
                className="bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-sm font-mono text-on-surface focus:border-primary outline-none"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="loyalty-rule-reward" className="text-xs font-medium text-on-surface-variant">
                Potongan hadiah
              </label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-medium text-on-surface-variant pointer-events-none">
                  Rp
                </span>
                <input
                  id="loyalty-rule-reward"
                  name="reward_discount_amount"
                  type="text"
                  inputMode="numeric"
                  required
                  value={
                    programDraft.reward_discount_amount > 0
                      ? programDraft.reward_discount_amount.toLocaleString('id-ID')
                      : ''
                  }
                  onChange={e => {
                    const digits = e.target.value.replace(/[^0-9]/g, '');
                    setProgramDraft(prev => ({ ...prev, reward_discount_amount: Number(digits) || 0 }));
                  }}
                  placeholder="5.000"
                  className="w-full bg-surface-dim border border-outline-variant rounded-lg pl-9 pr-3 py-2 text-sm font-mono font-semibold text-on-surface focus:border-primary outline-none"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="loyalty-rule-min-spend" className="text-xs font-medium text-on-surface-variant">
              Minimal belanja untuk +1 stempel
            </label>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-medium text-on-surface-variant pointer-events-none">
                Rp
              </span>
              <input
                id="loyalty-rule-min-spend"
                name="min_spend_per_stamp"
                type="text"
                inputMode="numeric"
                required
                value={
                  programDraft.min_spend_per_stamp >= 0
                    ? programDraft.min_spend_per_stamp.toLocaleString('id-ID')
                    : ''
                }
                onChange={e => {
                  const digits = e.target.value.replace(/[^0-9]/g, '');
                  setProgramDraft(prev => ({ ...prev, min_spend_per_stamp: Number(digits) || 0 }));
                }}
                placeholder="10.000"
                className="w-full bg-surface-dim border border-outline-variant rounded-lg pl-9 pr-3 py-2 text-sm font-mono font-semibold text-on-surface focus:border-primary outline-none"
              />
            </div>
          </div>

          <label
            htmlFor="loyalty-rule-earn-redeem"
            className="flex items-center justify-between gap-4 p-3 rounded-lg bg-surface-dim border border-outline-variant cursor-pointer min-h-[44px]"
          >
            <div className="flex flex-col">
              <span className="text-xs font-semibold text-on-surface">Tetap dapat stempel saat tukar hadiah</span>
              <span className="text-[0.6875rem] text-on-surface-variant">
                Default nonaktif agar transaksi penukaran hadiah tidak otomatis menambah stempel baru.
              </span>
            </div>
            <input
              id="loyalty-rule-earn-redeem"
              name="earn_on_redemption"
              type="checkbox"
              role="switch"
              aria-checked={programDraft.earn_on_redemption}
              checked={programDraft.earn_on_redemption}
              onChange={e => setProgramDraft(prev => ({ ...prev, earn_on_redemption: e.target.checked }))}
              disabled={savingProgram}
              className="fahinex-switch shrink-0"
            />
          </label>

          <div className="flex items-center justify-end gap-2 pt-3.5 mt-1 border-t border-outline-variant">
            <button
              type="button"
              onClick={() => setShowProgramModal(false)}
              className="px-3.5 py-2 rounded-lg border border-outline-variant text-xs font-semibold text-on-surface-variant hover:text-on-surface cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={savingProgram}
              className="px-4 py-2 rounded-lg bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {savingProgram ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <Save size={13} aria-hidden="true" />}
              <span>Simpan Aturan</span>
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* Modal: Detail & Riwayat Stempel Member */}
      <ModalDialog
        id="loyalty-member-detail-dialog"
        open={Boolean(detailMember)}
        onClose={() => setDetailMember(null)}
        title={detailMember ? `${detailMember.name}` : 'Detail Member'}
        subtitle={
          detailMember
            ? `${formatPhoneDisplay(detailMember.phone_normalized || detailMember.phone)} · Saldo ${detailMember.stamp_balance}/${program.stamps_target} stempel`
            : undefined
        }
        icon={<History size={18} aria-hidden="true" />}
        maxWidth="36rem"
      >
        {detailMember && (
          <div className="flex flex-col gap-4">
            {/* Owner manual stamp adjustment */}
            <form onSubmit={handleManualAdjust} className="p-3 rounded-xl bg-surface-container-low border border-outline-variant flex flex-col gap-2.5">
              <span className="text-xs font-semibold text-on-surface">Penyesuaian stempel manual</span>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div>
                  <label htmlFor="loyalty-adjust-delta" className="sr-only">Perubahan stempel</label>
                  <input
                    id="loyalty-adjust-delta"
                    name="stamp_delta"
                    type="number"
                    min={-50}
                    max={50}
                    value={adjustDelta}
                    onChange={e => setAdjustDelta(e.target.value)}
                    placeholder="+1 / -1"
                    className="w-full bg-surface-dim border border-outline-variant rounded-lg px-2.5 py-1.5 text-xs font-mono text-on-surface focus:border-primary outline-none"
                  />
                </div>
                <div className="sm:col-span-2 flex gap-2">
                  <label htmlFor="loyalty-adjust-note" className="sr-only">Alasan penyesuaian</label>
                  <input
                    id="loyalty-adjust-note"
                    name="stamp_note"
                    type="text"
                    value={adjustNote}
                    onChange={e => setAdjustNote(e.target.value)}
                    placeholder="Alasan (contoh: Bonus ulang tahun)"
                    className="flex-1 bg-surface-dim border border-outline-variant rounded-lg px-2.5 py-1.5 text-xs text-on-surface focus:border-primary outline-none"
                  />
                  <button
                    type="submit"
                    disabled={adjusting}
                    className="px-3 py-1.5 rounded-lg bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold cursor-pointer disabled:opacity-50 shrink-0"
                  >
                    {adjusting ? '...' : 'Terapkan'}
                  </button>
                </div>
              </div>
            </form>

            {/* Audit ledger */}
            <div className="border border-outline-variant rounded-xl overflow-hidden bg-surface-dim">
              {loadingDetail ? (
                <div className="py-8 flex items-center justify-center gap-2 text-xs text-on-surface-variant">
                  <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                  <span>Memuat riwayat stempel...</span>
                </div>
              ) : detailLedger.length === 0 ? (
                <div className="py-8 text-center text-xs text-on-surface-variant">
                  Belum ada riwayat pergerakan stempel untuk member ini.
                </div>
              ) : (
                <div className="divide-y divide-outline-variant/40 max-h-64 overflow-y-auto">
                  {detailLedger.map(row => (
                    <div key={row.id} className="px-3 py-2 flex items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <div
                          className="font-medium text-on-surface truncate"
                          title={`${formatLedgerType(row.entry_type)}${row.note ? ` · ${row.note}` : ''}`}
                        >
                          {formatLedgerType(row.entry_type)}
                          {row.note ? ` · ${row.note}` : ''}
                        </div>
                        <div className="flex items-center gap-1 min-w-0 text-[0.6875rem] text-on-surface-variant font-mono">
                          <span className="shrink-0 whitespace-nowrap">
                            {new Date(row.created_at).toLocaleString('id-ID', {
                              day: '2-digit',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                          <span className="shrink-0" aria-hidden="true">·</span>
                          <span className="min-w-0 truncate" title={row.actor_name}>{row.actor_name}</span>
                        </div>
                      </div>
                      <div className="text-right shrink-0 font-mono">
                        <div className={`font-bold ${row.stamps_delta >= 0 ? 'text-success' : 'text-error'}`}>
                          {row.stamps_delta >= 0 ? `+${row.stamps_delta}` : row.stamps_delta}
                        </div>
                        <div className="text-[0.6875rem] text-on-surface-variant">
                          Saldo: {row.balance_after}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </ModalDialog>

      <ConfirmDialog
        id="loyalty-deactivate-member-dialog"
        open={Boolean(deleteTarget)}
        title="Nonaktifkan Member?"
        description={
          deleteTarget
            ? `Member "${deleteTarget.name}" akan dinonaktifkan dari pencarian kasir. Riwayat transaksi dan stempel tetap tersimpan aman.`
            : ''
        }
        confirmLabel="Nonaktifkan"
        tone="danger"
        busy={deleting}
        onConfirm={confirmDeactivate}
        onCancel={() => setDeleteTarget(null)}
      />
    </section>
  );
}
