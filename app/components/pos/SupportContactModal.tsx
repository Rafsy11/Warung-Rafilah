'use client';

import React, { useState, useCallback } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Headphones,
  Loader2,
  Mail,
  MessageCircle,
  Send,
} from 'lucide-react';
import ModalDialog from '@/components/ui/ModalDialog';
import type { TenantSubscriptionSummary } from '@/lib/saas/plans';

export interface SupportContactModalProps {
  open: boolean;
  onClose: () => void;
  storeName: string;
  subscription?: TenantSubscriptionSummary | null;
}

type ReportCategory = 'bug' | 'billing' | 'account' | 'feature' | 'other';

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
 * In-app support report & contact dialog backed by `POST /api/support/report`,
 * with Gmail Web compose and clipboard fallbacks (no bare `mailto:` triggers).
 *
 * @param props.open Controls native `<dialog>` visibility.
 * @param props.onClose Callback invoked when dismissed.
 * @param props.storeName Active merchant name for ticket context.
 * @param props.subscription Optional subscription summary included in context snippet.
 * @example <SupportContactModal open={open} onClose={close} storeName="Toko Makmur" subscription={sub} />
 */
export default function SupportContactModal({
  open,
  onClose,
  storeName,
  subscription,
}: SupportContactModalProps) {
  const [copiedField, setCopiedField] = useState<'email' | 'info' | null>(null);
  const [category, setCategory] = useState<ReportCategory>('bug');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [submittedTicket, setSubmittedTicket] = useState<{
    ticketRef: string;
    message: string;
  } | null>(null);

  const planLabel = subscription?.plan_label || 'Starter';
  const statusLabel = subscription?.state || 'aktif';
  const expiresLabel = formatDateLabel(subscription?.expires_at);
  const storeInfoSnippet = `Halo Admin Fahinex POS,\n\nNama Toko: ${storeName}\nPaket: ${planLabel}\nStatus: ${statusLabel}\nBerakhir: ${expiresLabel}\n\nKeperluan: ${message || ''}`;

  const gmailHref = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(
    SUPPORT_EMAIL
  )}&su=${encodeURIComponent(subject.trim() || `Dukungan Fahinex POS — ${storeName}`)}&body=${encodeURIComponent(
    storeInfoSnippet
  )}`;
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    if (subject.trim().length < 3) {
      setFormError('Subjek laporan minimal 3 karakter.');
      return;
    }
    if (message.trim().length < 10) {
      setFormError('Detail laporan minimal 10 karakter.');
      return;
    }

    setSubmitting(true);
    try {
      const pageContext =
        typeof window !== 'undefined' ? window.location.pathname : '';
      const res = await fetch('/api/support/report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category,
          subject: subject.trim(),
          message: message.trim(),
          contact_email: contactEmail.trim(),
          page_context: pageContext,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFormError(data?.error?.message || 'Gagal mengirim laporan. Silakan coba lagi.');
        return;
      }
      setSubmittedTicket({
        ticketRef: String(data.ticket_ref || 'SUP'),
        message: String(data.message || 'Laporan berhasil tercatat.'),
      });
      setSubject('');
      setMessage('');
    } catch {
      setFormError('Koneksi bermasalah. Anda juga bisa memakai tautan Gmail Web di bawah.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleClose = () => {
    if (submitting) return;
    setFormError('');
    setSubmittedTicket(null);
    onClose();
  };

  return (
    <ModalDialog
      id="support-contact-dialog"
      open={open}
      onClose={handleClose}
      title="Hubungi Admin & Kirim Laporan"
      subtitle="Kirim kendala langsung ke tim Fahinex atau gunakan Gmail Web."
      icon={<Headphones size={18} aria-hidden="true" />}
      maxWidth="32rem"
      footer={
        <div className="w-full flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            onClick={handleClose}
            disabled={submitting}
            className="px-4 py-2 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-on-surface text-xs font-semibold cursor-pointer transition-colors disabled:opacity-50"
          >
            Tutup
          </button>
          {!submittedTicket && (
            <button
              id="btn-support-submit-report"
              type="submit"
              form="support-report-form"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-primary hover:bg-primary-hover text-on-primary text-xs font-semibold cursor-pointer transition-colors disabled:opacity-50"
            >
              {submitting ? (
                <>
                  <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                  <span>Mengirim...</span>
                </>
              ) : (
                <>
                  <Send size={14} aria-hidden="true" />
                  <span>Kirim Laporan</span>
                </>
              )}
            </button>
          )}
        </div>
      }
    >
      <div className="flex flex-col gap-3.5 text-xs text-on-surface-variant">
        {/* Merchant Context Strip */}
        <div className="rounded-xl border border-outline-variant bg-surface-container-low px-3.5 py-2.5 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="font-semibold text-xs text-on-surface truncate" title={storeName}>
              {storeName}
            </div>
            <div className="text-[0.6875rem] tabular-nums">
              Paket <strong className="text-on-surface">{planLabel}</strong> ·{' '}
              <strong className="text-on-surface uppercase">{statusLabel}</strong>
              {subscription?.expires_at ? ` · s/d ${expiresLabel}` : ''}
            </div>
          </div>
          <button
            id="btn-support-copy-info"
            type="button"
            onClick={() => void handleCopy('info', storeInfoSnippet)}
            className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-outline-variant bg-surface-container-lowest hover:bg-surface-container-high text-on-surface text-[0.6875rem] font-semibold cursor-pointer transition-colors"
          >
            {copiedField === 'info' ? (
              <>
                <Check size={12} className="text-success" aria-hidden="true" />
                <span>Tersalin</span>
              </>
            ) : (
              <>
                <Copy size={12} aria-hidden="true" />
                <span>Salin Info</span>
              </>
            )}
          </button>
        </div>

        {submittedTicket ? (
          <div
            id="support-report-success"
            role="status"
            className="rounded-xl border border-success/35 bg-success-container p-4 flex flex-col gap-2 text-on-success-container"
          >
            <div className="flex items-center gap-2 font-semibold text-sm">
              <CheckCircle2 size={18} className="shrink-0" aria-hidden="true" />
              <span>Laporan Diterima ({submittedTicket.ticketRef})</span>
            </div>
            <p className="text-xs leading-relaxed">{submittedTicket.message}</p>
            <button
              type="button"
              onClick={() => setSubmittedTicket(null)}
              className="self-start mt-1 px-3 py-1.5 rounded-lg bg-surface-container-lowest border border-success/30 text-on-surface text-xs font-semibold cursor-pointer hover:bg-surface-container-high"
            >
              Kirim Laporan Lain
            </button>
          </div>
        ) : (
          <form id="support-report-form" onSubmit={handleSubmit} className="flex flex-col gap-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="flex flex-col gap-1">
                <label htmlFor="support-category" className="text-[0.6875rem] font-semibold text-on-surface">
                  Kategori
                </label>
                <select
                  id="support-category"
                  value={category}
                  onChange={e => setCategory(e.target.value as ReportCategory)}
                  disabled={submitting}
                  className="bg-surface-dim border border-outline-variant rounded-lg px-2.5 py-2 text-xs text-on-surface focus:border-primary outline-none"
                >
                  <option value="bug">Kendala / Bug Aplikasi</option>
                  <option value="billing">Langganan &amp; Pembayaran</option>
                  <option value="account">Akun &amp; Hak Akses</option>
                  <option value="feature">Saran Pengembangan</option>
                  <option value="other">Pertanyaan Umum</option>
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="support-contact-email" className="text-[0.6875rem] font-semibold text-on-surface">
                  Email Balasan (opsional)
                </label>
                <input
                  id="support-contact-email"
                  type="email"
                  value={contactEmail}
                  onChange={e => setContactEmail(e.target.value)}
                  disabled={submitting}
                  placeholder="nama@toko.com"
                  className="bg-surface-dim border border-outline-variant rounded-lg px-2.5 py-2 text-xs text-on-surface focus:border-primary outline-none"
                />
              </div>
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="support-subject" className="text-[0.6875rem] font-semibold text-on-surface">
                Subjek *
              </label>
              <input
                id="support-subject"
                type="text"
                required
                minLength={3}
                maxLength={140}
                value={subject}
                onChange={e => setSubject(e.target.value)}
                disabled={submitting}
                placeholder="Contoh: Printer thermal tidak merespons saat cetak struk"
                className="bg-surface-dim border border-outline-variant rounded-lg px-2.5 py-2 text-xs text-on-surface focus:border-primary outline-none"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="support-message" className="text-[0.6875rem] font-semibold text-on-surface">
                Detail Kendala / Pesan *
              </label>
              <textarea
                id="support-message"
                required
                minLength={10}
                maxLength={2500}
                value={message}
                onChange={e => setMessage(e.target.value)}
                disabled={submitting}
                placeholder="Jelaskan langkah yang terjadi agar tim dapat menindaklanjuti lebih cepat..."
                className="bg-surface-dim border border-outline-variant rounded-lg px-2.5 py-2 text-xs text-on-surface focus:border-primary outline-none h-24 resize-y"
              />
            </div>

            {formError && (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-lg border border-error/30 bg-error-container text-on-error-container p-2.5 text-xs"
              >
                <AlertCircle size={14} className="shrink-0" aria-hidden="true" />
                <span>{formError}</span>
              </div>
            )}
          </form>
        )}

        {/* Alternative Contact Channels (No raw mailto:) */}
        <div className="rounded-xl border border-outline-variant bg-surface-container-low p-3 flex flex-col gap-2">
          <div className="flex items-center gap-1.5 text-on-surface font-semibold text-[0.6875rem]">
            <Mail size={13} className="text-signal-teal shrink-0" aria-hidden="true" />
            <span>Alternatif Kontak Langsung</span>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <code className="font-mono text-[0.6875rem] text-on-surface bg-surface-dim px-2 py-1 rounded border border-outline-variant break-all">
              {SUPPORT_EMAIL}
            </code>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                id="btn-support-copy-email"
                type="button"
                onClick={() => void handleCopy('email', SUPPORT_EMAIL)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-outline-variant bg-surface-container-lowest hover:bg-surface-container-high text-on-surface text-[0.6875rem] font-semibold cursor-pointer"
              >
                {copiedField === 'email' ? (
                  <>
                    <Check size={12} className="text-success" aria-hidden="true" />
                    <span>Tersalin</span>
                  </>
                ) : (
                  <>
                    <Copy size={12} aria-hidden="true" />
                    <span>Salin Email</span>
                  </>
                )}
              </button>
              <a
                id="link-support-gmail-web"
                href={gmailHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-primary dark:text-signal-teal text-[0.6875rem] font-semibold"
              >
                <span>Buka Gmail Web</span>
                <ExternalLink size={11} aria-hidden="true" />
              </a>
            </div>
          </div>
          {whatsappHref && (
            <a
              href={whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-success-container text-on-success-container border border-success/30 text-xs font-semibold hover:opacity-90 transition-opacity"
            >
              <MessageCircle size={14} aria-hidden="true" />
              <span>Chat WhatsApp Admin Fahinex</span>
            </a>
          )}
        </div>
      </div>
    </ModalDialog>
  );
}
