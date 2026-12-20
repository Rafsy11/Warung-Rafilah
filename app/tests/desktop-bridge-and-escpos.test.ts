import test from 'node:test';
import assert from 'node:assert/strict';
import { buildContentSecurityPolicy } from '../lib/security-headers';
import {
  bytesToBase64,
  checkServerHealthNative,
  getDesktopConfig,
  getDesktopSystemProfile,
  isTauriDesktop,
  listNativePrinters,
  openCashDrawerNative,
  openDesktopLauncher,
  printRawEscPosNative,
  saveDesktopConfig,
  type DesktopConfig,
} from '../lib/desktop/tauri-bridge';
import { generateEscPosCommands } from '../lib/print/escpos';
import { generateEscPosCommands as generateEscPosReExport } from '../lib/print/bluetooth';
import {
  normalizeDevicePreferences,
  resolveEffectivePrintSettings,
} from '../lib/device/device-preferences';
import { DEFAULT_STORE_SETTINGS } from '../lib/store-settings-types';
import type { ReceiptData } from '../lib/print/receipt';

const DRAWER_KICK_PREFIX = [0x1b, 0x40, 0x1b, 0x70, 0x00, 0x19, 0x19];

function makeReceipt(payment_method: ReceiptData['payment_method']): ReceiptData {
  return {
    type: 'warung',
    transaction_code: 'TRX-DESK-001',
    cashier: 'Ani',
    items: [{ name: 'Teh Botol', qty: 1, unit_price: 5000, subtotal: 5000 }],
    total: 5000,
    payment_method,
    payment_received: payment_method === 'SPLIT' ? 2000 : 10000,
    split_cash_amount: payment_method === 'SPLIT' ? 2000 : undefined,
    split_qris_amount: payment_method === 'SPLIT' ? 3000 : undefined,
    change: payment_method === 'CASH' ? 5000 : 0,
    timestamp: new Date('2026-12-20T08:00:00Z'),
  };
}

test('buildContentSecurityPolicy allows Tauri IPC connect-src origins in dev and prod', () => {
  for (const isDev of [false, true]) {
    const csp = buildContentSecurityPolicy(isDev);
    assert.match(
      csp,
      /connect-src 'self' ipc: http:\/\/ipc\.localhost https:\/\/ipc\.localhost(?:;|$)/
    );
  }
});

test('bytesToBase64 encodes empty, binary, and large chunked buffers without overflow', () => {
  assert.equal(bytesToBase64(new Uint8Array([])), '');
  assert.equal(bytesToBase64(new Uint8Array([0x1b, 0x70, 0x00, 0x19, 0x19])), 'G3AAGRk=');

  const large = new Uint8Array(70_000);
  for (let i = 0; i < large.length; i += 1) {
    large[i] = i % 256;
  }
  const encoded = bytesToBase64(large);
  const expected = Buffer.from(large).toString('base64');
  assert.equal(encoded, expected);
});

test('generateEscPosCommands emits cash drawer kick only when requested for CASH and SPLIT', () => {
  assert.equal(generateEscPosCommands, generateEscPosReExport);

  const cashKick = generateEscPosCommands(makeReceipt('CASH'), 32, undefined, { kickCashDrawer: true });
  assert.deepEqual(Array.from(cashKick.subarray(0, DRAWER_KICK_PREFIX.length)), DRAWER_KICK_PREFIX);

  const splitKick = generateEscPosCommands(makeReceipt('SPLIT'), 32, undefined, { kickCashDrawer: true });
  assert.deepEqual(Array.from(splitKick.subarray(0, DRAWER_KICK_PREFIX.length)), DRAWER_KICK_PREFIX);

  const cashNoKick = generateEscPosCommands(makeReceipt('CASH'), 32);
  assert.deepEqual(Array.from(cashNoKick.subarray(0, 2)), [0x1b, 0x40]);
  assert.notEqual(cashNoKick[3], 0x70);

  const qrisKick = generateEscPosCommands(makeReceipt('QRIS'), 32, undefined, { kickCashDrawer: true });
  assert.deepEqual(Array.from(qrisKick.subarray(0, 2)), [0x1b, 0x40]);
  assert.notEqual(qrisKick[3], 0x70);

  const transferKick = generateEscPosCommands(makeReceipt('TRANSFER'), 32, undefined, { kickCashDrawer: true });
  assert.deepEqual(Array.from(transferKick.subarray(0, 2)), [0x1b, 0x40]);
  assert.notEqual(transferKick[3], 0x70);
});

test('tauri-bridge uses exact command names and Tauri v2 camelCase invoke args', async () => {
  const originalWindow = (globalThis as { window?: unknown }).window;
  const calls: Array<{ cmd: string; args?: Record<string, unknown> }> = [];

  try {
    delete (globalThis as { window?: unknown }).window;
    assert.equal(isTauriDesktop(), false);

    (globalThis as { window?: unknown }).window = {
      __TAURI__: {
        core: {
          invoke: async (cmd: string, args?: Record<string, unknown>) => {
            calls.push({ cmd, args });
            return { ok: true };
          },
        },
      },
    };
    assert.equal(isTauriDesktop(), true);

    const cfg: DesktopConfig = {
      server_url: 'http://localhost:3000',
      low_spec_mode: 'auto',
      printer_transport: 'tcp',
      printer_name: '',
      printer_tcp_host: '192.168.1.50',
      printer_tcp_port: 9100,
      printer_serial_port: '',
      printer_baud_rate: 9600,
    };

    await getDesktopSystemProfile();
    await getDesktopConfig();
    await saveDesktopConfig(cfg);
    await checkServerHealthNative('http://localhost:3000');
    await listNativePrinters();
    await printRawEscPosNative(new Uint8Array([0x1b, 0x40]), { printer_transport: 'spooler', printer_name: 'POS-58' });
    await openCashDrawerNative();
    await openDesktopLauncher();

    assert.deepEqual(calls, [
      { cmd: 'get_system_profile', args: undefined },
      { cmd: 'get_desktop_config', args: undefined },
      { cmd: 'save_desktop_config', args: { config: cfg } },
      { cmd: 'check_server_health', args: { serverUrl: 'http://localhost:3000' } },
      { cmd: 'list_system_printers', args: undefined },
      {
        cmd: 'print_raw_escpos',
        args: {
          payloadBase64: 'G0A=',
          overrideConfig: { printer_transport: 'spooler', printer_name: 'POS-58' },
        },
      },
      { cmd: 'open_cash_drawer', args: { overrideConfig: null } },
      { cmd: 'open_desktop_launcher', args: undefined },
    ]);
  } finally {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  }
});

test('device-preferences preserves native_desktop override without changing StoreSettings defaults', () => {
  const normalized = normalizeDevicePreferences({
    print_mode_override: 'native_desktop',
    paper_width_override: 80,
    keep_screen_awake: false,
  });
  assert.equal(normalized.print_mode_override, 'native_desktop');
  assert.equal(normalized.paper_width_override, 80);

  const effective = resolveEffectivePrintSettings(
    { ...DEFAULT_STORE_SETTINGS, print_mode: 'browser', receipt_paper_width: 58 },
    normalized
  );
  assert.equal(effective.print_mode, 'native_desktop');
  assert.equal(effective.receipt_paper_width, 80);

  const invalid = normalizeDevicePreferences({ print_mode_override: 'unknown_mode' });
  assert.equal(invalid.print_mode_override, 'inherit');
});
