"use client";

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, Copy, ExternalLink, MessageSquare } from 'lucide-react';
import type { WarungReceiptData } from '@/lib/print/receipt';
import {
  buildWhatsAppReceiptText,
  buildWhatsAppShareUrl,
  normalizeIndonesianPhone,
} from '@/lib/loyalty/whatsapp-receipt';

interface WhatsAppReceiptActionsProps {
  receipt: WarungReceiptData;
  store?: {
    store_name?: string;
    store_address?: string;
    receipt_footer?: string;
  };
  compact?: boolean;
  onToast?: (msg: string, type: 'success' | 'error' | 'info') => void;
}

const COPY_FEEDBACK_DURATION_MS = 2000;

let lastSpokenCopyStatus = '';

function legacyCopyText(text: string): boolean {
  if (typeof document === 'undefined') return false;
  const prevFocus = document.activeElement as HTMLElement | null;
  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  field.style.cssText = 'position:fixed;inset-block-start:0;opacity:0;pointer-events:none';
  document.body.append(field);
  field.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    field.remove();
    prevFocus?.focus?.({ preventScroll: true });
  }
}

/**
 * 1-click WhatsApp (`wa.me`) digital receipt composer & accessible receipt-text copy control.
 * Follows Modern Web Guidance `copy-button` patterns (`command="--copy"` + click fallback,
 * live `role="status"` region outside the button, non-disabled retryable button).
 *
 * @param props.receipt - Retail receipt data to format.
 * @param props.store - Optional store name/address/footer metadata.
 * @param props.compact - Compact single-row layout for modals/reprint lists.
 * @example
 * <WhatsAppReceiptActions receipt={receiptData} store={storeSettings} />
 */
