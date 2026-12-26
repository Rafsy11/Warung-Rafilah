import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { buildContentSecurityPolicy } from '../lib/security-headers';
import {
  bytesToBase64,
  checkAppUpdate,
  checkServerHealthNative,
  clearCustomerDisplay,
  clearKioskPin,
  exitAppWithPin,
  getAutostartStatus,
  getDesktopConfig,
  getDesktopSystemProfile,
  getKioskState,
  getLogDiagnostics,
  installAppUpdate,
  isTauriDesktop,
  listBarcodeDevices,
  listMonitors,
  listNativePrinters,
  offlineCacheSnapshot,
  offlineCheckoutCash,
  offlineGetBootstrap,
  offlineGetLocalDailyReport,
  offlineLookupBarcode,
  offlineSearchProducts,
  offlineSyncLogin,
  offlineSyncLogout,
  offlineSyncNow,
  openCashDrawerNative,
  openDesktopLauncher,
  outboxDeleteSale,
  outboxEnqueueSale,
  outboxListSales,
  outboxMarkConflict,
  outboxMarkRetry,
  outboxMarkSynced,
  outboxMarkSyncing,
  outboxRequeueEntry,
  outboxSummary,
  printRawEscPosNative,
  readScaleWeight,
  saveDesktopConfig,
  setAutostartEnabled,
  setKioskMode,
  setKioskPin,
  startBarcodeListener,
  tareScale,
  toggleSecondaryDisplay,
  updateCustomerDisplay,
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

test('tauri-bridge exposes Track 1 outbox/kiosk/updater and Track 2 offline IPC contracts with camelCase args', async () => {
  const originalWindow = (globalThis as { window?: unknown }).window;
  const calls: Array<{ cmd: string; args?: Record<string, unknown> }> = [];

  try {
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

    const extendedCfg: DesktopConfig = {
      server_url: 'https://pos.fahinex.com',
      low_spec_mode: 'auto',
      printer_transport: 'spooler',
      printer_name: '',
      printer_tcp_host: '',
      printer_tcp_port: 9100,
      printer_serial_port: '',
      printer_baud_rate: 9600,
      kiosk_mode: true,
      kiosk_always_on_top: true,
      kiosk_hide_decorations: false,
      kiosk_shortcut_guard: true,
      auto_update_enabled: true,
      updater_endpoints: ['https://releases.fahinex.com/latest.json'],
      updater_pubkey: 'pub-key',
    };

    await saveDesktopConfig(extendedCfg);

    const outboxEntry = {
      checkout_key: '11111111-1111-4111-8111-111111111111',
      scope_key: 't1:o1',
      offline_receipt_code: 'OFF-261220-AB12',
      created_at: '2026-12-20T10:00:00.000Z',
      payload: {
        checkout_key: '11111111-1111-4111-8111-111111111111',
        total_amount: 5000,
        discount: 0,
        payment_method: 'CASH' as const,
        payment_received: 10000,
        change_given: 5000,
        items: [{ is_manual: true, custom_name: 'Kopi', quantity: 1, unit_price: 5000, subtotal: 5000 }],
      },
      receipt_snapshot: {
        cashier: 'Ani',
        items: [{ name: 'Kopi', qty: 1, unit_price: 5000, subtotal: 5000 }],
        total: 5000,
        discount: 0,
        payment_received: 10000,
        change: 5000,
      },
    };

    await outboxEnqueueSale(outboxEntry);
    await outboxListSales('t1:o1', false);
    await outboxMarkSyncing(outboxEntry.checkout_key);
    await outboxMarkSynced(outboxEntry.checkout_key, 'sale-1', 'FX-261220-0001');
    await outboxMarkRetry(outboxEntry.checkout_key, 'HTTP 503');
    await outboxMarkConflict(outboxEntry.checkout_key, 'INSUFFICIENT_STOCK', 'Stok kurang');
    await outboxRequeueEntry(outboxEntry.checkout_key);
    await outboxDeleteSale(outboxEntry.checkout_key);
    await outboxSummary('t1:o1');

    await checkAppUpdate();
    await installAppUpdate();
    await getKioskState();
    await setKioskMode({ enabled: true, alwaysOnTop: false, hideDecorations: true, shortcutGuard: true });

    await offlineGetBootstrap(null);
    await offlineCacheSnapshot(
      {
        scope_key: 't1:o1',
        tenant_id: 't1',
        outlet_id: 'o1',
        tenant_name: 'Toko',
        outlet_name: 'Pusat',
        user_id: 'u1',
        username: 'kasir',
        full_name: 'Kasir 1',
        user_role: 'cashier',
      },
      [],
      [],
      '{"receipt_paper_width":58}'
    );
    await offlineSearchProducts('t1:o1', 'kopi', 20);
    await offlineLookupBarcode('t1:o1', '899001');
    await offlineCheckoutCash({
      scope_key: 't1:o1',
      cashier_name: 'Kasir 1',
      total_amount: 5000,
      discount: 0,
      payment_received: 5000,
      change_given: 0,
      items: outboxEntry.payload.items,
    });
    await offlineSyncLogin('kasir', '123456');
    await offlineSyncLogout();
    await offlineSyncNow('t1:o1');

    assert.deepEqual(
      calls.map(c => c.cmd),
      [
        'save_desktop_config',
        'outbox_enqueue_sale',
        'outbox_list_sales',
        'outbox_mark_syncing',
        'outbox_mark_synced',
        'outbox_mark_retry',
        'outbox_mark_conflict',
        'outbox_requeue_entry',
        'outbox_delete_sale',
        'outbox_summary',
        'check_app_update',
        'install_app_update',
        'get_kiosk_state',
        'set_kiosk_mode',
        'offline_get_bootstrap',
        'offline_cache_snapshot',
        'offline_search_products',
        'offline_lookup_barcode',
        'offline_checkout_cash',
        'offline_sync_login',
        'offline_sync_logout',
        'offline_sync_now',
      ]
    );

    assert.deepEqual(calls[2], {
      cmd: 'outbox_list_sales',
      args: { scopeKey: 't1:o1', includeSynced: false },
    });
    assert.deepEqual(calls[4], {
      cmd: 'outbox_mark_synced',
      args: {
        checkoutKey: outboxEntry.checkout_key,
        serverSaleId: 'sale-1',
        serverTxCode: 'FX-261220-0001',
      },
    });
    assert.deepEqual(calls[13], {
      cmd: 'set_kiosk_mode',
      args: {
        enabled: true,
        alwaysOnTop: false,
        hideDecorations: true,
        shortcutGuard: true,
      },
    });
    assert.deepEqual(calls[15], {
      cmd: 'offline_cache_snapshot',
      args: {
        scope: {
          scope_key: 't1:o1',
          tenant_id: 't1',
          outlet_id: 'o1',
          tenant_name: 'Toko',
          outlet_name: 'Pusat',
          user_id: 'u1',
          username: 'kasir',
          full_name: 'Kasir 1',
          user_role: 'cashier',
        },
        products: [],
        discounts: [],
        storeSettingsJson: '{"receipt_paper_width":58}',
      },
    });
  } finally {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  }
});

test('desktop/ui/escpos-lite.js builds offline CASH ESC/POS receipts with drawer kick and base64 parity', async () => {
  const source = await readFile(path.resolve('../desktop/ui/escpos-lite.js'), 'utf8');
  const sandbox: Record<string, unknown> = {
    TextEncoder,
    btoa,
    Uint8Array,
    Array,
    Date,
    Math,
    Number,
    String,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  new vm.Script(source, { filename: 'escpos-lite.js' }).runInContext(sandbox);

  const api = sandbox.FahinexEscPos as {
    generateOfflineReceiptCode: (d?: Date) => string;
    generateEscPosCommands: (
      receipt: Record<string, unknown>,
      charWidth?: number,
      store?: Record<string, unknown>,
      options?: { kickCashDrawer?: boolean }
    ) => Uint8Array;
    bytesToBase64: (b: Uint8Array) => string;
  };

  const code = api.generateOfflineReceiptCode(new Date('2026-12-20T05:00:00Z'));
  assert.match(code, /^OFF-261220-[0-9A-F]{4}$/);

  const bytes58 = api.generateEscPosCommands(
    {
      transaction_code: code,
      cashier: 'Budi\x1b',
      items: [{ name: 'Kopi\nTubruk', qty: 2, unit_price: 5000, subtotal: 10000 }],
      total: 10000,
      discount: 0,
      payment_received: 20000,
      change: 10000,
      timestamp: '2026-12-20T05:00:00Z',
      offline_pending: true,
    },
    undefined,
    { store_name: 'Warung Offline', receipt_paper_width: 58 },
    { kickCashDrawer: true }
  );

  assert.deepEqual(Array.from(bytes58.subarray(0, DRAWER_KICK_PREFIX.length)), DRAWER_KICK_PREFIX);
  const text = new TextDecoder().decode(bytes58);
  assert.ok(text.includes('[OFFLINE - MENUNGGU SINKRON]'));
  assert.ok(text.includes('WARUNG OFFLINE'));
  assert.ok(text.includes('Kopi Tubruk'));
  assert.equal(api.bytesToBase64(bytes58), bytesToBase64(bytes58));
});

test('desktop/ui/pos-app.js keeps #sync-login-form visible after auth_required even when bootstrap reports has_sync_session=true', async () => {
  const source = await readFile(path.resolve('../desktop/ui/pos-app.js'), 'utf8');

  class MockClassList {
    private classes = new Set<string>();
    constructor(initial: string[] = []) {
      initial.forEach(c => this.classes.add(c));
    }
    add(...names: string[]) {
      names.forEach(n => this.classes.add(n));
    }
    remove(...names: string[]) {
      names.forEach(n => this.classes.delete(n));
    }
    toggle(name: string, force?: boolean) {
      if (force === undefined) {
        if (this.classes.has(name)) {
          this.classes.delete(name);
          return false;
        }
        this.classes.add(name);
        return true;
      }
      if (force) this.classes.add(name);
      else this.classes.delete(name);
      return force;
    }
    contains(name: string) {
      return this.classes.has(name);
    }
  }

  class MockElement {
    id = '';
    className = '';
    classList = new MockClassList();
    dataset: Record<string, string> = {};
    style: Record<string, string> = {};
    textContent = '';
    value = '';
    disabled = false;
    children: MockElement[] = [];
    listeners = new Map<string, Array<(e?: unknown) => unknown>>();
    attributes = new Map<string, string>();
    constructor(tag = 'div', initialClasses: string[] = []) {
      this.id = tag;
      this.classList = new MockClassList(initialClasses);
    }
    addEventListener(type: string, fn: (e?: unknown) => unknown) {
      const list = this.listeners.get(type) ?? [];
      list.push(fn);
      this.listeners.set(type, list);
    }
    async dispatchAsync(type: string, eventObj: Record<string, unknown> = {}) {
      const list = this.listeners.get(type) ?? [];
      for (const fn of list) {
        await fn({ preventDefault() {}, ...eventObj });
      }
    }
    click() {
      void this.dispatchAsync('click');
    }
    focus() {}
    select() {}
    reset() {
      this.value = '';
    }
    showModal() {}
    close() {}
    setAttribute(k: string, v: string) {
      this.attributes.set(k, v);
    }
    getAttribute(k: string) {
      return this.attributes.get(k) ?? null;
    }
    appendChild(child: MockElement) {
      this.children.push(child);
      return child;
    }
    replaceChildren(...nodes: MockElement[]) {
      this.children = nodes;
    }
  }

  const elements = new Map<string, MockElement>();
  const getEl = (id: string) => {
    let el = elements.get(id);
    if (!el) {
      const initial = id === 'sync-login-form' || id === 'open-shift-form' ? ['hidden'] : [];
      el = new MockElement(id, initial);
      elements.set(id, el);
    }
    return el;
  };

  let syncMode: 'auth_required' | 'synced' = 'auth_required';
  const invokeCalls: string[] = [];

  const mockDocument = {
    getElementById: (id: string) => getEl(id),
    createElement: (tag: string) => new MockElement(tag),
    querySelectorAll: () => [],
    addEventListener: () => {},
  };

  const windowListeners = new Map<string, Array<(e?: unknown) => unknown>>();
  const sandbox: Record<string, unknown> = {
    document: mockDocument,
    setTimeout: (fn: () => void, ms?: number) => {
      const t = setTimeout(fn, ms);
      if ((ms ?? 0) >= 500 && typeof t.unref === 'function') t.unref();
      return t;
    },
    clearTimeout,
    addEventListener: (type: string, fn: (e?: unknown) => unknown) => {
      const list = windowListeners.get(type) ?? [];
      list.push(fn);
      windowListeners.set(type, list);
    },
    Date,
    Math,
    Number,
    String,
    Array,
    Object,
    Uint8Array,
    JSON,
    crypto: globalThis.crypto,
    __TAURI__: {
      core: {
        invoke: async (cmd: string) => {
          invokeCalls.push(cmd);
          if (cmd === 'offline_get_bootstrap') {
            return {
              paired: true,
              has_sync_session: true,
              active_scope: {
                scope_key: 't1:o1',
                tenant_id: 't1',
                outlet_id: 'o1',
                tenant_name: 'Warung Demo',
                outlet_name: 'Utama',
                user_id: 'u1',
                username: 'kasir',
                full_name: 'Kasir Demo',
                user_role: 'cashier',
              },
              store_settings: { store_name: 'Warung Demo', receipt_paper_width: 58 },
              products_count: 0,
              discounts_count: 0,
              outbox_summary: {
                scope_key: 't1:o1',
                queued_count: 1,
                syncing_count: 0,
                conflict_count: 0,
                dead_letter_count: 0,
                synced_count: 0,
              },
            };
          }
          if (cmd === 'offline_search_products' || cmd === 'outbox_list_sales') {
            return [];
          }
          if (cmd === 'outbox_summary') {
            return {
              scope_key: 't1:o1',
              queued_count: 1,
              syncing_count: 0,
              conflict_count: 0,
              dead_letter_count: 0,
              synced_count: 0,
            };
          }
          if (cmd === 'offline_sync_now') {
            return syncMode === 'auth_required'
              ? {
                  status: 'auth_required',
                  synced_count: 0,
                  conflict_count: 0,
                  retried_count: 0,
                  catalog_refreshed: false,
                  message: 'Sesi login berakhir.',
                }
              : {
                  status: 'synced',
                  synced_count: 1,
                  conflict_count: 0,
                  retried_count: 0,
                  catalog_refreshed: true,
                  message: 'Sinkronisasi berhasil.',
                };
          }
          if (cmd === 'offline_sync_login') {
            return {
              ok: true,
              scope: {
                scope_key: 't1:o1',
                tenant_id: 't1',
                outlet_id: 'o1',
                tenant_name: 'Warung Demo',
                outlet_name: 'Utama',
                user_id: 'u1',
                username: 'kasir',
                full_name: 'Kasir Demo',
                user_role: 'cashier',
              },
              products_synced: 0,
              discounts_synced: 0,
              message: 'Login OK',
            };
          }
          return null;
        },
      },
    },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  new vm.Script(source, { filename: 'pos-app.js' }).runInContext(sandbox);

  // Let initial loadBootstrap settle
  await new Promise(resolve => setTimeout(resolve, 25));

  // Initially, paired + has_sync_session=true => login form hidden when dialog opens
  await getEl('btn-open-outbox').dispatchAsync('click');
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(getEl('sync-login-form').classList.contains('hidden'), true);

  // Trigger sync while server rejects token with auth_required; bootstrap still reports has_sync_session=true
  await getEl('btn-sync-now').dispatchAsync('click');
  await new Promise(resolve => setTimeout(resolve, 25));

  assert.ok(invokeCalls.includes('offline_sync_now'));
  assert.equal(
    getEl('sync-login-form').classList.contains('hidden'),
    false,
    '#sync-login-form must stay visible after auth_required even when bootstrap reports has_sync_session=true'
  );

  // Re-login clears authRequired and hides #sync-login-form again
  getEl('sync-username').value = 'kasir';
  getEl('sync-pin').value = '123456';
  await getEl('sync-login-form').dispatchAsync('submit');
  await new Promise(resolve => setTimeout(resolve, 25));

  assert.ok(invokeCalls.includes('offline_sync_login'));
  assert.equal(getEl('sync-login-form').classList.contains('hidden'), true);

  // Trigger auth_required again, then resolve via offline_sync_now returning status='synced'
  await getEl('btn-sync-now').dispatchAsync('click');
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(getEl('sync-login-form').classList.contains('hidden'), false);

  syncMode = 'synced';
  await getEl('btn-sync-now').dispatchAsync('click');
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(getEl('sync-login-form').classList.contains('hidden'), true);
});

test('tauri-bridge exposes Track 3 kiosk PIN, autostart, logs, offline parity, and hardware IPC contracts', async () => {
  const originalWindow = (globalThis as { window?: unknown }).window;
  const calls: Array<{ cmd: string; args?: Record<string, unknown> }> = [];

  try {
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

    const hwCfg: DesktopConfig = {
      server_url: 'https://pos.fahinex.com',
      low_spec_mode: 'auto',
      printer_transport: 'spooler',
      printer_name: '',
      printer_tcp_host: '',
      printer_tcp_port: 9100,
      printer_serial_port: '',
      printer_baud_rate: 9600,
      autostart_enabled: true,
      scale_enabled: true,
      scale_port: 'COM4',
      scale_baud_rate: 9600,
      scale_protocol: 'cas',
      customer_display_mode: 'secondary_window',
      customer_display_port: '',
      customer_display_baud_rate: 9600,
      barcode_hid_mode: 'raw_hid',
      barcode_serial_port: '',
      barcode_baud_rate: 9600,
      barcode_hid_vid_pid: '05e0:1200',
    };

    await saveDesktopConfig(hwCfg);
    await setKioskPin(null, '2580');
    await clearKioskPin('2580');
    await setKioskMode({ enabled: false, pin: '2580' });
    await exitAppWithPin('2580');
    await getAutostartStatus();
    await setAutostartEnabled(true);
    await getLogDiagnostics(50);
    await offlineGetLocalDailyReport('t1:o1');
    await readScaleWeight({ scale_port: 'COM4', scale_protocol: 'cas' });
    await tareScale();
    await updateCustomerDisplay({ item_name: 'Kopi', item_price: 5000, total: 5000 });
    await clearCustomerDisplay();
    await listMonitors();
    await toggleSecondaryDisplay(true);
    await listBarcodeDevices();
    await startBarcodeListener({ barcode_hid_mode: 'raw_hid', barcode_hid_vid_pid: '05e0:1200' });

    assert.deepEqual(
      calls.map(c => c.cmd),
      [
        'save_desktop_config',
        'set_kiosk_pin',
        'clear_kiosk_pin',
        'set_kiosk_mode',
        'exit_app_with_pin',
        'get_autostart_status',
        'set_autostart_enabled',
        'get_log_diagnostics',
        'offline_get_local_daily_report',
        'read_scale_weight',
        'tare_scale',
        'update_customer_display',
        'clear_customer_display',
        'list_monitors',
        'toggle_secondary_display',
        'list_barcode_devices',
        'start_barcode_listener',
      ]
    );

    assert.deepEqual(calls[3], {
      cmd: 'set_kiosk_mode',
      args: {
        enabled: false,
        alwaysOnTop: null,
        hideDecorations: null,
        shortcutGuard: null,
        pin: '2580',
      },
    });
    assert.deepEqual(calls[8], {
      cmd: 'offline_get_local_daily_report',
      args: { scopeKey: 't1:o1' },
    });
  } finally {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  }
});

test('desktop/ui/pos-app.js runs single-screen cash register, blocks logout with pending outbox, and shows daily summary in outbox modal', async () => {
  const source = await readFile(path.resolve('../desktop/ui/pos-app.js'), 'utf8');
  const posHtml = await readFile(path.resolve('../desktop/ui/pos.html'), 'utf8');

  // Permanent domain exclusion check in desktop UI
  for (const forbidden of [/kasbon/i, /\bbon\b/i, /amarthafin/i, /agentpos/i]) {
    assert.equal(forbidden.test(posHtml), false, `Forbidden domain term matched ${forbidden}`);
  }
  assert.equal(posHtml.includes('data-slot="toast-viewport"'), true, 'pos.html must mount shadcn toast viewport');
  assert.equal(posHtml.includes('src="toast-engine.js"'), true, 'pos.html must load zero-dep toast-engine.js');
  assert.equal(posHtml.includes('id="toast-bar"'), false, 'Legacy #toast-bar must be removed from pos.html');
  const indexHtml = await readFile(path.resolve('../desktop/ui/index.html'), 'utf8');
  assert.equal(posHtml.includes('closedby="any"'), true, 'pos.html dialogs must support light dismiss via closedby="any"');
  assert.equal(posHtml.includes('id="last-sale-banner"'), true, 'pos.html must include #last-sale-banner');
  assert.equal(indexHtml.includes('id="updater-endpoints"'), false, 'dead updater-endpoints textarea must be removed');
  assert.equal(indexHtml.includes('id="updater-pubkey"'), false, 'dead updater-pubkey textarea must be removed');
  assert.equal(indexHtml.includes('id="btn-test-connection"'), true, 'launcher must include Tes Koneksi button');
  assert.equal(indexHtml.includes('href="launcher.css"'), true, 'launcher must load launcher.css matching online settings');
  assert.equal(indexHtml.includes('src="theme-init.js"'), true, 'launcher must load theme-init.js');
  assert.equal(indexHtml.includes('src="toast-engine.js"'), true, 'launcher must load toast-engine.js');
  assert.equal(indexHtml.includes('data-slot="toast-viewport"'), true, 'launcher must mount toast viewport');
  assert.equal(indexHtml.includes('class="fahinex-switch"'), true, 'launcher must use online fahinex-switch toggles');
  assert.equal(indexHtml.includes('<style>'), false, 'launcher must not contain inline style block');

  const outboxPendingRows: Array<Record<string, unknown>> = [
    {
      checkout_key: '11111111-1111-4111-8111-111111111111',
      offline_receipt_code: 'OFF-261221-0001',
      created_at: '2026-12-21T03:00:00Z',
      status: 'queued',
      receipt_snapshot: {
        total: 30000,
        discount: 0,
        payment_received: 50000,
        change: 20000,
        items: [{ name: 'Beras Pandan Wangi', qty: 2, unit_price: 15000, subtotal: 30000 }],
      },
    },
  ];
  let healthProbeResult = { ok: false, status: 0, message: 'Offline' };
  // Trimmed unnecessary offline UI elements check
  for (const removedId of [
    'pos-mode-navigation',
    'panel-stock',
    'panel-report',
    'panel-diag',
    'pos-loyalty-disclosure-btn',
    'customer-search-input',
    'offline-promo-pills',
    'open-shift-form',
    'btn-sync-logout',
    'btn-bulk-remove-cart',
  ]) {
    assert.equal(posHtml.includes(`id="${removedId}"`), false, `Removed element ${removedId} must not exist in pos.html`);
  }

  class MockClassList {
    private classes = new Set<string>();
    constructor(initial: string[] = []) {
      initial.forEach(c => this.classes.add(c));
    }
    add(...names: string[]) {
      names.forEach(n => this.classes.add(n));
    }
    remove(...names: string[]) {
      names.forEach(n => this.classes.delete(n));
    }
    toggle(name: string, force?: boolean) {
      if (force === undefined) {
        if (this.classes.has(name)) {
          this.classes.delete(name);
          return false;
        }
        this.classes.add(name);
        return true;
      }
      if (force) this.classes.add(name);
      else this.classes.delete(name);
      return force;
    }
    contains(name: string) {
      return this.classes.has(name);
    }
  }

  class MockElement {
    id = '';
    className = '';
    classList = new MockClassList();
    dataset: Record<string, string> = {};
    style: Record<string, string> = {};
    textContent = '';
    value = '';
    disabled = false;
    hidden = false;
    colSpan = 1;
    children: MockElement[] = [];
    listeners = new Map<string, Array<(e?: unknown) => unknown>>();
    attributes = new Map<string, string>();
    constructor(tag = 'div', initialClasses: string[] = []) {
      this.id = tag;
      this.classList = new MockClassList(initialClasses);
    }
    addEventListener(type: string, fn: (e?: unknown) => unknown) {
      const list = this.listeners.get(type) ?? [];
      list.push(fn);
      this.listeners.set(type, list);
    }
    async dispatchAsync(type: string, eventObj: Record<string, unknown> = {}) {
      const list = this.listeners.get(type) ?? [];
      for (const fn of list) {
        await fn({ preventDefault() {}, ...eventObj });
      }
    }
    click() {
      void this.dispatchAsync('click');
    }
    focus() {}
    select() {}
    reset() {
      this.value = '';
    }
    showModal() {}
    close() {}
    setAttribute(k: string, v: string) {
      this.attributes.set(k, v);
    }
    getAttribute(k: string) {
      return this.attributes.get(k) ?? null;
    }
    appendChild(child: MockElement) {
      this.children.push(child);
      return child;
    }
    replaceChildren(...nodes: MockElement[]) {
      this.children = nodes;
    }
  }

  const elements = new Map<string, MockElement>();
  const getEl = (id: string) => {
    let el = elements.get(id);
    if (!el) {
      el = new MockElement(id, []);
      elements.set(id, el);
    }
    return el;
  };

  const invokeCalls: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
  const checkoutInputs: Array<Record<string, unknown>> = [];

  const mockDocument = {
    getElementById: (id: string) => getEl(id),
    createElement: (tag: string) => new MockElement(tag),
    querySelectorAll: () => [],
    addEventListener: () => {},
  };

  const windowListeners = new Map<string, Array<(e?: unknown) => unknown>>();
  const sandbox: Record<string, unknown> = {
    document: mockDocument,
    setTimeout: (fn: () => void, ms?: number) => {
      const t = setTimeout(fn, ms);
      if ((ms ?? 0) >= 500 && typeof t.unref === 'function') t.unref();
      return t;
    },
    clearTimeout,
    addEventListener: (type: string, fn: (e?: unknown) => unknown) => {
      const list = windowListeners.get(type) ?? [];
      list.push(fn);
      windowListeners.set(type, list);
    },
    Date,
    Math,
    Number,
    String,
    Array,
    Object,
    Uint8Array,
    JSON,
    crypto: globalThis.crypto,
    __TAURI__: {
      core: {
        invoke: async (cmd: string, args?: Record<string, unknown>) => {
          invokeCalls.push({ cmd, args });
          if (cmd === 'offline_get_bootstrap') {
            return {
              paired: true,
              has_sync_session: true,
              active_scope: {
                scope_key: 't1:o1',
                tenant_id: 't1',
                outlet_id: 'o1',
                tenant_name: 'Warung Demo',
                outlet_name: 'Utama',
                user_id: 'u1',
                username: 'kasir',
                full_name: 'Kasir Demo',
                user_role: 'cashier',
              },
              store_settings: { store_name: 'Warung Demo', receipt_paper_width: 58 },
              products_count: 1,
              discounts_count: 0,
              outbox_summary: {
                scope_key: 't1:o1',
                queued_count: 0,
                syncing_count: 0,
                conflict_count: 0,
                dead_letter_count: 0,
                synced_count: 0,
              },
            };
          }
          if (cmd === 'get_desktop_config') {
            return {
              scale_enabled: true,
              customer_display_mode: 'secondary_window',
              barcode_hid_mode: 'wedge',
            };
          }
          if (cmd === 'offline_search_products') {
            return [
              {
                id: 'prod-1',
                barcode: '8991001',
                name: 'Beras Pandan Wangi',
                category: 'Sembako',
                unit: 'kg',
                sell_price: '15000',
                stock_qty: '20',
                auto_convert_stock: 0,
                effective_stock: 20,
                pricing_tiers: [],
                active_discount: null,
              },
            ];
          }
          if (cmd === 'read_scale_weight') {
            return {
              weight_kg: 2.0,
              raw_unit: 'kg',
              raw_frame: 'ST,GS,+  2.000kg',
              stable: true,
              protocol: 'cas',
            };
          }
          if (cmd === 'offline_checkout_cash') {
            const input = (args?.input ?? {}) as Record<string, unknown>;
            checkoutInputs.push(input);
            return {
              entry: { offline_receipt_code: 'OFF-261221-0001' },
              updated_stocks: [],
            };
          }
          if (cmd === 'offline_get_local_daily_report') {
            return {
              scope_key: 't1:o1',
              date_wib: '2026-12-21',
              tx_count: 1,
              total_cash_sales: 30000,
              total_discount: 0,
              queued_count: 1,
              synced_count: 0,
              conflict_count: 0,
              dead_letter_count: 0,
              transactions: [
                {
                  checkout_key: '11111111-1111-4111-8111-111111111111',
                  offline_receipt_code: 'OFF-261221-0001',
                  created_at: '2026-12-21T03:00:00Z',
                  status: 'queued',
                  total_amount: 30000,
                  discount: 0,
                  payable_amount: 30000,
                  cashier: 'Kasir Demo',
                  items_count: 1,
                  customer_id: '22222222-2222-4222-8222-222222222222',
                },
              ],
            };
          }
          if (cmd === 'outbox_summary') {
            return {
              scope_key: 't1:o1',
              queued_count: 1,
              syncing_count: 0,
              conflict_count: 0,
              dead_letter_count: 0,
              synced_count: 0,
            };
          }
          if (cmd === 'outbox_list_sales') {
            return outboxPendingRows.slice();
          }
          if (cmd === 'outbox_delete_sale') {
            return true;
          }
          if (cmd === 'check_server_health') {
            return healthProbeResult;
          }
          return [];
        },
      },
    },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  new vm.Script(source, { filename: 'pos-app.js' }).runInContext(sandbox);

  await new Promise(resolve => setTimeout(resolve, 30));

  // Add catalog product, read scale weight (qty 2), and pay cash (no customer PII offline)
  assert.equal(getEl('catalog-list').children.length, 1);
  await getEl('catalog-list').children[0].dispatchAsync('click');
  await getEl('btn-read-scale').dispatchAsync('click');
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(getEl('scale-weight-badge').textContent, '2.000 kg');

  getEl('input-cash-received').value = '50000';
  await getEl('btn-pay-cash').dispatchAsync('click');
  await new Promise(resolve => setTimeout(resolve, 25));

  assert.equal(checkoutInputs.length, 1);
  assert.equal(checkoutInputs[0].customer_id, null);
  assert.equal(checkoutInputs[0].redeem_loyalty_reward, false);
  assert.equal(checkoutInputs[0].total_amount, 30000);

  // Last-sale banner displays change right after checkout and hides when next item is added
  assert.equal(getEl('last-sale-banner').classList.contains('hidden'), false);
  assert.equal(getEl('last-sale-change').textContent.includes('20.000'), true);
  await getEl('catalog-list').children[0].dispatchAsync('click');
  assert.equal(getEl('last-sale-banner').classList.contains('hidden'), true);

  // Open outbox modal -> daily summary rendered & logout hard-blocked while pending > 0
  await getEl('btn-open-outbox').dispatchAsync('click');
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(getEl('outbox-daily-tx-count').textContent, '1');
  assert.equal(getEl('outbox-daily-pending-count').textContent, '1');
  assert.equal(getEl('btn-account-logout').disabled, true);
  await getEl('btn-account-logout').dispatchAsync('click');
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(invokeCalls.some(c => c.cmd === 'offline_sync_logout'), false);

  // 2-step delete guard on outbox entry: first click arms confirmation, second click deletes
  const firstCard = getEl('outbox-entries-list').children[0];
  const cardActions = firstCard.children[firstCard.children.length - 1];
  const deleteBtn = cardActions.children[cardActions.children.length - 1];
  await deleteBtn.dispatchAsync('click');
  assert.equal(deleteBtn.textContent, 'Yakin Hapus?');
  assert.equal(invokeCalls.some(c => c.cmd === 'outbox_delete_sale'), false);
  await deleteBtn.dispatchAsync('click');
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(invokeCalls.some(c => c.cmd === 'outbox_delete_sale'), true);

  // Passive online probe updates button state without forcing navigation
  healthProbeResult = { ok: true, status: 200, message: 'OK' };
  const onlineHandlers = windowListeners.get('online') ?? [];
  for (const fn of onlineHandlers) {
    await fn();
  }
  await new Promise(resolve => setTimeout(resolve, 20));
  const checkBtn = getEl('btn-check-online');
  assert.equal(checkBtn.getAttribute('data-server-online'), 'true');
  assert.equal(getEl('btn-check-online-label').textContent, 'Server Online · Kembali');
});
