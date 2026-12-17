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
import { jakartaDate } from '../lib/date';
import { DEFAULT_OUTLET_ID, DEFAULT_TENANT_ID } from '../lib/tenant';
import {
  detectDoubledBarcodeScan,
  findDuplicateBarcodeProduct,
  mergeCategoryOptions,
  normalizeBarcodeInput,
  normalizeCategoryDisplay,
  sanitizeNumericFieldInput,
} from '../lib/pos/product-input-validation';
import { POST as productsPost } from '../app/api/products/route';
import { PATCH as productPatch } from '../app/api/products/[id]/route';
import { POST as quickAddPost } from '../app/api/products/quick-add/route';
import { GET as netProfitGet } from '../app/api/reports/net-profit/route';
import { GET as exportFinancialGet } from '../app/api/exports/financial/route';
import { GET as exportDailyGet } from '../app/api/exports/daily-report/route';
import { GET as dailySummaryGet } from '../app/api/sales/daily-summary/route';
import { GET as productPerfGet } from '../app/api/sales/product-performance/route';

function addDaysIso(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return [
    dt.getUTCFullYear(),
    String(dt.getUTCMonth() + 1).padStart(2, '0'),
    String(dt.getUTCDate()).padStart(2, '0'),
  ].join('-');
}

test('product-input-validation detects duplicate barcodes, doubled scans, qualitative text, and merges custom categories', () => {
  assert.equal(normalizeBarcodeInput('  899000100001\r\n '), '899000100001');

  // Doubled barcode detection
  assert.equal(detectDoubledBarcodeScan('899000100001899000100001'), '899000100001');
  assert.equal(detectDoubledBarcodeScan('BRG-001BRG-001'), 'BRG-001');
  assert.equal(detectDoubledBarcodeScan('8990001000012'), null);
  assert.equal(detectDoubledBarcodeScan('000000000000'), null);
  assert.equal(detectDoubledBarcodeScan('12341234'), null);

  // Case-insensitive trimmed duplicate barcode lookup
  const catalog = [
    { id: 'p-1', barcode: 'ABC-001', name: 'Kopi Susu' },
    { id: 'p-2', barcode: '8990002', name: 'Teh Botol' },
  ];
  assert.equal(findDuplicateBarcodeProduct('  abc-001 ', catalog)?.id, 'p-1');
  assert.equal(findDuplicateBarcodeProduct('abc-001', catalog, 'p-1'), null);
  assert.equal(findDuplicateBarcodeProduct('999999', catalog), null);

  // Qualitative numeric warnings vs clean formatted numeric strings
  const qual1 = sanitizeNumericFieldInput('lima ribu', { kind: 'currency' });
  assert.equal(qual1.hadQualitativeChars, true);
  assert.equal(qual1.digits, '');
  assert.ok(qual1.warning && qual1.warning.includes('angka'));

  const qual2 = sanitizeNumericFieldInput('5rb', { kind: 'currency' });
  assert.equal(qual2.hadQualitativeChars, true);
  assert.equal(qual2.digits, '5');
  assert.ok(qual2.warning);

  const qualQty = sanitizeNumericFieldInput('10pcs', { kind: 'quantity' });
  assert.equal(qualQty.hadQualitativeChars, true);
  assert.equal(qualQty.digits, '10');
  assert.ok(qualQty.warning);

  const cleanFormatted = sanitizeNumericFieldInput('Rp 15.000', { kind: 'currency' });
  assert.equal(cleanFormatted.hadQualitativeChars, false);
  assert.equal(cleanFormatted.warning, null);
  assert.equal(cleanFormatted.digits, '15000');

  // Category normalization & merging
  assert.equal(normalizeCategoryDisplay('general'), 'Umum');
  assert.equal(normalizeCategoryDisplay(''), 'Umum');
  assert.equal(normalizeCategoryDisplay('  Frozen Food '), 'Frozen Food');
  const merged = mergeCategoryOptions(
    [{ category: 'general' }, { category: 'Frozen Food' }, { category: 'minuman' }, { category: 'Kopi Artisan' }],
    ['Frozen Food']
  );
  assert.ok(merged.includes('Umum'));
  assert.ok(merged.includes('Frozen Food'));
  assert.ok(merged.includes('Kopi Artisan'));
  assert.equal(merged.filter(c => c.toLowerCase() === 'minuman').length, 1);
  assert.equal(merged.filter(c => c.toLowerCase() === 'frozen food').length, 1);
});

