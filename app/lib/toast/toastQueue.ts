export type ToastType = 'success' | 'error' | 'info' | 'warning' | 'loading';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastItem {
  id: string;
  title?: string;
  msg: string;
  type: ToastType;
  createdAt: number;
  durationMs: number | null;
  action?: ToastAction;
}

export interface ToastQueueState {
  visible: ToastItem[];
  deferred: ToastItem[];
}

export interface EnqueueToastInput {
  id?: string;
  title?: string;
  msg: string;
  type?: ToastType;
  durationMs?: number | null;
  action?: ToastAction;
  now?: number;
}

export const MAX_VISIBLE_TOASTS = 4;
export const MAX_DEFERRED_TOASTS = 8;
export const DEFAULT_TOAST_DURATION_MS = 5000;
export const WARNING_TOAST_DURATION_MS = 6000;
export const ERROR_TOAST_DURATION_MS = 7000;
export const TOAST_DEDUPE_WINDOW_MS = 1200;

let fallbackToastCounter = 0;

/**
 * Creates an empty toast queue state.
 *
 * @returns Initial `ToastQueueState` with empty `visible` and `deferred` arrays.
 * @example
 * const state = createInitialToastState();
 */
export function createInitialToastState(): ToastQueueState {
  return { visible: [], deferred: [] };
}

/**
 * Returns the default auto-dismiss duration for a given toast severity.
 * Only `'loading'` returns `null` so it persists until updated or dismissed;
 * `'warning'` and `'error'` auto-dismiss after slightly longer windows.
 *
 * @param type - Toast severity type.
 * @returns Duration in milliseconds or `null` for persistent loading toasts.
 * @example
 * getDefaultToastDuration('error'); // 7000
 * getDefaultToastDuration('warning'); // 6000
 * getDefaultToastDuration('loading'); // null
 * getDefaultToastDuration('success'); // 5000
 */
export function getDefaultToastDuration(type: ToastType): number | null {
  if (type === 'loading') {
    return null;
  }
  if (type === 'error') {
    return ERROR_TOAST_DURATION_MS;
  }
  if (type === 'warning') {
    return WARNING_TOAST_DURATION_MS;
  }
  return DEFAULT_TOAST_DURATION_MS;
}

/**
 * Formats the accessible announcement string for `ariaNotify` or fallback live regions.
 * Announces only visible message text, appending `". Tindakan tersedia"` only when
 * interactive custom actions beyond the Close button exist.
 *
 * @param msg - Visible toast message text.
 * @param hasCustomActions - Whether the toast contains interactive actions besides Close.
 * @returns Formatted announcement string.
 * @example
 * buildAriaAnnouncement('Transaksi tersimpan'); // 'Transaksi tersimpan'
 * buildAriaAnnouncement('Shift ditutup', true); // 'Shift ditutup. Tindakan tersedia'
 */
export function buildAriaAnnouncement(msg: string, hasCustomActions = false): string {
  const normalized = msg.trim();
  if (!normalized) return '';
  return hasCustomActions ? `${normalized}. Tindakan tersedia` : normalized;
}

function normalizeToastItem(input: EnqueueToastInput): ToastItem | null {
  const msg = input.msg.trim();
  if (!msg) return null;

  const title = input.title?.trim() || undefined;
  const type: ToastType = input.type ?? 'info';
  const createdAt = typeof input.now === 'number' ? input.now : Date.now();
  const durationMs =
    input.durationMs !== undefined ? input.durationMs : getDefaultToastDuration(type);
  const id = input.id ?? `toast-${createdAt}-${++fallbackToastCounter}`;

  return {
    id,
    ...(title ? { title } : {}),
    msg,
    type,
    createdAt,
    durationMs,
    ...(input.action ? { action: input.action } : {}),
  };
}

