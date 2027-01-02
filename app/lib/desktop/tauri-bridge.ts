/**
 * SSR-safe TypeScript bridge for the Fahinex POS Tauri v2 desktop shell (`com.fahinex.pos`).
 * Communicates with allowlisted Rust IPC commands using Tauri v2 camelCase arg keys
 * and snake_case wire structs.
 */

export type LowSpecModeSetting = 'auto' | 'on' | 'off';
export type PrinterTransport = 'spooler' | 'tcp' | 'serial';
export type ScaleProtocol = 'auto' | 'cas' | 'toledo' | 'generic';
export type CustomerDisplayMode = 'off' | 'serial_vfd' | 'secondary_window';
export type BarcodeCaptureMode = 'wedge' | 'serial' | 'raw_hid';
export type OutboxStatus = 'queued' | 'syncing' | 'conflict' | 'synced' | 'dead_letter';
export type OfflineSyncStatus =
  | 'idle'
  | 'synced'
  | 'partial'
  | 'shift_required'
  | 'auth_required'
  | 'subscription_expired'
  | 'forbidden'
  | 'tenant_suspended'
  | 'offline'
  | 'error';

export interface DesktopSystemProfile {
  os: string;
  arch: string;
  total_ram_mb: number;
  cpu_cores: number;
  is_low_spec_hardware: boolean;
  low_spec_mode_setting: LowSpecModeSetting;
  low_spec_mode_active: boolean;
  app_version: string;
}

export interface DesktopConfig {
  server_url: string;
  low_spec_mode: LowSpecModeSetting;
  printer_transport: PrinterTransport;
  printer_name: string;
  printer_tcp_host: string;
  printer_tcp_port: number;
  printer_serial_port: string;
  printer_baud_rate: number;
  kiosk_mode?: boolean;
  kiosk_always_on_top?: boolean;
  kiosk_hide_decorations?: boolean;
  kiosk_shortcut_guard?: boolean;
  auto_update_enabled?: boolean;
  updater_endpoints?: string[];
  updater_pubkey?: string;
  autostart_enabled?: boolean;
  scale_enabled?: boolean;
  scale_port?: string;
  scale_baud_rate?: number;
  scale_protocol?: ScaleProtocol;
  customer_display_mode?: CustomerDisplayMode;
  customer_display_port?: string;
  customer_display_baud_rate?: number;
  barcode_hid_mode?: BarcodeCaptureMode;
  barcode_serial_port?: string;
  barcode_baud_rate?: number;
  barcode_hid_vid_pid?: string;
}

export interface ServerHealthResult {
  ok: boolean;
  status: number | null;
  message: string;
}

export interface ServerHealthEventPayload {
  reachable: boolean;
  consecutive_failures: number;
  switching_to_offline: boolean;
  status: number;
  message: string;
}

export interface OfflineCartHandoffItem {
  id: string;
  is_manual: boolean;
  barcode: string;
  name: string;
  qty: number;
  price: number;
  subtotal: number;
  base_price?: number | null;
  max_stock?: number | null;
}

export interface OfflineCartHandoffPayload {
  scope_key: string;
  discount: number;
  items: OfflineCartHandoffItem[];
  updated_at_ms?: number;
}

export interface SpoolerPrinterInfo {
  name: string;
  system_name: string;
  is_default: boolean;
  state: string;
}

export interface SerialPortInfo {
  port_name: string;
  description: string;
}

export interface NativePrintersResponse {
  spooler_printers: SpoolerPrinterInfo[];
  serial_ports: SerialPortInfo[];
}

export interface NativePrintResult {
  ok: boolean;
  transport: string;
  target: string;
  bytes_written: number;
}

export type NativePrinterOverride = Partial<
  Pick<
    DesktopConfig,
    | 'printer_transport'
    | 'printer_name'
    | 'printer_tcp_host'
    | 'printer_tcp_port'
    | 'printer_serial_port'
    | 'printer_baud_rate'
  >
>;

export interface OutboxSaleItemPayload {
  product_id?: string | null;
  is_manual: boolean;
  custom_name?: string | null;
  quantity: number;
  unit_price: number;
  subtotal: number;
  barcode?: string | null;
  name?: string | null;
}

export interface OutboxSalePayload {
  checkout_key: string;
  total_amount: number;
  discount: number;
  payment_method: 'CASH';
  payment_received: number;
  change_given: number;
  items: OutboxSaleItemPayload[];
  customer_id?: string | null;
  redeem_loyalty_reward?: boolean;
}

export interface OutboxReceiptSnapshot {
  cashier: string;
  items: Array<{ name: string; qty: number; unit_price: number; subtotal: number }>;
  total: number;
  discount: number;
  payment_received: number;
  change: number;
}

export interface OutboxEnqueueInput {
  checkout_key: string;
  scope_key: string;
  offline_receipt_code: string;
  created_at: string;
  payload: OutboxSalePayload;
  receipt_snapshot: OutboxReceiptSnapshot;
}

export interface OutboxEntryRecord {
  checkout_key: string;
  scope_key: string;
  offline_receipt_code: string;
  created_at: string;
  status: OutboxStatus;
  attempts: number;
  next_retry_at: string | null;
  last_error: string | null;
  conflict_code: string | null;
  payload: OutboxSalePayload;
  receipt_snapshot: OutboxReceiptSnapshot;
  server_sale_id: string | null;
  server_tx_code: string | null;
  updated_at: string;
}

