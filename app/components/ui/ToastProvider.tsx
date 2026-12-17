'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type ReactNode,
} from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import {
  buildAriaAnnouncement,
  createInitialToastState,
  deferOrEnqueueToast,
  dismissToast as reduceDismissToast,
  flushDeferredToasts,
  type ToastAction,
  type ToastItem,
  type ToastQueueState,
  type ToastType,
} from '@/lib/toast/toastQueue';

export type { ToastAction, ToastType };

export interface ShowToastOptions {
  durationMs?: number | null;
  action?: ToastAction;
}

export interface ToastContextValue {
  showToast: (msg: string, type?: ToastType, options?: ShowToastOptions) => void;
  dismissToast: (id: string) => void;
}

interface AriaNotifyDocument extends Document {
  ariaNotify?: (text: string, options?: { priority?: 'normal' | 'high' }) => void;
}

interface TimerTracker {
  timeoutId: number | null;
  remainingMs: number;
  startedAt: number | null;
  paused: boolean;
}

const MODAL_SELECTOR = 'dialog[open], [role="dialog"][aria-modal="true"]';

const ToastContext = createContext<ToastContextValue>({
  showToast: () => {},
  dismissToast: () => {},
});

function supportsPopoverApi(): boolean {
  return (
    typeof HTMLElement !== 'undefined' &&
    Object.hasOwn(HTMLElement.prototype, 'popover')
  );
}

function hasOpenModal(): boolean {
  if (typeof document === 'undefined') return false;
  return Boolean(document.querySelector(MODAL_SELECTOR));
}

function ToastIcon({ type }: { type: ToastType }) {
  switch (type) {
    case 'success':
      return <CheckCircle2 size={18} className="toast-icon toast-icon--success" aria-hidden="true" />;
    case 'warning':
      return <AlertTriangle size={18} className="toast-icon toast-icon--warning" aria-hidden="true" />;
    case 'error':
      return <AlertCircle size={18} className="toast-icon toast-icon--error" aria-hidden="true" />;
    case 'info':
    default:
      return <Info size={18} className="toast-icon toast-icon--info" aria-hidden="true" />;
  }
}

/**
 * Returns the toast notification API (`showToast`, `dismissToast`).
 *
 * @returns `ToastContextValue` from the nearest `ToastProvider`.
 * @example
 * const { showToast } = useToast();
 * showToast('Produk berhasil ditambahkan', 'success');
 */
export function useToast(): ToastContextValue {
  return useContext(ToastContext);
}

