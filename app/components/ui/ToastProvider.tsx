'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
} from 'react';
import { Toaster, toast } from '@/components/ui/toast';
import {
  DEFAULT_TOAST_DURATION_MS,
  MAX_DEFERRED_TOASTS,
  TOAST_DEDUPE_WINDOW_MS,
  getDefaultToastDuration,
  type ToastAction,
  type ToastType,
} from '@/lib/toast/toastQueue';

export { toast };
export type { ToastAction, ToastType };

export interface ShowToastOptions {
  title?: string;
  durationMs?: number | null;
  action?: ToastAction;
  priority?: 'low' | 'high';
}

export interface ToastContextValue {
  showToast: (msg: string, type?: ToastType, options?: ShowToastOptions) => string;
  dismissToast: (id: string) => void;
}

interface DeferredEntry {
  id: string;
  title?: string;
  msg: string;
  type: ToastType;
  timeout: number;
  priority: 'low' | 'high';
  action?: ToastAction;
  createdAt: number;
}

interface LastShownEntry {
  id: string;
  title: string;
  msg: string;
  type: ToastType;
  createdAt: number;
}

const MODAL_SELECTOR = 'dialog[open], [role="dialog"][aria-modal="true"]';
let deferredIdCounter = 0;

const ToastContext = createContext<ToastContextValue>({
  showToast: () => '',
  dismissToast: () => {},
});

function hasOpenModal(): boolean {
  if (typeof document === 'undefined') return false;
  return Boolean(document.querySelector(MODAL_SELECTOR));
}

function resolveTimeoutMs(type: ToastType, durationMs: number | null | undefined): number {
  const effective = durationMs !== undefined ? durationMs : getDefaultToastDuration(type);
  if (effective === null || effective <= 0) {
    return 0;
  }
  return effective;
}

