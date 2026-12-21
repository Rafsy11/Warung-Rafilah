'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Check,
  Copy,
  KeyRound,
  Lock,
  LogOut,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { PlanTier, SubscriptionState, TenantSubscriptionSummary } from '@/lib/saas/plans';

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
  const [banner, setBanner] = useState<{ tone: 'success' | 'error'; message: string } | null>(null);

  const [resetModalData, setResetModalData] = useState<ResetLinkPayload | null>(null);
  const [copiedResetUrl, setCopiedResetUrl] = useState(false);
  const resetDialogRef = useRef<HTMLDialogElement | null>(null);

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

    if (res.status === 503) {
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
      if (res.status === 503) {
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
    try {
      await fetch('/api/platform/auth', { method: 'DELETE' });
    } finally {
      setTenants([]);
      setBanner(null);
      setAuthState('unauthenticated');
    }
  }

  async function patchTenant(
    tenant: PlatformTenantRow,
    patch: { plan_tier?: PlanTier; status?: PlatformTenantRow['status']; extend_days?: number },
    successLabel: string
  ) {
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
        return;
      }
      const data = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        throw new Error(data.error?.message || 'Pembaruan tenant gagal.');
      }
      setBanner({ tone: 'success', message: `${tenant.name}: ${successLabel}` });
      await loadTenants();
    } catch (err) {
      setBanner({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Pembaruan tenant gagal.',
      });
    } finally {
      setBusyTenantId(null);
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
        throw new Error(data.error?.message || 'Gagal membuat link reset owner.');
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
        message: err instanceof Error ? err.message : 'Gagal membuat link reset owner.',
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
                Platform Admin Dinonaktifkan (HTTP 503)
              </h1>
              <p className="text-sm text-[var(--on-surface-variant)] leading-relaxed">
                Demi keamanan fail-closed, konsol founder tidak aktif sampai variabel lingkungan{' '}
                <code className="font-mono text-xs px-1.5 py-0.5 rounded bg-[var(--surface-container-low)] border border-[var(--outline-variant)]">
                  PLATFORM_ADMIN_SECRET
                </code>{' '}
                dikonfigurasi minimal <strong>24 karakter</strong> di server produksi.
              </p>
              <div className="rounded-lg border border-[var(--outline-variant)] bg-[var(--surface-container-low)] p-3 font-mono text-xs text-[var(--on-surface)] overflow-x-auto">
                PLATFORM_ADMIN_SECRET=&lt;random-hex-minimal-24-karakter&gt;
              </div>
            </div>
          </div>
        </section>
      </main>
    );
  }

  if (authState === 'unauthenticated') {
    return (
      <main className="min-h-screen bg-[var(--background)] text-[var(--on-background)] flex items-center justify-center p-6">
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
                placeholder="Masukkan PLATFORM_ADMIN_SECRET"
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
          <div className="flex items-center gap-2">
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
              onClick={() => void handleLogout()}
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
            className={`flex items-center justify-between gap-3 rounded-lg border px-4 py-2.5 text-sm ${
              banner.tone === 'success'
                ? 'border-[var(--success)]/30 bg-[var(--success-container)] text-[var(--on-success-container)]'
                : 'border-[var(--error)]/40 bg-[var(--error-container)] text-[var(--on-error-container)]'
            }`}
          >
            <span>{banner.message}</span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              aria-label="Tutup notifikasi"
              className="rounded p-1 hover:bg-black/10 cursor-pointer"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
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
                  const isSuspended = tenant.status === 'suspended';

                  return (
                    <tr key={tenant.id} className="hover:bg-[var(--surface-container-low)]/60">
                      <th scope="row" className="px-4 py-3 font-normal align-top">
                        <div className="font-semibold text-[var(--on-surface)]">{tenant.name}</div>
                        <div className="text-xs text-[var(--on-surface-variant)] font-mono">{tenant.slug}</div>
                        <div className="mt-1 text-xs text-[var(--on-surface-variant)]">
                          {tenant.owner_name || tenant.owner_username || '—'}
                          {tenant.owner_email ? ` · ${tenant.owner_email}` : ''}
                        </div>
                        {tenant.billing_note && (
                          <div className="mt-1 text-xs text-[var(--accent-text)]">{tenant.billing_note}</div>
                        )}
                      </th>
                      <td className="px-4 py-3 align-top">
                        <select
                          aria-label={`Paket untuk ${tenant.name}`}
                          value={tenant.plan_tier}
                          disabled={isBusy}
                          onChange={e =>
                            void patchTenant(
                              tenant,
                              { plan_tier: e.target.value as PlanTier },
                              `Paket diubah ke ${e.target.value.toUpperCase()}.`
                            )
                          }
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
                        {tenant.subscription.days_remaining !== null && (
                          <div className="text-xs text-[var(--on-surface-variant)] tabular-nums">
                            Sisa {tenant.subscription.days_remaining} hari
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
                            disabled={isBusy}
                            onClick={() =>
                              void patchTenant(tenant, { extend_days: 30 }, 'Masa aktif diperpanjang +30 hari.')
                            }
                            className="rounded-md border border-[var(--outline-variant)] bg-[var(--surface-container-low)] px-2.5 py-1 text-xs font-medium hover:border-[var(--primary)] hover:text-[var(--accent-text)] disabled:opacity-50 cursor-pointer"
                          >
                            +30 Hr
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              void patchTenant(tenant, { extend_days: 365 }, 'Masa aktif diperpanjang +1 tahun.')
                            }
                            className="rounded-md border border-[var(--outline-variant)] bg-[var(--surface-container-low)] px-2.5 py-1 text-xs font-medium hover:border-[var(--primary)] hover:text-[var(--accent-text)] disabled:opacity-50 cursor-pointer"
                          >
                            +1 Thn
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              void patchTenant(
                                tenant,
                                { status: isSuspended ? 'active' : 'suspended' },
                                isSuspended
                                  ? 'Tenant diaktifkan kembali.'
                                  : 'Tenant disuspend & seluruh sesi aktif dicabut.'
                              )
                            }
                            className={`rounded-md border px-2.5 py-1 text-xs font-medium disabled:opacity-50 cursor-pointer ${
                              isSuspended
                                ? 'border-[var(--success)]/40 text-[var(--success)] hover:bg-[var(--success-container)]'
                                : 'border-[var(--error)]/40 text-[var(--error)] hover:bg-[var(--error-container)]'
                            }`}
                          >
                            {isSuspended ? 'Aktifkan' : 'Suspend'}
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleGenerateResetLink(tenant)}
                            className="inline-flex items-center gap-1 rounded-md bg-[var(--primary)] px-2.5 py-1 text-xs font-medium text-[var(--on-primary)] hover:bg-[var(--primary-hover)] disabled:opacity-50 cursor-pointer"
                          >
                            <KeyRound className="h-3 w-3" aria-hidden="true" />
                            Reset Owner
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

      {/* Native <dialog> for 1-click Reset Owner Link copy */}
      <dialog
        ref={resetDialogRef}
        aria-labelledby="reset-link-dialog-title"
        onClose={() => setResetModalData(null)}
        className="m-auto w-full max-w-lg rounded-xl border border-[var(--outline-variant)] bg-[var(--surface-container)] p-6 text-[var(--on-surface)] overscroll-contain backdrop:bg-black/60 backdrop:overflow-hidden backdrop:overscroll-contain"
      >
        {resetModalData && (
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h1 id="reset-link-dialog-title" className="text-lg font-semibold">
                  Link Reset Password Owner
                </h1>
                <p className="text-xs text-[var(--on-surface-variant)] mt-0.5">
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
                    Salin Link Reset Owner
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </dialog>
    </main>
  );
}