export interface OutboxSummary {
  scope_key: string;
  queued_count: number;
  syncing_count: number;
  conflict_count: number;
  dead_letter_count: number;
  synced_count: number;
}

export interface UpdateCheckResult {
  configured: boolean;
  update_available: boolean;
  current_version: string;
  latest_version: string | null;
  release_notes: string | null;
  pub_date: string | null;
  message: string;
}

export interface UpdateInstallResult {
  installed: boolean;
  version: string;
  restart_required: boolean;
  message: string;
}

export interface KioskState {
  kiosk_mode: boolean;
  kiosk_always_on_top: boolean;
  kiosk_hide_decorations: boolean;
  kiosk_shortcut_guard: boolean;
  is_fullscreen: boolean;
  pin_configured?: boolean;
}

export interface SetKioskModeOptions {
  enabled: boolean;
  alwaysOnTop?: boolean | null;
  hideDecorations?: boolean | null;
  shortcutGuard?: boolean | null;
  pin?: string | null;
}

export interface KioskPinStatus {
  configured: boolean;
}

export interface LogDiagnostics {
  log_dir: string;
  active_log_path: string;
  active_log_bytes: number;
  recent_lines: string[];
  crash_files: string[];
}

export interface LocalCustomerRecord {
  id: string;
  name: string;
  phone: string;
  phone_normalized: string;
  stamp_balance: number;
  lifetime_stamps: number;
  total_visits: number;
  updated_at?: string | null;
}

export interface LocalLoyaltyProgramRecord {
  enabled: boolean;
  program_name: string;
  stamps_target: number;
  min_spend_per_stamp: number;
  reward_discount_amount: number;
  earn_on_redemption: boolean;
  updated_at?: string | null;
}

export interface LocalDailyReportTx {
  checkout_key: string;
  offline_receipt_code: string;
  created_at: string;
  status: OutboxStatus;
  total_amount: number;
  discount: number;
  payable_amount: number;
  cashier: string;
  items_count: number;
  customer_id?: string | null;
}

export interface LocalDailyReportSummary {
  scope_key: string;
  date_wib: string;
  tx_count: number;
  total_cash_sales: number;
  total_discount: number;
  queued_count: number;
  synced_count: number;
  conflict_count: number;
  dead_letter_count: number;
  transactions: LocalDailyReportTx[];
}

export interface ScaleOverride {
  scale_port?: string | null;
  scale_baud_rate?: number | null;
  scale_protocol?: ScaleProtocol | null;
}

export interface ScaleReading {
  weight_kg: number;
  raw_unit: string;
  raw_frame: string;
  stable: boolean;
  protocol: string;
}

export interface CustomerDisplayPayload {
  line1?: string;
  line2?: string;
  item_name?: string | null;
  item_price?: number | null;
  total?: number | null;
  paid?: number | null;
  change?: number | null;
  status?: string | null;
}

export interface MonitorInfo {
  name: string;
  width: number;
  height: number;
  x: number;
  y: number;
  scale_factor: number;
  is_primary: boolean;
}

export interface BarcodeDeviceInfo {
  name: string;
  device_id: string;
  vid_pid?: string | null;
  transport: string;
}

export interface BarcodeOverride {
  barcode_hid_mode?: BarcodeCaptureMode | null;
  barcode_serial_port?: string | null;
  barcode_baud_rate?: number | null;
  barcode_hid_vid_pid?: string | null;
}

export interface LocalScopeInput {
  scope_key: string;
  tenant_id: string;
  outlet_id: string;
  tenant_name: string;
  outlet_name: string;
  user_id: string;
  username: string;
  full_name: string;
  user_role: string;
  last_synced_at?: string | null;
  is_active?: boolean;
  user_email?: string | null;
  plan_tier?: string | null;
  plan_label?: string | null;
  subscription_state?: string | null;
  catalog_expected_total?: number | null;
  catalog_incomplete?: boolean;
}

export type LocalScopeRecord = LocalScopeInput;

export interface PricingTierDto {
  id?: string;
  product_id?: string;
  min_qty: number;
  tier_price: number;
  name: string;
  starts_at?: string | null;
  expires_at?: string | null;
}

export interface ProductDiscountDto {
  id: string;
  name: string;
  discount_type: 'global' | 'product' | 'category';
  value_type: 'fixed' | 'percentage';
  discount_value: number;
}

export interface LocalProductInput {
  id: string;
  barcode: string;
  name: string;
  category: string;
  unit: string;
  sell_price: string;
  stock_qty: string;
  auto_convert_stock: number;
  effective_stock: number;
  pricing_tiers: PricingTierDto[];
  active_discount?: ProductDiscountDto | null;
  image_version?: string | null;
  updated_at?: string;
}

export type LocalProductRecord = LocalProductInput;

export interface LocalDiscountInput {
  id: string;
  name: string;
  discount_type: 'global' | 'product' | 'category';
  value_type: 'fixed' | 'percentage';
  discount_value: number;
  min_purchase_amount: number;
  product_id?: string | null;
  target_category?: string | null;
  is_active: boolean;
}

export type LocalDiscountRecord = LocalDiscountInput;

