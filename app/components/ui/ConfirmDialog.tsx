"use client";

import React from 'react';
import { AlertTriangle, HelpCircle, Loader2 } from 'lucide-react';
import ModalDialog from '@/components/ui/ModalDialog';

export interface ConfirmDialogProps {
  /** Optional DOM id for the underlying native <dialog> */
  id?: string;
  /** Whether the confirmation dialog is currently open */
  open: boolean;
  /** Dialog heading */
  title: string;
  /** Explanation text describing the consequence of confirming */
  description: string;
  /** Primary action button label */
  confirmLabel?: string;
  /** Cancel action button label */
  cancelLabel?: string;
  /** Visual tone: 'danger' for destructive actions, 'primary' for standard confirmations */
  tone?: 'primary' | 'danger';
  /** Disables controls and prevents dismissal while an async action is running */
  busy?: boolean;
  /** Called when the user confirms */
  onConfirm: () => void | Promise<void>;
  /** Called when the user cancels or dismisses */
  onCancel: () => void;
}

/**
 * Reusable accessible confirmation modal built on native top-layer `<ModalDialog>`,
 * replacing blocking browser `window.confirm()` popups.
 *
 * @param props - Dialog visibility, messaging, visual tone, and confirm/cancel handlers.
 * @returns Top-layer confirmation dialog element.
 * @example
 * <ConfirmDialog
 *   open={confirmOpen}
 *   title="Hapus Diskon?"
 *   description="Tindakan ini tidak dapat dibatalkan."
 *   tone="danger"
 *   onConfirm={handleDelete}
 *   onCancel={() => setConfirmOpen(false)}
 * />
 */
export default function ConfirmDialog({
  id,
  open,
  title,
  description,
  confirmLabel = 'Lanjutkan',
  cancelLabel = 'Batal',
  tone = 'primary',
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const isDanger = tone === 'danger';

  return (
    <ModalDialog
      id={id}
      open={open}
      onClose={() => {
        if (!busy) onCancel();
      }}
      title={title}
      icon={
        isDanger ? (
          <AlertTriangle size={18} className="text-error" aria-hidden="true" />
        ) : (
          <HelpCircle size={18} aria-hidden="true" />
        )
      }
      dismissible={!busy}
      maxWidth="26rem"
      footer={
        <>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="px-4 py-2.5 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-on-surface text-xs font-semibold transition-colors cursor-pointer disabled:opacity-40"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            autoFocus
            disabled={busy}
            onClick={() => void onConfirm()}
            className={`px-4 py-2.5 rounded-lg text-xs font-bold transition-colors cursor-pointer flex items-center gap-1.5 disabled:opacity-50 ${
              isDanger
                ? 'bg-error hover:bg-error/90 text-on-error'
                : 'bg-primary hover:bg-primary-hover text-on-primary'
            }`}
          >
            {busy && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
            <span>{confirmLabel}</span>
          </button>
        </>
      }
    >
      <p className="text-sm text-on-surface-variant leading-relaxed break-words">
        {description}
      </p>
    </ModalDialog>
  );
}
