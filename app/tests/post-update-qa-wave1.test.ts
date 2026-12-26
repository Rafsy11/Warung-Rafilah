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
import { DEFAULT_OUTLET_ID, DEFAULT_TENANT_ID } from '../lib/tenant';
import { validateProofImageDataUrl, MAX_PROOF_IMAGE_BYTES } from '../lib/pos/validate-proof-image';
import { CURRENT_TERMS_VERSION } from '../lib/saas/plans';
import { APP_RELEASE_VERSION, CURRENT_RELEASE_NOTES } from '../lib/release-notes';
import { GET as discountsGet, POST as discountsPost } from '../app/api/discounts/route';
import { POST as proposalsPost } from '../app/api/discounts/proposals/route';
import { PATCH as notificationPatch } from '../app/api/notifications/[id]/route';
import { GET as productsGet } from '../app/api/products/route';
import { POST as adjustStockPost } from '../app/api/products/adjust-stock/route';
import { POST as warehouseReceivePost } from '../app/api/products/warehouse-receive/route';
import { GET as stockMovementsGet } from '../app/api/products/stock-movements/route';
import { GET as proofGet } from '../app/api/products/stock-movements/[id]/proof/route';
import { POST as supportReportPost } from '../app/api/support/report/route';

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('validateProofImageDataUrl accepts JPEG/PNG/WebP and rejects missing, SVG, or oversized payloads', () => {
  const missing = validateProofImageDataUrl('');
  assert.equal(missing.ok, false);

  const svg = validateProofImageDataUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=');
  assert.equal(svg.ok, false);

  const png = validateProofImageDataUrl(TINY_PNG_DATA_URL);
  assert.equal(png.ok, true);
  if (png.ok) {
    assert.equal(png.mimeType, 'image/png');
    assert.ok(png.byteSize > 0);
  }

  const oversizedBase64 = 'A'.repeat(Math.ceil(((MAX_PROOF_IMAGE_BYTES + 1024) * 4) / 3));
  const tooLarge = validateProofImageDataUrl(`data:image/jpeg;base64,${oversizedBase64}`);
  assert.equal(tooLarge.ok, false);
});

test('release notes and legal documents match post-update QA Wave 1 requirements', async () => {
  assert.equal(CURRENT_TERMS_VERSION, '2026-12-v2');
  assert.equal(APP_RELEASE_VERSION, '2.5.0');
  assert.ok(CURRENT_RELEASE_NOTES.length >= 3);

  const termsSrc = await readFile(path.resolve(process.cwd(), 'app/terms/page.tsx'), 'utf8');
  const privacySrc = await readFile(path.resolve(process.cwd(), 'app/privacy/page.tsx'), 'utf8');
  const globalsCss = await readFile(path.resolve(process.cwd(), 'app/globals.css'), 'utf8');

  assert.equal(/\banda\b/i.test(termsSrc), false, 'terms/page.tsx should not contain "Anda"');
  assert.equal(/\banda\b/i.test(privacySrc), false, 'privacy/page.tsx should not contain "Anda"');
  assert.equal(/mailto:/i.test(termsSrc), false, 'terms/page.tsx should not use raw mailto:');
  assert.equal(/mailto:/i.test(privacySrc), false, 'privacy/page.tsx should not use raw mailto:');
  assert.match(termsSrc, /Kerahasiaan/i);
  assert.match(termsSrc, /Pengguna/);
  assert.match(privacySrc, /Pengguna/);
  assert.match(globalsCss, /::-ms-reveal/);
});

