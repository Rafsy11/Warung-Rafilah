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
  getDesktopConfig,
  getDesktopSystemProfile,
  getKioskState,
  installAppUpdate,
  isTauriDesktop,
  listNativePrinters,
  offlineCacheSnapshot,
  offlineCheckoutCash,
  offlineGetBootstrap,
  offlineListDiscounts,
  offlineLookupBarcode,
  offlineOpenShift,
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
  saveDesktopConfig,
  setKioskMode,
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
    await offlineListDiscounts('t1:o1');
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
    await offlineOpenShift(150000);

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
        'offline_list_discounts',
        'offline_checkout_cash',
        'offline_sync_login',
        'offline_sync_logout',
        'offline_sync_now',
        'offline_open_shift',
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
    assert.deepEqual(calls[23], {
      cmd: 'offline_open_shift',
      args: { startingCash: 150000 },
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
      const initial = id === 'sync-login-form' || id === 'open-shift-form' || id === 'toast-bar' ? ['hidden'] : [];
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

  const sandbox: Record<string, unknown> = {
    document: mockDocument,
    setTimeout,
    clearTimeout,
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
          if (cmd === 'offline_search_products' || cmd === 'offline_list_discounts' || cmd === 'outbox_list_sales') {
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
