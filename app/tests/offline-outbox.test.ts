import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { PGlite } from '@electric-sql/pglite';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { migrate } from '../scripts/migrate.mjs';
import { db } from '../lib/db';
import { DEFAULT_OUTLET_ID, DEFAULT_TENANT_ID } from '../lib/tenant';
import {
  buildOfflineScopeKey,
  classifyOutboxReplayOutcome,
  generateOfflineReceiptCode,
  idbClearCatalogAndDiscounts,
  idbDeleteOfflineSale,
  idbListOfflineSales,
  idbLoadCatalog,
  idbRequeueOfflineSale,
  idbSaveCatalog,
  idbSaveOfflineSale,
  isNetworkCheckoutError,
  replayOutboxSequentially,
  type OfflineSaleOutboxEntry,
} from '../lib/cache/offline-db';
import {
  clearProductCache,
  refreshProductCache,
  setDesktopDiscountsSnapshot,
  setDesktopScopeContext,
  setDesktopStoreSettingsSnapshot,
  setProductCacheScope,
} from '../lib/cache/product-cache';
import { buildPrintableReceiptHtml } from '../lib/print/receipt';
import { generateEscPosCommands } from '../lib/print/bluetooth';
import { GET as expiringSoonGet } from '../app/api/products/expiring-soon/route';
import { GET as productsGet, POST as productsPost } from '../app/api/products/route';

function makeOutboxEntry(
  key: string,
  scopeKey: string,
  createdAt: string,
  status: OfflineSaleOutboxEntry['status'] = 'queued'
): OfflineSaleOutboxEntry {
  return {
    checkout_key: key,
    scopeKey,
    offline_receipt_code: `OFF-261218-${key.slice(0, 4).toUpperCase()}`,
    created_at: createdAt,
    status,
    attempts: 0,
    payload: {
      checkout_key: key,
      total_amount: 10000,
      discount: 0,
      payment_method: 'CASH',
      payment_received: 20000,
      change_given: 10000,
      items: [
        {
          is_manual: true,
          custom_name: 'Kopi Susu',
          quantity: 1,
          unit_price: 10000,
          subtotal: 10000,
        },
      ],
    },
    receipt_snapshot: {
      cashier: 'Kasir Offline',
      items: [{ name: 'Kopi Susu', qty: 1, unit_price: 10000, subtotal: 10000 }],
      total: 10000,
      discount: 0,
      payment_received: 20000,
      change: 10000,
    },
  };
}