test('Wave 1 PGlite: migration 037, category/validity discounts, proof photos, and support report', async () => {
  const pg = new PGlite({ extensions: { uuid_ossp, pgcrypto, pg_trgm } });
  const originalConnect = db.connect.bind(db);
  const originalQuery = db.query.bind(db);

  const mockClient = {
    async query(sql: string, params?: unknown[]) {
      const res = params?.length ? await pg.query(sql, params) : (await pg.exec(sql)).at(-1)!;
      return {
        rows: res.rows as Record<string, unknown>[],
        rowCount: res.rows.length || res.affectedRows || 0,
      };
    },
    release: () => {},
  };

  (db as unknown as { connect: () => Promise<typeof mockClient> }).connect = async () => mockClient;
  (db as unknown as { query: typeof mockClient.query }).query = mockClient.query;

  try {
    await pg.exec(
      "DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='pos_admin') THEN CREATE ROLE pos_admin; END IF; END $$;"
    );
    await pg.exec(await readFile('../db/init/001_schema.sql', 'utf8'));
    await pg.exec(await readFile('../db/init/002_local_master_products.sql', 'utf8'));
    await migrate(mockClient, path.resolve('migrations'));

    const ownerId = randomUUID();
    const whId = randomUUID();
    const prodMinumanA = randomUUID();
    const prodMinumanB = randomUUID();

    await pg.query(
      `INSERT INTO core.users (id, username, full_name, pin_hash, role, is_active)
       VALUES ($1, 'owner01', 'Owner Satu', crypt('Owner123', gen_salt('bf', 6)), 'owner', true),
              ($2, 'gudang01', 'Staf Gudang', crypt('Gudang123', gen_salt('bf', 6)), 'warehouse', true)`,
      [ownerId, whId]
    );
    await pg.query(
      `INSERT INTO core.tenant_memberships (tenant_id, user_id, outlet_id, role, is_active)
       VALUES ($3, $1, $4, 'owner', true),
              ($3, $2, $4, 'warehouse', true)
       ON CONFLICT (tenant_id, user_id) DO NOTHING`,
      [ownerId, whId, DEFAULT_TENANT_ID, DEFAULT_OUTLET_ID]
    );
    await pg.query(
      `INSERT INTO warung.products (id, tenant_id, outlet_id, barcode, name, category, unit, cost_price, sell_price, stock_qty, reorder_threshold, is_active)
       VALUES ($1, $3, $4, '899100001', 'Teh Botol', 'Minuman', 'btl', 3000, 5000, 20, 5, true),
              ($2, $3, $4, '899100002', 'Kopi Kaleng', 'Minuman', 'klg', 4000, 7000, 15, 5, true)`,
      [prodMinumanA, prodMinumanB, DEFAULT_TENANT_ID, DEFAULT_OUTLET_ID]
    );

    const whHeaders = {
      'Content-Type': 'application/json',
      'x-user-id': whId,
      'x-user-role': 'warehouse',
      'x-tenant-id': DEFAULT_TENANT_ID,
      'x-outlet-id': DEFAULT_OUTLET_ID,
    };
    const ownerHeaders = {
      'Content-Type': 'application/json',
      'x-user-id': ownerId,
      'x-user-role': 'owner',
      'x-tenant-id': DEFAULT_TENANT_ID,
      'x-outlet-id': DEFAULT_OUTLET_ID,
    };

    // 1. Warehouse restock without proof photo must fail with 400
    const missingProof = await adjustStockPost(
      new Request('http://localhost:3000/api/products/adjust-stock', {
        method: 'POST',
        headers: whHeaders,
        body: JSON.stringify({
          productId: prodMinumanA,
          movementType: 'restock',
          qtyChange: 5,
          note: 'Tanpa foto',
        }),
      })
    );
    assert.equal(missingProof.status, 400);

    // 2. Warehouse restock with valid PNG proof photo succeeds and Owner can view proof on demand
    const restockOk = await adjustStockPost(
      new Request('http://localhost:3000/api/products/adjust-stock', {
        method: 'POST',
        headers: whHeaders,
        body: JSON.stringify({
          productId: prodMinumanA,
          movementType: 'restock',
          qtyChange: 10,
          note: 'SJ-PROOF-01',
          proofImageData: TINY_PNG_DATA_URL,
        }),
      })
    );
    assert.equal(restockOk.status, 200);

    const recvOk = await warehouseReceivePost(
      new NextRequest('http://localhost:3000/api/products/warehouse-receive', {
        method: 'POST',
        headers: whHeaders,
        body: JSON.stringify({
          barcode: '899100003',
          name: 'Air Mineral Baru',
          category: 'Minuman',
          unit: 'btl',
          stock_qty: 12,
          proofImageData: TINY_PNG_DATA_URL,
        }),
      })
    );
    assert.equal(recvOk.status, 201);

    const movRes = await stockMovementsGet(
      new Request('http://localhost:3000/api/products/stock-movements?type=restock', {
        headers: ownerHeaders,
      })
    );
    assert.equal(movRes.status, 200);
    const movJson = await movRes.json();
    const rowWithProof = movJson.items.find((r: { note?: string }) => r.note === 'SJ-PROOF-01');
    assert.ok(rowWithProof);
    assert.equal(rowWithProof.has_proof_image, true);
    assert.equal('proof_image_data' in rowWithProof, false);

    const proofRes = await proofGet(
      new Request(`http://localhost:3000/api/products/stock-movements/${rowWithProof.id}/proof`, {
        headers: ownerHeaders,
      }),
      { params: Promise.resolve({ id: String(rowWithProof.id) }) }
    );
    assert.equal(proofRes.status, 200);
    const proofJson = await proofRes.json();
    assert.equal(proofJson.proof_image_data, TINY_PNG_DATA_URL);

    // 3. Warehouse category discount proposal with validity dates -> Owner approves -> applies to products
    const tomorrow = new Date(Date.now() + 86_400_000 * 7).toISOString();
    const yesterday = new Date(Date.now() - 86_400_000).toISOString();
    const propRes = await proposalsPost(
      new NextRequest('http://localhost:3000/api/discounts/proposals', {
        method: 'POST',
        headers: whHeaders,
        body: JSON.stringify({
          operation: 'create',
          target_scope: 'category',
          target_category: 'Minuman',
          name: 'Promo Minuman Mingguan',
          value_type: 'percentage',
          discount_value: 10,
          starts_at: yesterday,
          expires_at: tomorrow,
          reason: 'Stok melimpah',
        }),
      })
    );
    assert.equal(propRes.status, 202);
    const propJson = await propRes.json();
    const approveRes = await notificationPatch(
      new NextRequest(`http://localhost:3000/api/notifications/${propJson.proposal.id}`, {
        method: 'PATCH',
        headers: ownerHeaders,
        body: JSON.stringify({ action: 'approve' }),
      }),
      { params: Promise.resolve({ id: propJson.proposal.id }) }
    );
    assert.equal(approveRes.status, 200);

    // Add an expired discount & a specific product discount on prodMinumanA (product discount must beat category)
    const expDiscRes = await discountsPost(
      new NextRequest('http://localhost:3000/api/discounts', {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          name: 'Promo Kadaluarsa',
          discount_type: 'product',
          value_type: 'percentage',
          discount_value: 50,
          product_id: prodMinumanB,
          starts_at: new Date(Date.now() - 86_400_000 * 5).toISOString(),
          expires_at: yesterday,
        }),
      })
    );
    assert.equal(expDiscRes.status, 201);

    const activeList = await discountsGet(
      new NextRequest('http://localhost:3000/api/discounts?active=true', { headers: ownerHeaders })
    );
    const activeJson = await activeList.json();
    assert.equal(
      activeJson.items.some((d: { name: string }) => d.name === 'Promo Kadaluarsa'),
      false
    );
    assert.equal(
      activeJson.items.some((d: { name: string; discount_type: string }) => d.name === 'Promo Minuman Mingguan' && d.discount_type === 'category'),
      true
    );

    const specificDiscRes = await discountsPost(
      new NextRequest('http://localhost:3000/api/discounts', {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          name: 'Promo Khusus Teh Botol',
          discount_type: 'product',
          value_type: 'fixed',
          discount_value: 1000,
          product_id: prodMinumanA,
        }),
      })
    );
    assert.equal(specificDiscRes.status, 201);

    const prodList = await productsGet(
      new Request('http://localhost:3000/api/products?limit=20', { headers: ownerHeaders })
    );
    const prodJson = await prodList.json();
    const teh = prodJson.items.find((p: { id: string }) => p.id === prodMinumanA);
    const kopi = prodJson.items.find((p: { id: string }) => p.id === prodMinumanB);
    assert.equal(teh.active_discount?.name, 'Promo Khusus Teh Botol');
    assert.equal(kopi.active_discount?.name, 'Promo Minuman Mingguan');

    // 4. Support report API records ticket safely in core.audit_logs
    const supRes = await supportReportPost(
      new Request('http://localhost:3000/api/support/report', {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          category: 'bug',
          subject: 'Kendala uji coba laporan',
          message: 'Ini adalah pesan uji coba laporan dukungan dari dalam aplikasi.',
          contact_email: 'owner@toko.test',
        }),
      })
    );
    assert.equal(supRes.status, 200);
    const supJson = await supRes.json();
    assert.equal(supJson.ok, true);
    assert.match(supJson.ticket_ref, /^SUP-\d{8}-[A-F0-9]{6}$/);
  } finally {
    (db as unknown as { connect: typeof originalConnect }).connect = originalConnect;
    (db as unknown as { query: typeof originalQuery }).query = originalQuery;
    await pg.close();
  }
});
