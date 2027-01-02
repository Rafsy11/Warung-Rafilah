'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CalendarClock,
  Check,
  Copy,
  KeyRound,
  Lock,
  LogOut,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  getPlanLimits,
  type PlanTier,
  type SubscriptionState,
  type TenantRetentionSummary,
  type TenantSubscriptionSummary,
} from '@/lib/saas/plans';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import ThemeToggleControl from '@/components/ui/ThemeToggleControl';

const DEFAULT_TENANT_ID = '00000000-0000-4000-8000-000000000001';
const MIN_ADJUST_DAYS = -365;
const MAX_ADJUST_DAYS = 730;
const MS_PER_DAY = 86_400_000;

interface PlatformTenantRow {
  id: string;
  name: string;
  slug: string;
  status: 'active' | 'trial' | 'suspended' | 'archived';
  plan_tier: PlanTier;
  trial_ends_at: string | null;
  subscription_ends_at: string | null;
  grace_days: number;
  billing_note: string;
  terms_accepted_at: string | null;
  terms_version: string | null;
  created_at: string;
  deleted_at?: string | null;
  retention?: TenantRetentionSummary;
  owner_name: string | null;
  owner_email: string | null;
  owner_username: string | null;
  outlet_count: number;
  staff_count: number;
  subscription: TenantSubscriptionSummary;
}

interface PlatformKpiSummary {
  total_tenants: number;
  active_tenants: number;
  trial_and_grace_tenants: number;
  expired_or_suspended_tenants: number;
  estimated_mrr_idr: number;
}

interface ResetLinkPayload {
  tenant_name: string;
  reset_url: string;
  expires_at: string;
  owner_email: string | null;
  owner_username: string | null;
}

interface PreviousTenantSnapshot {
  status: PlatformTenantRow['status'];
  plan_tier: PlanTier;
  trial_ends_at: string | null;
  subscription_ends_at: string | null;
  grace_days: number;
}

interface UndoActionState {
  tenantId: string;
  tenantName: string;
  snapshot: PreviousTenantSnapshot;
}

const TENANT_STATUS_CARDS: Array<{
  value: PlatformTenantRow['status'];
  label: string;
  description: string;
  impact: string;
}> = [
  {
    value: 'trial',
    label: 'Trial (Uji Coba)',
    description: 'Akun dalam masa percobaan dengan batas waktu trial.',
    impact: 'Kasir tetap bisa beroperasi hingga tanggal berakhir trial. Reset tanggal langganan berbayar.',
  },
  {
    value: 'active',
    label: 'Aktif',
    description: 'Akun berjalan normal sesuai paket & tanggal masa aktif.',
    impact: 'Seluruh akses kasir dan admin cabang dibuka kembali.',
  },
  {
    value: 'suspended',
    label: 'Suspended (Ditangguhkan)',
    description: 'Penangguhan sementara, misal karena keterlambatan pembayaran.',
    impact: 'Seluruh sesi aktif toko dicabut seketika hingga diaktifkan kembali.',
  },
  {
    value: 'archived',
    label: 'Diarsipkan',
    description: 'Akun tidak aktif lagi tetapi data riwayat tetap disimpan.',
    impact: 'Seluruh sesi aktif dicabut dan toko disembunyikan dari operasional aktif.',
  },
];

function computePreviewExpiry(tenant: PlatformTenantRow, adjustDays: number): Date {
  const rawExpiry = tenant.subscription_ends_at || tenant.trial_ends_at;
  const parsedMs = rawExpiry ? new Date(rawExpiry).getTime() : NaN;
  const nowMs = Date.now();
  const baseMs = Number.isFinite(parsedMs)
    ? adjustDays > 0
      ? Math.max(nowMs, parsedMs)
      : parsedMs
    : nowMs;
  return new Date(baseMs + adjustDays * MS_PER_DAY);
}

function toDateInputValue(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

const DEBOUNCE_MS = 300;
const STATUS_FILTER_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'all', label: 'Semua Status' },
  { value: 'active', label: 'Aktif' },
  { value: 'trial', label: 'Trial' },
  { value: 'grace', label: 'Masa Tenggang' },
  { value: 'expired', label: 'Kedaluwarsa' },
  { value: 'suspended', label: 'Suspended' },
  { value: 'archived', label: 'Diarsipkan' },
];

const PLAN_OPTIONS: Array<{ value: PlanTier; label: string }> = [
  { value: 'starter', label: 'Starter' },
  { value: 'pro', label: 'Pro' },
  { value: 'enterprise', label: 'Enterprise' },
];

function formatIdr(amount: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(amount);
}