test('offline-db partitions catalog & outbox by tenant:outlet, formats offline receipts, and replays FIFO with conflict isolation', async () => {
  const scopeA = buildOfflineScopeKey('tenant-1', 'outlet-a');
  const scopeB = buildOfflineScopeKey('tenant-1', 'outlet-b');
  assert.equal(scopeA, 'tenant-1:outlet-a');
  assert.notEqual(scopeA, scopeB);

  // 1. Offline receipt code & HTML / ESC-POS pending banner
  const offCode = generateOfflineReceiptCode(new Date('2026-12-18T11:00:00+07:00'));
  assert.match(offCode, /^OFF-261218-[0-9A-F]{4}$/);
  assert.equal(offCode.length, 15);

  const html = buildPrintableReceiptHtml({
    type: 'warung',
    transaction_code: offCode,
    cashier: 'Siti',
    items: [{ name: 'Teh Botol', qty: 1, unit_price: 5000, subtotal: 5000 }],
    total: 5000,
    payment_method: 'CASH',
    payment_received: 10000,
    change: 5000,
    timestamp: '2026-12-18T11:00:00+07:00',
    offline_pending: true,
  });
  assert.ok(html.includes('[OFFLINE - MENUNGGU SINKRONISASI]'));

  const escText = new TextDecoder().decode(
    generateEscPosCommands(
      {
        type: 'warung',
        transaction_code: offCode,
        cashier: 'Siti',
        items: [{ name: 'Teh Botol', qty: 1, unit_price: 5000, subtotal: 5000 }],
        total: 5000,
        payment_method: 'CASH',
        payment_received: 10000,
        change: 5000,
        timestamp: '2026-12-18T11:00:00+07:00',
        offline_pending: true,
      },
      32
    )
  );
  assert.ok(escText.includes('[OFFLINE - MENUNGGU SINKRON]'));

  // 2. Partitioned catalog persistence & clear-on-logout isolation
  await idbSaveCatalog(scopeA, [
    { id: 'p-a', barcode: '111', name: 'Produk A', sell_price: '5000', stock_qty: '10' },
  ]);
  await idbSaveCatalog(scopeB, [
    { id: 'p-b', barcode: '222', name: 'Produk B', sell_price: '7000', stock_qty: '4' },
  ]);
  assert.equal((await idbLoadCatalog(scopeA))[0]?.id, 'p-a');
  assert.equal((await idbLoadCatalog(scopeB))[0]?.id, 'p-b');

  // Outbox entries survive catalog clear on logout while catalog is wiped
  const e1 = makeOutboxEntry('aaaa1111-0000-4000-8000-000000000001', scopeA, '2026-12-18T03:00:00.000Z');
  const e2 = makeOutboxEntry('bbbb2222-0000-4000-8000-000000000002', scopeA, '2026-12-18T03:05:00.000Z');
  const e3 = makeOutboxEntry('cccc3333-0000-4000-8000-000000000003', scopeA, '2026-12-18T03:10:00.000Z');
  const otherBranch = makeOutboxEntry('dddd4444-0000-4000-8000-000000000004', scopeB, '2026-12-18T03:01:00.000Z');

  await idbSaveOfflineSale(e2);
  await idbSaveOfflineSale(e1);
  await idbSaveOfflineSale(e3);
  await idbSaveOfflineSale(otherBranch);
  await idbClearCatalogAndDiscounts();
  assert.equal((await idbLoadCatalog(scopeA)).length, 0);

  const scopeAOutbox = await idbListOfflineSales(scopeA);
  assert.deepEqual(
    scopeAOutbox.map(e => e.checkout_key),
    [e1.checkout_key, e2.checkout_key, e3.checkout_key]
  );

  // 3. Error classification & sequential FIFO replay (1 synced, 1 stock conflict 409, 1 network retry stop)
  assert.equal(isNetworkCheckoutError(new TypeError('Failed to fetch')), true);
  assert.equal(classifyOutboxReplayOutcome(201), 'synced');
  assert.equal(classifyOutboxReplayOutcome(409, { error: { code: 'INSUFFICIENT_STOCK' } }), 'conflict');
  assert.equal(classifyOutboxReplayOutcome(409, { error: { code: 'checkout_in_progress' } }), 'retry');
  assert.equal(classifyOutboxReplayOutcome(503), 'retry');

  const submittedOrder: string[] = [];
  const conflicts: Array<{ key: string; code: string; msg: string }> = [];
  const summary = await replayOutboxSequentially(
    scopeAOutbox,
    async entry => {
      submittedOrder.push(entry.checkout_key);
      if (entry.checkout_key === e1.checkout_key) {
        return { ok: true, status: 201, body: { transaction_code: 'FX-261218-AAAAAA' } };
      }
      if (entry.checkout_key === e2.checkout_key) {
        return {
          ok: false,
          status: 409,
          body: { error: { code: 'INSUFFICIENT_STOCK', message: 'Stok tidak mencukupi' } },
        };
      }
      return { ok: false, status: 0, networkError: true };
    },
    {
      onSynced: async entry => {
        await idbDeleteOfflineSale(entry.checkout_key);
      },
      onConflict: async (entry, code, msg) => {
        conflicts.push({ key: entry.checkout_key, code, msg });
        await idbSaveOfflineSale({ ...entry, status: 'conflict', conflict_code: code, last_error: msg });
      },
    }
  );

  assert.deepEqual(submittedOrder, [e1.checkout_key, e2.checkout_key, e3.checkout_key]);
  assert.deepEqual(summary.syncedKeys, [e1.checkout_key]);
  assert.deepEqual(summary.conflictKeys, [e2.checkout_key]);
  assert.deepEqual(summary.retriedKeys, [e3.checkout_key]);
  assert.equal(summary.stoppedEarly, true);
  assert.equal(conflicts[0]?.code, 'INSUFFICIENT_STOCK');

  // Cleanup outbox memory
  await idbDeleteOfflineSale(e2.checkout_key);
  await idbDeleteOfflineSale(e3.checkout_key);
  await idbDeleteOfflineSale(otherBranch.checkout_key);
});