test('Product duplicate barcode guards (409), VARCHAR(50) custom categories, and future-date rejection (400) across all 5 report endpoints', async () => {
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

    // Seed an active owner user so stock_movements.created_by FK resolves cleanly
    const seededUser = await client.query(
      `INSERT INTO core.users (username, full_name, role, pin_hash, is_active)
       VALUES ('owner_uat_test', 'Owner UAT Test', 'owner', '$2b$10$dummyhashfortestingonly00000000000000000000000000000', true)
       RETURNING id`
    );
    const ownerUserId = String(seededUser.rows[0].id);

    const ownerHeaders = {
      'content-type': 'application/json',
      'x-user-id': ownerUserId,
      'x-user-role': 'owner',
      'x-tenant-id': DEFAULT_TENANT_ID,
      'x-outlet-id': DEFAULT_OUTLET_ID,
    };

    // 1. Create product A with custom category
    const createA = await productsPost(
      new Request('http://localhost:3000/api/products', {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          barcode: 'SKU-ABC-01',
          name: 'Nugget Ayam Crispy',
          category: 'Frozen Food Rumahan',
          unit: 'pack',
          cost_price: 22000,
          sell_price: 28000,
          stock_qty: 12,
          reorder_threshold: 3,
        }),
      })
    );
    assert.equal(createA.status, 201);
    const prodA = await createA.json();
    assert.equal(prodA.category, 'Frozen Food Rumahan');

    // 2. Duplicate barcode (different case & outer whitespace) rejected with 409 barcode_exists + product name
    const dupPost = await productsPost(
      new Request('http://localhost:3000/api/products', {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          barcode: '  sku-abc-01 ',
          name: 'Produk Duplikat',
          category: 'Umum',
          unit: 'pcs',
          cost_price: 1000,
          sell_price: 2000,
          stock_qty: 5,
        }),
      })
    );
    assert.equal(dupPost.status, 409);
    const dupPostJson = await dupPost.json();
    assert.equal(dupPostJson.error?.code, 'barcode_exists');
    assert.match(dupPostJson.error?.message || '', /Nugget Ayam Crispy/);

    // 3. Create product B, then PATCH B with A's barcode -> returns 409 barcode_exists (not 500)
    const createB = await productsPost(
      new Request('http://localhost:3000/api/products', {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          barcode: 'SKU-XYZ-02',
          name: 'Sosis Sapi Mini',
          category: 'Frozen Food Rumahan',
          unit: 'pack',
          cost_price: 15000,
          sell_price: 20000,
          stock_qty: 8,
        }),
      })
    );
    assert.equal(createB.status, 201);
    const prodB = await createB.json();

    const conflictPatch = await productPatch(
      new Request(`http://localhost:3000/api/products/${prodB.id}`, {
        method: 'PATCH',
        headers: ownerHeaders,
        body: JSON.stringify({ barcode: 'sku-abc-01' }),
      }),
      { params: Promise.resolve({ id: prodB.id }) }
    );
    assert.equal(conflictPatch.status, 409);
    const conflictPatchJson = await conflictPatch.json();
    assert.equal(conflictPatchJson.error?.code, 'barcode_exists');
    assert.match(conflictPatchJson.error?.message || '', /Nugget Ayam Crispy/);

    // 4. Quick-add accepts custom category (up to VARCHAR(50) schema cap), rejects >50 with 400 (not 500), and enforces duplicate barcode 409
    const customCategory = 'Minuman Dingin & Es Kopi Susu Spesial UMKM';
    assert.ok(customCategory.length > 30 && customCategory.length <= 50);

    const qaRes = await quickAddPost(
      new NextRequest('http://localhost:3000/api/products/quick-add', {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          barcode: '899555000111',
          name: 'Es Kopi Susu Botol',
          sell_price: 12000,
          cost_price: 8000,
          stock_qty: 10,
          category: customCategory,
        }),
      })
    );
    assert.equal(qaRes.status, 201);
    const qaProduct = await qaRes.json();
    assert.equal(qaProduct.category, customCategory);

    const qaTooLong = await quickAddPost(
      new NextRequest('http://localhost:3000/api/products/quick-add', {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          barcode: '899555000999',
          name: 'Produk Kategori Kepanjangan',
          sell_price: 12000,
          cost_price: 8000,
          stock_qty: 5,
          category: 'A'.repeat(55),
        }),
      })
    );
    assert.equal(qaTooLong.status, 400);

    const qaDup = await quickAddPost(
      new NextRequest('http://localhost:3000/api/products/quick-add', {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          barcode: '  sku-abc-01  ',
          name: 'Quick Add Conflict',
          sell_price: 5000,
          cost_price: 3000,
          stock_qty: 2,
          category: 'Umum',
        }),
      })
    );
    assert.equal(qaDup.status, 409);
    const qaDupJson = await qaDup.json();
    assert.equal(qaDupJson.error?.code, 'barcode_exists');

    // 5. All 5 historical report/export endpoints reject tomorrow (WIB) with 400 future_date_not_allowed, and allow today (200)
    const todayIso = jakartaDate();
    const tomorrowIso = addDaysIso(todayIso, 1);

    const futureChecks = [
      netProfitGet(
        new NextRequest(`http://localhost:3000/api/reports/net-profit?startDate=${todayIso}&endDate=${tomorrowIso}`, {
          headers: ownerHeaders,
        })
      ),
      exportFinancialGet(
        new NextRequest(`http://localhost:3000/api/exports/financial?startDate=${todayIso}&endDate=${tomorrowIso}`, {
          headers: ownerHeaders,
        })
      ),
      exportDailyGet(
        new NextRequest(`http://localhost:3000/api/exports/daily-report?date=${tomorrowIso}`, {
          headers: ownerHeaders,
        })
      ),
      dailySummaryGet(
        new Request(`http://localhost:3000/api/sales/daily-summary?date=${tomorrowIso}`, {
          headers: ownerHeaders,
        })
      ),
      productPerfGet(
        new Request(`http://localhost:3000/api/sales/product-performance?date=${tomorrowIso}`, {
          headers: ownerHeaders,
        })
      ),
    ];

    for (const promise of futureChecks) {
      const res = await promise;
      assert.equal(res.status, 400);
      const body = await res.json();
      assert.equal(body.error?.code, 'future_date_not_allowed');
    }

    const todayChecks = [
      netProfitGet(
        new NextRequest(`http://localhost:3000/api/reports/net-profit?startDate=${todayIso}&endDate=${todayIso}`, {
          headers: ownerHeaders,
        })
      ),
      exportFinancialGet(
        new NextRequest(`http://localhost:3000/api/exports/financial?startDate=${todayIso}&endDate=${todayIso}`, {
          headers: ownerHeaders,
        })
      ),
      exportDailyGet(
        new NextRequest(`http://localhost:3000/api/exports/daily-report?date=${todayIso}`, {
          headers: ownerHeaders,
        })
      ),
      dailySummaryGet(
        new Request(`http://localhost:3000/api/sales/daily-summary?date=${todayIso}`, {
          headers: ownerHeaders,
        })
      ),
      productPerfGet(
        new Request(`http://localhost:3000/api/sales/product-performance?date=${todayIso}`, {
          headers: ownerHeaders,
        })
      ),
    ];

    for (const promise of todayChecks) {
      const res = await promise;
      assert.equal(res.status, 200);
    }
  } finally {
    db.query = originalQuery;
    db.connect = originalConnect;
    await pg.close();
  }
});
