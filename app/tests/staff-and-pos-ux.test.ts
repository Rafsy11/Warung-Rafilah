import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { NextRequest } from 'next/server';
import {
  validateStaffCreateInput,
  validateStaffUpdateInput,
} from '../lib/staff-validation';
import {
  MAX_QRIS_IMAGE_DATA_LENGTH,
  sanitizeStoreSettingsPatch,
} from '../lib/store-settings-types';
import { buildPrintableReceiptHtml } from '../lib/print/receipt';
import {
  MAX_HELD_CARTS,
  holdCart,
  popHeldCart,
  removeHeldCart,
  type HeldCart,
} from '../lib/pos/held-carts';
import {
  PRODUCTS_CSV_TEMPLATE,
  exportProductsToCsv,
  parseProductsCsv,
} from '../lib/products/csv';
import { migrate } from '../scripts/migrate.mjs';
import { db } from '../lib/db';
import { GET as getStaffRoute, POST as postStaffRoute } from '../app/api/staff/route';
import { PATCH as patchStaffRoute } from '../app/api/staff/[id]/route';
import { POST as importCsvRoute } from '../app/api/products/import-csv/route';
import { GET as getSaleDetailRoute } from '../app/api/sales/[id]/route';

const SAMPLE_PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test('validateStaffCreateInput and validateStaffUpdateInput enforce alphanumeric username, role, and PIN rules', () => {
  assert.equal(validateStaffCreateInput({ username: 'a', full_name: 'Kasir', role: 'cashier', pin: 'abc123' }).valid, false);
  assert.equal(validateStaffCreateInput({ username: 'kasir_pagi', full_name: 'Siti', role: 'cashier', pin: 'abc123' }).valid, false);
  assert.equal(validateStaffCreateInput({ username: 'kasir_1', full_name: 'Siti', role: 'superadmin', pin: 'abc123' }).valid, false);
  assert.equal(validateStaffCreateInput({ username: 'kasir_1', full_name: 'Siti', role: 'cashier', pin: '123456' }).valid, false);
  assert.equal(validateStaffCreateInput({ username: 'kasir_1', full_name: 'Siti', role: 'cashier', pin: 'abcdef' }).valid, false);
  assert.equal(validateStaffCreateInput({ username: 'owner01', full_name: 'Bos', role: 'owner', pin: 'abc123' }).valid, false);

  const okCreate = validateStaffCreateInput({
    username: '  Kasir.Pagi1  ',
    full_name: '  Siti Aminah  ',
    role: 'cashier',
    pin: 'K4sir1',
  });
  assert.equal(okCreate.valid, true);
  assert.equal(okCreate.data?.username, 'kasir.pagi1');
  assert.equal(okCreate.data?.full_name, 'Siti Aminah');

  assert.equal(validateStaffUpdateInput({}).valid, false);
  assert.equal(validateStaffUpdateInput({ pin: '123456' }).valid, false);

  const okUpdate = validateStaffUpdateInput({ full_name: 'Budi Santoso', is_active: false });
  assert.equal(okUpdate.valid, true);
  assert.deepEqual(okUpdate.patch, { full_name: 'Budi Santoso', is_active: false });
});

test('sanitizeStoreSettingsPatch validates print_mode and blocks unsafe or oversized qris_image_data', () => {
  const validPatch = sanitizeStoreSettingsPatch({
    print_mode: 'bluetooth',
    qris_image_data: SAMPLE_PNG_DATA_URL,
  });
  assert.equal(validPatch.valid, true);
  assert.equal(validPatch.patch.print_mode, 'bluetooth');
  assert.equal(validPatch.patch.qris_image_data, SAMPLE_PNG_DATA_URL);

  // Clearing QRIS image is allowed
  const clearPatch = sanitizeStoreSettingsPatch({ qris_image_data: '' });
  assert.equal(clearPatch.valid, true);
  assert.equal(clearPatch.patch.qris_image_data, '');

  // Reject invalid printer mode
  assert.equal(sanitizeStoreSettingsPatch({ print_mode: 'usb-raw' }).valid, false);

  // Reject SVG data URL (XSS vector)
  assert.equal(
    sanitizeStoreSettingsPatch({
      qris_image_data: 'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+',
    }).valid,
    false
  );

  // Reject oversized image data
  const hugePayload = `data:image/png;base64,${'A'.repeat(MAX_QRIS_IMAGE_DATA_LENGTH + 10)}`;
  assert.equal(sanitizeStoreSettingsPatch({ qris_image_data: hugePayload }).valid, false);
});

