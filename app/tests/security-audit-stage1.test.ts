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
import {
  consumeAiConfirmationToken,
  signAiConfirmationToken,
  verifyAiConfirmationToken,
} from '../lib/ai/confirmation';
import { getJwtSecret } from '../lib/runtime-env';
import { getRateLimitActor } from '../lib/rate-limiter';
import { getSecurityHeaders } from '../lib/security-headers';
import { validateProofImageDataUrl } from '../lib/pos/validate-proof-image';
import { sanitizeStoreSettingsPatch } from '../lib/store-settings-types';
import { inspectXlsxZipSafety } from '../lib/products/xlsx-safety';
import { POST as warehouseReceivePost } from '../app/api/products/warehouse-receive/route';
import { POST as quickAddPost } from '../app/api/products/quick-add/route';
import { POST as salesPost } from '../app/api/sales/route';

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function buildMinimalZip(entryName: string, uncompressedSize: number, compressedSize = 16): Buffer {
  const nameBuf = Buffer.from(entryName, 'utf8');
  const localHeader = Buffer.alloc(30 + nameBuf.length + compressedSize);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4);
  localHeader.writeUInt32LE(compressedSize, 18);
  localHeader.writeUInt32LE(uncompressedSize, 22);
  localHeader.writeUInt16LE(nameBuf.length, 26);
  nameBuf.copy(localHeader, 30);

  const cdOffset = localHeader.length;
  const cdh = Buffer.alloc(46 + nameBuf.length);
  cdh.writeUInt32LE(0x02014b50, 0);
  cdh.writeUInt16LE(20, 4);
  cdh.writeUInt16LE(20, 6);
  cdh.writeUInt32LE(compressedSize, 20);
  cdh.writeUInt32LE(uncompressedSize, 24);
  cdh.writeUInt16LE(nameBuf.length, 28);
  cdh.writeUInt32LE(0, 42);
  nameBuf.copy(cdh, 46);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cdh.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);

  return Buffer.concat([localHeader, cdh, eocd]);
}

test('Stage 1 security: image magic bytes reject spoofed non-image base64 data URLs', () => {
  assert.equal(validateProofImageDataUrl(TINY_PNG_DATA_URL).ok, true);

  const fakePng = `data:image/png;base64,${Buffer.from('not-a-real-png-payload').toString('base64')}`;
  assert.equal(validateProofImageDataUrl(fakePng).ok, false);

  const qrisSpoof = sanitizeStoreSettingsPatch({ qris_image_data: fakePng });
  assert.equal(qrisSpoof.valid, false);
});

test('Stage 1 security: inspectXlsxZipSafety blocks zip bombs and path traversal', () => {
  const safeZip = buildMinimalZip('xl/workbook.xml', 4096, 512);
  const okRes = inspectXlsxZipSafety(safeZip);
  assert.equal(okRes.ok, true);

  const bombZip = buildMinimalZip('xl/worksheets/sheet1.xml', 25 * 1024 * 1024, 1024);
  const bombRes = inspectXlsxZipSafety(bombZip);
  assert.equal(bombRes.ok, false);
  if (!bombRes.ok) assert.equal(bombRes.status, 413);

  const traversalZip = buildMinimalZip('../evil.xml', 100, 100);
  const travRes = inspectXlsxZipSafety(traversalZip);
  assert.equal(travRes.ok, false);
});

test('Stage 1 security: getJwtSecret rejects weak/placeholder secrets in production', () => {
  const prevEnv = process.env.NODE_ENV;
  const prevSecret = process.env.JWT_SECRET;
  const envMut = process.env as Record<string, string | undefined>;
  try {
    envMut.NODE_ENV = 'production';
    envMut.JWT_SECRET = 'placeholder_build';
    assert.throws(() => getJwtSecret());

    envMut.JWT_SECRET = 'short';
    assert.throws(() => getJwtSecret());

    const strong = 'a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6q7r8';
    envMut.JWT_SECRET = strong;
    assert.equal(getJwtSecret(), strong);
  } finally {
    envMut.NODE_ENV = prevEnv;
    if (prevSecret === undefined) delete envMut.JWT_SECRET;
    else envMut.JWT_SECRET = prevSecret;
  }
});

