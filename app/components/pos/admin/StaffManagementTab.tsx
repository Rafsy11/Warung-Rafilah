"use client";

import React, { useState, useCallback, useMemo } from 'react';
import {
  UserCog,
  Plus,
  Edit2,
  KeyRound,
  ShieldCheck,
  Boxes,
  Building2,
  UserCheck,
  UserX,
  Loader2,
  AlertCircle,
  Save,
  RefreshCw,
} from 'lucide-react';
import { useDeferredEffect } from '@/lib/useDeferredEffect';
import type { ManageableStaffRole, StaffMember } from '@/lib/staff-validation';
import {
  getMinPasswordLengthForRole,
  validateStaffPassword,
  validateStaffUsername,
} from '@/lib/staff-validation';
import type { OutletSummary } from '@/types/api';
import ModalDialog from '@/components/ui/ModalDialog';
import ConfirmDialog from '@/components/ui/ConfirmDialog';

interface StaffManagementTabProps {
  onToast: (msg: string, type: 'success' | 'error' | 'info') => void;
}

const ROLE_LABELS: Record<string, string> = {
  owner: 'Pemilik',
  cashier: 'Kasir',
  warehouse: 'Staf Gudang',
};

/**
 * Owner-only Staff & Access Management tab: create owner/cashier/warehouse accounts,
 * assign staff explicitly to specific branches, edit roles, reset PINs, and toggle access safely.
 */