test('buildPrintableReceiptHtml escapes XSS payloads and renders dynamic store branding', () => {
  const html = buildPrintableReceiptHtml(
    {
      type: 'warung',
      transaction_code: 'TRX-SAFE-01',
      cashier: 'Kasir <Admin>',
      items: [
        { name: '<script>alert(1)</script> Kopi', qty: 2, unit_price: 5000, subtotal: 10000 },
      ],
      total: 9000,
      discount: 1000,
      payment_method: 'CASH',
      payment_received: 10000,
      change: 1000,
      timestamp: '2026-12-14T08:30:00Z',
    },
    {
      store_name: 'Toko <Berjaya> & Co',
      store_address: 'Jl. Melati No. 5',
      store_phone: '081234567890',
      receipt_footer: 'Matur Nuwun!',
    }
  );

  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt; Kopi/);
  assert.match(html, /Toko &lt;Berjaya&gt; &amp; Co/);
  assert.match(html, /Matur Nuwun!/);
  assert.match(html, /@page\s*\{\s*size:\s*58mm auto;/);
  assert.doesNotMatch(html, /WARUNG RAFILAH/i);
});

test('holdCart, popHeldCart, and removeHeldCart enforce limits and preserve cart integrity', () => {
  const sampleItem = {
    id: 'p-1',
    barcode: '899001',
    name: 'Teh Botol',
    qty: 2,
    price: 5000,
    subtotal: 10000,
  };

  // Empty cart cannot be parked
  assert.equal(holdCart([], [], 0).ok, false);

  let queue: HeldCart[] = [];
  for (let i = 1; i <= MAX_HELD_CARTS; i++) {
    const res = holdCart(queue, [sampleItem], 1000, `Antrean #${i}`);
    assert.equal(res.ok, true);
    queue = res.list;
  }
  assert.equal(queue.length, MAX_HELD_CARTS);
  assert.equal(queue[0].total, 9000);

  // 6th cart must be blocked
  const overflow = holdCart(queue, [sampleItem], 0, 'Overflow');
  assert.equal(overflow.ok, false);

  // Pop restores the exact entry and shrinks queue
  const targetId = queue[2].id;
  const { popped, remaining } = popHeldCart(queue, targetId);
  assert.ok(popped);
  assert.equal(popped.id, targetId);
  assert.equal(remaining.length, MAX_HELD_CARTS - 1);

  // Remove deletes without returning
  const afterRemove = removeHeldCart(remaining, remaining[0].id);
  assert.equal(afterRemove.length, MAX_HELD_CARTS - 2);
});

test('parseProductsCsv and exportProductsToCsv handle delimiters, validation, and formula injection', () => {
  const fromTemplate = parseProductsCsv(PRODUCTS_CSV_TEMPLATE);
  assert.equal(fromTemplate.errors.length, 0);
  assert.equal(fromTemplate.rows.length, 2);
  assert.equal(fromTemplate.rows[0].sell_price, 2000);

  // Semicolon CSV + Indonesian headers + invalid row reporting
  const semiCsv = [
    'kode;nama_produk;kategori;satuan;modal;harga_jual;stok;min_stok',
    'SKU-01;Gula Pasir 1kg;Sembako;kg;14000;17500;25;5',
    'SKU-BAD;;Sembako;kg;1000;0;5;2',
  ].join('\n');
  const parsedSemi = parseProductsCsv(semiCsv);
  assert.equal(parsedSemi.rows.length, 1);
  assert.equal(parsedSemi.rows[0].barcode, 'SKU-01');
  assert.equal(parsedSemi.errors.length, 1);
  assert.equal(parsedSemi.errors[0].line, 3);

  // Formula injection protection on export
  const exported = exportProductsToCsv([
    {
      barcode: '=HYPERLINK("http://evil")',
      name: '+SUM(A1:A5), "Special"',
      category: 'Minuman',
      unit: 'pcs',
      cost_price: 1000,
      sell_price: 2000,
      stock_qty: 10,
      reorder_threshold: 3,
    },
  ]);
  const lines = exported.split('\n');
  assert.equal(lines.length, 2);
  assert.match(lines[1], /^"'=HYPERLINK\(""http:\/\/evil""\)"/);
  assert.match(lines[1], /"'\+SUM\(A1:A5\), ""Special"""/);
});