export interface OfflineBootstrapPayload {
  paired: boolean;
  has_sync_session: boolean;
  active_scope: LocalScopeRecord | null;
  store_settings: Record<string, unknown> | null;
  products_count: number;
  discounts_count: number;
  outbox_summary: OutboxSummary;
  total_pending_outbox_all_scopes?: number;
}

export interface OfflineCashCheckoutInput {
  scope_key: string;
  checkout_key?: string | null;
  offline_receipt_code?: string | null;
  cashier_name: string;
  total_amount: number;
  discount: number;
  payment_received: number;
  change_given: number;
  items: OutboxSaleItemPayload[];
  customer_id?: string | null;
  redeem_loyalty_reward?: boolean;
}

export interface OfflineCashCheckoutResult {
  entry: OutboxEntryRecord;
  updated_stocks: Array<{ product_id: string; effective_stock: number }>;
}

export interface OfflineSyncLoginResult {
  ok: boolean;
  scope: LocalScopeRecord;
  products_synced: number;
  discounts_synced: number;
  catalog_expected_total?: number | null;
  catalog_incomplete?: boolean;
  subscription_blocked?: boolean;
  message: string;
}

export interface OfflineLogoutResult {
  remote_revoked: boolean;
  vault_cleared: boolean;
  pii_cleared: boolean;
  pending_outbox_remaining: number;
  warning?: string | null;
}

export interface OfflineSyncReport {
  status: OfflineSyncStatus;
  synced_count: number;
  conflict_count: number;
  retried_count: number;
  catalog_refreshed: boolean;
  catalog_synced_count?: number;
  catalog_expected_total?: number | null;
  catalog_incomplete?: boolean;
  message: string;
}

interface TauriCoreLike {
  invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T>;
}

interface TauriEventLike {
  listen<T>(
    event: string,
    handler: (ev: { event: string; payload: T }) => void
  ): Promise<() => void>;
}

interface TauriWindowLike {
  __TAURI__?: {
    core?: TauriCoreLike;
    event?: TauriEventLike;
  };
}

const BASE64_CHUNK_SIZE = 0x8000;

function getTauriInvoke(): TauriCoreLike['invoke'] | null {
  if (typeof window === 'undefined') return null;
  const invoke = (window as unknown as TauriWindowLike).__TAURI__?.core?.invoke;
  return typeof invoke === 'function' ? invoke : null;
}

function requireTauriInvoke(): TauriCoreLike['invoke'] {
  const invoke = getTauriInvoke();
  if (!invoke) {
    throw new Error('Runtime desktop Tauri tidak tersedia di browser ini.');
  }
  return invoke;
}

/**
 * Checks whether the current runtime exposes the Tauri v2 global IPC invoker.
 * Safe to call during SSR.
 *
 * @returns `true` when running inside the Fahinex POS Tauri desktop shell.
 * @example
 * if (isTauriDesktop()) {
 *   const profile = await getDesktopSystemProfile();
 * }
 */
export function isTauriDesktop(): boolean {
  return getTauriInvoke() !== null;
}

/**
 * Encodes a binary `Uint8Array` into a Base64 string using chunked conversion
 * to avoid call-stack overflows on large ESC/POS buffers.
 *
 * @param bytes - Raw byte array to encode.
 * @returns Base64-encoded string.
 * @example
 * bytesToBase64(new Uint8Array([0x1b, 0x40])); // 'G0A='
 */
export function bytesToBase64(bytes: Uint8Array): string {
  if (bytes.length === 0) return '';
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += BASE64_CHUNK_SIZE) {
    const slice = bytes.subarray(i, i + BASE64_CHUNK_SIZE);
    let binary = '';
    for (let j = 0; j < slice.length; j += 1) {
      binary += String.fromCharCode(slice[j]);
    }
    chunks.push(binary);
  }
  return btoa(chunks.join(''));
}

/**
 * Fetches host hardware specifications and active low-spec optimization mode from Tauri.
 *
 * @returns Resolved `DesktopSystemProfile`.
 * @example
 * const profile = await getDesktopSystemProfile();
 */
export async function getDesktopSystemProfile(): Promise<DesktopSystemProfile> {
  const invoke = requireTauriInvoke();
  return invoke<DesktopSystemProfile>('get_system_profile');
}

/**
 * Reads persisted desktop configuration (`desktop-config.json`) from Tauri app config storage.
 *
 * @returns Persisted `DesktopConfig`.
 * @example
 * const config = await getDesktopConfig();
 */
export async function getDesktopConfig(): Promise<DesktopConfig> {
  const invoke = requireTauriInvoke();
  return invoke<DesktopConfig>('get_desktop_config');
}

/**
 * Validates and atomically persists desktop configuration via Tauri.
 *
 * @param config - Complete `DesktopConfig` payload to save.
 * @returns Normalized `DesktopConfig` echoed back from Rust.
 * @example
 * await saveDesktopConfig({ ...current, printer_transport: 'tcp', printer_tcp_host: '192.168.1.50' });
 */
export async function saveDesktopConfig(config: DesktopConfig): Promise<DesktopConfig> {
  const invoke = requireTauriInvoke();
  return invoke<DesktopConfig>('save_desktop_config', { config });
}

/**
 * Probes `<serverUrl>/api/health` from the native Rust HTTP client (4s timeout).
 *
 * @param serverUrl - Base URL of the Fahinex POS server.
 * @returns Health check result with status and diagnostic message.
 * @example
 * const health = await checkServerHealthNative('http://localhost:3000');
 */
