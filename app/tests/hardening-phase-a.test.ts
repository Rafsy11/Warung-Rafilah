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
import { migrate } from '../scripts/migrate.mjs';
import { db } from '../lib/db';
import { proxy } from '../proxy';
import { POST as masterProductPost } from '../app/api/check-master-product/route';
import { GET as priceHistoryGet } from '../app/api/products/[id]/price-history/route';
import { GET as procurementGet } from '../app/api/products/procurement-list/route';
import { GET as productsGet } from '../app/api/products/route';
import { GET as expiringGet } from '../app/api/products/expiring-soon/route';
import { POST as discountsPost } from '../app/api/discounts/route';
import { POST as salesPost } from '../app/api/sales/route';
import { GET as saleDetailGet } from '../app/api/sales/[id]/route';
import { GET as dailySummaryGet } from '../app/api/sales/daily-summary/route';
import { GET as cashStatusGet } from '../app/api/cashier-sessions/cash-status/route';
import { POST as logoutPost } from '../app/api/auth/logout/route';
import { signAiConfirmationToken, verifyAiConfirmationToken } from '../lib/ai/confirmation';
import { sanitizeEscPosText, escapeLikePattern, parseIsoDateParam, parseUuidParam } from '../lib/api/response';
import { serializeCsvRows, escapeCsvCell } from '../lib/csv-export';
import { extractApiError } from '../lib/api/client';

test('pure security, CSV, ESC/POS, and API error helpers enforce hardening invariants', () => {
  // 1. AI confirmation HMAC tokens
  const userId = randomUUID();
  const otherUser = randomUUID();
  const targetId = randomUUID();
  const token = signAiConfirmationToken({
    userId,
    action: 'DELETE_PRODUCT_EXEC',
    targetId,
    productName: 'Kopi Sachet',
  });
  const verified = verifyAiConfirmationToken(token, userId);
  assert.ok(verified);
  assert.equal(verified?.action, 'DELETE_PRODUCT_EXEC');
  assert.equal(verified?.targetId, targetId);
  assert.equal(verifyAiConfirmationToken(token, otherUser), null);
  assert.equal(verifyAiConfirmationToken(`${token}tampered`, userId), null);
  assert.equal(verifyAiConfirmationToken('', userId), null);

  // 2. ESC/POS control byte stripping
  const injected = 'Kopi\x1Bp\x00\x19\x19\x1DV\x00\r\nSpesial';
  const cleaned = sanitizeEscPosText(injected);
  assert.equal(cleaned.includes('\x1B'), false);
  assert.equal(cleaned.includes('\x1D'), false);
  assert.equal(cleaned.includes('\x00'), false);
  assert.equal(cleaned.includes('\n'), false);

  // 3. LIKE escaping & param validators
  assert.equal(escapeLikePattern('100%_off\\test'), '100\\%\\_off\\\\test');
  assert.equal(parseIsoDateParam('2026-02-30'), null);
  assert.equal(parseIsoDateParam('2026-05-15'), '2026-05-15');
  assert.equal(parseUuidParam('not-a-uuid'), null);
  assert.equal(parseUuidParam(targetId), targetId.toLowerCase());

  // 4. Safe CSV export (UTF-8 BOM, formula neutralization, hash & comma safety, negative numbers preserved)
  assert.equal(escapeCsvCell('=CMD()'), "'=CMD()");
  assert.equal(escapeCsvCell(-15000), '-15000');
  const csv = serializeCsvRows([
    ['Produk', 'Harga'],
    ['Kopi #1, Spesial', 5000],
    ['=SUM(A1:A2)', -2500],
  ]);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('"Kopi #1, Spesial",5000'));
  assert.ok(csv.includes("'=SUM(A1:A2),-2500"));

  // 5. Unified API error extraction
  assert.deepEqual(extractApiError({ error: { code: 'forbidden', message: 'Akses ditolak.' } }), {
    code: 'forbidden',
    message: 'Akses ditolak.',
    details: undefined,
  });
  assert.equal(extractApiError({ error: 'Legacy string error' }).message, 'Legacy string error');
});

