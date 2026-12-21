/**
 * Offline-First POS persistence adapter.
 * - Inside Tauri v2 desktop (`isTauriDesktop()`), delegates all outbox persistence & sync
 *   authoritatively to Rust SQLite WAL (`outbox_*` IPC commands) to prevent split-brain.
 * - In plain web browsers, uses IndexedDB (with memory fallback), strictly partitioned by
 *   `${tenantId}:${outletId}`.
 * Stores non-sensitive operational snapshots only (catalog, active discounts, CASH outbox) —
 * never stores session tokens, cookies, passwords, or sensitive PII.
 */

import type { Discount } from '@/types/api';
import { jakartaDate } from '@/lib/date';
import {
  isTauriDesktop,
  outboxDeleteSale,
  outboxEnqueueSale,
  outboxListSales,
  outboxRequeueEntry,
  type OutboxEntryRecord,
} from '@/lib/desktop/tauri-bridge';

const IDB_NAME = 'fahinex-pos-offline-v1';
const IDB_VERSION = 1;
const STORE_CATALOG = 'catalog';
const STORE_DISCOUNTS = 'discounts';
const STORE_OUTBOX = 'sales_outbox';
const OUTBOX_SCOPE_INDEX = 'by_scope';

export type OfflineOutboxStatus = 'queued' | 'syncing' | 'conflict' | 'synced' | 'dead_letter';

export interface OfflineCatalogProduct {
  id: string;
  barcode: string;
  name: string;
  sell_price: string;
  cost_price?: string;
  stock_qty: string;
  auto_convert_stock?: number;
  effective_stock?: number;
  unit?: string;
  category?: string;
}

export interface OfflineSaleItemPayload {
  product_id?: string;
  is_manual: boolean;
  custom_name?: string;
  quantity: number;
  unit_price: number;
  subtotal: number;
  barcode?: string;
  name?: string;
}

export interface OfflineSaleOutboxEntry {
  checkout_key: string;
  scopeKey: string;
  offline_receipt_code: string;
  created_at: string;
  status: OfflineOutboxStatus;
  attempts: number;
  last_error?: string;
  conflict_code?: string;
  payload: {
    checkout_key: string;
    total_amount: number;
    discount: number;
    payment_method: 'CASH';
    payment_received: number;
    change_given: number;
    items: OfflineSaleItemPayload[];
    customer_id?: string | null;
    redeem_loyalty_reward?: boolean;
  };
  receipt_snapshot: {
    cashier: string;
    items: Array<{ name: string; qty: number; unit_price: number; subtotal: number }>;
    total: number;
    discount: number;
    payment_received: number;
    change: number;
  };
}

interface ScopedSnapshot<T> {
  scopeKey: string;
  items: T[];
  updatedAt: number;
}

// Graceful in-memory fallback when IndexedDB is unavailable (SSR / strict private mode / Node tests)
const memoryCatalog = new Map<string, ScopedSnapshot<OfflineCatalogProduct>>();
const memoryDiscounts = new Map<string, ScopedSnapshot<Discount>>();
const memoryOutbox = new Map<string, OfflineSaleOutboxEntry>();

let dbPromise: Promise<IDBDatabase | null> | null = null;

/**
 * Builds the canonical `${tenantId}:${outletId}` partition key used across offline stores.
 *
 * @param tenantId - Active tenant UUID.
 * @param outletId - Active outlet UUID.
 * @returns Partition key string.
 * @example
 * buildOfflineScopeKey('t-1', 'o-1'); // 't-1:o-1'
 */
export function buildOfflineScopeKey(
  tenantId?: string | null,
  outletId?: string | null
): string {
  const t = typeof tenantId === 'string' ? tenantId.trim() : '';
  const o = typeof outletId === 'string' ? outletId.trim() : '';
  if (!t && !o) return 'default';
  return `${t || 'default'}:${o || 'default'}`;
}

