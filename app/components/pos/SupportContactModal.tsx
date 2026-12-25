'use client';

import React, { useState, useCallback } from 'react';
import { Check, Copy, ExternalLink, Headphones, Mail, MessageCircle } from 'lucide-react';
import ModalDialog from '@/components/ui/ModalDialog';
import type { TenantSubscriptionSummary } from '@/lib/saas/plans';

export interface SupportContactModalProps {
  open: boolean;
  onClose: () => void;
  storeName: string;
  subscription?: TenantSubscriptionSummary | null;
}

const DEFAULT_SUPPORT_EMAIL = 'support@fahinex.com';
const SUPPORT_EMAIL =
  (typeof process !== 'undefined' && process.env.NEXT_PUBLIC_SUPPORT_EMAIL?.trim()) ||
  DEFAULT_SUPPORT_EMAIL;
const SUPPORT_WHATSAPP =
  (typeof process !== 'undefined' && process.env.NEXT_PUBLIC_SUPPORT_WHATSAPP?.replace(/\D/g, '')) ||
  '';

function formatDateLabel(iso: string | null | undefined): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '—';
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

async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to execCommand below
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

/**
 * In-app support contact dialog replacing raw `mailto:` links that open blank tabs
 * on desktops without a configured mail client.
 *
 * @param props.open Controls native `<dialog>` visibility.
 * @param props.onClose Callback invoked when dismissed.
 * @param props.storeName Active merchant name for context copy.
 * @param props.subscription Optional subscription summary included in support snippet.
 * @example <SupportContactModal open={open} onClose={close} storeName="Toko Makmur" subscription={sub} />
 */
export default function SupportContactModal({
  open,
  onClose,
  storeName,
  subscription,
}: SupportContactModalProps) {
  const [copiedField, setCopiedField] = useState<'email' | 'info' | null>(null);

  const planLabel = subscription?.plan_label || 'Starter';
  const statusLabel = subscription?.state || 'aktif';
  const expiresLabel = formatDateLabel(subscription?.expires_at);
  const storeInfoSnippet = `Halo Admin Fahinex POS,\n\nNama Toko: ${storeName}\nPaket: ${planLabel}\nStatus: ${statusLabel}\nBerakhir: ${expiresLabel}\n\nKeperluan: `;
  const mailtoHref = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(
    `Dukungan Fahinex POS — ${storeName}`
  )}&body=${encodeURIComponent(storeInfoSnippet)}`;
  const whatsappHref = SUPPORT_WHATSAPP
    ? `https://wa.me/${SUPPORT_WHATSAPP}?text=${encodeURIComponent(storeInfoSnippet)}`
    : null;

  const handleCopy = useCallback(async (field: 'email' | 'info', value: string) => {
    const ok = await copyTextSafe(value);
    if (ok) {
      setCopiedField(field);
      setTimeout(() => setCopiedField(prev => (prev === field ? null : prev)), 2000);
    }
  }, []);

  return (
    <ModalDialog
      id="support-contact-dialog"
      open={open}
      onClose={onClose}
      title="Hubungi Admin Fahinex"
      subtitle="Salin email atau info toko untuk perpanjangan paket dan bantuan teknis."
      icon={<Headphones size={18} aria-hidden="true" />}
      maxWidth="28rem"
      footer={
        <button
          type="button"
          onClick={onClose}
          className="px-4 py-2 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-on-surface text-xs font-semibold cursor-pointer transition-colors"
        >
          Tutup
        </button>
      }
    >
      <div className="flex flex-col gap-3.5 text-xs text-on-surface-variant">
        {/* Merchant Context Card */}
        <div className="rounded-xl border border-outline-variant bg-surface-container-low p-3.5 flex flex-col gap-2">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="font-semibold text-sm text-on-surface break-words">{storeName}</div>
              <div className="mt-0.5 tabular-nums">
                Paket <strong className="text-on-surface">{planLabel}</strong> · Status:{' '}
                <strong className="text-on-surface uppercase">{statusLabel}</strong>
              </div>
              {subscription?.expires_at && (
                <div className="mt-0.5 tabular-nums">Berakhir: {expiresLabel}</div>
              )}
            </div>
            <button
              id="btn-support-copy-info"
              type="button"
              onClick={() => void handleCopy('info', storeInfoSnippet)}
              className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-outline-variant bg-surface-container-lowest hover:bg-surface-container-high text-on-surface font-semibold cursor-pointer transition-colors"
            >
              {copiedField === 'info' ? (
                <>
                  <Check size={13} className="text-success" aria-hidden="true" />
                  <span>Tersalin</span>
                </>
              ) : (
                <>
                  <Copy size={13} aria-hidden="true" />
                  <span>Salin Info</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Email Card */}
        <div className="rounded-xl border border-outline-variant bg-surface-container-low p-3.5 flex flex-col gap-2.5">
          <div className="flex items-center gap-2 text-on-surface font-semibold">
            <Mail size={15} className="text-signal-teal shrink-0" aria-hidden="true" />
            <span>Email Dukungan</span>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <code className="font-mono text-xs text-on-surface bg-surface-dim px-2.5 py-1.5 rounded-md border border-outline-variant break-all">
              {SUPPORT_EMAIL}
            </code>
            <button
              id="btn-support-copy-email"
              type="button"
              onClick={() => void handleCopy('email', SUPPORT_EMAIL)}
              className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary hover:bg-primary-hover text-on-primary font-semibold cursor-pointer transition-colors"
            >
              {copiedField === 'email' ? (
                <>
                  <Check size={13} aria-hidden="true" />
                  <span>Email Tersalin</span>
                </>
              ) : (
                <>
                  <Copy size={13} aria-hidden="true" />
                  <span>Salin Email</span>
                </>
              )}
            </button>
          </div>
          <a
            href={mailtoHref}
            className="inline-flex items-center gap-1.5 self-start text-xs font-medium text-primary dark:text-signal-teal hover:underline underline-offset-4"
          >
            <ExternalLink size={12} aria-hidden="true" />
            <span>Buka aplikasi email bawaan (opsional)</span>
          </a>
        </div>

        {/* Optional WhatsApp Admin (shown only when NEXT_PUBLIC_SUPPORT_WHATSAPP is configured) */}
        {whatsappHref && (
          <a
            href={whatsappHref}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-success-container text-on-success-container border border-success/30 text-xs font-semibold hover:opacity-90 transition-opacity"
          >
            <MessageCircle size={15} aria-hidden="true" />
            <span>Chat WhatsApp Admin Fahinex</span>
          </a>
        )}
      </div>
    </ModalDialog>
  );
}