test('Phase A backend routes enforce RBAC, validation, manual items, discount policy, and Fetch Metadata', async t => {
  const pg = new PGlite({ extensions: { uuid_ossp, pgcrypto, pg_trgm } });
  const client = {
    async query(sql: string, params?: unknown[]) {
      const result = params?.length ? await pg.query(sql, params) : (await pg.exec(sql)).at(-1)!;
      return { rows: result.rows as Record<string, unknown>[], rowCount: result.rows.length || result.affectedRows || 0 };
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
    const cashierId = randomUUID();
    await client.query(
      "INSERT INTO core.users(id,username,pin_hash,full_name,role) VALUES ($1,'kasir_test','unused','Kasir Test','cashier')",
      [cashierId]
    );
    const shiftId = randomUUID();
    await client.query(
      "INSERT INTO warung.cashier_sessions(id,cashier_id,status,starting_cash) VALUES ($1,$2,'open',200000)",
      [shiftId, cashierId]
    );
    const prodId = randomUUID();
    await client.query(
      "INSERT INTO warung.products(id,barcode,name,cost_price,sell_price,stock_qty) VALUES ($1,'HARD-1','Indomie Goreng',2500,3500,20)",
      [prodId]
    );

    await t.test('proxy blocks cross-site browser mutations via Fetch Metadata and logout sets Clear-Site-Data', async () => {
      const crossSiteRes = await proxy(
        new NextRequest('http://localhost:3000/api/sales', {
          method: 'POST',
          headers: { 'sec-fetch-site': 'cross-site', host: 'localhost:3000' },
        })
      );
      assert.equal(crossSiteRes.status, 403);
      assert.equal(crossSiteRes.headers.get('x-xss-protection'), null);
      assert.equal(crossSiteRes.headers.get('cross-origin-resource-policy'), 'same-origin');

      const logoutRes = await logoutPost(
        new NextRequest('http://localhost:3000/api/auth/logout', {
          method: 'POST',
          headers: { 'x-user-id': ownerId },
        })
      );
      assert.equal(logoutRes.status, 200);
      assert.equal(logoutRes.headers.get('clear-site-data'), '"storage", "cache"');
      const setCookie = logoutRes.headers.get('set-cookie') ?? '';
      assert.match(setCookie, /pos_session=/i);
      assert.match(setCookie, /max-age=0/i);
      assert.equal(setCookie.includes('fahinex_platform_admin'), false);
    });

    await t.test('RBAC blocks cashier escalation and strips owner margin/cost fields', async () => {
      const escRes = await masterProductPost(
        new Request('http://localhost/api/check-master-product', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-user-id': cashierId, 'x-user-role': 'cashier' },
          body: JSON.stringify({ barcode: 'HARD-1', name: 'Hacked', sell_price: 0, stock_qty: 999 }),
        })
      );
      assert.equal(escRes.status, 403);

      const histRes = await priceHistoryGet(
        new Request(`http://localhost/api/products/${prodId}/price-history`, {
          headers: { 'x-user-id': cashierId, 'x-user-role': 'cashier' },
        }),
        { params: Promise.resolve({ id: prodId }) }
      );
      assert.equal(histRes.status, 403);

      const procRes = await procurementGet(
        new NextRequest('http://localhost/api/products/procurement-list', {
          headers: { 'x-user-id': cashierId, 'x-user-role': 'cashier' },
        })
      );
      assert.equal(procRes.status, 403);

      const sumRes = await dailySummaryGet(
        new Request('http://localhost/api/sales/daily-summary', {
          headers: { 'x-user-id': cashierId, 'x-user-role': 'cashier' },
        })
      );
      assert.equal(sumRes.status, 200);
      const sumJson = await sumRes.json();
      assert.equal('gross_margin' in sumJson, false);
    });

    await t.test('input validation rejects retired DEBT, enforces payment toggles, caps % discount at 100, and rejects malformed query params', async () => {
      const debtRes = await salesPost(
        new NextRequest('http://localhost/api/sales', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-user-id': cashierId, 'x-user-role': 'cashier' },
          body: JSON.stringify({
            checkout_key: randomUUID(),
            total_amount: 3500,
            payment_method: 'DEBT',
            payment_received: 0,
            change_given: 0,
            items: [{ product_id: prodId, quantity: 1, unit_price: 3500, subtotal: 3500 }],
          }),
        })
      );
      assert.equal(debtRes.status, 400);

      // QA2-05: split_payment_enabled defaults to true; disable explicitly before testing toggle guard
      await client.query(`UPDATE core.outlets SET split_payment_enabled = false`);
      const splitBlockedRes = await salesPost(
        new NextRequest('http://localhost/api/sales', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-user-id': cashierId, 'x-user-role': 'cashier' },
          body: JSON.stringify({
            checkout_key: randomUUID(),
            total_amount: 3500,
            payment_method: 'SPLIT',
            payment_received: 1500,
            split_cash_amount: 1500,
            split_qris_amount: 2000,
            change_given: 0,
            items: [{ product_id: prodId, quantity: 1, unit_price: 3500, subtotal: 3500 }],
          }),
        })
      );
      assert.equal(splitBlockedRes.status, 403);
      assert.equal((await splitBlockedRes.json()).error.code, 'feature_disabled');

      const badDiscRes = await discountsPost(
        new NextRequest('http://localhost/api/discounts', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-user-id': ownerId, 'x-user-role': 'owner' },
          body: JSON.stringify({
            name: 'Over 100%',
            discount_type: 'global',
            value_type: 'percentage',
            discount_value: 150,
          }),
        })
      );
      assert.equal(badDiscRes.status, 400);

      const badLimitRes = await productsGet(
        new Request('http://localhost/api/products?limit=abc', {
          headers: { 'x-user-id': ownerId, 'x-user-role': 'owner' },
        })
      );
      assert.equal(badLimitRes.status, 400);

      const badDaysRes = await expiringGet(
        new NextRequest('http://localhost/api/products/expiring-soon?days=abc', {
          headers: { 'x-user-id': ownerId, 'x-user-role': 'owner' },
        })
      );
      assert.equal(badDaysRes.status, 400);
    });

    await t.test('manual (non-barcode) items checkout cleanly and cashier discount >25% is blocked', async () => {
      // Cashier attempting 50% manual discount must be rejected with 403
      const overDiscRes = await salesPost(
        new NextRequest('http://localhost/api/sales', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-user-id': cashierId, 'x-user-role': 'cashier' },
          body: JSON.stringify({
            checkout_key: randomUUID(),
            total_amount: 10000,
            discount: 5000,
            payment_method: 'CASH',
            payment_received: 5000,
            change_given: 0,
            items: [{ is_manual: true, custom_name: 'Es Batu Manual', quantity: 2, unit_price: 5000, subtotal: 10000 }],
          }),
        })
      );
      assert.equal(overDiscRes.status, 403);

      // Valid mixed cart (1 catalog item + 1 manual item) with 10% cashier discount succeeds
      const manualSaleRes = await salesPost(
        new NextRequest('http://localhost/api/sales', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-user-id': cashierId, 'x-user-role': 'cashier' },
          body: JSON.stringify({
            checkout_key: randomUUID(),
            total_amount: 8500,
            discount: 500,
            payment_method: 'CASH',
            payment_received: 10000,
            change_given: 2000,
            items: [
              { product_id: prodId, quantity: 1, unit_price: 3500, subtotal: 3500 },
              { is_manual: true, custom_name: 'Krupuk Kaleng', quantity: 1, unit_price: 5000, subtotal: 5000 },
            ],
          }),
        })
      );
      assert.equal(manualSaleRes.status, 201, await manualSaleRes.clone().text());
      const saleJson = await manualSaleRes.json();
      assert.equal(saleJson.receipt.items.length, 2);
      assert.equal(saleJson.receipt.items[1].name, 'Krupuk Kaleng');
      assert.equal(saleJson.receipt.cashier, 'Kasir Test');

      // Reprint via GET /api/sales/[id] preserves manual item name
      const detailRes = await saleDetailGet(
        new NextRequest(`http://localhost/api/sales/${saleJson.saleId}`, {
          headers: { 'x-user-id': cashierId, 'x-user-role': 'cashier' },
        }),
        { params: Promise.resolve({ id: saleJson.saleId }) }
      );
      assert.equal(detailRes.status, 200);
      const detailJson = await detailRes.json();
      assert.ok(detailJson.receipt.items.some((i: { name: string }) => i.name === 'Krupuk Kaleng'));

      // Cash-status reflects starting_cash (200k) + completed cash net (8k) = 208k
      const cashStatusRes = await cashStatusGet(
        new NextRequest('http://localhost/api/cashier-sessions/cash-status', {
          headers: { 'x-user-id': cashierId, 'x-user-role': 'cashier' },
        })
      );
      assert.equal(cashStatusRes.status, 200);
      const cashJson = await cashStatusRes.json();
      assert.equal(cashJson.current_cash, 208000);
    });
  } finally {
    db.query = originalQuery;
    db.connect = originalConnect;
    await pg.close();
  }
});