/**
 * Generates a compact 15-character offline receipt reference (`OFF-YYMMDD-XXXX`)
 * safe for 58mm thermal printing while awaiting server synchronization.
 *
 * @param now - Optional timestamp for deterministic testing.
 * @returns Compact offline receipt code.
 * @example
 * generateOfflineReceiptCode(new Date('2026-12-18T10:00:00+07:00')); // 'OFF-261218-A1B2'
 */
export function generateOfflineReceiptCode(now: Date = new Date()): string {
  const isoDate = jakartaDate(now);
  const compactDate = isoDate.slice(2).replaceAll('-', '');
  let suffix = '';
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(2);
    crypto.getRandomValues(bytes);
    suffix = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  } else {
    suffix = Math.floor(Math.random() * 0xffff)
      .toString(16)
      .padStart(4, '0')
      .toUpperCase();
  }
  return `OFF-${compactDate}-${suffix}`;
}

/**
 * Detects whether a thrown error represents a transient network or timeout failure
 * (meaning a CASH sale should safely queue into the offline outbox instead of failing).
 *
 * @param err - Unknown caught exception from `fetch()`.
 * @returns `true` if the error indicates network unavailability or timeout.
 * @example
 * isNetworkCheckoutError(new TypeError('Failed to fetch')); // true
 */
export function isNetworkCheckoutError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  if (err instanceof TypeError) return true;
  if (err instanceof DOMException && (err.name === 'AbortError' || err.name === 'TimeoutError')) {
    return true;
  }
  if (err && typeof err === 'object' && 'name' in err) {
    const name = String((err as { name?: unknown }).name);
    if (name === 'AbortError' || name === 'TimeoutError' || name === 'TypeError') {
      return true;
    }
  }
  return false;
}

export type OutboxReplayClassification = 'synced' | 'conflict' | 'retry';

/**
 * Classifies an HTTP response from replaying a queued offline sale against `POST /api/sales`.
 *
 * @param status - HTTP response status code.
 * @param body - Parsed JSON error/response body (if any).
 * @returns `'synced'` on success/idempotent replay, `'conflict'` on unrecoverable business conflict (`400`/`409`/`422`), or `'retry'` on transient auth/5xx failure.
 * @example
 * classifyOutboxReplayOutcome(409, { error: { code: 'INSUFFICIENT_STOCK' } }); // 'conflict'
 */
export function classifyOutboxReplayOutcome(
  status: number,
  body?: unknown
): OutboxReplayClassification {
  if (status >= 200 && status < 300) {
    return 'synced';
  }
  if (status === 409 || status === 400 || status === 422) {
    const code =
      body && typeof body === 'object' && 'error' in body && body.error && typeof body.error === 'object'
        ? String((body.error as { code?: unknown }).code ?? '')
        : '';
    if (code === 'checkout_in_progress') {
      return 'retry';
    }
    return 'conflict';
  }
  return 'retry';
}

export interface OutboxReplaySubmitResult {
  ok: boolean;
  status: number;
  body?: unknown;
  networkError?: boolean;
}

export interface OutboxReplaySummary {
  syncedKeys: string[];
  conflictKeys: string[];
  retriedKeys: string[];
  stoppedEarly: boolean;
}

/**
 * Replays queued offline CASH sales sequentially in FIFO creation order to preserve
 * inventory deduction order and idempotency via `checkout_key`.
 *
 * @param entries - Outbox entries for the active `${tenantId}:${outletId}` scope.
 * @param submit - Transport callback submitting one entry payload to `POST /api/sales`.
 * @param handlers - Optional persistence callbacks invoked on sync/conflict state changes.
 * @returns Summary of synced, conflicted, and deferred entries.
 * @example
 * const summary = await replayOutboxSequentially(entries, submitFn);
 */
