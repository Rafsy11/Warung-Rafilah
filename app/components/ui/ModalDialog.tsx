"use client";

import React, { useEffect, useId, useRef, useCallback } from 'react';
import { X } from 'lucide-react';

let cachedDisplayTransitionSupport: boolean | undefined;

function canTransitionDisplay(): boolean {
  if (cachedDisplayTransitionSupport !== undefined) return cachedDisplayTransitionSupport;
  if (typeof window === 'undefined' || !window.CSS?.supports?.('transition-behavior', 'allow-discrete') || !document.body) {
    return false;
  }
  const probe = document.createElement('div');
  probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
  document.body.appendChild(probe);
  void getComputedStyle(probe).display;
  probe.style.display = 'none';
  cachedDisplayTransitionSupport = getComputedStyle(probe).display === 'block';
  probe.remove();
  return cachedDisplayTransitionSupport;
}

function supportsTopLayerExit(): boolean {
  return typeof window !== 'undefined' && Boolean(window.CSS?.supports?.('overlay', 'auto')) && canTransitionDisplay();
}

export interface ModalDialogProps {
  /** Whether the modal dialog is currently open */
  open: boolean;
  /** Called after the dialog dismisses via Esc, backdrop, close button, or Escape */
  onClose: () => void;
  /** Level-1 modal title rendered inside the dialog header */
  title: string;
  /** Optional short subtitle beneath the modal title */
  subtitle?: string;
  /** Optional leading icon element placed next to the title */
  icon?: React.ReactNode;
  /** Allow Esc / backdrop light-dismiss (set false while submitting to prevent accidental data loss) */
  dismissible?: boolean;
  /** CSS max-width token (e.g. '36rem', '42rem') */
  maxWidth?: string;
  /** Optional sticky footer slot rendered below the scrollable content area */
  footer?: React.ReactNode;
  /** Optional DOM id for the native <dialog> element */
  id?: string;
  /** Optional extra classes on the dialog body wrapper */
  bodyClassName?: string;
  /** Main dialog body contents */
  children: React.ReactNode;
}

/**
 * Accessible native top-layer `<dialog>` modal following Modern Web Guidance:
 * uses `showModal()`, declarative `closedby` with Safari pointer-bounds fallback,
 * `@starting-style` + `allow-discrete` transitions with Firefox/Safari exit fallback,
 * and CSS-only `overscroll-behavior: contain` scroll-chaining prevention.
 *
 * @param props - Dialog visibility, dismiss callback, heading metadata, and body/footer slots.
 * @returns Native `<dialog>` modal element.
 * @example
 * <ModalDialog open={isOpen} onClose={() => setIsOpen(false)} title="Tambah Produk Baru">
 *   <form>...</form>
 * </ModalDialog>
 */