export async function checkServerHealthNative(serverUrl: string): Promise<ServerHealthResult> {
  const invoke = requireTauriInvoke();
  return invoke<ServerHealthResult>('check_server_health', { serverUrl });
}

/**
 * Enumerates OS spooler printers and attached serial COM/tty ports natively.
 *
 * @returns Spooler printer list and serial port list.
 * @example
 * const { spooler_printers, serial_ports } = await listNativePrinters();
 */
export async function listNativePrinters(): Promise<NativePrintersResponse> {
  const invoke = requireTauriInvoke();
  return invoke<NativePrintersResponse>('list_system_printers');
}

/**
 * Sends raw ESC/POS bytes to the configured native printer transport (spooler, LAN TCP 9100, or serial).
 *
 * @param bytes - Raw ESC/POS command buffer.
 * @param overrideConfig - Optional unsaved printer configuration override for test prints.
 * @returns Native print result with transport, target, and byte count.
 * @example
 * await printRawEscPosNative(generateEscPosCommands(receipt, 32, store));
 */
export async function printRawEscPosNative(
  bytes: Uint8Array,
  overrideConfig?: NativePrinterOverride
): Promise<NativePrintResult> {
  const invoke = requireTauriInvoke();
  return invoke<NativePrintResult>('print_raw_escpos', {
    payloadBase64: bytesToBase64(bytes),
    overrideConfig: overrideConfig ?? null,
  });
}

/**
 * Triggers the RJ-11 cash drawer pulse (`ESC p 0 25 25`) through the configured native printer transport.
 *
 * @param overrideConfig - Optional unsaved printer configuration override for testing.
 * @returns Native print result for the drawer kick payload.
 * @example
 * await openCashDrawerNative();
 */
export async function openCashDrawerNative(
  overrideConfig?: NativePrinterOverride
): Promise<NativePrintResult> {
  const invoke = requireTauriInvoke();
  return invoke<NativePrintResult>('open_cash_drawer', {
    overrideConfig: overrideConfig ?? null,
  });
}

/**
 * Navigates the main Tauri window back to the bundled native server launcher UI.
 *
 * @example
 * await openDesktopLauncher();
 */
export async function openDesktopLauncher(): Promise<void> {
  const invoke = requireTauriInvoke();
  await invoke<void>('open_desktop_launcher');
}

/**
 * Navigates the main Tauri window directly to the bundled Offline Cash POS (`pos.html`)
 * without exiting Kiosk mode.
 *
 * @param reason - Optional switch reason (`'manual'` or `'failover'`).
 * @example
 * await openOfflinePos('manual');
 */
export async function openOfflinePos(reason: 'failover' | 'manual' = 'manual'): Promise<void> {
  const invoke = requireTauriInvoke();
  await invoke<void>('open_offline_pos', { reason });
}

/**
 * Mirrors the active online cart draft (and checkout-busy flag) into Tauri host memory so
 * cross-origin failover to `pos.html` preserves uncommitted items safely.
 *
 * @param handoff - Scoped cart snapshot (`null` leaves cart untouched while updating `checkoutBusy`).
 * @param checkoutBusy - Whether an online checkout request is currently in flight.
 * @example
 * await offlineStageCartHandoff({ scope_key: 't1:o1', discount: 0, items: [] }, false);
 */
export async function offlineStageCartHandoff(
  handoff: OfflineCartHandoffPayload | null,
  checkoutBusy?: boolean
): Promise<void> {
  const invoke = requireTauriInvoke();
  await invoke<void>('offline_stage_cart_handoff', {
    handoff,
    checkoutBusy: checkoutBusy ?? null,
  });
}

/**
 * Subscribes to a Tauri event emitted from Rust when running inside the desktop shell.
 * Returns a no-op cleanup function on standard web browsers or during SSR.
 *
 * @param eventName - Tauri event identifier (e.g. `'fahinex://server-health'`).
 * @param handler - Callback invoked with the typed event payload.
 * @returns Async unsubscribe cleanup callback.
 * @example
 * const unlisten = await listenTauriEvent('fahinex://server-health', (ev) => console.log(ev));
 */
export async function listenTauriEvent<T>(
  eventName: string,
  handler: (payload: T) => void
): Promise<() => void> {
  if (typeof window === 'undefined') return () => {};
  const listen = (window as unknown as TauriWindowLike).__TAURI__?.event?.listen;
  if (typeof listen !== 'function') return () => {};
  try {
    return await listen<T>(eventName, ev => handler(ev.payload));
  } catch {
    return () => {};
  }
}

// ── Track 1: Rust SQLite WAL Outbox IPC ───────────────────────────────────────

/**
 * Enqueues an offline CASH sale into the durable Rust SQLite WAL outbox.
 *
 * @param entry - Scoped outbox entry payload and receipt snapshot.
 * @returns Persisted outbox record.
 * @example
 * await outboxEnqueueSale(entry);
 */
export async function outboxEnqueueSale(entry: OutboxEnqueueInput): Promise<OutboxEntryRecord> {
  const invoke = requireTauriInvoke();
  return invoke<OutboxEntryRecord>('outbox_enqueue_sale', { entry });
}