export async function replayOutboxSequentially(
  entries: readonly OfflineSaleOutboxEntry[],
  submit: (entry: OfflineSaleOutboxEntry) => Promise<OutboxReplaySubmitResult>,
  handlers?: {
    onSynced?: (entry: OfflineSaleOutboxEntry) => Promise<void> | void;
    onConflict?: (entry: OfflineSaleOutboxEntry, code: string, message: string) => Promise<void> | void;
    onRetry?: (entry: OfflineSaleOutboxEntry, message: string) => Promise<void> | void;
  }
): Promise<OutboxReplaySummary> {
  const ordered = [...entries]
    .filter(e => e.status === 'queued' || e.status === 'syncing')
    .sort((a, b) => a.created_at.localeCompare(b.created_at));

  const summary: OutboxReplaySummary = {
    syncedKeys: [],
    conflictKeys: [],
    retriedKeys: [],
    stoppedEarly: false,
  };

  for (const entry of ordered) {
    let result: OutboxReplaySubmitResult;
    try {
      result = await submit(entry);
    } catch {
      summary.retriedKeys.push(entry.checkout_key);
      summary.stoppedEarly = true;
      await handlers?.onRetry?.(entry, 'Koneksi terputus saat sinkronisasi.');
      break;
    }

    if (result.networkError) {
      summary.retriedKeys.push(entry.checkout_key);
      summary.stoppedEarly = true;
      await handlers?.onRetry?.(entry, 'Koneksi belum stabil. Sinkronisasi dijeda.');
      break;
    }

    const classification = classifyOutboxReplayOutcome(result.status, result.body);
    if (classification === 'synced') {
      summary.syncedKeys.push(entry.checkout_key);
      await handlers?.onSynced?.(entry);
      continue;
    }

    const parsedBody = result.body as
      | { error?: { code?: string; message?: string } | string; message?: string }
      | undefined;
    const errorCode =
      typeof parsedBody?.error === 'object' && parsedBody?.error?.code
        ? parsedBody.error.code
        : `http_${result.status}`;
    const errorMessage =
      typeof parsedBody?.error === 'string'
        ? parsedBody.error
        : typeof parsedBody?.error === 'object' && parsedBody?.error?.message
        ? parsedBody.error.message
        : parsedBody?.message || `Gagal sinkronisasi (HTTP ${result.status}).`;

    if (classification === 'conflict') {
      summary.conflictKeys.push(entry.checkout_key);
      await handlers?.onConflict?.(entry, errorCode, errorMessage);
      continue;
    }

    summary.retriedKeys.push(entry.checkout_key);
    await handlers?.onRetry?.(entry, errorMessage);
    if (result.status === 401 || result.status === 403 || result.status >= 500) {
      summary.stoppedEarly = true;
      break;
    }
  }

  return summary;
}

function openOfflineDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (dbPromise) {
    return dbPromise;
  }
  dbPromise = new Promise<IDBDatabase | null>(resolve => {
    try {
      const request = indexedDB.open(IDB_NAME, IDB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_CATALOG)) {
          db.createObjectStore(STORE_CATALOG, { keyPath: 'scopeKey' });
        }
        if (!db.objectStoreNames.contains(STORE_DISCOUNTS)) {
          db.createObjectStore(STORE_DISCOUNTS, { keyPath: 'scopeKey' });
        }
        if (!db.objectStoreNames.contains(STORE_OUTBOX)) {
          const outboxStore = db.createObjectStore(STORE_OUTBOX, { keyPath: 'checkout_key' });
          outboxStore.createIndex(OUTBOX_SCOPE_INDEX, 'scopeKey', { unique: false });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
      request.onblocked = () => resolve(null);
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });
  return dbPromise;
}

function idbRequestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function idbTxDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

/**
 * Persists a tenant/outlet catalog snapshot into IndexedDB (with memory fallback).
 */
export async function idbSaveCatalog(
  scopeKey: string,
  items: OfflineCatalogProduct[]
): Promise<void> {
  const snapshot: ScopedSnapshot<OfflineCatalogProduct> = {
    scopeKey,
    items,
    updatedAt: Date.now(),
  };
  memoryCatalog.set(scopeKey, snapshot);
  const db = await openOfflineDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_CATALOG, 'readwrite');
    tx.objectStore(STORE_CATALOG).put(snapshot);
    await idbTxDone(tx);
  } catch {
    // Non-fatal: in-memory fallback remains valid
  }
}