test('Stage 1 security: proxy IP trust ignores forged CF-Connecting-IP unless TRUST_CLOUDFLARE_HEADERS=true', () => {
  const prevProxy = process.env.TRUST_PROXY_HEADERS;
  const prevCf = process.env.TRUST_CLOUDFLARE_HEADERS;
  try {
    process.env.TRUST_PROXY_HEADERS = 'true';
    delete process.env.TRUST_CLOUDFLARE_HEADERS;

    const req = new Request('http://localhost:3000/api/auth/login', {
      headers: {
        'cf-connecting-ip': '1.2.3.4',
        'x-real-ip': '10.20.30.40',
      },
    });
    assert.equal(getRateLimitActor(req), 'ip:10.20.30.40');

    process.env.TRUST_CLOUDFLARE_HEADERS = 'true';
    assert.equal(getRateLimitActor(req), 'ip:1.2.3.4');
  } finally {
    if (prevProxy === undefined) delete process.env.TRUST_PROXY_HEADERS;
    else process.env.TRUST_PROXY_HEADERS = prevProxy;
    if (prevCf === undefined) delete process.env.TRUST_CLOUDFLARE_HEADERS;
    else process.env.TRUST_CLOUDFLARE_HEADERS = prevCf;
  }
});

test('Stage 1 security: security headers omit HSTS in dev and enforce base-uri none', () => {
  const devHeaders = getSecurityHeaders(true);
  assert.equal(devHeaders.some(h => h.key === 'Strict-Transport-Security'), false);
  const prodHeaders = getSecurityHeaders(false);
  assert.equal(prodHeaders.some(h => h.key === 'Strict-Transport-Security'), true);
  const csp = prodHeaders.find(h => h.key === 'Content-Security-Policy')?.value ?? '';
  assert.match(csp, /base-uri 'none'/);
});

test('Stage 1 security: AI confirmation tokens are single-use and bound to tenant & outlet', () => {
  const token = signAiConfirmationToken({
    userId: 'user-1',
    tenantId: 'tenant-a',
    outletId: 'outlet-1',
    action: 'RESTOCK',
    targetId: 'prod-1',
    quantity: 5,
  });

  const wrongTenant = verifyAiConfirmationToken(token, 'user-1', {
    tenantId: 'tenant-b',
    outletId: 'outlet-1',
  });
  assert.equal(wrongTenant, null);

  const wrongOutlet = verifyAiConfirmationToken(token, 'user-1', {
    tenantId: 'tenant-a',
    outletId: 'outlet-2',
  });
  assert.equal(wrongOutlet, null);

  const valid = verifyAiConfirmationToken(token, 'user-1', {
    tenantId: 'tenant-a',
    outletId: 'outlet-1',
  });
  assert.ok(valid);
  assert.equal(consumeAiConfirmationToken(valid.jti, valid.exp), true);
  assert.equal(consumeAiConfirmationToken(valid.jti, valid.exp), false);
});