test('Jalur 0 PGlite: expiring-soon returns exact YYYY-MM-DD calendar date and excludes 0-stock products', async () => {
  const pg = new PGlite({ extensions: { uuid_ossp, pgcrypto, pg_trgm } });
  const client = {
    async query(sql: string, params?: unknown[]) {
      const result = params?.length ? await pg.query(sql, params) : (await pg.exec(sql)).at(-1)!;
      return {
        rows: result.rows as Record<string, unknown>[],
        rowCount: result.rows.length || result.affectedRows || 0,
      };
    },
    release() {},
  };

  const originalQuery = db.query;
  const originalConnect = db.connect;
  db.query = client.query as typeof db.query;
  db.connect = (async () => client) as unknown as typeof db.connect;

  try {
    await pg.exec(
      "DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='pos_admin') THEN CREATE ROLE pos_admin; END IF; END $$;"
    );
    await pg.exec(await readFile('../db/init/001_schema.sql', 'utf8'));
    await pg.exec(await readFile('../db/init/002_local_master_products.sql', 'utf8'));
    await migrate(client, path.resolve('migrations'));

    const seededOwner = await client.query(
      `INSERT INTO core.users (username, full_name, role, pin_hash, is_active)
       VALUES ('owner_j0', 'Owner J0', 'owner', crypt('owner123', gen_salt('bf', 10)), true)
       RETURNING id`
    );
    const ownerId = String(seededOwner.rows[0].id);
    const headers = {
      'content-type': 'application/json',
      'x-user-id': ownerId,
      'x-user-role': 'owner',
      'x-tenant-id': DEFAULT_TENANT_ID,
      'x-outlet-id': DEFAULT_OUTLET_ID,
    };

    // Create 1 expired item with stock_qty = 0 (must be excluded from alert)
    const zeroStock = await productsPost(
      new Request('http://localhost:3000/api/products', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          barcode: 'EXP-ZERO-01',
          name: 'Stok Kosong Exp',
          cost_price: 1000,
          sell_price: 2000,
          stock_qty: 0,
          nearest_expiry_date: '2026-12-12',
        }),
      })
    );
    assert.equal(zeroStock.status, 201);

    // Create 1 expired item with stock_qty = 4 (must appear with exact '2026-12-12')
    const liveStock = await productsPost(
      new Request('http://localhost:3000/api/products', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          barcode: 'EXP-LIVE-01',
          name: 'Stok Ada Exp',
          cost_price: 1000,
          sell_price: 2000,
          stock_qty: 4,
          nearest_expiry_date: '2026-12-12',
        }),
      })
    );
    assert.equal(liveStock.status, 201);

    const expRes = await expiringSoonGet(
      new NextRequest('http://localhost:3000/api/products/expiring-soon?days=7', { headers })
    );
    assert.equal(expRes.status, 200);
    const expData = await expRes.json();
    assert.equal(expData.items.length, 1);
    assert.equal(expData.items[0].barcode, 'EXP-LIVE-01');
    assert.equal(expData.items[0].nearest_expiry_date, '2026-12-12');

    // GET /api/products also returns pure 'YYYY-MM-DD' matching expiring-soon identically
    const prodRes = await productsGet(
      new Request('http://localhost:3000/api/products?search=EXP-LIVE-01', { headers })
    );
    assert.equal(prodRes.status, 200);
    const prodData = await prodRes.json();
    assert.equal(prodData.items[0].nearest_expiry_date, '2026-12-12');
  } finally {
    db.query = originalQuery;
    db.connect = originalConnect;
    await pg.close();
  }
});