/**
 * Lists offline outbox entries for a specific `${tenant_id}:${outlet_id}` scope.
 *
 * @param scopeKey - Partition key (`tenant_id:outlet_id` or `'default'`).
 * @param includeSynced - Whether to include already-synced rows (default false/null).
 * @returns Ordered outbox records.
 * @example
 * const rows = await outboxListSales('t1:o1', false);
 */
export async function outboxListSales(
  scopeKey: string,
  includeSynced?: boolean | null
): Promise<OutboxEntryRecord[]> {
  const invoke = requireTauriInvoke();
  return invoke<OutboxEntryRecord[]>('outbox_list_sales', {
    scopeKey,
    includeSynced: includeSynced ?? null,
  });
}

/**
 * Marks a queued outbox entry as actively syncing.
 *
 * @param checkoutKey - Idempotent sale UUID.
 * @returns Updated outbox record.
 * @example
 * await outboxMarkSyncing(entry.checkout_key);
 */
export async function outboxMarkSyncing(checkoutKey: string): Promise<OutboxEntryRecord> {
  const invoke = requireTauriInvoke();
  return invoke<OutboxEntryRecord>('outbox_mark_syncing', { checkoutKey });
}

/**
 * Marks an outbox entry as successfully synced with server references.
 *
 * @param checkoutKey - Idempotent sale UUID.
 * @param serverSaleId - Server-assigned sale UUID.
 * @param serverTxCode - Server transaction code.
 * @returns Updated outbox record.
 * @example
 * await outboxMarkSynced(key, 'sale-uuid', 'FX-261220-ABCD');
 */
export async function outboxMarkSynced(
  checkoutKey: string,
  serverSaleId?: string | null,
  serverTxCode?: string | null
): Promise<OutboxEntryRecord> {
  const invoke = requireTauriInvoke();
  return invoke<OutboxEntryRecord>('outbox_mark_synced', {
    checkoutKey,
    serverSaleId: serverSaleId ?? null,
    serverTxCode: serverTxCode ?? null,
  });
}

/**
 * Schedules a queued outbox entry for exponential-backoff retry (or dead-letter after max attempts).
 *
 * @param checkoutKey - Idempotent sale UUID.
 * @param errorMessage - Diagnostic failure message.
 * @returns Updated outbox record.
 * @example
 * await outboxMarkRetry(key, 'HTTP 503');
 */
export async function outboxMarkRetry(
  checkoutKey: string,
  errorMessage: string
): Promise<OutboxEntryRecord> {
  const invoke = requireTauriInvoke();
  return invoke<OutboxEntryRecord>('outbox_mark_retry', { checkoutKey, errorMessage });
}

/**
 * Parks an outbox entry in `conflict` status for manual review.
 *
 * @param checkoutKey - Idempotent sale UUID.
 * @param conflictCode - Machine-readable conflict code.
 * @param errorMessage - Human-readable conflict reason.
 * @returns Updated outbox record.
 * @example
 * await outboxMarkConflict(key, 'INSUFFICIENT_STOCK', 'Stok tidak mencukupi');
 */
export async function outboxMarkConflict(
  checkoutKey: string,
  conflictCode: string,
  errorMessage: string
): Promise<OutboxEntryRecord> {
  const invoke = requireTauriInvoke();
  return invoke<OutboxEntryRecord>('outbox_mark_conflict', {
    checkoutKey,
    conflictCode,
    errorMessage,
  });
}

/**
 * Requeues a `conflict` or `dead_letter` outbox entry back to `queued` for manual retry.
 *
 * @param checkoutKey - Idempotent sale UUID.
 * @returns Updated outbox record.
 * @example
 * await outboxRequeueEntry(key);
 */
export async function outboxRequeueEntry(checkoutKey: string): Promise<OutboxEntryRecord> {
  const invoke = requireTauriInvoke();
  return invoke<OutboxEntryRecord>('outbox_requeue_entry', { checkoutKey });
}

/**
 * Permanently deletes an outbox entry from SQLite WAL by `checkout_key`.
 *
 * @param checkoutKey - Idempotent sale UUID.
 * @returns `true` if a row was deleted.
 * @example
 * await outboxDeleteSale(key);
 */
export async function outboxDeleteSale(checkoutKey: string): Promise<boolean> {
  const invoke = requireTauriInvoke();
  return invoke<boolean>('outbox_delete_sale', { checkoutKey });
}

/**
 * Returns row counts grouped by status for a given scope.
 *
 * @param scopeKey - Partition key.
 * @returns Outbox status summary.
 * @example
 * const summary = await outboxSummary('t1:o1');
 */
export async function outboxSummary(scopeKey: string): Promise<OutboxSummary> {
  const invoke = requireTauriInvoke();
  return invoke<OutboxSummary>('outbox_summary', { scopeKey });
}

// ── Track 1: Signed Auto-Updater & Kiosk Mode IPC ─────────────────────────────

/**
 * Checks configured HTTPS updater endpoints with Minisign/Ed25519 signature verification.
 *
 * @returns Update availability and version metadata.
 * @example
 * const info = await checkAppUpdate();
 */
export async function checkAppUpdate(): Promise<UpdateCheckResult> {
  const invoke = requireTauriInvoke();
  return invoke<UpdateCheckResult>('check_app_update');
}

/**
 * Downloads, verifies signature, and installs a pending desktop update.
 *
 * @returns Installation outcome and restart flag.
 * @example
 * const res = await installAppUpdate();
 */