function appendWithDedupeAndCap(
  list: ToastItem[],
  item: ToastItem,
  maxItems: number
): { nextList: ToastItem[]; added: boolean } {
  const last = list[list.length - 1];
  if (
    last &&
    (last.title ?? '') === (item.title ?? '') &&
    last.msg === item.msg &&
    last.type === item.type &&
    item.createdAt - last.createdAt <= TOAST_DEDUPE_WINDOW_MS
  ) {
    const updatedLast: ToastItem = {
      ...last,
      createdAt: item.createdAt,
      durationMs: item.durationMs,
      ...(item.action ? { action: item.action } : {}),
    };
    return {
      nextList: [...list.slice(0, -1), updatedLast],
      added: false,
    };
  }

  const next = [...list, item];
  const capped = next.length > maxItems ? next.slice(next.length - maxItems) : next;
  return { nextList: capped, added: true };
}

/**
 * Enqueues a toast directly into the visible stack, deduplicating identical
 * consecutive toasts within `TOAST_DEDUPE_WINDOW_MS` and capping at `MAX_VISIBLE_TOASTS`.
 *
 * @param state - Current toast queue state.
 * @param input - Toast message, severity, and optional timing overrides.
 * @returns Updated `ToastQueueState`.
 * @example
 * const next = enqueueToast(createInitialToastState(), { msg: 'Berhasil', type: 'success' });
 */
export function enqueueToast(
  state: ToastQueueState,
  input: EnqueueToastInput
): ToastQueueState {
  const item = normalizeToastItem(input);
  if (!item) return state;

  const { nextList } = appendWithDedupeAndCap(state.visible, item, MAX_VISIBLE_TOASTS);
  return {
    visible: nextList,
    deferred: state.deferred,
  };
}

/**
 * Dismisses a toast by ID from visible (and deferred) queues.
 *
 * @param state - Current toast queue state.
 * @param id - Target toast identifier.
 * @returns Updated `ToastQueueState` without the dismissed toast.
 * @example
 * const next = dismissToast(state, 'toast-1');
 */
export function dismissToast(state: ToastQueueState, id: string): ToastQueueState {
  const nextVisible = state.visible.filter((t) => t.id !== id);
  const nextDeferred = state.deferred.filter((t) => t.id !== id);

  if (
    nextVisible.length === state.visible.length &&
    nextDeferred.length === state.deferred.length
  ) {
    return state;
  }

  return {
    visible: nextVisible,
    deferred: nextDeferred,
  };
}

/**
 * Enqueues a toast into `visible` if no modal dialog is open, or buffers it
 * into `deferred` while a modal/dialog is active so background toasts are never missed.
 *
 * @param state - Current toast queue state.
 * @param input - Toast payload.
 * @param isModalOpen - Whether a modal dialog is currently open.
 * @returns Updated `ToastQueueState`.
 * @example
 * const next = deferOrEnqueueToast(state, { msg: 'Tersimpan', type: 'success' }, true);
 */
export function deferOrEnqueueToast(
  state: ToastQueueState,
  input: EnqueueToastInput,
  isModalOpen: boolean
): ToastQueueState {
  if (!isModalOpen) {
    return enqueueToast(state, input);
  }

  const item = normalizeToastItem(input);
  if (!item) return state;

  const { nextList } = appendWithDedupeAndCap(state.deferred, item, MAX_DEFERRED_TOASTS);
  return {
    visible: state.visible,
    deferred: nextList,
  };
}

/**
 * Flushes all deferred toasts into the visible stack once modal dialogs close.
 *
 * @param state - Current toast queue state containing deferred items.
 * @returns Object with `nextState` and the `flushed` items that entered `visible`.
 * @example
 * const { nextState, flushed } = flushDeferredToasts(state);
 */
export function flushDeferredToasts(state: ToastQueueState): {
  nextState: ToastQueueState;
  flushed: ToastItem[];
} {
  if (state.deferred.length === 0) {
    return { nextState: state, flushed: [] };
  }

  let visible = state.visible;
  const flushed: ToastItem[] = [];

  for (const item of state.deferred) {
    const result = appendWithDedupeAndCap(visible, item, MAX_VISIBLE_TOASTS);
    visible = result.nextList;
    if (result.added) {
      flushed.push(item);
    }
  }

  return {
    nextState: { visible, deferred: [] },
    flushed,
  };
}