export default function StaffManagementTab({ onToast }: StaffManagementTabProps) {
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [outlets, setOutlets] = useState<OutletSummary[]>([]);
  const [activeOutletId, setActiveOutletId] = useState<string>('');
  const [branchFilter, setBranchFilter] = useState<string>('all');
  const [currentUserId, setCurrentUserId] = useState<string>('');
  const [loading, setLoading] = useState(true);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<StaffMember | null>(null);
  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [role, setRole] = useState<ManageableStaffRole>('cashier');
  const [selectedOutletId, setSelectedOutletId] = useState<string>('');
  const [pin, setPin] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [touched, setTouched] = useState({ username: false, fullName: false, pin: false });

  const [toggleTarget, setToggleTarget] = useState<StaffMember | null>(null);
  const [toggling, setToggling] = useState(false);

  const fetchStaff = useCallback(async () => {
    setLoading(true);
    try {
      const [staffRes, meRes, outletsRes] = await Promise.all([
        fetch('/api/staff', { cache: 'no-store' }),
        fetch('/api/auth/me', { cache: 'no-store' }),
        fetch('/api/outlets', { cache: 'no-store' }),
      ]);
      if (staffRes.ok) {
        const data = await staffRes.json();
        setStaff(data.items || []);
      }
      if (meRes.ok) {
        const me = await meRes.json();
        if (me.id) setCurrentUserId(me.id);
        if (me.outlet_id) setActiveOutletId(me.outlet_id);
      }
      if (outletsRes.ok) {
        const outData = await outletsRes.json();
        setOutlets(Array.isArray(outData.items) ? outData.items : []);
        if (outData.active_outlet_id) {
          setActiveOutletId(outData.active_outlet_id);
        }
      }
    } catch {
      onToast('Gagal memuat daftar karyawan.', 'error');
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useDeferredEffect(() => {
    void fetchStaff();
  }, [fetchStaff]);

  const defaultBranchId = activeOutletId || outlets[0]?.id || '';

  const filteredStaff = useMemo(() => {
    if (branchFilter === 'all') return staff;
    if (branchFilter === 'unassigned') {
      return staff.filter(m => !m.outlet_id);
    }
    return staff.filter(m => m.outlet_id === branchFilter);
  }, [staff, branchFilter]);

  const openCreateModal = () => {
    setEditing(null);
    setUsername('');
    setFullName('');
    setRole('cashier');
    setSelectedOutletId(defaultBranchId);
    setPin('');
    setFormError('');
    setSubmitted(false);
    setTouched({ username: false, fullName: false, pin: false });
    setFormOpen(true);
  };

  const openEditModal = (member: StaffMember) => {
    setEditing(member);
    setUsername(member.username);
    setFullName(member.full_name);
    const normalizedRole: ManageableStaffRole =
      member.role === 'owner'
        ? 'owner'
        : member.role === 'warehouse'
        ? 'warehouse'
        : 'cashier';
    setRole(normalizedRole);
    setSelectedOutletId(member.outlet_id || (normalizedRole === 'owner' ? '' : defaultBranchId));
    setPin('');
    setFormError('');
    setSubmitted(false);
    setTouched({ username: false, fullName: false, pin: false });
    setFormOpen(true);
  };

  const handleRoleChange = (nextRole: ManageableStaffRole) => {
    setRole(nextRole);
    if (nextRole !== 'owner' && !selectedOutletId) {
      setSelectedOutletId(defaultBranchId);
    }
  };

  const minPinLen = getMinPasswordLengthForRole(role);
  const usernameFieldError =
    !editing && (touched.username || submitted)
      ? validateStaffUsername(username.trim().toLowerCase(), role)
      : null;
  const pinFieldError =
    (touched.pin || submitted) && (!editing || pin.length > 0)
      ? validateStaffPassword(pin, role)
      : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setSubmitted(true);
    setTouched({ username: true, fullName: true, pin: true });

    if (!editing) {
      const uErr = validateStaffUsername(username.trim().toLowerCase(), role);
      if (uErr) {
        setFormError(uErr);
        return;
      }
    }
    if (!editing || pin.length > 0) {
      const pErr = validateStaffPassword(pin, role);
      if (pErr) {
        setFormError(pErr);
        return;
      }
    }

    if (role !== 'owner' && !selectedOutletId) {
      setFormError('Pilih cabang penempatan untuk akun Kasir atau Staf Gudang.');
      return;
    }

    setSaving(true);

    try {
      const url = editing ? `/api/staff/${editing.id}` : '/api/staff';
      const method = editing ? 'PATCH' : 'POST';
      const resolvedOutletPayload = role === 'owner' ? (selectedOutletId || null) : selectedOutletId;
      const payload = editing
        ? {
            full_name: fullName.trim(),
            role,
            outlet_id: resolvedOutletPayload,
            ...(pin.trim() ? { pin } : {}),
          }
        : {
            username: username.trim().toLowerCase(),
            full_name: fullName.trim(),
            role,
            outlet_id: resolvedOutletPayload,
            pin,
          };

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFormError(data.error || 'Gagal menyimpan data karyawan.');
        return;
      }

      onToast(
        editing
          ? `Akun "${editing.username}" berhasil diperbarui.`
          : `Akun ${ROLE_LABELS[role] || role} "${username.trim().toLowerCase()}" berhasil dibuat.`,
        'success'
      );
      setFormOpen(false);
      await fetchStaff();
    } catch {
      setFormError('Koneksi bermasalah. Coba lagi.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmToggle = async () => {
    if (!toggleTarget) return;
    setToggling(true);
    try {
      const nextActive = !toggleTarget.is_active;
      const res = await fetch(`/api/staff/${toggleTarget.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_active: nextActive }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onToast(data.error || 'Gagal mengubah status akun.', 'error');
        return;
      }
      onToast(
        nextActive
          ? `Akun "${toggleTarget.username}" diaktifkan kembali.`
          : `Akun "${toggleTarget.username}" dinonaktifkan & sesi aktif dicabut.`,
        'success'
      );
      await fetchStaff();
    } catch {
      onToast('Koneksi bermasalah saat memperbarui status akun.', 'error');
    } finally {
      setToggling(false);
      setToggleTarget(null);
    }
  };

  return (
    <section
      id="staff-management-tab"
      aria-labelledby="staff-management-heading"
      className="flex-1 flex flex-col bg-surface-container rounded-xl border border-outline-variant p-4 sm:p-5 overflow-hidden h-full w-full"
    >
      <header className="flex flex-wrap items-center justify-between gap-3 mb-4 shrink-0 border-b border-outline-variant pb-3.5">
        <div>
          <h2 id="staff-management-heading" className="font-heading text-base sm:text-lg font-semibold text-on-surface">
            Karyawan &amp; Akses
          </h2>
          <p className="text-xs text-on-surface-variant mt-0.5">
            Tambah akun kasir, staf gudang, atau pemilik, atur penempatan cabang, dan kelola akses secara instan.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {outlets.length > 1 && (
            <select
              aria-label="Filter cabang karyawan"
              value={branchFilter}
              onChange={e => setBranchFilter(e.target.value)}
              className="min-h-[36px] bg-surface-dim border border-outline-variant rounded-lg px-2.5 py-1.5 text-xs font-medium text-on-surface focus:border-primary outline-none"
            >
              <option value="all">Semua Cabang</option>
              {outlets.map(outlet => (
                <option key={outlet.id} value={outlet.id}>
                  {outlet.name}
                </option>
              ))}
              <option value="unassigned">Akses Semua (Pemilik)</option>
            </select>
          )}
          <button
            type="button"
            disabled={loading}
            onClick={() => void fetchStaff()}
            className="p-2 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-on-surface-variant hover:text-on-surface transition-colors cursor-pointer disabled:opacity-40"
            aria-label="Muat ulang daftar karyawan"
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
          </button>
          <button
            id="btn-add-staff"
            type="button"
            onClick={openCreateModal}
            className="px-3.5 py-2 rounded-lg bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Plus size={15} aria-hidden="true" />
            <span>Tambah Karyawan</span>
          </button>
        </div>
      </header>

      <div tabIndex={0} role="region" aria-label="Tabel daftar akun karyawan" className="flex-1 responsive-table-region border border-outline-variant rounded-xl bg-surface-dim">
        {loading && staff.length === 0 ? (
          <div className="flex items-center justify-center h-48 text-on-surface-variant gap-2 text-xs">
            <Loader2 size={18} className="animate-spin text-on-surface-variant" aria-hidden="true" />
            <span>Memuat data karyawan...</span>
          </div>
        ) : staff.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-48 text-on-surface-variant gap-2 p-6 text-center">
            <UserCog size={22} className="text-on-surface-variant" aria-hidden="true" />
            <p className="text-sm font-medium text-on-surface">Belum ada akun karyawan.</p>
            <button
              type="button"
              onClick={openCreateModal}
              className="mt-1 px-4 py-2 rounded-lg bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold cursor-pointer"
            >
              Tambah Kasir Pertama
            </button>
          </div>
        ) : (
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="bg-surface-container border-b border-outline-variant text-xs font-medium text-on-surface-variant sticky top-0 z-10">
                <th className="p-3 pl-4">Nama lengkap</th>
                <th className="p-3">Username</th>
                <th className="p-3">Peran</th>
                <th className="p-3">Penempatan Cabang</th>
                <th className="p-3 text-center">Status</th>
                <th className="p-3 text-right pr-4">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-outline-variant/40">
              {filteredStaff.map(member => {
                const isSelf = member.id === currentUserId;
                return (
                  <tr key={member.id} className="hover:bg-surface-container-high/50 transition-colors">
                    <td className="p-3 pl-4 font-semibold text-on-surface">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="max-w-[15rem] line-clamp-2 break-words" title={member.full_name}>{member.full_name}</span>
                        {isSelf && (
                          <span className="px-1.5 py-0.5 rounded bg-surface-container-high border border-outline-variant text-on-surface-variant text-[0.6875rem] font-medium shrink-0">
                            Anda
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="p-3 font-mono text-xs text-on-surface-variant">
                      <div className="max-w-[10rem] truncate" title={member.username}>{member.username}</div>
                    </td>
                    <td className="p-3">
                      <span
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[0.6875rem] font-medium border bg-surface-container-high text-on-surface border-outline-variant"
                      >
                        {member.role === 'owner' && <ShieldCheck size={12} className="text-on-surface-variant" aria-hidden="true" />}
                        {member.role === 'warehouse' && <Boxes size={12} className="text-on-surface-variant" aria-hidden="true" />}
                        <span>{ROLE_LABELS[member.role] || member.role}</span>
                      </span>
                    </td>
                    <td className="p-3">
                      <span className="inline-flex items-center gap-1.5 text-xs text-on-surface">
                        <Building2 size={12} className="text-on-surface-variant shrink-0" aria-hidden="true" />
                        <span
                          className="truncate max-w-[12rem]"
                          title={member.outlet_name || (member.role === 'owner' ? 'Semua Cabang' : 'Cabang Utama')}
                        >
                          {member.outlet_name || (member.role === 'owner' ? 'Semua Cabang' : 'Cabang Utama')}
                        </span>
                      </span>
                    </td>
                    <td className="p-3 text-center">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[0.6875rem] font-medium border ${
                          member.is_active
                            ? 'bg-success-container text-on-success-container border-success/25'
                            : 'bg-error-container text-on-error-container border-error/25'
                        }`}
                      >
                        {member.is_active ? 'Aktif' : 'Nonaktif'}
                      </span>
                    </td>
                    <td className="p-3 pr-4">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditModal(member)}
                          className="px-2.5 py-1.5 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-xs font-semibold text-on-surface inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap shrink-0"
                          title="Edit profil atau reset PIN"
                        >
                          <Edit2 size={12} aria-hidden="true" />
                          <span>Edit / PIN</span>
                        </button>
                        {!isSelf && (
                          <button
                            type="button"
                            onClick={() => setToggleTarget(member)}
                            className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                              member.is_active
                                ? 'bg-error-container/50 hover:bg-error-container text-on-error-container border-error/25'
                                : 'bg-success-container/60 hover:bg-success-container text-on-success-container border-success/25'
                            }`}
                          >
                            {member.is_active ? (
                              <>
                                <UserX size={12} aria-hidden="true" />
                                <span>Nonaktifkan</span>
                              </>
                            ) : (
                              <>
                                <UserCheck size={12} aria-hidden="true" />
                                <span>Aktifkan</span>
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Add / Edit Staff Modal */}
      <ModalDialog
        id="staff-form-dialog"
        open={formOpen}
        onClose={() => { if (!saving) setFormOpen(false); }}
        dismissible={!saving}
        title={editing ? `Edit Karyawan: ${editing.username}` : 'Tambah Akun Karyawan'}
        subtitle={editing ? 'Kosongkan PIN jika tidak ingin mengubah password.' : 'Buat kredensial masuk untuk kasir, staf gudang, atau pemilik baru.'}
        icon={editing ? <KeyRound size={18} aria-hidden="true" /> : <UserCog size={18} aria-hidden="true" />}
        maxWidth="28rem"
        footer={
          <>
            <button
              type="button"
              disabled={saving}
              onClick={() => setFormOpen(false)}
              className="px-4 py-2.5 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-on-surface text-xs font-semibold cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              form="staff-account-form"
              disabled={saving}
              className="px-5 py-2.5 rounded-lg bg-primary hover:bg-primary-hover text-on-primary text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
              <span>{editing ? 'Simpan Perubahan' : 'Buat Akun'}</span>
            </button>
          </>
        }
      >
        <form id="staff-account-form" noValidate onSubmit={handleSubmit} className="flex flex-col gap-4">
          {!editing && (
            <div className="flex flex-col gap-1.5">
              <label htmlFor="staff-username" className="text-xs font-semibold text-on-surface">
                Username Login <span className="text-error">*</span>
              </label>
              <span id="staff-username-hint" className="text-[0.6875rem] text-on-surface-variant">
                Min. 3 karakter huruf kecil, wajib kombinasi huruf &amp; angka (contoh: kasir01).
              </span>
              <input
                id="staff-username"
                name="username"
                type="text"
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                required
                minLength={3}
                maxLength={32}
                aria-invalid={usernameFieldError ? 'true' : 'false'}
                aria-describedby={usernameFieldError ? 'staff-username-hint staff-username-error' : 'staff-username-hint'}
                value={username}
                onChange={e => setUsername(e.target.value)}
                onBlur={() => setTouched(prev => ({ ...prev, username: true }))}
                placeholder="Contoh: kasir01"
                className="min-h-[44px] bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-sm font-mono text-on-surface focus:border-primary outline-none"
                disabled={saving}
              />
              {usernameFieldError && (
                <p id="staff-username-error" className="flex items-start gap-1.5 text-xs text-error">
                  <AlertCircle size={13} className="shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{usernameFieldError}</span>
                </p>
              )}
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <label htmlFor="staff-fullname" className="text-xs font-semibold text-on-surface">
              Nama Lengkap <span className="text-error">*</span>
            </label>
            <input
              id="staff-fullname"
              name="full_name"
              type="text"
              autoComplete="name"
              required
              minLength={2}
              maxLength={100}
              value={fullName}
              onChange={e => setFullName(e.target.value)}
              placeholder="Contoh: Siti Rahmawati"
              className="min-h-[44px] bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-sm text-on-surface focus:border-primary outline-none"
              disabled={saving}
            />
          </div>

          <fieldset className="flex flex-col gap-2">
            <legend className="text-xs font-semibold text-on-surface mb-1">Peran / Hak Akses</legend>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {(
                [
                  { value: 'cashier', label: 'Kasir', desc: 'Transaksi counter' },
                  { value: 'warehouse', label: 'Staf Gudang', desc: 'Stok, masuk & usul promo' },
                  { value: 'owner', label: 'Pemilik', desc: 'Akses penuh' },
                ] as const
              ).map(opt => {
                const disabledSelfDemote = Boolean(editing && editing.id === currentUserId && opt.value !== 'owner');
                return (
                  <label
                    key={opt.value}
                    htmlFor={`staff-role-${opt.value}`}
                    className={`flex items-start gap-2 p-2.5 rounded-lg border text-xs transition-colors ${
                      role === opt.value
                        ? 'bg-surface-container-highest border-outline text-on-surface'
                        : 'bg-surface-dim border-outline-variant text-on-surface-variant'
                    } ${disabledSelfDemote ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'}`}
                  >
                    <input
                      id={`staff-role-${opt.value}`}
                      type="radio"
                      name="staff_role"
                      value={opt.value}
                      checked={role === opt.value}
                      disabled={saving || disabledSelfDemote}
                      onChange={() => handleRoleChange(opt.value)}
                      className="accent-primary mt-0.5 shrink-0"
                    />
                    <span className="flex flex-col min-w-0">
                      <span className="font-semibold text-on-surface">{opt.label}</span>
                      <span className="text-[0.6875rem] text-on-surface-variant">{opt.desc}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="staff-outlet" className="text-xs font-semibold text-on-surface">
              Penempatan Cabang {role !== 'owner' && <span className="text-error">*</span>}
            </label>
            <select
              id="staff-outlet"
              name="outlet_id"
              required={role !== 'owner'}
              value={selectedOutletId}
              onChange={e => setSelectedOutletId(e.target.value)}
              disabled={saving}
              className="min-h-[44px] bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-sm text-on-surface focus:border-primary outline-none"
            >
              {role === 'owner' ? (
                <option value="">Semua Cabang (Akses Penuh)</option>
              ) : (
                <option value="" disabled>
                  Pilih cabang penempatan...
                </option>
              )}
              {outlets.map(outlet => (
                <option key={outlet.id} value={outlet.id}>
                  {outlet.name}
                  {outlet.is_default ? ' (Utama)' : ''}
                </option>
              ))}
            </select>
            <p className="text-[0.6875rem] text-on-surface-variant leading-snug">
              {editing
                ? 'Memindahkan cabang karyawan akan otomatis mencabut sesi aktifnya agar data stok cabang tetap sinkron.'
                : 'Akun Kasir dan Staf Gudang hanya dapat mengakses katalog, stok, dan shift milik cabang ini.'}
            </p>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="staff-pin" className="text-xs font-semibold text-on-surface">
              {editing ? 'Reset Password / PIN Baru (Opsional)' : 'Password / PIN Awal'}{' '}
              {!editing && <span className="text-error">*</span>}
            </label>
            <span id="staff-pin-hint" className="text-[0.6875rem] text-on-surface-variant">
              Min. {minPinLen} karakter, wajib kombinasi huruf dan angka (contoh: {role === 'owner' ? 'Owner123' : 'Kasir1'}).
            </span>
            <input
              id="staff-pin"
              name="pin"
              type="password"
              autoComplete="new-password"
              minLength={minPinLen}
              maxLength={64}
              required={!editing}
              aria-invalid={pinFieldError ? 'true' : 'false'}
              aria-describedby={pinFieldError ? 'staff-pin-hint staff-pin-error' : 'staff-pin-hint'}
              value={pin}
              onChange={e => setPin(e.target.value)}
              onBlur={() => setTouched(prev => ({ ...prev, pin: true }))}
              placeholder={`Minimal ${minPinLen} karakter (huruf & angka)`}
              className="min-h-[44px] bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-sm text-on-surface focus:border-primary outline-none"
              disabled={saving}
            />
            {pinFieldError && (
              <p id="staff-pin-error" className="flex items-start gap-1.5 text-xs text-error">
                <AlertCircle size={13} className="shrink-0 mt-0.5" aria-hidden="true" />
                <span>{pinFieldError}</span>
              </p>
            )}
          </div>

          {formError && (
            <div role="alert" className="flex items-center gap-2 bg-error-container text-on-error-container border border-error/25 rounded-lg p-3 text-xs">
              <AlertCircle size={15} className="shrink-0" aria-hidden="true" />
              <span>{formError}</span>
            </div>
          )}
        </form>
      </ModalDialog>

      {/* Activate / Deactivate Confirmation */}
      <ConfirmDialog
        id="staff-toggle-confirm-dialog"
        open={Boolean(toggleTarget)}
        title={toggleTarget?.is_active ? 'Nonaktifkan Akun Karyawan?' : 'Aktifkan Kembali Akun?'}
        description={
          toggleTarget?.is_active
            ? `Akun "${toggleTarget.username}" tidak akan bisa masuk ke POS dan seluruh sesi aktifnya segera dicabut.`
            : `Akun "${toggleTarget?.username}" akan kembali dapat masuk ke POS.`
        }
        confirmLabel={toggleTarget?.is_active ? 'Nonaktifkan' : 'Aktifkan'}
        tone={toggleTarget?.is_active ? 'danger' : 'primary'}
        busy={toggling}
        onConfirm={handleConfirmToggle}
        onCancel={() => setToggleTarget(null)}
      />
    </section>
  );
}