export async function installAppUpdate(): Promise<UpdateInstallResult> {
  const invoke = requireTauriInvoke();
  return invoke<UpdateInstallResult>('install_app_update');
}

/**
 * Reads current Kiosk/Fullscreen state and persisted flags from the Tauri shell.
 *
 * @returns Current `KioskState`.
 * @example
 * const kiosk = await getKioskState();
 */
export async function getKioskState(): Promise<KioskState> {
  const invoke = requireTauriInvoke();
  return invoke<KioskState>('get_kiosk_state');
}

/**
 * Enables or disables Kiosk/Fullscreen mode and updates window flags immediately.
 *
 * @param options - Desired kiosk mode and optional window/guard flags.
 * @returns Updated `KioskState`.
 * @example
 * await setKioskMode({ enabled: true, alwaysOnTop: true, hideDecorations: true, shortcutGuard: true });
 */
export async function setKioskMode(options: SetKioskModeOptions): Promise<KioskState> {
  const invoke = requireTauriInvoke();
  const args: Record<string, unknown> = {
    enabled: options.enabled,
    alwaysOnTop: options.alwaysOnTop ?? null,
    hideDecorations: options.hideDecorations ?? null,
    shortcutGuard: options.shortcutGuard ?? null,
  };
  if (options.pin !== undefined) {
    args.pin = options.pin;
  }
  return invoke<KioskState>('set_kiosk_mode', args);
}

// ── Track 2: Offline Cold-Start POS & Native Sync IPC ─────────────────────────

/**
 * Loads offline POS bootstrap state (active scope, counts, store settings, outbox summary).
 *
 * @param scopeKey - Optional explicit scope key (`null` auto-selects active paired scope or `'default'`).
 * @returns Bootstrap payload for cold-start offline POS.
 * @example
 * const boot = await offlineGetBootstrap(null);
 */
export async function offlineGetBootstrap(scopeKey?: string | null): Promise<OfflineBootstrapPayload> {
  const invoke = requireTauriInvoke();
  return invoke<OfflineBootstrapPayload>('offline_get_bootstrap', {
    scopeKey: scopeKey ?? null,
  });
}

/**
 * Mirrors pulled catalog, discounts, and store settings into Rust SQLite WAL for cold-start offline use.
 *
 * @param scope - Active tenant/outlet/user metadata.
 * @param products - Catalog products snapshot.
 * @param discounts - Active discounts snapshot.
 * @param storeSettingsJson - Optional serialized store settings JSON string.
 * @returns Number of cached products persisted.
 * @example
 * await offlineCacheSnapshot(scope, products, discounts, JSON.stringify(settings));
 */
export async function offlineCacheSnapshot(
  scope: LocalScopeInput,
  products: LocalProductInput[],
  discounts: LocalDiscountInput[],
  storeSettingsJson?: string | null
): Promise<number> {
  const invoke = requireTauriInvoke();
  return invoke<number>('offline_cache_snapshot', {
    scope,
    products,
    discounts,
    storeSettingsJson: storeSettingsJson ?? null,
  });
}

/**
 * Searches locally cached SQLite products by name or barcode within a scope.
 *
 * @param scopeKey - Partition key.
 * @param query - Search query string.
 * @param limit - Maximum number of rows to return.
 * @returns Matching local product records.
 * @example
 * const items = await offlineSearchProducts('t1:o1', 'kopi', 20);
 */
export async function offlineSearchProducts(
  scopeKey: string,
  query: string,
  limit?: number | null
): Promise<LocalProductRecord[]> {
  const invoke = requireTauriInvoke();
  return invoke<LocalProductRecord[]>('offline_search_products', {
    scopeKey,
    query,
    limit: limit ?? null,
  });
}

/**
 * Looks up a locally cached SQLite product by exact barcode within a scope.
 *
 * @param scopeKey - Partition key.
 * @param barcode - Exact product barcode.
 * @returns Matching local product record or `null`.
 * @example
 * const item = await offlineLookupBarcode('t1:o1', '899001');
 */
export async function offlineLookupBarcode(
  scopeKey: string,
  barcode: string
): Promise<LocalProductRecord | null> {
  const invoke = requireTauriInvoke();
  return invoke<LocalProductRecord | null>('offline_lookup_barcode', { scopeKey, barcode });
}

/**
 * Atomically decrements local `effective_stock` and enqueues a CASH sale into SQLite WAL outbox.
 *
 * @param input - Offline CASH checkout payload.
 * @returns Persisted outbox entry and updated local stock snapshots.
 * @example
 * const res = await offlineCheckoutCash(checkoutInput);
 */
export async function offlineCheckoutCash(
  input: OfflineCashCheckoutInput
): Promise<OfflineCashCheckoutResult> {
  const invoke = requireTauriInvoke();
  return invoke<OfflineCashCheckoutResult>('offline_checkout_cash', { input });
}

/**
 * Authenticates against the server via Rust `ureq`, stores the sync session in `sync-session.dat`,
 * and pulls the initial scoped catalog & discounts into SQLite WAL.
 *
 * @param username - Staff username.
 * @param pin - Staff PIN/password (never stored in SQLite).
 * @returns Sync login result and counts.
 * @example
 * const res = await offlineSyncLogin('kasir1', '123456');
 */
