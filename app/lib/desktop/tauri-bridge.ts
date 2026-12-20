/**
 * SSR-safe TypeScript bridge for the Fahinex POS Tauri v2 desktop shell (`com.fahinex.pos`).
 * Communicates strictly with the 8 allowlisted Rust IPC commands using Tauri v2 camelCase arg keys.
 */

export type LowSpecModeSetting = 'auto' | 'on' | 'off';
export type PrinterTransport = 'spooler' | 'tcp' | 'serial';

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
}

export interface ServerHealthResult {
  ok: boolean;
  status: number | null;
  message: string;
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

interface TauriCoreLike {
  invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T>;
}

interface TauriWindowLike {
  __TAURI__?: {
    core?: TauriCoreLike;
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