test('Stage 1 PGlite: warehouse price lock, local_master_products immutability, and cashier discount cap/expiry', async () => {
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
  const prevCap = process.env.MAX_CASHIER_DISCOUNT_PCT;
  process.env.MAX_CASHIER_DISCOUNT_PCT = '0';

  try {
    await pg.exec(
      "DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='pos_admin') THEN CREATE ROLE pos_admin; END IF; END $$;"
    );
    await pg.exec(await readFile('../db/init/001_schema.sql', 'utf8'));
    await pg.exec(await readFile('../db/init/002_local_master_products.sql', 'utf8'));
    await migrate(client, path.resolve('migrations'));

    const cashierId = randomUUID();
    const whId = randomUUID();
    const prodId = randomUUID();

    await client.query(
      `INSERT INTO core.users (id, username, full_name, pin_hash, role, is_active)
       VALUES ($1, 'kasir_sec1', 'Kasir Sec', crypt('Kasir123', gen_salt('bf', 6)), 'cashier', true),
              ($2, 'gudang_sec1', 'Gudang Sec', crypt('Gudang123', gen_salt('bf', 6)), 'warehouse', true)`,
      [cashierId, whId]
    );
    await client.query(
      `INSERT INTO core.tenant_memberships (tenant_id, user_id, outlet_id, role, is_active)
       VALUES ($3, $1, $4, 'cashier', true), ($3, $2, $4, 'warehouse', true)
       ON CONFLICT (tenant_id, user_id) DO NOTHING`,
      [cashierId, whId, DEFAULT_TENANT_ID, DEFAULT_OUTLET_ID]
    );

    // Seed global master product & verify quick-add cannot overwrite it
    await client.query(
      `INSERT INTO warung.local_master_products (barcode, nama_barang, kategori)
       VALUES ('8997770001', 'Nama Asli Master', 'Minuman')
       ON CONFLICT (barcode) DO UPDATE SET nama_barang = EXCLUDED.nama_barang`
    );

    const qaRes = await quickAddPost(
      new NextRequest('http://localhost:3000/api/products/quick-add', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-user-id': cashierId,
          'x-user-role': 'cashier',
          'x-tenant-id': DEFAULT_TENANT_ID,
          'x-outlet-id': DEFAULT_OUTLET_ID,
        },
        body: JSON.stringify({
          barcode: '8997770001',
          name: 'Nama Palsu Tenant',
          sell_price: 5000,
          cost_price: 3000,
          stock_qty: 10,
          category: 'Racun',
        }),
      })
    );
    assert.equal(qaRes.status, 201);
    const masterCheck = await client.query(
      `SELECT nama_barang FROM warung.local_master_products WHERE barcode = '8997770001'`
    );
    assert.equal(String(masterCheck.rows[0].nama_barang), 'Nama Asli Master');

    // Warehouse attempting to set sell_price / cost_price must receive 403
    const whPriceBlocked = await warehouseReceivePost(
      new NextRequest('http://localhost:3000/api/products/warehouse-receive', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-user-id': whId,
          'x-user-role': 'warehouse',
          'x-tenant-id': DEFAULT_TENANT_ID,
          'x-outlet-id': DEFAULT_OUTLET_ID,
        },
        body: JSON.stringify({
          barcode: '8997770099',
          name: 'Barang Harga Selundupan',
          stock_qty: 5,
          sell_price: 1,
          cost_price: 100000,
          proofImageData: TINY_PNG_DATA_URL,
        }),
      })
    );
    assert.equal(whPriceBlocked.status, 403);

    // Expired global promo must NOT unlock cashier manual discount when MAX_CASHIER_DISCOUNT_PCT=0
    await client.query(
      `INSERT INTO warung.products (id, tenant_id, outlet_id, barcode, name, category, unit, cost_price, sell_price, stock_qty, is_active)
       VALUES ($1, $2, $3, '8997770002', 'Item Uji Diskon', 'Umum', 'pcs', 5000, 10000, 10, true)`,
      [prodId, DEFAULT_TENANT_ID, DEFAULT_OUTLET_ID]
    );
    await client.query(
      `INSERT INTO warung.discounts (tenant_id, outlet_id, name, discount_type, value_type, discount_value, min_purchase_amount, is_active, starts_at, expires_at)
       VALUES ($1, $2, 'Global Kadaluarsa', 'global', 'percentage', 50, 0, true, NOW() - INTERVAL '5 days', NOW() - INTERVAL '1 day')`,
      [DEFAULT_TENANT_ID, DEFAULT_OUTLET_ID]
    );

    const saleBlocked = await salesPost(
      new NextRequest('http://localhost:3000/api/sales', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-user-id': cashierId,
          'x-user-role': 'cashier',
          'x-tenant-id': DEFAULT_TENANT_ID,
          'x-outlet-id': DEFAULT_OUTLET_ID,
        },
        body: JSON.stringify({
          checkout_key: randomUUID(),
          total_amount: 10000,
          discount: 1000,
          payment_method: 'CASH',
          payment_received: 10000,
          change_given: 1000,
          items: [{ product_id: prodId, quantity: 1, unit_price: 10000, subtotal: 10000 }],
        }),
      })
    );
    assert.equal(saleBlocked.status, 403);
  } finally {
    if (prevCap === undefined) delete process.env.MAX_CASHIER_DISCOUNT_PCT;
    else process.env.MAX_CASHIER_DISCOUNT_PCT = prevCap;
    db.query = originalQuery;
    db.connect = originalConnect;
    await pg.close();
  }
});