export default function ModalDialog({
  open,
  onClose,
  title,
  subtitle,
  icon,
  dismissible = true,
  maxWidth = '36rem',
  footer,
  id,
  bodyClassName = 'p-5 overflow-y-auto flex-1 min-h-0',
  children,
}: ModalDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const closingRef = useRef(false);
  const titleId = useId();

  const requestAnimatedClose = useCallback(async () => {
    const dialog = dialogRef.current;
    if (!dialog || !dialog.open || closingRef.current) return;
    closingRef.current = true;

    try {
      if (!supportsTopLayerExit()) {
        dialog.setAttribute('data-closing', '');
        const animations = dialog.getAnimations({ subtree: true });
        if (animations.length > 0) {
          await Promise.race([
            Promise.allSettled(animations.map(a => a.finished)),
            new Promise(resolve => setTimeout(resolve, 400)),
          ]);
        }
        if (!dialog.hasAttribute('data-closing')) return;
        dialog.removeAttribute('data-closing');
      }
      if (dialog.open) dialog.close();
    } finally {
      closingRef.current = false;
    }
  }, []);

  // Sync open prop with native top-layer showModal() / animated close
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      dialog.removeAttribute('data-closing');
      closingRef.current = false;
      if (!dialog.open) {
        dialog.showModal();
        // Focus explicit [autofocus] target or first editable form control in dialog body
        // instead of leaving initial keyboard focus on the header close button.
        requestAnimationFrame(() => {
          const bodyEl = bodyRef.current;
          if (!bodyEl || !dialog.open) return;
          const explicitTarget = dialog.querySelector<HTMLElement>('[data-autofocus="true"], [autofocus]');
          if (explicitTarget && !explicitTarget.hasAttribute('disabled')) {
            explicitTarget.focus();
            return;
          }
          const firstField = bodyEl.querySelector<HTMLElement>(
            'input:not([type="hidden"]):not([disabled]):not([readonly]), select:not([disabled]), textarea:not([disabled])'
          );
          firstField?.focus();
        });
      }
    } else if (dialog.open) {
      void requestAnimatedClose();
    }
  }, [open, requestAnimatedClose]);

  // Handle native cancel (Esc / back gesture), close state sync, and Safari light-dismiss fallback
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleCancel = (e: Event) => {
      e.preventDefault();
      if (!dismissible) return;
      void requestAnimatedClose();
    };

    const handleClose = () => {
      dialog.returnValue = '';
      dialog.removeAttribute('data-closing');
      closingRef.current = false;
      onClose();
    };

    dialog.addEventListener('cancel', handleCancel);
    dialog.addEventListener('close', handleClose);

    // Fallback light-dismiss when native HTMLDialogElement.closedBy is unsupported (e.g. Safari)
    let cleanupPointerFallback: (() => void) | undefined;
    if (dismissible && !('closedBy' in HTMLDialogElement.prototype)) {
      const isOutside = (e: PointerEvent) => {
        const r = dialog.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      let pressedOutside = false;
      const onPointerDown = (e: PointerEvent) => {
        pressedOutside = isOutside(e);
      };
      const onPointerUp = (e: PointerEvent) => {
        if (pressedOutside && isOutside(e)) {
          pressedOutside = false;
          void requestAnimatedClose();
        } else {
          pressedOutside = false;
        }
      };
      dialog.addEventListener('pointerdown', onPointerDown);
      dialog.addEventListener('pointerup', onPointerUp);
      cleanupPointerFallback = () => {
        dialog.removeEventListener('pointerdown', onPointerDown);
        dialog.removeEventListener('pointerup', onPointerUp);
      };
    }

    return () => {
      dialog.removeEventListener('cancel', handleCancel);
      dialog.removeEventListener('close', handleClose);
      cleanupPointerFallback?.();
    };
  }, [dismissible, onClose, requestAnimatedClose]);

  const closedByAttr = { closedby: dismissible ? 'any' : 'none' } as Record<string, string>;

  return (
    <dialog
      ref={dialogRef}
      id={id}
      aria-labelledby={titleId}
      className="app-modal-dialog"
      style={{ '--modal-max-w': maxWidth } as React.CSSProperties}
      {...closedByAttr}
    >
      <header className="flex items-start justify-between gap-3 px-5 py-4 border-b border-outline-variant bg-surface-container-lowest shrink-0">
        <div className="flex items-start gap-2.5 min-w-0">
          {icon && (
            <span className="text-on-surface-variant flex items-center justify-center shrink-0 mt-0.5" aria-hidden="true">
              {icon}
            </span>
          )}
          <div className="min-w-0">
            <h2
              id={titleId}
              title={typeof title === 'string' ? title : undefined}
              className="font-heading text-base font-semibold text-on-surface leading-snug break-words line-clamp-2"
            >
              {title}
            </h2>
            {subtitle && (
              <p className="text-xs text-on-surface-variant mt-0.5 leading-snug break-words">
                {subtitle}
              </p>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={() => { if (dismissible) void requestAnimatedClose(); }}
          disabled={!dismissible}
          aria-label="Tutup dialog"
          title="Tutup [Esc]"
          className="p-2 rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0 flex items-center justify-center"
        >
          <X size={18} aria-hidden="true" />
        </button>
      </header>

      <div ref={bodyRef} className={bodyClassName}>
        {open ? children : null}
      </div>

      {footer && (
        <footer className="px-5 py-3.5 border-t border-outline-variant bg-surface-container-low shrink-0 flex flex-wrap items-center justify-end gap-2.5">
          {footer}
        </footer>
      )}
    </dialog>
  );
}