export async function offlineSyncLogin(
  username: string,
  pin: string
): Promise<OfflineSyncLoginResult> {
  const invoke = requireTauriInvoke();
  return invoke<OfflineSyncLoginResult>('offline_sync_login', { username, pin });
}

/**
 * Exchanges a single-use opaque desktop grant code issued by `POST /api/auth/desktop-grant`
 * for a vault-backed Rust sync session sharing the caller's session family.
 *
 * @param serverUrl - Active POS server origin URL.
 * @param code - Single-use opaque grant code (never a raw JWT/cookie).
 * @returns Sync auth result containing scope metadata and counts.
 * @example
 * await offlineSyncExchangeGrant(window.location.origin, code);
 */
export async function offlineSyncExchangeGrant(
  serverUrl: string,
  code: string
): Promise<OfflineSyncLoginResult> {
  const invoke = requireTauriInvoke();
  return invoke<OfflineSyncLoginResult>('offline_sync_exchange_grant', {
    serverUrl,
    code,
  });
}

/**
 * Revokes the remote session (best-effort), wipes the OS keyring vault entry, and clears
 * local catalog/customer PII while preserving all pending offline outbox rows.
 *
 * @param serverUrl - Optional POS server origin URL for best-effort remote logout.
 * @returns Logout outcome detailing remote revocation, vault/PII clearing, and pending outbox count.
 * @example
 * const res = await offlineSyncLogout(window.location.origin);
 */
export async function offlineSyncLogout(serverUrl?: string): Promise<OfflineLogoutResult> {
  const invoke = requireTauriInvoke();
  return invoke<OfflineLogoutResult>('offline_sync_logout', {
    serverUrl: serverUrl ?? null,
  });
}

/**
 * Runs the authoritative single-flight Rust outbox push + catalog pull cycle.
 *
 * @param scopeKey - Optional partition key (`null` syncs active paired scope).
 * @returns Sync outcome report.
 * @example
 * const report = await offlineSyncNow('t1:o1');
 */
export async function offlineSyncNow(
  scopeKey?: string | null,
  forceRetry?: boolean
): Promise<OfflineSyncReport> {
  const invoke = requireTauriInvoke();
  return invoke<OfflineSyncReport>('offline_sync_now', {
    scopeKey: scopeKey ?? null,
    forceRetry: forceRetry ?? false,
  });
}

// ── Track 3: Kiosk Exit PIN, Autostart, Logs, Offline Parity & POS Hardware ───

/**
 * Sets or updates the salted PBKDF2 Kiosk Exit PIN stored in the OS Credential Vault.
 *
 * @param currentPin - Existing PIN when updating (pass `null` on initial setup).
 * @param newPin - New 4–32 character non-whitespace PIN.
 * @returns Updated PIN configuration status.
 * @example
 * await setKioskPin(null, '2580');
 */
export async function setKioskPin(
  currentPin: string | null,
  newPin: string
): Promise<KioskPinStatus> {
  const invoke = requireTauriInvoke();
  return invoke<KioskPinStatus>('set_kiosk_pin', { currentPin, newPin });
}

/**
 * Clears the Kiosk Exit PIN from the OS Credential Vault after verifying the current PIN.
 *
 * @param currentPin - Active Kiosk Exit PIN.
 * @returns Updated PIN configuration status (`configured: false`).
 * @example
 * await clearKioskPin('2580');
 */
export async function clearKioskPin(currentPin: string): Promise<KioskPinStatus> {
  const invoke = requireTauriInvoke();
  return invoke<KioskPinStatus>('clear_kiosk_pin', { currentPin });
}

/**
 * Exits the desktop application, enforcing Kiosk Exit PIN verification if kiosk mode and PIN are active.
 *
 * @param pin - Optional Kiosk Exit PIN when exiting from PIN-protected kiosk mode.
 * @example
 * await exitAppWithPin('2580');
 */
export async function exitAppWithPin(pin?: string | null): Promise<void> {
  const invoke = requireTauriInvoke();
  await invoke<void>('exit_app_with_pin', { pin: pin ?? null });
}

/**
 * Queries whether OS boot autostart is currently enabled for Fahinex POS.
 *
 * @returns `true` if autostart is enabled.
 * @example
 * const enabled = await getAutostartStatus();
 */
export async function getAutostartStatus(): Promise<boolean> {
  const invoke = requireTauriInvoke();
  return invoke<boolean>('get_autostart_status');
}

/**
 * Enables or disables OS boot autostart and persists the setting in desktop config.
 *
 * @param enabled - Desired autostart state.
 * @returns Effective autostart state.
 * @example
 * await setAutostartEnabled(true);
 */
export async function setAutostartEnabled(enabled: boolean): Promise<boolean> {
  const invoke = requireTauriInvoke();
  return invoke<boolean>('set_autostart_enabled', { enabled });
}

/**
 * Reads rotating local log diagnostics and panic crash dump filenames from the OS log directory.
 *
 * @param maxLines - Optional maximum number of recent log lines to return.
 * @returns Log directory path, active log size, recent lines, and crash dump filenames.
 * @example
 * const diag = await getLogDiagnostics(50);
 */
export async function getLogDiagnostics(maxLines?: number | null): Promise<LogDiagnostics> {
  const invoke = requireTauriInvoke();
  return invoke<LogDiagnostics>('get_log_diagnostics', { maxLines: maxLines ?? null });
}