/**
 * Returns the toast notification API (`showToast`, `dismissToast`) backed by shadcn/ui Base UI Toast.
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
 * Application toast provider bridging legacy `useToast().showToast()` calls to the
 * shadcn/ui Base UI `<Toaster />`, preserving consecutive deduplication, modal deferral,
 * auto-dismiss defaults (`success`/`info` 5s, `warning` 6s, `error` 7s), and persistent `loading` states.
 *
 * @param props - Children wrapped inside the toast notification context.
 * @returns Provider element containing `<Toaster limit={3} timeout={5000}>`.
 * @example
 * <ToastProvider>{children}</ToastProvider>
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const deferredRef = useRef<DeferredEntry[]>([]);
  const lastShownRef = useRef<LastShownEntry | null>(null);
  const observerRef = useRef<MutationObserver | null>(null);

  const pushToBaseUi = useCallback(
    (entry: Omit<DeferredEntry, 'id'> & { id?: string }): string => {
      let assignedId = entry.id ?? '';
      const addOptions = {
        ...(entry.id ? { id: entry.id } : {}),
        ...(entry.title ? { title: entry.title } : {}),
        description: entry.msg,
        type: entry.type,
        timeout: entry.timeout,
        priority: entry.priority,
        ...(entry.action
          ? {
              actionProps: {
                children: entry.action.label,
                onClick: () => {
                  const fn = entry.action?.onClick;
                  if (assignedId) {
                    toast.close(assignedId);
                  }
                  fn?.();
                },
              },
            }
          : {}),
        onRemove: () => {
          if (lastShownRef.current?.id === assignedId) {
            lastShownRef.current = null;
          }
        },
      };

      assignedId = toast.add(addOptions);
      lastShownRef.current = {
        id: assignedId,
        title: entry.title ?? '',
        msg: entry.msg,
        type: entry.type,
        createdAt: entry.createdAt,
      };
      return assignedId;
    },
    []
  );

  const disconnectObserver = useCallback(() => {
    if (observerRef.current) {
      observerRef.current.disconnect();
      observerRef.current = null;
    }
  }, []);

  const flushDeferred = useCallback(() => {
    if (hasOpenModal() || deferredRef.current.length === 0) return;

    const batch = deferredRef.current;
    deferredRef.current = [];
    disconnectObserver();

    for (const item of batch) {
      const last = lastShownRef.current;
      if (
        last &&
        last.title === (item.title ?? '') &&
        last.msg === item.msg &&
        last.type === item.type &&
        item.createdAt - last.createdAt <= TOAST_DEDUPE_WINDOW_MS
      ) {
        toast.update(last.id, {
          ...(item.title ? { title: item.title } : {}),
          description: item.msg,
          type: item.type,
          timeout: item.timeout,
          priority: item.priority,
          ...(item.action
            ? {
                actionProps: {
                  children: item.action.label,
                  onClick: () => {
                    const fn = item.action?.onClick;
                    toast.close(last.id);
                    fn?.();
                  },
                },
              }
            : {}),
        });
        last.createdAt = item.createdAt;
        continue;
      }
      pushToBaseUi(item);
    }
  }, [disconnectObserver, pushToBaseUi]);

  const ensureObserver = useCallback(() => {
    if (observerRef.current || typeof MutationObserver === 'undefined' || !document.body) {
      return;
    }
    const observer = new MutationObserver(() => {
      flushDeferred();
    });
    observer.observe(document.body, {
      subtree: true,
      attributes: true,
      attributeFilter: ['open', 'aria-modal'],
      childList: true,
    });
    observerRef.current = observer;
  }, [flushDeferred]);

  useEffect(() => disconnectObserver, [disconnectObserver]);

  const showToast = useCallback(
    (msg: string, type: ToastType = 'info', options?: ShowToastOptions): string => {
      const normalizedMsg = msg.trim();
      if (!normalizedMsg) return '';

      const title = options?.title?.trim() || undefined;
      const now = Date.now();
      const timeout = resolveTimeoutMs(type, options?.durationMs);
      const priority = options?.priority ?? (type === 'error' ? 'high' : 'low');
      const modalOpen = hasOpenModal();

      if (modalOpen) {
        const list = deferredRef.current;
        const tail = list[list.length - 1];
        if (
          tail &&
          (tail.title ?? '') === (title ?? '') &&
          tail.msg === normalizedMsg &&
          tail.type === type &&
          now - tail.createdAt <= TOAST_DEDUPE_WINDOW_MS
        ) {
          tail.createdAt = now;
          tail.timeout = timeout;
          tail.priority = priority;
          if (options?.action) {
            tail.action = options.action;
          }
          return tail.id;
        }

        const id = `deferred-toast-${now}-${++deferredIdCounter}`;
        list.push({
          id,
          title,
          msg: normalizedMsg,
          type,
          timeout,
          priority,
          action: options?.action,
          createdAt: now,
        });
        if (list.length > MAX_DEFERRED_TOASTS) {
          list.splice(0, list.length - MAX_DEFERRED_TOASTS);
        }
        ensureObserver();
        return id;
      }

      const last = lastShownRef.current;
      if (
        last &&
        last.title === (title ?? '') &&
        last.msg === normalizedMsg &&
        last.type === type &&
        now - last.createdAt <= TOAST_DEDUPE_WINDOW_MS
      ) {
        toast.update(last.id, {
          ...(title ? { title } : {}),
          description: normalizedMsg,
          type,
          timeout,
          priority,
          ...(options?.action
            ? {
                actionProps: {
                  children: options.action.label,
                  onClick: () => {
                    const fn = options.action?.onClick;
                    toast.close(last.id);
                    fn?.();
                  },
                },
              }
            : {}),
        });
        last.createdAt = now;
        return last.id;
      }

      return pushToBaseUi({
        title,
        msg: normalizedMsg,
        type,
        timeout,
        priority,
        action: options?.action,
        createdAt: now,
      });
    },
    [ensureObserver, pushToBaseUi]
  );

  const dismissToast = useCallback((id: string) => {
    if (!id) return;
    deferredRef.current = deferredRef.current.filter((item) => item.id !== id);
    if (lastShownRef.current?.id === id) {
      lastShownRef.current = null;
    }
    toast.close(id);
  }, []);

  const contextValue = useMemo<ToastContextValue>(
    () => ({
      showToast,
      dismissToast,
    }),
    [showToast, dismissToast]
  );

  return (
    <ToastContext.Provider value={contextValue}>
      <Toaster limit={3} timeout={DEFAULT_TOAST_DURATION_MS}>
        {children}
      </Toaster>
    </ToastContext.Provider>
  );
}