function formatDateId(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

function getStateBadgeStyle(state: SubscriptionState): { label: string; className: string } {
  switch (state) {
    case 'active':
      return {
        label: 'Aktif',
        className: 'bg-[var(--success-container)] text-[var(--on-success-container)] border-[var(--success)]/30',
      };
    case 'trial':
      return {
        label: 'Trial',
        className: 'bg-[var(--primary-container)] text-[var(--on-primary-container)] border-[var(--primary)]/30',
      };
    case 'grace':
      return {
        label: 'Masa Tenggang',
        className: 'bg-[var(--warning-container)] text-[var(--on-warning-container)] border-[var(--warning)]/40',
      };
    case 'expired':
      return {
        label: 'Kedaluwarsa',
        className: 'bg-[var(--error-container)] text-[var(--on-error-container)] border-[var(--error)]/30',
      };
    case 'suspended':
      return {
        label: 'Suspended',
        className: 'bg-[var(--error-container)] text-[var(--on-error-container)] border-[var(--error)]/40',
      };
    case 'archived':
      return {
        label: 'Arsip',
        className: 'bg-[var(--surface-container-high)] text-[var(--on-surface-variant)] border-[var(--outline-variant)]',
      };
  }
}

export function PlatformAdminConsole() {
  const [authState, setAuthState] = useState<'loading' | 'disabled' | 'unauthenticated' | 'authenticated'>('loading');
  const [secretInput, setSecretInput] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  const [tenants, setTenants] = useState<PlatformTenantRow[]>([]);
  const [kpis, setKpis] = useState<PlatformKpiSummary>({
    total_tenants: 0,
    active_tenants: 0,
    trial_and_grace_tenants: 0,
    expired_or_suspended_tenants: 0,
    estimated_mrr_idr: 0,
  });
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [loadingTenants, setLoadingTenants] = useState(false);
  const [busyTenantId, setBusyTenantId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{
    tone: 'success' | 'error';
    message: string;
    undo?: UndoActionState;
  } | null>(null);

  const [resetModalData, setResetModalData] = useState<ResetLinkPayload | null>(null);
  const [copiedResetUrl, setCopiedResetUrl] = useState(false);
  const resetDialogRef = useRef<HTMLDialogElement | null>(null);

  const [statusModalTenant, setStatusModalTenant] = useState<PlatformTenantRow | null>(null);
  const [selectedStatus, setSelectedStatus] = useState<PlatformTenantRow['status']>('active');
  const [extendOnReactivate, setExtendOnReactivate] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [statusModalOpenedAtMs, setStatusModalOpenedAtMs] = useState(0);
  const statusDialogRef = useRef<HTMLDialogElement | null>(null);

  const [durationModalTenant, setDurationModalTenant] = useState<PlatformTenantRow | null>(null);
  const [adjustDaysInput, setAdjustDaysInput] = useState('30');
  const [manualExpiryDate, setManualExpiryDate] = useState('');
  const [durationMode, setDurationMode] = useState<'days' | 'date'>('days');
  const [convertTrialToActive, setConvertTrialToActive] = useState(false);
  const [durationWarning, setDurationWarning] = useState<string | null>(null);
  const [pendingDurationConfirm, setPendingDurationConfirm] = useState<{
    tenant: PlatformTenantRow;
    patch: {
      adjust_days?: number;
      trial_ends_at?: string;
      subscription_ends_at?: string;
      status?: PlatformTenantRow['status'];
    };
    successLabel: string;
    summary: string;
    beforeLabel: string;
    afterLabel: string;
    isReduction: boolean;
  } | null>(null);
  const durationDialogRef = useRef<HTMLDialogElement | null>(null);

  const [quickConfirmState, setQuickConfirmState] = useState<{
    tenant: PlatformTenantRow;
    days: number;
    label: string;
  } | null>(null);
  const [pendingPlanChange, setPendingPlanChange] = useState<{
    tenant: PlatformTenantRow;
    nextPlan: PlanTier;
  } | null>(null);
  const [pendingResetTenant, setPendingResetTenant] = useState<PlatformTenantRow | null>(null);
  const [pendingRestoreTenant, setPendingRestoreTenant] = useState<PlatformTenantRow | null>(null);
  const [pendingUndo, setPendingUndo] = useState<UndoActionState | null>(null);
  const [confirmLogoutOpen, setConfirmLogoutOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const [deleteModalTenant, setDeleteModalTenant] = useState<PlatformTenantRow | null>(null);
  const [deleteConfirmSlug, setDeleteConfirmSlug] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deletingTenant, setDeletingTenant] = useState(false);
  const deleteDialogRef = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    let active = true;
    async function checkAuth() {
      try {
        const res = await fetch('/api/platform/auth', { cache: 'no-store' });
        if (res.status === 404 || res.status === 503) {
          if (active) setAuthState('disabled');
          return;
        }
        const data = (await res.json()) as { configured?: boolean; authenticated?: boolean };
        if (!active) return;
        if (!data.configured) {
          setAuthState('disabled');
        } else if (data.authenticated) {
          setAuthState('authenticated');
        } else {
          setAuthState('unauthenticated');
        }
      } catch {
        if (active) {
          setAuthState('unauthenticated');
          setLoginError('Gagal memeriksa status server.');
        }
      }
    }
    void checkAuth();
    return () => {
      active = false;
    };
  }, []);

  const fetchTenantsSnapshot = useCallback(async (search: string, status: string) => {
    const qs = new URLSearchParams();
    if (search) qs.set('search', search);
    if (status && status !== 'all') qs.set('status', status);
    const query = qs.toString();
    const res = await fetch(`/api/platform/tenants${query ? `?${query}` : ''}`, { cache: 'no-store' });

    if (res.status === 404 || res.status === 503) {
      return { kind: 'disabled' as const };
    }
    if (res.status === 401) {
      return { kind: 'unauthenticated' as const };
    }

    const data = (await res.json()) as {
      tenants?: PlatformTenantRow[];
      kpis?: PlatformKpiSummary;
      error?: { message?: string };
    };
    if (!res.ok) {
      throw new Error(data.error?.message || 'Gagal memuat daftar tenant.');
    }
    return {
      kind: 'ok' as const,
      tenants: Array.isArray(data.tenants) ? data.tenants : [],
      kpis: data.kpis,
    };
  }, []);

  const loadTenants = useCallback(async () => {
    setLoadingTenants(true);
    try {
      const outcome = await fetchTenantsSnapshot(debouncedSearch, statusFilter);
      if (outcome.kind === 'disabled') {
        setAuthState('disabled');
        return;
      }
      if (outcome.kind === 'unauthenticated') {
        setAuthState('unauthenticated');
        return;
      }
      setTenants(outcome.tenants);
      if (outcome.kpis) {
        setKpis(outcome.kpis);
      }
    } catch (err) {
      setBanner({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Gagal memuat daftar tenant.',
      });
    } finally {
      setLoadingTenants(false);
    }
  }, [debouncedSearch, fetchTenantsSnapshot, statusFilter]);

  useEffect(() => {
    if (authState !== 'authenticated') return;
    let cancelled = false;
    fetchTenantsSnapshot(debouncedSearch, statusFilter)
      .then(outcome => {
        if (cancelled) return;
        if (outcome.kind === 'disabled') {
          setAuthState('disabled');
          return;
        }
        if (outcome.kind === 'unauthenticated') {
          setAuthState('unauthenticated');
          return;
        }
        setTenants(outcome.tenants);
        if (outcome.kpis) {
          setKpis(outcome.kpis);
        }
      })
      .catch(err => {
        if (cancelled) return;
        setBanner({
          tone: 'error',
          message: err instanceof Error ? err.message : 'Gagal memuat daftar tenant.',
        });
      });
    return () => {
      cancelled = true;
    };
  }, [authState, debouncedSearch, fetchTenantsSnapshot, statusFilter]);

  useEffect(() => {
    const dialog = resetDialogRef.current;
    if (!dialog) return;
    if (resetModalData && !dialog.open) {
      dialog.showModal();
    } else if (!resetModalData && dialog.open) {
      dialog.close();
    }
  }, [resetModalData]);

  useEffect(() => {
    const dialog = statusDialogRef.current;
    if (!dialog) return;
    if (statusModalTenant && !dialog.open) dialog.showModal();
    else if (!statusModalTenant && dialog.open) dialog.close();
  }, [statusModalTenant]);

  useEffect(() => {
    const dialog = durationDialogRef.current;
    if (!dialog) return;
    if (durationModalTenant && !dialog.open) dialog.showModal();
    else if (!durationModalTenant && dialog.open) dialog.close();
  }, [durationModalTenant]);

  useEffect(() => {
    const dialog = deleteDialogRef.current;
    if (!dialog) return;
    if (deleteModalTenant && !dialog.open) dialog.showModal();
    else if (!deleteModalTenant && dialog.open) dialog.close();
  }, [deleteModalTenant]);

  async function handleLogin(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLoginError(null);
    if (!secretInput.trim()) {
      setLoginError('Masukkan kunci admin platform.');
      return;
    }

    setLoginBusy(true);
    try {
      const res = await fetch('/api/platform/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ secret: secretInput }),
      });
      const data = (await res.json()) as { authenticated?: boolean; error?: { message?: string } };
      if (res.status === 404 || res.status === 503) {
        setAuthState('disabled');
        return;
      }
      if (!res.ok || !data.authenticated) {
        setLoginError(data.error?.message || 'Autentikasi gagal.');
        return;
      }
      setSecretInput('');
      setAuthState('authenticated');
    } catch {
      setLoginError('Tidak dapat terhubung ke server.');
    } finally {
      setLoginBusy(false);
    }
  }

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await fetch('/api/platform/auth', { method: 'DELETE' });
    } finally {
      setLoggingOut(false);
      setConfirmLogoutOpen(false);
      setTenants([]);
      setBanner(null);
      setAuthState('unauthenticated');
    }
  }

  async function patchTenant(
    tenant: PlatformTenantRow,
    patch: {
      plan_tier?: PlanTier;
      status?: PlatformTenantRow['status'];
      extend_days?: number;
      adjust_days?: number;
      subscription_ends_at?: string | null;
      trial_ends_at?: string | null;
      grace_days?: number;
    },
    successLabel: string,
    allowUndo = true,
    options?: { suppressErrorBanner?: boolean }
  ): Promise<{ ok: boolean; error?: string }> {
    setBusyTenantId(tenant.id);
    setBanner(null);
    try {
      const res = await fetch(`/api/platform/tenants/${tenant.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (res.status === 401) {
        setAuthState('unauthenticated');
        return { ok: false, error: 'Sesi platform admin berakhir.' };
      }
      const data = (await res.json()) as {
        previous_snapshot?: PreviousTenantSnapshot;
        error?: { message?: string };
      };
      if (!res.ok) {
        throw new Error(data.error?.message || 'Pembaruan tenant gagal.');
      }
      setBanner({
        tone: 'success',
        message: `${tenant.name}: ${successLabel}`,
        undo:
          allowUndo && data.previous_snapshot
            ? {
                tenantId: tenant.id,
                tenantName: tenant.name,
                snapshot: data.previous_snapshot,
              }
            : undefined,
      });
      await loadTenants();
      return { ok: true };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Pembaruan tenant gagal.';
      if (!options?.suppressErrorBanner) {
        setBanner({
          tone: 'error',
          message,
        });
      }
      return { ok: false, error: message };
    } finally {
      setBusyTenantId(null);
    }
  }

  async function handleUndoLast(undo: UndoActionState) {
    setBusyTenantId(undo.tenantId);
    setBanner(null);
    try {
      const res = await fetch(`/api/platform/tenants/${undo.tenantId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: undo.snapshot.status,
          plan_tier: undo.snapshot.plan_tier,
          trial_ends_at: undo.snapshot.trial_ends_at,
          subscription_ends_at: undo.snapshot.subscription_ends_at,
          grace_days: undo.snapshot.grace_days,
        }),
      });
      if (res.status === 401) {
        setAuthState('unauthenticated');
        return;
      }
      const data = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        throw new Error(data.error?.message || 'Gagal membatalkan perubahan terakhir.');
      }
      setBanner({
        tone: 'success',
        message: `${undo.tenantName}: Perubahan terakhir berhasil dibatalkan.`,
      });
      await loadTenants();
    } catch (err) {
      setBanner({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Gagal membatalkan perubahan terakhir.',
      });
    } finally {
      setBusyTenantId(null);
    }
  }

  async function handleDeleteTenantPermanent(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!deleteModalTenant) return;
    if (deleteConfirmSlug.trim() !== deleteModalTenant.slug) {
      setDeleteError(`Ketik slug "${deleteModalTenant.slug}" secara persis untuk menghapus permanen.`);
      return;
    }
    setDeletingTenant(true);
    setDeleteError(null);
    setBanner(null);
    try {
      const res = await fetch(`/api/platform/tenants/${deleteModalTenant.id}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmSlug: deleteConfirmSlug.trim() }),
      });
      if (res.status === 401) {
        setAuthState('unauthenticated');
        return;
      }
      const data = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        throw new Error(data.error?.message || 'Gagal menghapus tenant secara permanen.');
      }
      const deletedName = deleteModalTenant.name;
      setDeleteModalTenant(null);
      setDeleteConfirmSlug('');
      setDeleteError(null);
      setBanner({
        tone: 'success',
        message: `Toko "${deletedName}" beserta seluruh datanya telah dihapus permanen.`,
      });
      await loadTenants();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Gagal menghapus tenant secara permanen.');
    } finally {
      setDeletingTenant(false);
    }
  }

  function openDurationModal(tenant: PlatformTenantRow) {
    setDurationModalTenant(tenant);
    setDurationMode('days');
    setAdjustDaysInput('30');
    setManualExpiryDate(
      toDateInputValue(tenant.subscription_ends_at || tenant.trial_ends_at)
    );
    setConvertTrialToActive(false);
    setDurationWarning(null);
  }

  function handleSubmitDuration(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!durationModalTenant) return;
    const beforeLabel = formatDateId(durationModalTenant.subscription.expires_at);
    const isTrialNoPaidSub =
      durationModalTenant.status === 'trial' && !durationModalTenant.subscription_ends_at;

    if (durationMode === 'days') {
      const parsed = Number(adjustDaysInput);
      if (!Number.isInteger(parsed) || parsed === 0 || parsed < MIN_ADJUST_DAYS || parsed > MAX_ADJUST_DAYS) {
        setDurationWarning(
          `Masukkan bilangan bulat bukan 0 antara ${MIN_ADJUST_DAYS} hingga +${MAX_ADJUST_DAYS} hari.`
        );
        return;
      }
      const afterDate = computePreviewExpiry(durationModalTenant, parsed);
      setDurationWarning(null);
      setPendingDurationConfirm({
        tenant: durationModalTenant,
        patch: { adjust_days: parsed },
        successLabel:
          parsed > 0
            ? `Masa aktif ditambah +${parsed} hari.`
            : `Masa aktif dikurangi ${parsed} hari.`,
        summary:
          parsed > 0
            ? `Tambahkan +${parsed} hari ke masa aktif ${durationModalTenant.name}?`
            : `Kurangi masa aktif ${durationModalTenant.name} sebesar ${Math.abs(parsed)} hari?`,
        beforeLabel,
        afterLabel: formatDateId(afterDate.toISOString()),
        isReduction: parsed < 0,
      });
    } else {
      if (!manualExpiryDate) {
        setDurationWarning('Pilih tanggal berakhir masa aktif.');
        return;
      }
      const isoEnd = `${manualExpiryDate}T23:59:59+07:00`;
      const targetMs = new Date(isoEnd).getTime();
      if (Number.isNaN(targetMs)) {
        setDurationWarning('Format tanggal berakhir tidak valid.');
        return;
      }
      const currentExpiryMs = durationModalTenant.subscription.expires_at
        ? new Date(durationModalTenant.subscription.expires_at).getTime()
        : NaN;
      const isReduction = Number.isFinite(currentExpiryMs) && targetMs < currentExpiryMs;
      const patch =
        isTrialNoPaidSub && !convertTrialToActive
          ? { trial_ends_at: isoEnd }
          : isTrialNoPaidSub && convertTrialToActive
            ? { status: 'active' as const, subscription_ends_at: isoEnd }
            : { subscription_ends_at: isoEnd };
      const afterLabel = formatDateId(isoEnd);
      const summary =
        isTrialNoPaidSub && convertTrialToActive
          ? `Konversi ${durationModalTenant.name} ke Aktif Berbayar hingga ${afterLabel} (23:59 WIB)?`
          : isTrialNoPaidSub
            ? `Atur tanggal berakhir trial ${durationModalTenant.name} ke ${afterLabel} (23:59 WIB)?`
            : `Atur tanggal berakhir masa aktif ${durationModalTenant.name} ke ${afterLabel} (23:59 WIB)?`;
      setDurationWarning(null);
      setPendingDurationConfirm({
        tenant: durationModalTenant,
        patch,
        successLabel:
          isTrialNoPaidSub && convertTrialToActive
            ? `Dikonversi ke Aktif Berbayar hingga ${afterLabel}.`
            : `Tanggal masa aktif diatur ke ${afterLabel}.`,
        summary,
        beforeLabel,
        afterLabel,
        isReduction,
      });
    }
  }

  async function handleGenerateResetLink(tenant: PlatformTenantRow) {
    setBusyTenantId(tenant.id);
    setBanner(null);
    setCopiedResetUrl(false);
    try {
      const res = await fetch(`/api/platform/tenants/${tenant.id}/reset-link`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      if (res.status === 401) {
        setAuthState('unauthenticated');
        return;
      }
      const data = (await res.json()) as {
        reset_url?: string;
        expires_at?: string;
        owner_email?: string | null;
        owner_username?: string | null;
        error?: { message?: string };
      };
      if (!res.ok || !data.reset_url || !data.expires_at) {
        throw new Error(data.error?.message || 'Gagal membuat tautan reset password owner.');
      }
      setResetModalData({
        tenant_name: tenant.name,
        reset_url: data.reset_url,
        expires_at: data.expires_at,
        owner_email: data.owner_email ?? null,
        owner_username: data.owner_username ?? null,
      });
    } catch (err) {
      setBanner({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Gagal membuat tautan reset password owner.',
      });
    } finally {
      setBusyTenantId(null);
    }
  }

  async function handleCopyResetUrl() {
    if (!resetModalData) return;
    try {
      await navigator.clipboard.writeText(resetModalData.reset_url);
      setCopiedResetUrl(true);
      setBanner({
        tone: 'success',
        message: `Link reset untuk ${resetModalData.tenant_name} berhasil disalin ke clipboard.`,
      });
    } catch {
      setBanner({
        tone: 'error',
        message: 'Tidak dapat menyalin otomatis. Salin tautan secara manual dari kotak di modal.',
      });
    }
  }

  if (authState === 'loading') {
    return (
      <main className="min-h-screen bg-[var(--background)] text-[var(--on-background)] flex items-center justify-center p-6">
        <div className="flex items-center gap-3 text-sm text-[var(--on-surface-variant)]" role="status">
          <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
          Memeriksa konfigurasi Platform Admin…
        </div>
      </main>
    );
  }

  if (authState === 'disabled') {
    return (
      <main className="min-h-screen bg-[var(--background)] text-[var(--on-background)] flex items-center justify-center p-6">
        <section
          className="w-full max-w-lg rounded-xl border border-[var(--outline-variant)] bg-[var(--surface-container)] p-6"
          aria-labelledby="disabled-heading"
        >
          <div className="flex items-start gap-3">
            <ShieldAlert className="h-5 w-5 text-[var(--warning)] shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-2">
              <h1 id="disabled-heading" className="text-lg font-semibold tracking-tight">
                Halaman Tidak Ditemukan (404)
              </h1>
              <p className="text-sm text-[var(--on-surface-variant)] leading-relaxed">
                Sumber daya yang Anda minta tidak tersedia atau telah dinonaktifkan.
              </p>
            </div>
          </div>
        </section>
      </main>
    );
  }

  if (authState === 'unauthenticated') {
    return (
      <main className="min-h-screen bg-[var(--background)] text-[var(--on-background)] flex flex-col items-center justify-center p-6 relative">
        <div className="absolute top-4 right-4">
          <ThemeToggleControl variant="segmented" />
        </div>
        <section
          className="w-full max-w-md rounded-xl border border-[var(--outline-variant)] bg-[var(--surface-container)] p-6 space-y-5"
          aria-labelledby="platform-login-heading"
        >
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 text-xs font-medium text-[var(--accent-text)]">
              <Lock className="h-4 w-4" aria-hidden="true" />
              <span>Fahinex SaaS Control Plane</span>
            </div>
            <h1 id="platform-login-heading" className="text-xl font-semibold tracking-tight">
              Masuk Platform Admin
            </h1>
            <p className="text-sm text-[var(--on-surface-variant)]">
              Masukkan kunci rahasia founder untuk mengelola paket, perpanjangan, dan reset akses tenant.
            </p>
          </div>

          <form onSubmit={handleLogin} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="platform-secret" className="block text-sm font-medium text-[var(--on-surface)]">
                Platform Admin Secret
              </label>
              <input
                id="platform-secret"
                name="secret"
                type="password"
                autoComplete="current-password"
                value={secretInput}
                onChange={e => setSecretInput(e.target.value)}
                placeholder="Masukkan kunci akses"
                className="w-full rounded-lg border border-[var(--outline-variant)] bg-[var(--surface-container-low)] px-3 py-2.5 text-sm text-[var(--on-surface)] focus:border-[var(--primary)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/20"
              />
            </div>

            {loginError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-[var(--error)]/40 bg-[var(--error-container)] px-3 py-2 text-xs text-[var(--on-error-container)]"
              >
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{loginError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={loginBusy}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[var(--primary)] px-4 py-2.5 text-sm font-semibold text-[var(--on-primary)] transition-colors hover:bg-[var(--primary-hover)] disabled:opacity-60 cursor-pointer"
            >
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              {loginBusy ? 'Memverifikasi…' : 'Masuk ke Konsol'}
            </button>
          </form>
        </section>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[var(--background)] text-[var(--on-background)]">
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 space-y-6">
        {/* Header */}
        <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-[var(--outline-variant)] pb-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2 text-xs font-medium text-[var(--accent-text)]">
              <Building2 className="h-4 w-4" aria-hidden="true" />
              <span>Fahinex SaaS Operations</span>
            </div>
            <h1 className="text-2xl font-semibold tracking-tight">Platform Admin Console</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ThemeToggleControl variant="segmented" />
            <button
              type="button"
              onClick={() => void loadTenants()}
              disabled={loadingTenants}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--outline-variant)] bg-[var(--surface-container)] px-3 py-2 text-xs font-medium text-[var(--on-surface)] hover:bg-[var(--surface-container-low)] disabled:opacity-60 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingTenants ? 'animate-spin' : ''}`} aria-hidden="true" />
              Muat Ulang
            </button>
            <button
              type="button"
              onClick={() => setConfirmLogoutOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--outline-variant)] bg-[var(--surface-container)] px-3 py-2 text-xs font-medium text-[var(--on-surface-variant)] hover:text-[var(--error)] hover:border-[var(--error)]/40 cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              Keluar
            </button>
          </div>
        </header>

        {/* KPI Strip */}
        <section aria-label="Ringkasan KPI Tenant" className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-xl border border-[var(--outline-variant)] bg-[var(--surface-container)] p-4">
            <p className="text-xs text-[var(--on-surface-variant)]">Total Tenant</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{kpis.total_tenants}</p>
          </div>
          <div className="rounded-xl border border-[var(--outline-variant)] bg-[var(--surface-container)] p-4">
            <p className="text-xs text-[var(--on-surface-variant)]">Aktif Berbayar</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-[var(--success)]">{kpis.active_tenants}</p>
          </div>
          <div className="rounded-xl border border-[var(--outline-variant)] bg-[var(--surface-container)] p-4">
            <p className="text-xs text-[var(--on-surface-variant)]">Trial &amp; Masa Tenggang</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-[var(--warning)]">{kpis.trial_and_grace_tenants}</p>
          </div>
          <div className="rounded-xl border border-[var(--outline-variant)] bg-[var(--surface-container)] p-4">
            <p className="text-xs text-[var(--on-surface-variant)]">Est. MRR</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-[var(--accent-text)]">
              {formatIdr(kpis.estimated_mrr_idr)}
            </p>
          </div>
        </section>

        {/* Feedback Banner */}
        {banner && (
          <div
            role={banner.tone === 'error' ? 'alert' : 'status'}
            className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-2.5 text-sm ${
              banner.tone === 'success'
                ? 'border-[var(--success)]/30 bg-[var(--success-container)] text-[var(--on-success-container)]'
                : 'border-[var(--error)]/40 bg-[var(--error-container)] text-[var(--on-error-container)]'
            }`}
          >
            <span>{banner.message}</span>
            <div className="flex items-center gap-2 shrink-0">
              {banner.undo && (
                <button
                  type="button"
                  disabled={busyTenantId === banner.undo.tenantId}
                  onClick={() => banner.undo && setPendingUndo(banner.undo)}
                  className="inline-flex items-center gap-1 rounded-md border border-current/30 bg-black/10 px-2.5 py-1 text-xs font-semibold hover:bg-black/20 disabled:opacity-50 cursor-pointer"
                >
                  <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Undo terakhir
                </button>
              )}
              <button
                type="button"
                onClick={() => setBanner(null)}
                aria-label="Tutup notifikasi"
                className="rounded p-1 hover:bg-black/10 cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {/* Filters */}
        <section className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1 max-w-md">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--on-surface-variant)]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchInput}
              onChange={e => setSearchInput(e.target.value)}
              placeholder="Cari nama toko, slug, atau email owner…"
              aria-label="Cari tenant"
              className="w-full rounded-lg border border-[var(--outline-variant)] bg-[var(--surface-container)] py-2 pl-9 pr-3 text-sm text-[var(--on-surface)] focus:border-[var(--primary)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/20"
            />
          </div>
          <div className="flex items-center gap-2">
            <label htmlFor="tenant-status-filter" className="text-xs text-[var(--on-surface-variant)]">
              Status:
            </label>
            <select
              id="tenant-status-filter"
              value={statusFilter}
              onChange={e => setStatusFilter(e.target.value)}
              className="rounded-lg border border-[var(--outline-variant)] bg-[var(--surface-container)] px-3 py-2 text-sm text-[var(--on-surface)] focus:border-[var(--primary)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/20"
            >
              {STATUS_FILTER_OPTIONS.map(opt => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </section>

        {/* Responsive Tenant Table */}
        <div
          tabIndex={0}
          role="region"
          aria-labelledby="platform-tenants-caption"
          className="overflow-auto max-h-[70vh] rounded-xl border border-[var(--outline-variant)] bg-[var(--surface-container)]"
        >
          <table className="w-full border-separate border-spacing-0 text-left text-sm">
            <caption id="platform-tenants-caption" className="sr-only">
              Daftar tenant SaaS Fahinex POS beserta status langganan, kuota, dan aksi admin
            </caption>
            <thead className="sticky top-0 z-10 bg-[var(--surface-container-low)] text-xs font-semibold text-[var(--on-surface-variant)]">
              <tr>
                <th scope="col" className="border-b border-[var(--outline-variant)] px-4 py-3 whitespace-nowrap">
                  Toko / Owner
                </th>
                <th scope="col" className="border-b border-[var(--outline-variant)] px-4 py-3 whitespace-nowrap">
                  Paket
                </th>
                <th scope="col" className="border-b border-[var(--outline-variant)] px-4 py-3 whitespace-nowrap">
                  Status &amp; Masa Aktif
                </th>
                <th scope="col" className="border-b border-[var(--outline-variant)] px-4 py-3 whitespace-nowrap">
                  Kuota
                </th>
                <th scope="col" className="border-b border-[var(--outline-variant)] px-4 py-3 whitespace-nowrap">
                  Ketentuan
                </th>
                <th scope="col" className="border-b border-[var(--outline-variant)] px-4 py-3 whitespace-nowrap">
                  Aksi Cepat
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--outline-variant)]">
              {tenants.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-sm text-[var(--on-surface-variant)]">
                    {loadingTenants ? 'Memuat daftar tenant…' : 'Belum ada tenant yang cocok dengan filter.'}
                  </td>
                </tr>
              ) : (
                tenants.map(tenant => {
                  const badge = getStateBadgeStyle(tenant.subscription.state);
                  const isBusy = busyTenantId === tenant.id;
                  const isDefaultTenant = tenant.id === DEFAULT_TENANT_ID;

                  return (
                    <tr key={tenant.id} className="hover:bg-[var(--surface-container-low)]/60">
                      <th scope="row" className="px-4 py-3 font-normal align-top">
                        <div className="max-w-[18rem] min-w-0 truncate font-semibold text-[var(--on-surface)]" title={tenant.name}>{tenant.name}</div>
                        <div className="max-w-[18rem] min-w-0 truncate text-xs text-[var(--on-surface-variant)] font-mono" title={tenant.slug}>{tenant.slug}</div>
                        <div
                          className="mt-1 max-w-[18rem] min-w-0 truncate text-xs text-[var(--on-surface-variant)]"
                          title={`${tenant.owner_name || tenant.owner_username || '—'}${tenant.owner_email ? ` · ${tenant.owner_email}` : ''}`}
                        >
                          {tenant.owner_name || tenant.owner_username || '—'}
                          {tenant.owner_email ? ` · ${tenant.owner_email}` : ''}
                        </div>
                        {tenant.billing_note && (
                          <div className="mt-1 max-w-[18rem] line-clamp-2 break-words text-xs text-[var(--accent-text)]" title={tenant.billing_note}>{tenant.billing_note}</div>
                        )}
                      </th>
                      <td className="px-4 py-3 align-top">
                        <select
                          aria-label={`Paket untuk ${tenant.name}`}
                          value={tenant.plan_tier}
                          disabled={isBusy}
                          onChange={e => {
                            const nextPlan = e.target.value as PlanTier;
                            if (nextPlan === tenant.plan_tier) return;
                            setPendingPlanChange({ tenant, nextPlan });
                          }}
                          className="rounded-md border border-[var(--outline-variant)] bg-[var(--surface-container-low)] px-2.5 py-1.5 text-xs font-medium text-[var(--on-surface)] disabled:opacity-50"
                        >
                          {PLAN_OPTIONS.map(opt => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-4 py-3 align-top whitespace-nowrap">
                        <span
                          className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                        <div className="mt-1 text-xs text-[var(--on-surface-variant)] tabular-nums">
                          Batas: {formatDateId(tenant.subscription.expires_at)}
                        </div>
                        {tenant.subscription.days_remaining !== null && tenant.status !== 'archived' && (
                          <div className="text-xs text-[var(--on-surface-variant)] tabular-nums">
                            Sisa {tenant.subscription.days_remaining} hari
                          </div>
                        )}
                        {tenant.status === 'archived' && tenant.retention && (
                          <div
                            className={`mt-1 inline-flex items-center rounded border px-1.5 py-0.5 text-[11px] font-medium tabular-nums ${
                              tenant.retention.can_permanent_delete
                                ? 'border-[var(--error)]/40 bg-[var(--error-container)] text-[var(--on-error-container)]'
                                : 'border-[var(--warning)]/40 bg-[var(--warning-container)] text-[var(--on-warning-container)]'
                            }`}
                          >
                            {tenant.retention.can_permanent_delete
                              ? 'Siap dihapus permanen'
                              : `Backup wajib: ${tenant.retention.days_remaining} hari tersisa`}
                          </div>
                        )}
                        {tenant.status === 'archived' && tenant.retention?.retention_ends_at && (
                          <div className="text-[11px] text-[var(--on-surface-variant)] tabular-nums">
                            Batas backup: {formatDateId(tenant.retention.retention_ends_at)}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 align-top text-xs tabular-nums whitespace-nowrap text-[var(--on-surface-variant)]">
                        <div>
                          Cabang: <strong className="text-[var(--on-surface)]">{tenant.outlet_count}</strong> /{' '}
                          {tenant.subscription.limits.max_outlets}
                        </div>
                        <div>
                          Staf: <strong className="text-[var(--on-surface)]">{tenant.staff_count}</strong> /{' '}
                          {tenant.subscription.limits.max_staff}
                        </div>
                      </td>
                      <td className="px-4 py-3 align-top text-xs whitespace-nowrap text-[var(--on-surface-variant)]">
                        <div>{tenant.terms_version || '—'}</div>
                        <div className="tabular-nums">{formatDateId(tenant.terms_accepted_at)}</div>
                      </td>
                      <td className="px-4 py-3 align-top">
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            disabled={isBusy || tenant.status === 'archived'}
                            title={
                              tenant.status === 'archived'
                                ? 'Aktifkan akun terlebih dahulu sebelum memperpanjang durasi.'
                                : undefined
                            }
                            onClick={() =>
                              setQuickConfirmState({ tenant, days: 30, label: '+30 hari' })
                            }
                            className="rounded-md border border-[var(--outline-variant)] bg-[var(--surface-container-low)] px-2.5 py-1 text-xs font-medium hover:border-[var(--primary)] hover:text-[var(--accent-text)] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                          >
                            +30 Hr
                          </button>
                          <button
                            type="button"
                            disabled={isBusy || tenant.status === 'archived'}
                            title={
                              tenant.status === 'archived'
                                ? 'Aktifkan akun terlebih dahulu sebelum memperpanjang durasi.'
                                : undefined
                            }
                            onClick={() =>
                              setQuickConfirmState({ tenant, days: 365, label: '+1 tahun' })
                            }
                            className="rounded-md border border-[var(--outline-variant)] bg-[var(--surface-container-low)] px-2.5 py-1 text-xs font-medium hover:border-[var(--primary)] hover:text-[var(--accent-text)] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                          >
                            +1 Thn
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => openDurationModal(tenant)}
                            className="inline-flex items-center gap-1 rounded-md border border-[var(--outline-variant)] bg-[var(--surface-container-low)] px-2.5 py-1 text-xs font-medium hover:border-[var(--primary)] hover:text-[var(--accent-text)] disabled:opacity-50 cursor-pointer"
                          >
                            <CalendarClock className="h-3 w-3" aria-hidden="true" />
                            Atur Durasi
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setStatusModalTenant(tenant);
                              setSelectedStatus(tenant.status);
                              setExtendOnReactivate(false);
                              setStatusError(null);
                              setStatusModalOpenedAtMs(Date.now());
                            }}
                            className="rounded-md border border-[var(--outline-variant)] bg-[var(--surface-container-low)] px-2.5 py-1 text-xs font-medium hover:border-[var(--primary)] hover:text-[var(--accent-text)] disabled:opacity-50 cursor-pointer"
                          >
                            Ubah Status
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setPendingResetTenant(tenant)}
                            className="inline-flex items-center gap-1 rounded-md bg-[var(--primary)] px-2.5 py-1 text-xs font-medium text-[var(--on-primary)] hover:bg-[var(--primary-hover)] disabled:opacity-50 cursor-pointer"
                          >
                            <KeyRound className="h-3 w-3" aria-hidden="true" />
                            Reset Password Owner
                          </button>
                          {tenant.status === 'archived' && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setPendingRestoreTenant(tenant)}
                              className="inline-flex items-center gap-1 rounded-md border border-[var(--success)]/40 bg-[var(--success-container)]/60 px-2.5 py-1 text-xs font-medium text-[var(--on-success-container)] hover:bg-[var(--success-container)] disabled:opacity-50 cursor-pointer"
                            >
                              <Undo2 className="h-3 w-3" aria-hidden="true" />
                              Pulihkan
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={
                              isBusy ||
                              isDefaultTenant ||
                              tenant.status !== 'archived' ||
                              !tenant.retention?.can_permanent_delete
                            }
                            title={
                              isDefaultTenant
                                ? 'Tenant default sistem tidak dapat dihapus.'
                                : tenant.status !== 'archived'
                                  ? 'Arsipkan toko terlebih dahulu (retensi backup 60 hari wajib).'
                                  : !tenant.retention?.can_permanent_delete
                                    ? `Masih dalam masa backup wajib (${tenant.retention?.days_remaining ?? 60} hari tersisa).`
                                    : `Hapus permanen toko ${tenant.name}`
                            }
                            onClick={() => {
                              setDeleteModalTenant(tenant);
                              setDeleteConfirmSlug('');
                              setDeleteError(null);
                            }}
                            className="inline-flex items-center gap-1 rounded-md border border-[var(--error)]/40 px-2.5 py-1 text-xs font-medium text-[var(--error)] hover:bg-[var(--error-container)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                          >
                            <Trash2 className="h-3 w-3" aria-hidden="true" />
                            Hapus
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Native <dialog> for 1-click Reset Password Owner Link copy */}
      <dialog
        ref={resetDialogRef}
        aria-labelledby="reset-link-dialog-title"
        onClose={() => setResetModalData(null)}
        {...({ closedby: 'any' } as Record<string, string>)}
        className="m-auto w-full max-w-lg rounded-xl border border-[var(--outline-variant)] bg-[var(--surface-container)] p-6 text-[var(--on-surface)] overscroll-contain backdrop:bg-black/60 backdrop:overflow-hidden backdrop:overscroll-contain"
      >
        {resetModalData && (
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <h1 id="reset-link-dialog-title" className="text-lg font-semibold">
                  Link Reset Password Owner
                </h1>
                <p className="text-xs text-[var(--on-surface-variant)] mt-0.5 break-words">
                  {resetModalData.tenant_name} ·{' '}
                  {resetModalData.owner_email || resetModalData.owner_username || 'owner'}
                </p>
              </div>
              <form method="dialog">
                <button
                  type="submit"
                  aria-label="Tutup modal"
                  className="rounded-md p-1 text-[var(--on-surface-variant)] hover:bg-[var(--surface-container-low)] cursor-pointer"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </form>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="generated-reset-url" className="block text-xs font-medium text-[var(--on-surface-variant)]">
                Tautan sekali pakai (berlaku s.d. {formatDateId(resetModalData.expires_at)})
              </label>
              <input
                id="generated-reset-url"
                type="text"
                readOnly
                value={resetModalData.reset_url}
                onFocus={e => e.currentTarget.select()}
                className="w-full rounded-lg border border-[var(--outline-variant)] bg-[var(--surface-container-low)] px-3 py-2 font-mono text-xs text-[var(--on-surface)]"
              />
            </div>

            <p className="text-xs text-[var(--warning)]">
              Tautan ini hanya ditampilkan sekali. Kirim langsung ke owner toko melalui kanal pribadi.
            </p>

            <div className="flex items-center justify-end gap-2">
              <form method="dialog">
                <button
                  type="submit"
                  className="rounded-lg border border-[var(--outline-variant)] px-3.5 py-2 text-xs font-medium text-[var(--on-surface)] hover:bg-[var(--surface-container-low)] cursor-pointer"
                >
                  Tutup
                </button>
              </form>
              <button
                type="button"
                autoFocus
                onClick={() => void handleCopyResetUrl()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] px-3.5 py-2 text-xs font-semibold text-[var(--on-primary)] hover:bg-[var(--primary-hover)] cursor-pointer"
              >
                {copiedResetUrl ? (
                  <>
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    Tersalin
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    Salin Link Reset Password
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </dialog>

      {/* Native <dialog> for Tenant Status Transitions */}
      <dialog
        ref={statusDialogRef}
        aria-labelledby="status-dialog-title"
        onClose={() => {
          if (statusModalTenant && busyTenantId === statusModalTenant.id) return;
          setStatusModalTenant(null);
          setExtendOnReactivate(false);
          setStatusError(null);
        }}
        {...({
          closedby: statusModalTenant && busyTenantId === statusModalTenant.id ? 'none' : 'any',
        } as Record<string, string>)}
        className="m-auto w-full max-w-lg rounded-xl border border-[var(--outline-variant)] bg-[var(--surface-container)] p-6 text-[var(--on-surface)] overscroll-contain backdrop:bg-black/60 backdrop:overflow-hidden backdrop:overscroll-contain"
      >
        {statusModalTenant && (() => {
          const isExpiredOrGraceTrial =
            statusModalTenant.status === 'trial' &&
            (statusModalTenant.subscription.state === 'expired' ||
              statusModalTenant.subscription.state === 'grace');
          const canApplyStatus =
            selectedStatus !== statusModalTenant.status ||
            (selectedStatus === 'trial' && isExpiredOrGraceTrial);
          const currentExpiryMs = statusModalTenant.subscription.expires_at
            ? new Date(statusModalTenant.subscription.expires_at).getTime()
            : NaN;
          const isExpiryInPast =
            Number.isFinite(currentExpiryMs) && currentExpiryMs <= statusModalOpenedAtMs;
          const showExpiredReactivateWarning =
            selectedStatus === 'active' &&
            (isExpiryInPast || statusModalTenant.subscription.state === 'expired');

          return (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h1 id="status-dialog-title" className="text-lg font-semibold">
                    Ubah Status Akun
                  </h1>
                  <p className="text-xs text-[var(--on-surface-variant)] mt-0.5">
                    {statusModalTenant.name} · Status saat ini:{' '}
                    <strong>{getStateBadgeStyle(statusModalTenant.subscription.state).label}</strong>
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Tutup dialog ubah status"
                  onClick={() => {
                    setStatusModalTenant(null);
                    setExtendOnReactivate(false);
                    setStatusError(null);
                  }}
                  className="rounded-md p-1 text-[var(--on-surface-variant)] hover:bg-[var(--surface-container-low)] cursor-pointer"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5" role="radiogroup" aria-label="Pilih status akun baru">
                {TENANT_STATUS_CARDS.map(card => {
                  const isSelected = selectedStatus === card.value;
                  return (
                    <label
                      key={card.value}
                      className={`flex flex-col gap-1 rounded-lg border p-3 cursor-pointer transition-colors ${
                        isSelected
                          ? 'border-[var(--primary)] bg-[var(--primary-container)]/40'
                          : 'border-[var(--outline-variant)] bg-[var(--surface-container-low)] hover:border-[var(--outline)]'
                      }`}
                    >
                      <span className="flex items-center gap-2 text-xs font-semibold">
                        <input
                          type="radio"
                          name="tenant_status_choice"
                          value={card.value}
                          checked={isSelected}
                          onChange={() => {
                            setSelectedStatus(card.value);
                            setExtendOnReactivate(false);
                            setStatusError(null);
                          }}
                          className="accent-[var(--primary)]"
                        />
                        {card.label}
                      </span>
                      <span className="text-[11px] text-[var(--on-surface-variant)] leading-snug">
                        {card.description}
                      </span>
                      <span className="text-[10px] text-[var(--warning)] leading-snug mt-0.5">
                        {card.impact}
                      </span>
                    </label>
                  );
                })}
              </div>

              {showExpiredReactivateWarning && (
                <div
                  role="note"
                  className="space-y-2 rounded-lg border border-[var(--warning)]/40 bg-[var(--warning-container)] px-3 py-2.5 text-xs text-[var(--on-warning-container)]"
                >
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <p className="leading-snug">
                      Masa aktif tenant ini sudah lewat ({formatDateId(statusModalTenant.subscription.expires_at)}).
                      Mengubah status ke Aktif saja tidak memperpanjang durasi; perpanjang masa aktif agar kasir tidak kembali terkunci.
                    </p>
                  </div>
                  <label className="flex items-center gap-2 font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={extendOnReactivate}
                      onChange={e => setExtendOnReactivate(e.target.checked)}
                      className="accent-[var(--primary)]"
                    />
                    Sekaligus perpanjang +30 hari
                  </label>
                </div>
              )}

              {statusError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-[var(--error)]/40 bg-[var(--error-container)] px-3 py-2 text-xs text-[var(--on-error-container)]"
                >
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{statusError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setStatusModalTenant(null);
                    setExtendOnReactivate(false);
                    setStatusError(null);
                  }}
                  className="rounded-lg border border-[var(--outline-variant)] px-3.5 py-2 text-xs font-medium hover:bg-[var(--surface-container-low)] cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={busyTenantId === statusModalTenant.id || !canApplyStatus}
                  onClick={async () => {
                    setStatusError(null);
                    const chosen = TENANT_STATUS_CARDS.find(c => c.value === selectedStatus);
                    const shouldExtend =
                      selectedStatus === 'active' &&
                      showExpiredReactivateWarning &&
                      extendOnReactivate;
                    const patch = shouldExtend
                      ? { status: 'active' as const, extend_days: 30 }
                      : { status: selectedStatus };
                    const successLabel = shouldExtend
                      ? 'Status diubah ke Aktif dan masa aktif diperpanjang +30 hari.'
                      : `Status diubah ke ${chosen?.label ?? selectedStatus}.`;
                    const result = await patchTenant(
                      statusModalTenant,
                      patch,
                      successLabel,
                      true,
                      { suppressErrorBanner: true }
                    );
                    if (result.ok) {
                      setStatusModalTenant(null);
                      setExtendOnReactivate(false);
                      setStatusError(null);
                    } else if (result.error) {
                      setStatusError(result.error);
                    }
                  }}
                  className="rounded-lg bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-[var(--on-primary)] hover:bg-[var(--primary-hover)] disabled:opacity-50 cursor-pointer"
                >
                  Terapkan Status
                </button>
              </div>
            </div>
          );
        })()}
      </dialog>

      {/* Confirmation Dialogs */}
      <ConfirmDialog
        id="platform-quick-extend-confirm-dialog"
        open={Boolean(quickConfirmState)}
        title="Konfirmasi Perpanjangan Langganan"
        description={
          quickConfirmState
            ? `Perpanjang masa aktif ${quickConfirmState.tenant.name} sebesar ${quickConfirmState.label}?`
            : ''
        }
        details={
          quickConfirmState && (
            <div className="rounded-lg border border-outline-variant bg-surface-container-low p-3 text-xs space-y-1 tabular-nums text-on-surface">
              <div>
                Sebelum: <strong>{formatDateId(quickConfirmState.tenant.subscription.expires_at)}</strong>
              </div>
              <div>
                Sesudah:{' '}
                <strong className="text-success">
                  {formatDateId(
                    computePreviewExpiry(quickConfirmState.tenant, quickConfirmState.days).toISOString()
                  )}
                </strong>
              </div>
            </div>
          )
        }
        confirmLabel="Ya, Perpanjang"
        busy={Boolean(quickConfirmState && busyTenantId === quickConfirmState.tenant.id)}
        onConfirm={async () => {
          if (!quickConfirmState) return;
          const result = await patchTenant(
            quickConfirmState.tenant,
            { extend_days: quickConfirmState.days },
            `Masa aktif diperpanjang ${quickConfirmState.label}.`
          );
          if (result.ok) setQuickConfirmState(null);
        }}
        onCancel={() => setQuickConfirmState(null)}
      />

      <ConfirmDialog
        id="platform-plan-change-confirm-dialog"
        open={Boolean(pendingPlanChange)}
        title="Konfirmasi Perubahan Paket Tenant"
        description={
          pendingPlanChange
            ? `Ubah paket langganan untuk ${pendingPlanChange.tenant.name} dari ${getPlanLimits(pendingPlanChange.tenant.plan_tier).label} ke ${getPlanLimits(pendingPlanChange.nextPlan).label}?`
            : ''
        }
        details={
          pendingPlanChange && (() => {
            const prevLimits = getPlanLimits(pendingPlanChange.tenant.plan_tier);
            const nextLimits = getPlanLimits(pendingPlanChange.nextPlan);
            return (
              <div className="rounded-lg border border-outline-variant bg-surface-container-low p-3 text-xs space-y-1.5 tabular-nums text-on-surface">
                <div className="flex justify-between gap-2">
                  <span className="text-on-surface-variant">Paket</span>
                  <strong>{prevLimits.label} → {nextLimits.label}</strong>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-on-surface-variant">Kuota Cabang</span>
                  <strong>
                    {pendingPlanChange.tenant.outlet_count} dipakai ({prevLimits.maxOutlets} → {nextLimits.maxOutlets})
                  </strong>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-on-surface-variant">Kuota Staf</span>
                  <strong>
                    {pendingPlanChange.tenant.staff_count} dipakai ({prevLimits.maxStaff} → {nextLimits.maxStaff})
                  </strong>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-on-surface-variant">Harga / bln</span>
                  <strong>{formatIdr(prevLimits.priceMonthlyIdr)} → {formatIdr(nextLimits.priceMonthlyIdr)}</strong>
                </div>
              </div>
            );
          })()
        }
        confirmLabel="Ya, Ubah Paket"
        busy={Boolean(pendingPlanChange && busyTenantId === pendingPlanChange.tenant.id)}
        onConfirm={async () => {
          if (!pendingPlanChange) return;
          const nextLabel = getPlanLimits(pendingPlanChange.nextPlan).label;
          const result = await patchTenant(
            pendingPlanChange.tenant,
            { plan_tier: pendingPlanChange.nextPlan },
            `Paket diubah ke ${nextLabel.toUpperCase()}.`
          );
          if (result.ok) setPendingPlanChange(null);
        }}
        onCancel={() => setPendingPlanChange(null)}
      />

      <ConfirmDialog
        id="platform-reset-password-confirm-dialog"
        open={Boolean(pendingResetTenant)}
        title="Buat Link Reset Password Owner?"
        description={
          pendingResetTenant
            ? `Tautan reset password baru akan diterbitkan untuk owner toko ${pendingResetTenant.name}. Tautan reset sebelumnya (jika masih aktif) otomatis dibatalkan.`
            : ''
        }
        confirmLabel="Terbitkan Link Reset"
        tone="danger"
        busy={Boolean(pendingResetTenant && busyTenantId === pendingResetTenant.id)}
        onConfirm={async () => {
          if (!pendingResetTenant) return;
          const target = pendingResetTenant;
          setPendingResetTenant(null);
          await handleGenerateResetLink(target);
        }}
        onCancel={() => setPendingResetTenant(null)}
      />

      <ConfirmDialog
        id="platform-undo-confirm-dialog"
        open={Boolean(pendingUndo)}
        title="Pulihkan Snapshot Sebelumnya?"
        description={
          pendingUndo
            ? `Batalkan perubahan terakhir pada ${pendingUndo.tenantName} dan kembalikan status, paket, serta masa aktif ke snapshot sebelumnya?`
            : ''
        }
        details={
          pendingUndo && (
            <div className="rounded-lg border border-outline-variant bg-surface-container-low p-3 text-xs space-y-1 tabular-nums text-on-surface">
              <div>Status: <strong>{pendingUndo.snapshot.status}</strong></div>
              <div>Paket: <strong>{getPlanLimits(pendingUndo.snapshot.plan_tier).label}</strong></div>
              <div>
                Berakhir:{' '}
                <strong>
                  {formatDateId(pendingUndo.snapshot.subscription_ends_at || pendingUndo.snapshot.trial_ends_at)}
                </strong>
              </div>
              <div>Masa tenggang: <strong>{pendingUndo.snapshot.grace_days} hari</strong></div>
            </div>
          )
        }
        confirmLabel="Ya, Pulihkan"
        busy={Boolean(pendingUndo && busyTenantId === pendingUndo.tenantId)}
        onConfirm={async () => {
          if (!pendingUndo) return;
          const target = pendingUndo;
          setPendingUndo(null);
          await handleUndoLast(target);
        }}
        onCancel={() => setPendingUndo(null)}
      />

      <ConfirmDialog
        id="platform-restore-tenant-confirm-dialog"
        open={Boolean(pendingRestoreTenant)}
        title="Pulihkan Toko dari Arsip?"
        description={
          pendingRestoreTenant
            ? `Pulihkan akun toko ${pendingRestoreTenant.name} kembali ke status Aktif? Data cadangan toko akan tetap utuh dan timer retensi 60 hari akan dibatalkan.`
            : ''
        }
        confirmLabel="Ya, Pulihkan Toko"
        busy={Boolean(pendingRestoreTenant && busyTenantId === pendingRestoreTenant.id)}
        onConfirm={async () => {
          if (!pendingRestoreTenant) return;
          const target = pendingRestoreTenant;
          setPendingRestoreTenant(null);
          await patchTenant(target, { status: 'active' }, 'Toko berhasil dipulihkan ke status Aktif.');
        }}
        onCancel={() => setPendingRestoreTenant(null)}
      />

      <ConfirmDialog
        id="platform-logout-confirm-dialog"
        open={confirmLogoutOpen}
        title="Keluar dari Platform Admin?"
        description="Sesi konsol admin platform Anda akan dicabut dan Anda harus memasukkan kunci rahasia kembali untuk masuk."
        confirmLabel="Keluar"
        tone="danger"
        busy={loggingOut}
        onConfirm={handleLogout}
        onCancel={() => setConfirmLogoutOpen(false)}
      />

      {/* Native <dialog> for Duration Adjustment / Reduction / Manual Expiry Date */}
      <dialog
        ref={durationDialogRef}
        aria-labelledby="duration-dialog-title"
        onClose={() => {
          if (durationModalTenant && busyTenantId === durationModalTenant.id) return;
          setDurationModalTenant(null);
          setConvertTrialToActive(false);
          setDurationWarning(null);
        }}
        {...({
          closedby: durationModalTenant && busyTenantId === durationModalTenant.id ? 'none' : 'any',
        } as Record<string, string>)}
        className="m-auto w-full max-w-md rounded-xl border border-[var(--outline-variant)] bg-[var(--surface-container)] p-6 text-[var(--on-surface)] overscroll-contain backdrop:bg-black/60 backdrop:overflow-hidden backdrop:overscroll-contain"
      >
        {durationModalTenant && (
          <form onSubmit={handleSubmitDuration} className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h1 id="duration-dialog-title" className="text-base font-semibold">
                  Atur / Koreksi Masa Langganan
                </h1>
                <p className="text-xs text-[var(--on-surface-variant)] mt-0.5">
                  {durationModalTenant.name} · Saat ini:{' '}
                  {formatDateId(durationModalTenant.subscription.expires_at)}
                </p>
              </div>
              <button
                type="button"
                aria-label="Tutup dialog atur durasi"
                onClick={() => {
                  setDurationModalTenant(null);
                  setConvertTrialToActive(false);
                  setDurationWarning(null);
                }}
                className="rounded-md p-1 text-[var(--on-surface-variant)] hover:bg-[var(--surface-container-low)] cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="flex rounded-lg border border-[var(--outline-variant)] bg-[var(--surface-container-low)] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => {
                  setDurationMode('days');
                  setDurationWarning(null);
                }}
                className={`flex-1 rounded-md py-1.5 font-medium cursor-pointer ${
                  durationMode === 'days'
                    ? 'bg-[var(--primary)] text-[var(--on-primary)]'
                    : 'text-[var(--on-surface-variant)]'
                }`}
              >
                Tambah / Kurangi Hari
              </button>
              <button
                type="button"
                onClick={() => {
                  setDurationMode('date');
                  setDurationWarning(null);
                }}
                className={`flex-1 rounded-md py-1.5 font-medium cursor-pointer ${
                  durationMode === 'date'
                    ? 'bg-[var(--primary)] text-[var(--on-primary)]'
                    : 'text-[var(--on-surface-variant)]'
                }`}
              >
                Tanggal Manual
              </button>
            </div>

            {durationMode === 'days' ? (
              <div className="space-y-2.5">
                <div className="flex flex-wrap gap-1.5">
                  {[-365, -30, -7, 7, 30, 365].map(preset => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        setAdjustDaysInput(String(preset));
                        setDurationWarning(null);
                      }}
                      className={`rounded-md border px-2.5 py-1 text-xs font-mono cursor-pointer ${
                        preset < 0
                          ? 'border-[var(--error)]/40 text-[var(--error)] hover:bg-[var(--error-container)]'
                          : 'border-[var(--outline-variant)] hover:border-[var(--primary)]'
                      }`}
                    >
                      {preset > 0 ? `+${preset}` : preset} hr
                    </button>
                  ))}
                </div>
                <div className="space-y-1">
                  <label htmlFor="adjust-days-input" className="block text-xs font-medium">
                    Jumlah hari (gunakan tanda minus untuk mengurangi)
                  </label>
                  <input
                    id="adjust-days-input"
                    type="text"
                    inputMode="numeric"
                    value={adjustDaysInput}
                    onChange={e => {
                      const raw = e.target.value;
                      if (/^-?\d*$/.test(raw)) {
                        setAdjustDaysInput(raw);
                        setDurationWarning(null);
                      } else {
                        setDurationWarning('Hanya angka bulat dan tanda minus (-) yang diizinkan.');
                      }
                    }}
                    className="w-full rounded-lg border border-[var(--outline-variant)] bg-[var(--surface-container-low)] px-3 py-2 font-mono text-sm"
                  />
                </div>
                {Number.isInteger(Number(adjustDaysInput)) && Number(adjustDaysInput) !== 0 && (
                  <p className="text-xs text-[var(--on-surface-variant)] tabular-nums">
                    Estimasi tanggal baru:{' '}
                    <strong className="text-[var(--on-surface)]">
                      {formatDateId(
                        computePreviewExpiry(durationModalTenant, Number(adjustDaysInput)).toISOString()
                      )}
                    </strong>
                  </p>
                )}
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="space-y-1">
                  <label htmlFor="manual-expiry-date" className="block text-xs font-medium">
                    Tanggal Berakhir Masa Aktif (WIB)
                  </label>
                  <input
                    id="manual-expiry-date"
                    type="date"
                    value={manualExpiryDate}
                    onChange={e => {
                      setManualExpiryDate(e.target.value);
                      setDurationWarning(null);
                    }}
                    className="w-full rounded-lg border border-[var(--outline-variant)] bg-[var(--surface-container-low)] px-3 py-2 text-sm"
                  />
                </div>
                {durationModalTenant.status === 'trial' && !durationModalTenant.subscription_ends_at && (
                  <label className="flex items-center gap-2 rounded-lg border border-[var(--outline-variant)] bg-[var(--surface-container-low)] px-3 py-2 text-xs font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={convertTrialToActive}
                      onChange={e => setConvertTrialToActive(e.target.checked)}
                      className="accent-[var(--primary)]"
                    />
                    Konversi ke Aktif Berbayar
                  </label>
                )}
              </div>
            )}

            {durationWarning && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-[var(--error)]/40 bg-[var(--error-container)] px-3 py-2 text-xs text-[var(--on-error-container)]"
              >
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{durationWarning}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setDurationModalTenant(null);
                  setConvertTrialToActive(false);
                  setDurationWarning(null);
                }}
                className="rounded-lg border border-[var(--outline-variant)] px-3.5 py-2 text-xs font-medium hover:bg-[var(--surface-container-low)] cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busyTenantId === durationModalTenant.id}
                className="rounded-lg bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-[var(--on-primary)] hover:bg-[var(--primary-hover)] disabled:opacity-50 cursor-pointer"
              >
                Simpan Durasi
              </button>
            </div>
          </form>
        )}
      </dialog>

      <ConfirmDialog
        id="platform-duration-confirm-dialog"
        open={Boolean(pendingDurationConfirm)}
        title={
          pendingDurationConfirm?.isReduction
            ? 'Konfirmasi Pengurangan Masa Aktif'
            : 'Konfirmasi Perubahan Masa Aktif'
        }
        description={pendingDurationConfirm?.summary ?? ''}
        details={
          pendingDurationConfirm && (
            <div className="rounded-lg border border-outline-variant bg-surface-container-low p-3 text-xs space-y-1 tabular-nums text-on-surface">
              <div>
                Sebelum: <strong>{pendingDurationConfirm.beforeLabel}</strong>
              </div>
              <div>
                Sesudah:{' '}
                <strong
                  className={pendingDurationConfirm.isReduction ? 'text-error' : 'text-success'}
                >
                  {pendingDurationConfirm.afterLabel}
                </strong>
              </div>
            </div>
          )
        }
        confirmLabel={pendingDurationConfirm?.isReduction ? 'Ya, Kurangi' : 'Ya, Simpan Durasi'}
        tone={pendingDurationConfirm?.isReduction ? 'danger' : 'primary'}
        busy={Boolean(pendingDurationConfirm && busyTenantId === pendingDurationConfirm.tenant.id)}
        onConfirm={async () => {
          if (!pendingDurationConfirm) return;
          const target = pendingDurationConfirm;
          const result = await patchTenant(
            target.tenant,
            target.patch,
            target.successLabel,
            true,
            { suppressErrorBanner: true }
          );
          setPendingDurationConfirm(null);
          if (result.ok) {
            setDurationModalTenant(null);
            setConvertTrialToActive(false);
            setDurationWarning(null);
          } else if (result.error) {
            setDurationWarning(result.error);
          }
        }}
        onCancel={() => setPendingDurationConfirm(null)}
      />

      {/* Native <dialog> for Permanent Tenant Deletion */}
      <dialog
        ref={deleteDialogRef}
        aria-labelledby="delete-tenant-title"
        onClose={() => {
          if (!deletingTenant) {
            setDeleteModalTenant(null);
            setDeleteError(null);
          }
        }}
        {...({ closedby: deletingTenant ? 'none' : 'any' } as Record<string, string>)}
        className="m-auto w-full max-w-md rounded-xl border border-[var(--error)]/50 bg-[var(--surface-container)] p-6 text-[var(--on-surface)] overscroll-contain backdrop:bg-black/70 backdrop:overflow-hidden backdrop:overscroll-contain"
      >
        {deleteModalTenant && (
          <form onSubmit={handleDeleteTenantPermanent} className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2 text-[var(--error)]">
                <ShieldAlert className="h-5 w-5 shrink-0" aria-hidden="true" />
                <h1 id="delete-tenant-title" className="text-base font-semibold">
                  Hapus Toko Permanen
                </h1>
              </div>
              <button
                type="button"
                disabled={deletingTenant}
                aria-label="Tutup dialog hapus toko"
                onClick={() => {
                  setDeleteModalTenant(null);
                  setDeleteError(null);
                }}
                className="rounded-md p-1 text-[var(--on-surface-variant)] hover:bg-[var(--surface-container-low)] cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="rounded-lg border border-[var(--error)]/30 bg-[var(--error-container)]/50 p-3 text-xs text-[var(--on-error-container)] space-y-1">
              <p className="font-semibold">
                Tindakan ini TIDAK DAPAT dibatalkan.
              </p>
              <p>
                Seluruh {deleteModalTenant.outlet_count} cabang, {deleteModalTenant.staff_count} staf,
                produk, transaksi, member, dan sesi milik{' '}
                <strong>{deleteModalTenant.name}</strong> akan dihapus permanen.
              </p>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="delete-tenant-confirm-slug" className="block text-xs font-medium">
                Ketik slug <span className="font-mono text-[var(--error)]">{deleteModalTenant.slug}</span> untuk konfirmasi:
              </label>
              <input
                id="delete-tenant-confirm-slug"
                type="text"
                autoComplete="off"
                value={deleteConfirmSlug}
                onChange={e => {
                  setDeleteConfirmSlug(e.target.value);
                  setDeleteError(null);
                }}
                placeholder={deleteModalTenant.slug}
                disabled={deletingTenant}
                className="w-full rounded-lg border border-[var(--outline-variant)] bg-[var(--surface-container-low)] px-3 py-2 font-mono text-sm"
              />
            </div>

            {deleteError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-[var(--error)]/40 bg-[var(--error-container)] px-3 py-2 text-xs text-[var(--on-error-container)]"
              >
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{deleteError}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={deletingTenant}
                onClick={() => {
                  setDeleteModalTenant(null);
                  setDeleteError(null);
                }}
                className="rounded-lg border border-[var(--outline-variant)] px-3.5 py-2 text-xs font-medium hover:bg-[var(--surface-container-low)] cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={deletingTenant || deleteConfirmSlug.trim() !== deleteModalTenant.slug}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--error)] px-4 py-2 text-xs font-semibold text-[var(--on-error)] hover:opacity-90 disabled:opacity-40 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                {deletingTenant ? 'Menghapus…' : 'Hapus Permanen'}
              </button>
            </div>
          </form>
        )}
      </dialog>
    </main>
  );
}