/**
 * Loads the persisted catalog snapshot for a tenant/outlet scope.
 */
export async function idbLoadCatalog(scopeKey: string): Promise<OfflineCatalogProduct[]> {
  const db = await openOfflineDb();
  if (db) {
    try {
      const tx = db.transaction(STORE_CATALOG, 'readonly');
      const row = (await idbRequestToPromise(
        tx.objectStore(STORE_CATALOG).get(scopeKey)
      )) as ScopedSnapshot<OfflineCatalogProduct> | undefined;
      if (row && Array.isArray(row.items)) {
        memoryCatalog.set(scopeKey, row);
        return row.items;
      }
    } catch {
      // Fall back to memory map
    }
  }
  return memoryCatalog.get(scopeKey)?.items ?? [];
}

/**
 * Persists active discounts for a tenant/outlet scope into IndexedDB.
 */
export async function idbSaveDiscounts(scopeKey: string, items: Discount[]): Promise<void> {
  const snapshot: ScopedSnapshot<Discount> = {
    scopeKey,
    items,
    updatedAt: Date.now(),
  };
  memoryDiscounts.set(scopeKey, snapshot);
  const db = await openOfflineDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_DISCOUNTS, 'readwrite');
    tx.objectStore(STORE_DISCOUNTS).put(snapshot);
    await idbTxDone(tx);
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Loads cached active discounts for a tenant/outlet scope.
 */
export async function idbLoadDiscounts(scopeKey: string): Promise<Discount[]> {
  const db = await openOfflineDb();
  if (db) {
    try {
      const tx = db.transaction(STORE_DISCOUNTS, 'readonly');
      const row = (await idbRequestToPromise(
        tx.objectStore(STORE_DISCOUNTS).get(scopeKey)
      )) as ScopedSnapshot<Discount> | undefined;
      if (row && Array.isArray(row.items)) {
        memoryDiscounts.set(scopeKey, row);
        return row.items;
      }
    } catch {
      // Fall back to memory map
    }
  }
  return memoryDiscounts.get(scopeKey)?.items ?? [];
}

function mapRustOutboxRecord(row: OutboxEntryRecord): OfflineSaleOutboxEntry {
  return {
    checkout_key: row.checkout_key,
    scopeKey: row.scope_key,
    offline_receipt_code: row.offline_receipt_code,
    created_at: row.created_at,
    status: row.status,
    attempts: row.attempts,
    last_error: row.last_error ?? undefined,
    conflict_code: row.conflict_code ?? undefined,
    payload: {
      checkout_key: row.payload.checkout_key,
      total_amount: row.payload.total_amount,
      discount: row.payload.discount,
      payment_method: 'CASH',
      payment_received: row.payload.payment_received,
      change_given: row.payload.change_given,
      customer_id: row.payload.customer_id ?? null,
      redeem_loyalty_reward: row.payload.redeem_loyalty_reward ?? false,
      items: row.payload.items.map(item => ({
        product_id: item.product_id ?? undefined,
        is_manual: item.is_manual,
        custom_name: item.custom_name ?? undefined,
        quantity: item.quantity,
        unit_price: item.unit_price,
        subtotal: item.subtotal,
        barcode: item.barcode ?? undefined,
        name: item.name ?? undefined,
      })),
    },
    receipt_snapshot: row.receipt_snapshot,
  };
}

/**
 * Enqueues an offline CASH sale in the authoritative outbox:
 * Rust SQLite WAL when inside Tauri desktop, or IndexedDB in plain web browsers.
 */