test('offline-db and product-cache delegate to Rust SQLite WAL when isTauriDesktop() is true', async () => {
  const originalWindow = (globalThis as { window?: unknown }).window;
  const originalFetch = globalThis.fetch;
  const calls: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
  const scopeKey = 'tenant-tauri:outlet-tauri';
  const entry = makeOutboxEntry('eeee5555-0000-4000-8000-000000000005', scopeKey, '2026-12-20T04:00:00.000Z');

  try {
    (globalThis as { window?: unknown }).window = {
      __TAURI__: {
        core: {
          invoke: async (cmd: string, args?: Record<string, unknown>) => {
            calls.push({ cmd, args });
            if (cmd === 'outbox_list_sales') {
              return [
                {
                  checkout_key: entry.checkout_key,
                  scope_key: scopeKey,
                  offline_receipt_code: entry.offline_receipt_code,
                  created_at: entry.created_at,
                  status: 'queued',
                  attempts: 0,
                  next_retry_at: null,
                  last_error: null,
                  conflict_code: null,
                  payload: entry.payload,
                  receipt_snapshot: entry.receipt_snapshot,
                  server_sale_id: null,
                  server_tx_code: null,
                  updated_at: entry.created_at,
                },
              ];
            }
            if (cmd === 'offline_cache_snapshot') {
              return 1;
            }
            return { ok: true };
          },
        },
      },
    };

    await idbSaveOfflineSale(entry);
    const listed = await idbListOfflineSales(scopeKey);
    assert.equal(listed.length, 1);
    assert.equal(listed[0]?.scopeKey, scopeKey);
    await idbRequeueOfflineSale(entry.checkout_key, scopeKey);
    await idbDeleteOfflineSale(entry.checkout_key);

    assert.deepEqual(
      calls.slice(0, 4).map(c => c.cmd),
      ['outbox_enqueue_sale', 'outbox_list_sales', 'outbox_requeue_entry', 'outbox_delete_sale']
    );

    // Mirror catalog + discounts + store settings via offline_cache_snapshot
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          items: [
            {
              id: 'prod-1',
              barcode: '899001',
              name: 'Gula Pasir 1kg',
              category: 'Sembako',
              unit: 'kg',
              sell_price: '16000',
              stock_qty: '5',
              auto_convert_stock: 0,
              effective_stock: 5,
              pricing_tiers: [{ id: 't1', product_id: 'prod-1', min_qty: 3, tier_price: 15000, name: 'Grosir 3+' }],
              active_discount: null,
            },
          ],
          total: 1,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    clearProductCache();
    setDesktopScopeContext({
      tenantId: 'tenant-tauri',
      outletId: 'outlet-tauri',
      tenantName: 'Toko Tauri',
      outletName: 'Cabang Utama',
      userId: 'user-1',
      username: 'kasir1',
      fullName: 'Kasir Satu',
      userRole: 'cashier',
    });
    setProductCacheScope('tenant-tauri', 'outlet-tauri');
    setDesktopDiscountsSnapshot(scopeKey, [
      {
        id: 'disc-1',
        name: 'Diskon Akhir Pekan',
        discount_type: 'global',
        value_type: 'percentage',
        discount_value: 10,
        min_purchase_amount: 50000,
        is_active: true,
      },
    ]);
    setDesktopStoreSettingsSnapshot({ store_name: 'Toko Tauri', receipt_paper_width: 80 });

    const products = await refreshProductCache(true);
    assert.equal(products.length, 1);

    // Allow microtasks from fire-and-forget mirrorDesktopSnapshot to settle
    await new Promise(resolve => setTimeout(resolve, 20));

    const snapshotCall = calls.find(c => c.cmd === 'offline_cache_snapshot');
    assert.ok(snapshotCall, 'Expected offline_cache_snapshot IPC call in Tauri mode');
    const snapshotArgs = snapshotCall.args as {
      scope: { scope_key: string; outlet_name: string };
      products: Array<{ id: string; pricing_tiers: Array<{ min_qty: number; tier_price: number }> }>;
      discounts: Array<{ id: string }>;
      storeSettingsJson: string;
    };
    assert.equal(snapshotArgs.scope.scope_key, scopeKey);
    assert.equal(snapshotArgs.scope.outlet_name, 'Cabang Utama');
    assert.equal(snapshotArgs.products[0]?.pricing_tiers[0]?.tier_price, 15000);
    // Auto-promos are intentionally excluded from offline SQLite WAL snapshots.
    assert.deepEqual(snapshotArgs.discounts, []);
    assert.match(snapshotArgs.storeSettingsJson, /Toko Tauri/);
  } finally {
    clearProductCache();
    globalThis.fetch = originalFetch;
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  }
});