/**
 * Accessible Top-Layer toast notification provider using container-level `popover="manual"`,
 * `ariaNotify()` with pre-mounted live-region fallback (zero double announcements),
 * pointer/focus auto-dismiss pause, dismiss focus restoration, and modal dialog suppression.
 *
 * @param props - Children wrapped inside the toast notification context.
 * @returns Provider element with top-layer `.toast-region` and fallback screen-reader live regions.
 * @example
 * <ToastProvider>{children}</ToastProvider>
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [queueState, setQueueState] = useState<ToastQueueState>(createInitialToastState);
  const [politeAnnouncement, setPoliteAnnouncement] = useState('');
  const [assertiveAnnouncement, setAssertiveAnnouncement] = useState('');

  const regionRef = useRef<HTMLDivElement>(null);
  const lastOutsideFocusRef = useRef<HTMLElement | null>(null);
  const closeBtnRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const timersRef = useRef<Map<string, TimerTracker>>(new Map());
  const hoveredIdsRef = useRef<Set<string>>(new Set());
  const focusedIdsRef = useRef<Set<string>>(new Set());
  const announceFrameRef = useRef<number | null>(null);
  const queueRef = useRef<ToastQueueState>(queueState);

  useEffect(() => {
    queueRef.current = queueState;
  }, [queueState]);

  const announce = useCallback((msg: string, type: ToastType, hasAction = false) => {
    if (typeof document === 'undefined') return;
    const text = buildAriaAnnouncement(msg, hasAction);
    if (!text) return;

    const doc = document as AriaNotifyDocument;
    if (typeof doc.ariaNotify === 'function') {
      try {
        doc.ariaNotify(text, { priority: type === 'error' ? 'high' : 'normal' });
      } catch {
        // Ignore browser-specific ariaNotify errors
      }
      return;
    }

    if (announceFrameRef.current !== null) {
      cancelAnimationFrame(announceFrameRef.current);
      announceFrameRef.current = null;
    }

    if (type === 'error') {
      setAssertiveAnnouncement('');
      announceFrameRef.current = requestAnimationFrame(() => {
        setAssertiveAnnouncement(text);
        announceFrameRef.current = null;
      });
    } else {
      setPoliteAnnouncement('');
      announceFrameRef.current = requestAnimationFrame(() => {
        setPoliteAnnouncement(text);
        announceFrameRef.current = null;
      });
    }
  }, []);

  const clearTimer = useCallback((id: string) => {
    const tracker = timersRef.current.get(id);
    if (tracker && tracker.timeoutId !== null) {
      window.clearTimeout(tracker.timeoutId);
    }
    timersRef.current.delete(id);
  }, []);

  const removeToastById = useCallback(
    (id: string) => {
      clearTimer(id);
      hoveredIdsRef.current.delete(id);
      focusedIdsRef.current.delete(id);
      setQueueState((prev) => reduceDismissToast(prev, id));
    },
    [clearTimer]
  );

  const scheduleOrResumeTimer = useCallback(
    (id: string, durationMs: number | null) => {
      if (durationMs === null || durationMs <= 0) return;

      const isBlocked =
        hoveredIdsRef.current.has(id) || focusedIdsRef.current.has(id);

      let tracker = timersRef.current.get(id);
      if (!tracker) {
        tracker = {
          timeoutId: null,
          remainingMs: durationMs,
          startedAt: null,
          paused: isBlocked,
        };
        timersRef.current.set(id, tracker);
      }

      if (isBlocked) {
        if (tracker.timeoutId !== null) {
          window.clearTimeout(tracker.timeoutId);
          tracker.timeoutId = null;
          if (tracker.startedAt !== null) {
            tracker.remainingMs = Math.max(
              0,
              tracker.remainingMs - (Date.now() - tracker.startedAt)
            );
          }
        }
        tracker.startedAt = null;
        tracker.paused = true;
        return;
      }

      if (tracker.timeoutId !== null) return;

      tracker.paused = false;
      tracker.startedAt = Date.now();
      const delay = Math.max(50, tracker.remainingMs);
      tracker.timeoutId = window.setTimeout(() => {
        removeToastById(id);
      }, delay);
    },
    [removeToastById]
  );

  const pauseTimer = useCallback((id: string) => {
    const tracker = timersRef.current.get(id);
    if (!tracker) return;
    if (tracker.timeoutId !== null) {
      window.clearTimeout(tracker.timeoutId);
      tracker.timeoutId = null;
      if (tracker.startedAt !== null) {
        tracker.remainingMs = Math.max(
          0,
          tracker.remainingMs - (Date.now() - tracker.startedAt)
        );
      }
    }
    tracker.startedAt = null;
    tracker.paused = true;
  }, []);

  // Configure container-level popover="manual" once on mount
  useEffect(() => {
    const el = regionRef.current;
    if (!el || !supportsPopoverApi()) return;
    el.setAttribute('popover', 'manual');
  }, []);

  // Toggle Top-Layer popover visibility cleanly as visible toasts appear/clear
  useEffect(() => {
    const el = regionRef.current;
    if (!el) return;

    const hasVisible = queueState.visible.length > 0;
    if (supportsPopoverApi()) {
      if (el.getAttribute('popover') !== 'manual') {
        el.setAttribute('popover', 'manual');
      }
      try {
        const isOpen = el.matches(':popover-open');
        if (hasVisible && !isOpen) {
          el.showPopover();
        } else if (!hasVisible && isOpen) {
          el.hidePopover();
        }
      } catch {
        // Fallback safely if browser throws InvalidStateError during unmount/transition
      }
    }
  }, [queueState.visible.length]);

  // Synchronize auto-dismiss timers with active visible toasts
  useEffect(() => {
    const visibleIds = new Set(queueState.visible.map((t) => t.id));

    for (const existingId of Array.from(timersRef.current.keys())) {
      if (!visibleIds.has(existingId)) {
        clearTimer(existingId);
      }
    }

    for (const toast of queueState.visible) {
      if (toast.durationMs !== null) {
        scheduleOrResumeTimer(toast.id, toast.durationMs);
      }
    }
  }, [queueState.visible, clearTimer, scheduleOrResumeTimer]);

  // Cleanup all timers & animation frames on unmount
  useEffect(() => {
    const timersMap = timersRef.current;
    return () => {
      if (announceFrameRef.current !== null) {
        cancelAnimationFrame(announceFrameRef.current);
      }
      for (const tracker of timersMap.values()) {
        if (tracker.timeoutId !== null) {
          window.clearTimeout(tracker.timeoutId);
        }
      }
      timersMap.clear();
    };
  }, []);

  // Flush deferred toasts as soon as all modal dialogs close
  useEffect(() => {
    if (queueState.deferred.length === 0) return;

    const tryFlush = () => {
      if (hasOpenModal()) return;
      const { nextState, flushed } = flushDeferredToasts(queueRef.current);
      if (nextState !== queueRef.current) {
        queueRef.current = nextState;
        setQueueState(nextState);
        for (const item of flushed) {
          announce(item.msg, item.type, Boolean(item.action));
        }
      }
    };

    tryFlush();

    if (typeof MutationObserver === 'undefined' || !document.body) return;
    const observer = new MutationObserver(() => {
      tryFlush();
    });
    observer.observe(document.body, {
      subtree: true,
      attributes: true,
      attributeFilter: ['open', 'aria-modal'],
      childList: true,
    });

    return () => observer.disconnect();
  }, [queueState.deferred.length, announce]);

  const showToast = useCallback(
    (msg: string, type: ToastType = 'info', options?: ShowToastOptions) => {
      const modalOpen = hasOpenModal();
      const now = Date.now();
      const input = {
        msg,
        type,
        durationMs: options?.durationMs,
        action: options?.action,
        now,
      };

      setQueueState((prev) => {
        const next = deferOrEnqueueToast(prev, input, modalOpen);
        queueRef.current = next;
        return next;
      });

      if (!modalOpen && msg.trim()) {
        announce(msg, type, Boolean(options?.action));
      }
    },
    [announce]
  );

  const handleDismiss = useCallback(
    (id: string) => {
      const currentVisible = queueRef.current.visible;
      const index = currentVisible.findIndex((t) => t.id === id);
      const regionEl = regionRef.current;
      const activeEl =
        typeof document !== 'undefined' ? document.activeElement : null;
      const wasFocusedInsideRegion =
        Boolean(regionEl && activeEl && regionEl.contains(activeEl));

      const remaining = currentVisible.filter((t) => t.id !== id);
      const nextTargetToast: ToastItem | undefined =
        remaining[index] ?? remaining[index - 1] ?? remaining[0];

      removeToastById(id);

      if (wasFocusedInsideRegion) {
        requestAnimationFrame(() => {
          if (nextTargetToast) {
            closeBtnRefs.current.get(nextTargetToast.id)?.focus();
          } else if (lastOutsideFocusRef.current?.isConnected) {
            lastOutsideFocusRef.current.focus();
            lastOutsideFocusRef.current = null;
          } else {
            lastOutsideFocusRef.current = null;
          }
        });
      }
    },
    [removeToastById]
  );

  const handleRegionFocusCapture = useCallback(
    (e: FocusEvent<HTMLDivElement>) => {
      const regionEl = regionRef.current;
      const fromEl = e.relatedTarget;
      if (
        regionEl &&
        fromEl instanceof HTMLElement &&
        !regionEl.contains(fromEl)
      ) {
        lastOutsideFocusRef.current = fromEl;
      }
    },
    []
  );

  const contextValue = useMemo<ToastContextValue>(
    () => ({
      showToast,
      dismissToast: handleDismiss,
    }),
    [showToast, handleDismiss]
  );

  return (
    <ToastContext.Provider value={contextValue}>
      {children}

      {/* Pre-mounted context + ARIA live regions used only when document.ariaNotify is unavailable */}
      <p className="sr-only">Pemberitahuan sistem</p>
      <div aria-live="polite" aria-atomic="true" className="sr-only">
        {politeAnnouncement}
      </div>
      <div aria-live="assertive" aria-atomic="true" className="sr-only">
        {assertiveAnnouncement}
      </div>

      {/* Container-level popover="manual" stack region */}
      <div
        ref={regionRef}
        role="region"
        aria-label="Notifikasi"
        data-open={queueState.visible.length > 0 ? 'true' : undefined}
        onFocusCapture={handleRegionFocusCapture}
        className="toast-region"
      >
        {queueState.visible.map((toast) => (
          <div
            key={toast.id}
            data-toast-type={toast.type}
            className="toast-card"
            onPointerEnter={() => {
              hoveredIdsRef.current.add(toast.id);
              pauseTimer(toast.id);
            }}
            onPointerLeave={() => {
              hoveredIdsRef.current.delete(toast.id);
              scheduleOrResumeTimer(toast.id, toast.durationMs);
            }}
            onFocus={() => {
              focusedIdsRef.current.add(toast.id);
              pauseTimer(toast.id);
            }}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                focusedIdsRef.current.delete(toast.id);
                scheduleOrResumeTimer(toast.id, toast.durationMs);
              }
            }}
          >
            <span className="toast-icon-wrap">
              <ToastIcon type={toast.type} />
            </span>
            <p className="toast-message">{toast.msg}</p>
            {toast.action && (
              <button
                type="button"
                onClick={() => {
                  const fn = toast.action?.onClick;
                  handleDismiss(toast.id);
                  fn?.();
                }}
                className="px-2.5 py-1 rounded-md bg-surface-container-highest hover:bg-primary hover:text-on-primary text-on-surface border border-outline-variant text-xs font-semibold shrink-0 transition-colors cursor-pointer"
              >
                {toast.action.label}
              </button>
            )}
            <button
              ref={(node) => {
                if (node) {
                  closeBtnRefs.current.set(toast.id, node);
                } else {
                  closeBtnRefs.current.delete(toast.id);
                }
              }}
              type="button"
              aria-label="Tutup notifikasi"
              onClick={() => handleDismiss(toast.id)}
              className="toast-close-btn"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