export async function idbSaveOfflineSale(entry: OfflineSaleOutboxEntry): Promise<void> {
  if (isTauriDesktop()) {
    await outboxEnqueueSale({
      checkout_key: entry.checkout_key,
      scope_key: entry.scopeKey,
      offline_receipt_code: entry.offline_receipt_code,
      created_at: entry.created_at,
      payload: {
        checkout_key: entry.payload.checkout_key,
        total_amount: entry.payload.total_amount,
        discount: entry.payload.discount,
        payment_method: 'CASH',
        payment_received: entry.payload.payment_received,
        change_given: entry.payload.change_given,
        customer_id: entry.payload.customer_id ?? null,
        redeem_loyalty_reward: Boolean(entry.payload.redeem_loyalty_reward),
        items: entry.payload.items.map(item => ({
          product_id: item.product_id ?? null,
          is_manual: Boolean(item.is_manual),
          custom_name: item.custom_name ?? null,
          quantity: item.quantity,
          unit_price: item.unit_price,
          subtotal: item.subtotal,
          barcode: item.barcode ?? null,
          name: item.name ?? null,
        })),
      },
      receipt_snapshot: entry.receipt_snapshot,
    });
    return;
  }

  memoryOutbox.set(entry.checkout_key, entry);
  const db = await openOfflineDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_OUTBOX, 'readwrite');
    tx.objectStore(STORE_OUTBOX).put(entry);
    await idbTxDone(tx);
  } catch {
    // Keep in memory fallback
  }
}

/**
 * Lists all pending/conflicted offline CASH sales belonging strictly to `scopeKey`.
 */
export async function idbListOfflineSales(scopeKey: string): Promise<OfflineSaleOutboxEntry[]> {
  if (isTauriDesktop()) {
    const rows = await outboxListSales(scopeKey, false);
    return rows.map(mapRustOutboxRecord).sort((a, b) => a.created_at.localeCompare(b.created_at));
  }

  const db = await openOfflineDb();
  if (db) {
    try {
      const tx = db.transaction(STORE_OUTBOX, 'readonly');
      const idx = tx.objectStore(STORE_OUTBOX).index(OUTBOX_SCOPE_INDEX);
      const rows = (await idbRequestToPromise(idx.getAll(scopeKey))) as OfflineSaleOutboxEntry[];
      return rows.sort((a, b) => a.created_at.localeCompare(b.created_at));
    } catch {
      // Fall back to memory map
    }
  }
  return Array.from(memoryOutbox.values())
    .filter(e => e.scopeKey === scopeKey)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
}

/**
 * Requeues a conflicted or dead-letter offline sale entry for another sync attempt.
 */
export async function idbRequeueOfflineSale(checkoutKey: string, scopeKey?: string): Promise<void> {
  if (isTauriDesktop()) {
    await outboxRequeueEntry(checkoutKey);
    return;
  }
  if (!scopeKey) return;
  const entries = await idbListOfflineSales(scopeKey);
  const target = entries.find(e => e.checkout_key === checkoutKey);
  if (!target) return;
  await idbSaveOfflineSale({
    ...target,
    status: 'queued',
    conflict_code: undefined,
    last_error: undefined,
  });
}

/**
 * Deletes a synced or manually resolved offline sale entry by `checkout_key`.
 */
export async function idbDeleteOfflineSale(checkoutKey: string): Promise<void> {
  if (isTauriDesktop()) {
    await outboxDeleteSale(checkoutKey);
    return;
  }

  memoryOutbox.delete(checkoutKey);
  const db = await openOfflineDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_OUTBOX, 'readwrite');
    tx.objectStore(STORE_OUTBOX).delete(checkoutKey);
    await idbTxDone(tx);
  } catch {
    // Ignore
  }
}

/**
 * Clears cached catalog & discount snapshots across all scopes (called on logout to prevent
 * cross-tenant data remnants) while keeping any unsynced scoped outbox records intact.
 */
export async function idbClearCatalogAndDiscounts(): Promise<void> {
  memoryCatalog.clear();
  memoryDiscounts.clear();
  const db = await openOfflineDb();
  if (!db) return;
  try {
    const tx = db.transaction([STORE_CATALOG, STORE_DISCOUNTS], 'readwrite');
    tx.objectStore(STORE_CATALOG).clear();
    tx.objectStore(STORE_DISCOUNTS).clear();
    await idbTxDone(tx);
  } catch {
    // Ignore
  }
}
