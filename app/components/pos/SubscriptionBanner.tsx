'use client';

import React, { useState, useCallback } from 'react';
import { Clock, AlertTriangle, ShieldAlert, Download, Loader2, Mail, Headphones } from 'lucide-react';
import type { TenantSubscriptionSummary } from '@/lib/saas/plans';
import { useStoreSettings } from '@/components/providers/StoreSettingsProvider';
import SupportContactModal from '@/components/pos/SupportContactModal';

export interface SubscriptionBannerProps {
  subscription: TenantSubscriptionSummary | null | undefined;
}

const ACTIVE_REMINDER_THRESHOLD_DAYS = 7;

function formatDateId(iso: string | null): string {
  if (!iso) return 'tanggal tidak diketahui';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return 'tanggal tidak diketahui';
  try {
    return parsed.toLocaleDateString('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return parsed.toISOString().slice(0, 10);
  }
}

/**
 * Compact, non-intrusive subscription lifecycle status banner rendered inside `AppShell`.
 * Displays trial countdown, active renewal reminder (<= 7 days), grace period warning,
 * and expired/suspended/archived notices with direct JSON export and support contact actions.
 *
 * @param props.subscription - Evaluated tenant subscription summary from `/api/auth/me`.
 * @returns Banner element or `null` when no notification is required.
 * @example
 * <SubscriptionBanner subscription={subscription} />
 */
export default function SubscriptionBanner({ subscription }: SubscriptionBannerProps) {
  const { settings: storeSettings } = useStoreSettings();
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const [supportOpen, setSupportOpen] = useState(false);

  const handleExport = useCallback(async () => {
    if (exporting) return;
    setExporting(true);
    setExportError('');
    try {
      const res = await fetch('/api/tenant/export', { cache: 'no-store' });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setExportError(body?.error?.message || 'Gagal mengunduh data.');
        return;
      }
      const blob = await res.blob();
      const disposition = res.headers.get('Content-Disposition') || '';
      const match = disposition.match(/filename="([^"]+)"/);
      const filename = match?.[1] || 'Fahinex_Export.json';
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch {
      setExportError('Koneksi terputus saat mengunduh.');
    } finally {
      setExporting(false);
    }
  }, [exporting]);

  if (!subscription) return null;

  const { state, days_remaining: daysRemaining, grace_ends_at: graceEndsAt, expires_at: expiresAt, plan_label: planLabel } =
    subscription;

  if (state === 'active' && (daysRemaining === null || daysRemaining > ACTIVE_REMINDER_THRESHOLD_DAYS)) {
    return null;
  }

  if (state === 'trial') {
    const label =
      daysRemaining === null
        ? `Masa uji coba aktif · Paket ${planLabel}`
        : `Masa uji coba: ${daysRemaining} hari tersisa`;
    return (
      <div
        id="subscription-banner"
        role="status"
        className="print-hidden shrink-0 w-full px-3 sm:px-5 py-1.5 bg-surface-container-low border-b border-outline-variant flex flex-wrap items-center justify-between gap-2 text-xs text-on-surface-variant"
      >
        <div className="flex items-center gap-2 min-w-0">
          <Clock size={14} className="text-signal-teal shrink-0" aria-hidden="true" />
          <span className="font-medium text-on-surface tabular-nums leading-snug">{label}</span>
          {expiresAt && (
            <span className="hidden sm:inline text-on-surface-variant">
              (hingga {formatDateId(expiresAt)})
            </span>
          )}
        </div>
        <button
          id="btn-banner-contact-admin"
          type="button"
          onClick={() => setSupportOpen(true)}
          className="inline-flex items-center gap-1 font-medium text-primary dark:text-signal-teal hover:underline underline-offset-4 shrink-0 cursor-pointer"
        >
          <Headphones size={12} aria-hidden="true" />
          <span>Hubungi admin</span>
        </button>
        <SupportContactModal
          open={supportOpen}
          onClose={() => setSupportOpen(false)}
          storeName={storeSettings.store_name || 'Toko Fahinex'}
          subscription={subscription}
        />
      </div>
    );
  }

  if (state === 'active') {
    return (
      <div
        id="subscription-banner"
        role="status"
        className="print-hidden shrink-0 w-full px-3 sm:px-5 py-1.5 bg-surface-container-low border-b border-outline-variant flex flex-wrap items-center justify-between gap-2 text-xs text-on-surface-variant"
      >
        <div className="flex items-center gap-2 min-w-0">
          <Clock size={14} className="text-on-surface-variant shrink-0" aria-hidden="true" />
          <span className="tabular-nums">
            Paket <strong className="text-on-surface">{planLabel}</strong> berakhir dalam{' '}
            <strong className="text-on-surface">{daysRemaining} hari</strong>
            {expiresAt ? ` (${formatDateId(expiresAt)})` : ''}.
          </span>
        </div>
        <button
          type="button"
          onClick={() => setSupportOpen(true)}
          className="font-medium text-primary dark:text-signal-teal hover:underline underline-offset-4 shrink-0 cursor-pointer"
        >
          Perpanjang
        </button>
        <SupportContactModal
          open={supportOpen}
          onClose={() => setSupportOpen(false)}
          storeName={storeSettings.store_name || 'Toko Fahinex'}
          subscription={subscription}
        />
      </div>
    );
  }

  if (state === 'grace') {
    const endLabel = formatDateId(graceEndsAt ?? expiresAt);
    return (
      <div
        id="subscription-banner"
        role="alert"
        className="print-hidden shrink-0 w-full px-3 sm:px-5 py-2 bg-warning-container text-on-warning-container border-b border-warning/30 flex flex-wrap items-center justify-between gap-2 text-xs"
      >
        <div className="flex items-center gap-2 min-w-0">
          <AlertTriangle size={14} className="shrink-0" aria-hidden="true" />
          <span className="font-medium">
            Masa tenggang berakhir pada <strong className="tabular-nums">{endLabel}</strong>. Segera perpanjang agar akses kasir tidak terhenti.
          </span>
        </div>
        <button
          type="button"
          onClick={() => setSupportOpen(true)}
          className="inline-flex items-center gap-1.5 font-semibold underline underline-offset-4 shrink-0 cursor-pointer"
        >
          <Mail size={13} aria-hidden="true" />
          <span>Perpanjang</span>
        </button>
        <SupportContactModal
          open={supportOpen}
          onClose={() => setSupportOpen(false)}
          storeName={storeSettings.store_name || 'Toko Fahinex'}
          subscription={subscription}
        />
      </div>
    );
  }

  const blockedMessage =
    state === 'suspended'
      ? 'Akun toko sedang ditangguhkan. Akses transaksi dibatasi.'
      : state === 'archived'
        ? 'Akun toko telah diarsipkan. Akses transaksi ditutup.'
        : 'Masa uji coba atau langganan toko Anda telah berakhir.';

  return (
    <div
      id="subscription-banner"
      role="alert"
      className="print-hidden shrink-0 w-full px-3 sm:px-5 py-2 bg-error-container text-on-error-container border-b border-error/30 flex flex-wrap items-center justify-between gap-2 text-xs"
    >
      <div className="flex items-center gap-2 min-w-0">
        <ShieldAlert size={14} className="shrink-0" aria-hidden="true" />
        <span className="font-semibold">{blockedMessage}</span>
        {exportError && <span className="font-normal opacity-90">({exportError})</span>}
      </div>
      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <button
          id="btn-banner-export-data"
          type="button"
          disabled={exporting}
          onClick={() => void handleExport()}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-error/35 bg-surface-container-lowest/80 text-on-surface hover:bg-surface-container-lowest font-semibold cursor-pointer transition-colors disabled:opacity-60"
        >
          {exporting ? (
            <Loader2 size={12} className="animate-spin" aria-hidden="true" />
          ) : (
            <Download size={12} aria-hidden="true" />
          )}
          <span>Ekspor JSON</span>
        </button>
        <button
          type="button"
          onClick={() => setSupportOpen(true)}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-error text-on-error font-semibold hover:opacity-90 transition-opacity cursor-pointer"
        >
          <Mail size={12} aria-hidden="true" />
          <span>Hubungi Dukungan</span>
        </button>
      </div>
      <SupportContactModal
        open={supportOpen}
        onClose={() => setSupportOpen(false)}
        storeName={storeSettings.store_name || 'Toko Fahinex'}
        subscription={subscription}
      />
    </div>
  );
}
