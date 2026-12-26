'use client';

import React, { useState, useCallback } from 'react';
import { Check, Copy, ExternalLink } from 'lucide-react';

const DEFAULT_SUPPORT_EMAIL = 'support@fahinex.com';

export interface SupportEmailLinksProps {
  email?: string;
  subject?: string;
  body?: string;
  compact?: boolean;
}

async function copyEmailToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const input = document.createElement('textarea');
    input.value = text;
    input.setAttribute('readonly', '');
    input.style.position = 'fixed';
    input.style.opacity = '0';
    document.body.appendChild(input);
    input.select();
    const ok = document.execCommand('copy');
    input.remove();
    return ok;
  } catch {
    return false;
  }
}

/**
 * Copyable support email + Gmail Web compose link used on legal pages
 * instead of raw `mailto:` anchors that trigger empty OS app-search dialogs.
 *
 * @param props.email Support address (defaults to `NEXT_PUBLIC_SUPPORT_EMAIL` or `support@fahinex.com`).
 * @param props.subject Optional Gmail compose subject line.
 * @param props.body Optional Gmail compose message body.
 * @param props.compact When true, renders inline compact layout.
 * @example <SupportEmailLinks subject="Pertanyaan Kebijakan Privasi" />
 */
export default function SupportEmailLinks({
  email,
  subject = 'Dukungan Fahinex POS',
  body = '',
  compact = false,
}: SupportEmailLinksProps) {
  const [copied, setCopied] = useState(false);
  const resolvedEmail =
    email?.trim() ||
    (typeof process !== 'undefined' && process.env.NEXT_PUBLIC_SUPPORT_EMAIL?.trim()) ||
    DEFAULT_SUPPORT_EMAIL;

  const gmailHref = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(
    resolvedEmail
  )}&su=${encodeURIComponent(subject)}${body ? `&body=${encodeURIComponent(body)}` : ''}`;

  const handleCopy = useCallback(async () => {
    const ok = await copyEmailToClipboard(resolvedEmail);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  }, [resolvedEmail]);

  return (
    <span className={`inline-flex flex-wrap items-center gap-2 ${compact ? 'text-xs' : 'text-sm'}`}>
      <code className="font-mono font-semibold text-on-surface bg-surface-container-low border border-outline-variant px-2 py-0.5 rounded">
        {resolvedEmail}
      </code>
      <button
        type="button"
        onClick={() => void handleCopy()}
        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-outline-variant bg-surface-container hover:bg-surface-container-high text-on-surface text-xs font-semibold cursor-pointer transition-colors"
      >
        {copied ? (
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
        href={gmailHref}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1 text-xs font-semibold text-primary dark:text-signal-teal hover:underline underline-offset-4"
      >
        <span>Buka Gmail Web</span>
        <ExternalLink size={11} aria-hidden="true" />
      </a>
    </span>
  );
}