test('Staff API, CSV Bulk Import API, and Sale Detail API operate safely against migrated PostgreSQL schema', async () => {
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
    await pg.exec("DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='pos_admin') THEN CREATE ROLE pos_admin; END IF; END $$;");
    await pg.exec(await readFile('../db/init/001_schema.sql', 'utf8'));
    await pg.exec(await readFile('../db/init/002_local_master_products.sql', 'utf8'));
    await migrate(client, path.resolve('migrations'));

    const ownerId = (await client.query("SELECT id FROM core.users WHERE username='admin'")).rows[0].id as string;

    // 1. Cashier cannot access GET or POST /api/staff (403)
    const cashierList = await getStaffRoute(
      new NextRequest('http://localhost/api/staff', {
        headers: { 'x-user-id': ownerId, 'x-user-role': 'cashier' },
      })
    );
    assert.equal(cashierList.status, 403);

    // 2. Owner creates a new cashier account
    const createRes = await postStaffRoute(
      new NextRequest('http://localhost/api/staff', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-user-id': ownerId, 'x-user-role': 'owner' },
        body: JSON.stringify({
          username: 'kasir_sore1',
          full_name: 'Rina Kusuma',
          role: 'cashier',
          pin: 'sore77',
        }),
      })
    );
    assert.equal(createRes.status, 201);
    const createdBody = await createRes.json();
    const cashierId = createdBody.staff.id as string;
    assert.equal(createdBody.staff.username, 'kasir_sore1');
    assert.equal(createdBody.staff.role, 'cashier');

    // Duplicate username returns 409
    const dupRes = await postStaffRoute(
      new NextRequest('http://localhost/api/staff', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-user-id': ownerId, 'x-user-role': 'owner' },
        body: JSON.stringify({
          username: 'KASIR_SORE1',
          full_name: 'Duplikat',
          role: 'cashier',
          pin: 'dup123',
        }),
      })
    );
    assert.equal(dupRes.status, 409);

    // 3. Owner cannot deactivate or demote themselves (400)
    const selfDeactivate = await patchStaffRoute(
      new NextRequest(`http://localhost/api/staff/${ownerId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', 'x-user-id': ownerId, 'x-user-role': 'owner' },
        body: JSON.stringify({ is_active: false }),
      }),
      { params: Promise.resolve({ id: ownerId }) }
    );
    assert.equal(selfDeactivate.status, 400);

    const selfDemote = await patchStaffRoute(
      new NextRequest(`http://localhost/api/staff/${ownerId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', 'x-user-id': ownerId, 'x-user-role': 'owner' },
        body: JSON.stringify({ role: 'cashier' }),
      }),
      { params: Promise.resolve({ id: ownerId }) }
    );
    assert.equal(selfDemote.status, 400);

    // 4. Resetting PIN and deactivating cashier revokes active sessions in core.sessions
    await client.query(
      `INSERT INTO core.sessions (user_id, token_hash, expires_at) VALUES ($1, $2, NOW() + INTERVAL '1 day')`,
      [cashierId, 'hash_active_session_test']
    );
    const deactivateRes = await patchStaffRoute(
      new NextRequest(`http://localhost/api/staff/${cashierId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', 'x-user-id': ownerId, 'x-user-role': 'owner' },
        body: JSON.stringify({ is_active: false, pin: 'new99a' }),
      }),
      { params: Promise.resolve({ id: cashierId }) }
    );
    assert.equal(deactivateRes.status, 200);
    const remainingSessions = await client.query('SELECT token_hash FROM core.sessions WHERE user_id = $1', [cashierId]);
    assert.equal(remainingSessions.rows.length, 0);

    // Verify updated bcrypt PIN hash matches new PIN
    const pinCheck = await client.query(
      `SELECT (pin_hash = crypt('new99a', pin_hash)) AS matched FROM core.users WHERE id = $1`,
      [cashierId]
    );
    assert.equal(pinCheck.rows[0].matched, true);

    // 5. Bulk CSV import creates new products, updates existing barcode, and logs stock movements
    const csvRes1 = await importCsvRoute(
      new NextRequest('http://localhost/api/products/import-csv', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-user-id': ownerId, 'x-user-role': 'owner' },
        body: JSON.stringify({
          rows: [
            { barcode: 'CSV-1001', name: 'Kopi Tubruk', category: 'Minuman', unit: 'pcs', cost_price: 2000, sell_price: 3500, stock_qty: 40, reorder_threshold: 8 },
            { barcode: 'CSV-INVALID', name: '', category: 'Minuman', unit: 'pcs', cost_price: 0, sell_price: 0, stock_qty: 0, reorder_threshold: 5 },
          ],
        }),
      })
    );
    assert.equal(csvRes1.status, 200);
    const csvBody1 = await csvRes1.json();
    assert.deepEqual(csvBody1, { created: 1, updated: 0, skipped: 1 });

    // Second import updates the same barcode cleanly
    const csvRes2 = await importCsvRoute(
      new NextRequest('http://localhost/api/products/import-csv', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-user-id': ownerId, 'x-user-role': 'owner' },
        body: JSON.stringify({
          rows: [
            { barcode: 'CSV-1001', name: 'Kopi Tubruk Premium', category: 'Minuman', unit: 'pcs', cost_price: 2200, sell_price: 4000, stock_qty: 55, reorder_threshold: 10 },
          ],
        }),
      })
    );
    assert.equal(csvRes2.status, 200);
    const csvBody2 = await csvRes2.json();
    assert.deepEqual(csvBody2, { created: 0, updated: 1, skipped: 0 });

    const importedProd = (await client.query("SELECT id, name, sell_price::float, stock_qty::float FROM warung.products WHERE barcode = 'CSV-1001'")).rows[0];
    assert.equal(importedProd.name, 'Kopi Tubruk Premium');
    assert.equal(importedProd.sell_price, 4000);
    assert.equal(importedProd.stock_qty, 55);

    // 6. GET /api/sales/[id] reconstructs receipt for reprint
    const saleId = randomUUID();
    await client.query(
      `INSERT INTO warung.sales
       (id, transaction_code, cashier_id, subtotal, discount, total_amount, payment_method, payment_received, change_given, status)
       VALUES ($1, 'TRX-REPRINT-01', $2, 8000, 0, 8000, 'cash', 10000, 2000, 'completed')`,
      [saleId, ownerId]
    );
    await client.query(
      `INSERT INTO warung.sale_items (sale_id, product_id, qty, unit_price, cost_price_snapshot, subtotal)
       VALUES ($1, $2, 2, 4000, 2200, 8000)`,
      [saleId, importedProd.id]
    );

    const detailRes = await getSaleDetailRoute(
      new NextRequest(`http://localhost/api/sales/${saleId}`, {
        headers: { 'x-user-id': ownerId, 'x-user-role': 'cashier' },
      }),
      { params: Promise.resolve({ id: saleId }) }
    );
    assert.equal(detailRes.status, 200);
    const detailBody = await detailRes.json();
    assert.equal(detailBody.receipt.transaction_code, 'TRX-REPRINT-01');
    assert.equal(detailBody.receipt.total, 8000);
    assert.equal(detailBody.receipt.payment_method, 'CASH');
    assert.equal(detailBody.receipt.items.length, 1);
    assert.equal(detailBody.receipt.items[0].name, 'Kopi Tubruk Premium');

    const badIdRes = await getSaleDetailRoute(
      new NextRequest('http://localhost/api/sales/not-a-uuid', {
        headers: { 'x-user-id': ownerId, 'x-user-role': 'cashier' },
      }),
      { params: Promise.resolve({ id: 'not-a-uuid' }) }
    );
    assert.equal(badIdRes.status, 400);
  } finally {
    db.query = originalQuery;
    db.connect = originalConnect;
    await pg.close();
  }
});