/**
 * Computes today's (WIB +07:00) offline daily cash report from SQLite WAL outbox entries.
 *
 * @param scopeKey - Partition key (`tenant_id:outlet_id` or `'default'`).
 * @returns Aggregated local daily sales summary and transaction list.
 * @example
 * const report = await offlineGetLocalDailyReport('t1:o1');
 */
export async function offlineGetLocalDailyReport(
  scopeKey: string
): Promise<LocalDailyReportSummary> {
  const invoke = requireTauriInvoke();
  return invoke<LocalDailyReportSummary>('offline_get_local_daily_report', { scopeKey });
}

/**
 * Reads a normalized weight measurement (in kg) from an RS-232 digital scale.
 *
 * @param overrideConfig - Optional unsaved scale port/baud/protocol override for testing.
 * @returns Scale reading normalized to kg with stability flag.
 * @example
 * const reading = await readScaleWeight();
 */
export async function readScaleWeight(overrideConfig?: ScaleOverride | null): Promise<ScaleReading> {
  const invoke = requireTauriInvoke();
  return invoke<ScaleReading>('read_scale_weight', { overrideConfig: overrideConfig ?? null });
}

/**
 * Sends a tare (`T\r\n`) zeroing command to an RS-232 digital scale.
 *
 * @param overrideConfig - Optional unsaved scale port/baud override.
 * @returns `true` if tare command was flushed to the scale.
 * @example
 * await tareScale();
 */
export async function tareScale(overrideConfig?: ScaleOverride | null): Promise<boolean> {
  const invoke = requireTauriInvoke();
  return invoke<boolean>('tare_scale', { overrideConfig: overrideConfig ?? null });
}

/**
 * Updates the configured customer display (serial 2x20 VFD pole display or secondary monitor window).
 *
 * @param payload - Item/total/payment lines to render on the customer display.
 * @returns `true` if an active display target was updated.
 * @example
 * await updateCustomerDisplay({ item_name: 'Kopi Susu', item_price: 12000, total: 12000 });
 */
export async function updateCustomerDisplay(payload: CustomerDisplayPayload): Promise<boolean> {
  const invoke = requireTauriInvoke();
  return invoke<boolean>('update_customer_display', { payload });
}

/**
 * Clears the configured customer display back to idle state.
 *
 * @returns `true` if an active display target was cleared.
 * @example
 * await clearCustomerDisplay();
 */
export async function clearCustomerDisplay(): Promise<boolean> {
  const invoke = requireTauriInvoke();
  return invoke<boolean>('clear_customer_display');
}

/**
 * Lists connected display monitors reported by the OS windowing system.
 *
 * @returns Array of monitor metadata including bounds and primary flag.
 * @example
 * const monitors = await listMonitors();
 */
export async function listMonitors(): Promise<MonitorInfo[]> {
  const invoke = requireTauriInvoke();
  return invoke<MonitorInfo[]>('list_monitors');
}

/**
 * Opens or closes the secondary-monitor customer display window (`customer-display.html`).
 *
 * @param open - `true` to open/focus the secondary display window, `false` to close it.
 * @returns `true` if the secondary display window is open after the call.
 * @example
 * await toggleSecondaryDisplay(true);
 */
export async function toggleSecondaryDisplay(open: boolean): Promise<boolean> {
  const invoke = requireTauriInvoke();
  return invoke<boolean>('toggle_secondary_display', { open });
}

/**
 * Enumerates attached serial Virtual-COM ports and USB Raw HID barcode scanner devices.
 *
 * @returns List of discovered scanner devices with optional `VID:PID`.
 * @example
 * const devices = await listBarcodeDevices();
 */
export async function listBarcodeDevices(): Promise<BarcodeDeviceInfo[]> {
  const invoke = requireTauriInvoke();
  return invoke<BarcodeDeviceInfo[]>('list_barcode_devices');
}

/**
 * Starts or reconfigures the native background barcode capture listener (`serial` or `raw_hid`).
 *
 * @param overrideConfig - Optional unsaved barcode capture mode/port/VID:PID override.
 * @returns `true` if a background listener thread is active (`false` for `wedge` mode).
 * @example
 * await startBarcodeListener({ barcode_hid_mode: 'raw_hid', barcode_hid_vid_pid: '05e0:1200' });
 */
export async function startBarcodeListener(
  overrideConfig?: BarcodeOverride | null
): Promise<boolean> {
  const invoke = requireTauriInvoke();
  return invoke<boolean>('start_barcode_listener', { overrideConfig: overrideConfig ?? null });
}

/**
 * Loads locally cached product thumbnail data URLs from `app_data_dir/thumbs/`
 * via the Tauri native shell for offline catalog rendering.
 *
 * @param scopeKey - Partition key (`tenant_id:outlet_id`).
 * @param items - Product ID + 12-hex content hash pairs to resolve (max 48 per call).
 * @returns Map from `product_id` to safe `data:image/...;base64,...` string.
 * @example
 * const map = await offlineGetProductThumbnails('t1:o1', [{ product_id: 'p1', image_version: 'a1b2c3d4e5f6' }]);
 */
export async function offlineGetProductThumbnails(
  scopeKey: string,
  items: Array<{ product_id: string; image_version: string }>
): Promise<Record<string, string>> {
  const invoke = requireTauriInvoke();
  return invoke<Record<string, string>>('offline_get_product_thumbnails', {
    scopeKey,
    items,
  });
}