export default function WhatsAppReceiptActions({
  receipt,
  store,
  compact = false,
  onToast,
}: WhatsAppReceiptActionsProps) {
  const uid = useId();
  const phoneInputId = `wa-phone-${uid}`;
  const textTargetId = `wa-receipt-text-${uid}`;

  const [phoneInput, setPhoneInput] = useState(receipt.customer_phone ?? '');
  const [phoneError, setPhoneError] = useState('');
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [statusMessage, setStatusMessage] = useState('');

  const copyBtnRef = useRef<HTMLButtonElement>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const receiptText = useMemo(
    () => buildWhatsAppReceiptText(receipt, store),
    [receipt, store]
  );

  const normalizedPreview = useMemo(
    () => normalizeIndonesianPhone(phoneInput),
    [phoneInput]
  );

  const performCopy = async () => {
    let ok = false;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(receiptText);
        ok = true;
      } else {
        ok = legacyCopyText(receiptText);
      }
    } catch {
      ok = legacyCopyText(receiptText);
    }

    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    setCopyState(ok ? 'copied' : 'failed');

    let msg = ok ? 'Teks struk tersalin' : 'Gagal menyalin struk';
    if (msg === lastSpokenCopyStatus) {
      msg += '\u00A0';
    }
    lastSpokenCopyStatus = msg;
    setStatusMessage('');
    requestAnimationFrame(() => setStatusMessage(msg));

    copyTimerRef.current = setTimeout(() => {
      setCopyState('idle');
      setStatusMessage('');
    }, COPY_FEEDBACK_DURATION_MS);
  };

  // Register Invoker Commands listener when supported, avoiding double execution with onClick fallback
  useEffect(() => {
    const targetEl = document.getElementById(textTargetId);
    if (!targetEl || typeof window === 'undefined' || !('CommandEvent' in window)) return;

    const onCommand = (ev: Event) => {
      const cmdEv = ev as Event & { command?: string };
      if (cmdEv.command === '--copy') {
        void performCopy();
      }
    };
    targetEl.addEventListener('command', onCommand);
    return () => targetEl.removeEventListener('command', onCommand);
  });

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const handleOpenWhatsApp = () => {
    const result = buildWhatsAppShareUrl(phoneInput, receiptText);
    if (!result.ok) {
      setPhoneError(result.error);
      onToast?.(result.error, 'error');
      return;
    }
    setPhoneError('');
    window.open(result.url, '_blank', 'noopener,noreferrer');
    if (result.truncated) {
      onToast?.('Struk panjang diringkas otomatis agar muat di tautan WhatsApp.', 'info');
    }
  };

  const hasInvokerSupport = typeof window !== 'undefined' && 'CommandEvent' in window;

  return (
    <div
      className={`rounded-xl border border-outline-variant bg-surface-container-low ${
        compact ? 'p-3' : 'p-3.5'
      } flex flex-col gap-2.5 text-left`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-on-surface shrink-0">
          <MessageSquare size={14} className="text-success shrink-0" aria-hidden="true" />
          <span>Kirim Struk Digital via WhatsApp</span>
        </div>
        {receipt.customer_name && (
          <span className="text-[0.6875rem] font-medium text-on-surface-variant min-w-0 truncate" title={`Member: ${receipt.customer_name}`}>
            Member: {receipt.customer_name}
          </span>
        )}
      </div>

      {/* Hidden source text for Invoker Commands `--copy` target */}
      <pre id={textTargetId} className="sr-only" aria-hidden="true">
        {receiptText}
      </pre>

      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
        <div className="flex-1 min-w-0">
          <label htmlFor={phoneInputId} className="sr-only">
            Nomor WhatsApp pelanggan
          </label>
          <input
            id={phoneInputId}
            name="whatsapp_phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            value={phoneInput}
            onChange={e => {
              setPhoneInput(e.target.value);
              if (phoneError) setPhoneError('');
            }}
            onKeyDown={e => {
              if (e.key === 'Enter' && normalizedPreview) {
                e.preventDefault();
                handleOpenWhatsApp();
              }
            }}
            placeholder="Nomor WA pelanggan (contoh: 081234567890)"
            aria-invalid={phoneError ? 'true' : 'false'}
            className="w-full bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-xs font-mono text-on-surface placeholder:font-sans placeholder:text-on-surface-variant/60 focus:border-primary outline-none transition-colors"
          />
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleOpenWhatsApp}
            className="min-h-[34px] px-3 py-1.5 rounded-lg bg-success-container hover:bg-success/20 text-on-success-container border border-success/30 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
            title="Buka WhatsApp dengan isi struk siap kirim"
          >
            <ExternalLink size={13} aria-hidden="true" />
            <span>Buka WhatsApp</span>
          </button>

          <span className="relative inline-flex items-center">
            <button
              ref={copyBtnRef}
              type="button"
              {...(hasInvokerSupport
                ? ({ command: '--copy', commandfor: textTargetId } as Record<string, string>)
                : {})}
              onClick={() => {
                if (!hasInvokerSupport) {
                  void performCopy();
                }
              }}
              data-copied={copyState === 'copied' ? '' : undefined}
              data-failed={copyState === 'failed' ? '' : undefined}
              className="min-w-[34px] min-h-[34px] px-2.5 py-1.5 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-xs font-medium text-on-surface inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              title="Salin teks struk ke clipboard"
            >
              {copyState === 'copied' ? (
                <Check size={13} className="text-success shrink-0" aria-hidden="true" />
              ) : (
                <Copy size={13} className="text-on-surface-variant shrink-0" aria-hidden="true" />
              )}
              <span>{copyState === 'copied' ? 'Tersalin' : 'Salin Struk'}</span>
            </button>
            <span
              role="status"
              aria-live="polite"
              className={`sr-only transition-opacity ${statusMessage ? 'opacity-100' : 'opacity-0'}`}
            >
              {statusMessage}
            </span>
          </span>
        </div>
      </div>

      {phoneError && (
        <p role="alert" className="text-[0.6875rem] font-medium text-error">
          {phoneError}
        </p>
      )}
    </div>
  );
}
