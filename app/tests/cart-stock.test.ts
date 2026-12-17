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
import {
  addScannedProductToCart,
  computeEffectiveStock,
  reconcileCartWithStock,
  updateCartQuantity,
  type ProductStockSnapshot,
} from '../lib/pos/cart-stock';
import type { CartItem } from '../types/pos';
import { GET as lookupProduct } from '../app/api/products/lookup/route';
import { GET as listProducts } from '../app/api/products/route';
import { POST as checkoutSale } from '../app/api/sales/route';

test('cart stock helpers block exceeding stock=1 across scans and quantity updates', () => {
  const singleStockProduct = {
    id: 'prod-1',
    barcode: '8990001',
    name: 'Teh Kotak 200ml',
    price: 5000,
    stock: '1.00',
    auto_convert_stock: 0,
    effective_stock: 1,
    pricing_tiers: [],
  };

  // First scan adds 1 unit with maxStock=1
  const firstScan = addScannedProductToCart([], singleStockProduct);
  assert.equal(firstScan.status, 'added');
  assert.equal(firstScan.cart.length, 1);
  assert.equal(firstScan.cart[0].qty, 1);
  assert.equal(firstScan.cart[0].maxStock, 1);

  // Second scan must NOT increment qty past 1
  const secondScan = addScannedProductToCart(firstScan.cart, singleStockProduct);
  assert.equal(secondScan.status, 'max_reached');
  assert.equal(secondScan.availableStock, 1);
  assert.equal(secondScan.cart[0].qty, 1);

  // Clicking '+' or typing qty=5 clamps strictly to 1
  const incAttempt = updateCartQuantity(firstScan.cart, 'prod-1', 2);
  assert.equal(incAttempt.status, 'clamped');
  assert.equal(incAttempt.appliedQty, 1);
  assert.equal(incAttempt.cart[0].qty, 1);

  const typedAttempt = updateCartQuantity(firstScan.cart, 'prod-1', 99);
  assert.equal(typedAttempt.status, 'clamped');
  assert.equal(typedAttempt.appliedQty, 1);
  assert.equal(typedAttempt.cart[0].qty, 1);

  // Setting qty <= 0 removes item cleanly
  const removed = updateCartQuantity(firstScan.cart, 'prod-1', 0);
  assert.equal(removed.status, 'removed');
  assert.equal(removed.cart.length, 0);
});

test('cart stock helpers reject zero-stock items, floor decimal stock, allow auto-convert, and keep manual items uncapped', () => {
  // Zero-stock scan rejected without adding to cart
  const zeroScan = addScannedProductToCart([], {
    id: 'prod-zero',
    barcode: '8990000',
    name: 'Minyak Habis',
    price: 18000,
    stock: 0,
    auto_convert_stock: 0,
    effective_stock: 0,
  });
  assert.equal(zeroScan.status, 'out_of_stock');
  assert.equal(zeroScan.cart.length, 0);

  // Decimal stock 1.75 floors to integer 1
  const decimalSnap = computeEffectiveStock('1.75', 0);
  assert.equal(decimalSnap.maxStock, 1);

  // Auto-convert item (1 direct + 12 convertible = 13 sellable)
  const autoScan = addScannedProductToCart([], {
    id: 'prod-retail',
    barcode: '8990012',
    name: 'Rokok Batangan',
    price: 2000,
    stock: 1,
    auto_convert_stock: 12,
    effective_stock: 13,
  });
  assert.equal(autoScan.status, 'added');
  assert.equal(autoScan.cart[0].maxStock, 13);

  const allow13 = updateCartQuantity(autoScan.cart, 'prod-retail', 13);
  assert.equal(allow13.status, 'updated');
  assert.equal(allow13.cart[0].qty, 13);

  const block14 = updateCartQuantity(allow13.cart, 'prod-retail', 14);
  assert.equal(block14.status, 'clamped');
  assert.equal(block14.cart[0].qty, 13);

  // Manual (custom-*) item has no catalog stock cap
  const manualCart: CartItem[] = [
    {
      id: 'custom-1710000000',
      barcode: 'NOBC-1710000000',
      name: 'Gorengan',
      qty: 1,
      price: 2000,
      subtotal: 2000,
    },
  ];
  const manualUp = updateCartQuantity(manualCart, 'custom-1710000000', 25);
  assert.equal(manualUp.status, 'updated');
  assert.equal(manualUp.cart[0].qty, 25);
  assert.equal(manualUp.cart[0].subtotal, 50000);
});

test('reconcileCartWithStock clamps stale held/draft carts and flags out-of-stock rows', () => {
  const staleDraft: CartItem[] = [
    {
      id: 'prod-1',
      barcode: '8990001',
      name: 'Indomie',
      qty: 4,
      price: 3500,
      subtotal: 14000,
      basePrice: 3500,
    },
    {
      id: 'prod-2',
      barcode: '8990002',
      name: 'Aqua 600ml',
      qty: 2,
      price: 4000,
      subtotal: 8000,
      basePrice: 4000,
    },
    {
      id: 'custom-99',
      barcode: 'NOBC-99',
      name: 'Es Teh',
      qty: 3,
      price: 3000,
      subtotal: 9000,
    },
  ];

  const stockMap = new Map<string, ProductStockSnapshot>([
    ['prod-1', { directStock: 1, autoConvertStock: 0, maxStock: 1 }],
    ['prod-2', { directStock: 0, autoConvertStock: 0, maxStock: 0 }],
  ]);

  const { cart, adjustments } = reconcileCartWithStock(staleDraft, stockMap);
  assert.equal(cart[0].qty, 1);
  assert.equal(cart[0].subtotal, 3500);
  assert.equal(cart[0].maxStock, 1);
  assert.equal(cart[1].maxStock, 0);
  assert.equal(cart[2].qty, 3);
  assert.equal(adjustments.length, 2);
  assert.equal(adjustments[0].outOfStock, false);
  assert.equal(adjustments[0].appliedQty, 1);
  assert.equal(adjustments[1].outOfStock, true);
});

test('lookup, product list, and sales checkout enforce effective stock and return structured 409 conflicts', async () => {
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
    const shiftId = randomUUID();
    await client.query(
      `INSERT INTO warung.cashier_sessions (id, cashier_id, status, starting_cash) VALUES ($1, $2, 'open', 50000)`,
      [shiftId, ownerId]
    );

    const singleId = randomUUID();
    const parentId = randomUUID();
    const childId = randomUUID();

    await client.query(
      `INSERT INTO warung.products (id, barcode, name, cost_price, sell_price, stock_qty) VALUES
       ($1, 'SINGLE-1', 'Susu Kotak Single', 3500, 5000, 1),
       ($2, 'PACK-12', 'Rokok Bungkus', 18000, 22000, 1),
       ($3, 'RETAIL-1', 'Rokok Batang', 1500, 2000, 1)`,
      [singleId, parentId, childId]
    );
    await client.query(
      `INSERT INTO warung.product_conversion_map (source_product_id, dest_product_id, conversion_ratio, auto_convert)
       VALUES ($1, $2, 12, true)`,
      [parentId, childId]
    );

    // 1. Lookup returns effective_stock=1 for regular product and effective_stock=13 for auto-convert child
    const lookupSingleRes = await lookupProduct(
      new NextRequest('http://localhost/api/products/lookup?barcode=SINGLE-1', {
        headers: { 'x-user-id': ownerId, 'x-user-role': 'cashier' },
      })
    );
    assert.equal(lookupSingleRes.status, 200);
    const lookupSingle = (await lookupSingleRes.json()).data;
    assert.equal(Number(lookupSingle.stock), 1);
    assert.equal(lookupSingle.auto_convert_stock, 0);
    assert.equal(lookupSingle.effective_stock, 1);

    const lookupChildRes = await lookupProduct(
      new NextRequest('http://localhost/api/products/lookup?barcode=RETAIL-1', {
        headers: { 'x-user-id': ownerId, 'x-user-role': 'cashier' },
      })
    );
    assert.equal(lookupChildRes.status, 200);
    const lookupChild = (await lookupChildRes.json()).data;
    assert.equal(Number(lookupChild.stock), 1);
    assert.equal(lookupChild.auto_convert_stock, 12);
    assert.equal(lookupChild.effective_stock, 13);

    // 2. GET /api/products requires auth, strips cost_price for cashiers, and exposes effective_stock
    const unauthListRes = await listProducts(new Request('http://localhost/api/products?limit=50'));
    assert.equal(unauthListRes.status, 403);
    const listRes = await listProducts(
      new Request('http://localhost/api/products?limit=50', {
        headers: { 'x-user-id': ownerId, 'x-user-role': 'cashier' },
      })
    );
    assert.equal(listRes.status, 200);
    const listData = await listRes.json();
    const listedSingle = listData.items.find((p: { id: string }) => p.id === singleId);
    const listedChild = listData.items.find((p: { id: string }) => p.id === childId);
    assert.equal(listedSingle.effective_stock, 1);
    assert.equal(listedChild.effective_stock, 13);
    assert.equal('cost_price' in listedSingle, false);

    // 3. POST /api/sales with qty=2 on stock=1 returns 409 INSUFFICIENT_STOCK and preserves DB stock=1
    const overOrderRes = await checkoutSale(
      new NextRequest('http://localhost/api/sales', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-user-id': ownerId, 'x-user-role': 'cashier' },
        body: JSON.stringify({
          checkout_key: randomUUID(),
          total_amount: 10000,
          payment_method: 'CASH',
          payment_received: 10000,
          change_given: 0,
          items: [{ product_id: singleId, quantity: 2, unit_price: 5000, subtotal: 10000 }],
        }),
      })
    );
    assert.equal(overOrderRes.status, 409);
    const overOrderBody = await overOrderRes.json();
    assert.equal(overOrderBody.code, 'INSUFFICIENT_STOCK');
    assert.equal(overOrderBody.error.code, 'insufficient_stock');
    assert.match(overOrderBody.error.message, /Susu Kotak Single/);
    assert.deepEqual(overOrderBody.stock_conflicts, [
      { product_id: singleId, name: 'Susu Kotak Single', available: 1, requested: 2 },
    ]);
    assert.equal(Number((await client.query('SELECT stock_qty FROM warung.products WHERE id=$1', [singleId])).rows[0].stock_qty), 1);

    // 4. POST /api/sales with qty=1 on stock=1 succeeds (201) and leaves stock=0
    const okSingleRes = await checkoutSale(
      new NextRequest('http://localhost/api/sales', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-user-id': ownerId, 'x-user-role': 'cashier' },
        body: JSON.stringify({
          checkout_key: randomUUID(),
          total_amount: 5000,
          payment_method: 'CASH',
          payment_received: 5000,
          change_given: 0,
          items: [{ product_id: singleId, quantity: 1, unit_price: 5000, subtotal: 5000 }],
        }),
      })
    );
    assert.equal(okSingleRes.status, 201, await okSingleRes.clone().text());
    assert.equal(Number((await client.query('SELECT stock_qty FROM warung.products WHERE id=$1', [singleId])).rows[0].stock_qty), 0);

    // 5. POST /api/sales with qty=5 on auto-convert child (1 direct + 1x12 parent) succeeds and leaves 8 retail + 0 parent
    const autoConvertRes = await checkoutSale(
      new NextRequest('http://localhost/api/sales', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-user-id': ownerId, 'x-user-role': 'cashier' },
        body: JSON.stringify({
          checkout_key: randomUUID(),
          total_amount: 10000,
          payment_method: 'CASH',
          payment_received: 10000,
          change_given: 0,
          items: [{ product_id: childId, quantity: 5, unit_price: 2000, subtotal: 10000 }],
        }),
      })
    );
    assert.equal(autoConvertRes.status, 201, await autoConvertRes.clone().text());
    assert.equal(Number((await client.query('SELECT stock_qty FROM warung.products WHERE id=$1', [parentId])).rows[0].stock_qty), 0);
    assert.equal(Number((await client.query('SELECT stock_qty FROM warung.products WHERE id=$1', [childId])).rows[0].stock_qty), 8);

    // 6. POST /api/sales with qty=9 on remaining 8 retail + 0 parent returns 409 with available=8
    const childOverflowRes = await checkoutSale(
      new NextRequest('http://localhost/api/sales', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-user-id': ownerId, 'x-user-role': 'cashier' },
        body: JSON.stringify({
          checkout_key: randomUUID(),
          total_amount: 18000,
          payment_method: 'CASH',
          payment_received: 20000,
          change_given: 2000,
          items: [{ product_id: childId, quantity: 9, unit_price: 2000, subtotal: 18000 }],
        }),
      })
    );
    assert.equal(childOverflowRes.status, 409);
    const childOverflowBody = await childOverflowRes.json();
    assert.equal(childOverflowBody.code, 'INSUFFICIENT_STOCK');
    assert.equal(childOverflowBody.stock_conflicts[0].available, 8);
    assert.equal(childOverflowBody.stock_conflicts[0].requested, 9);
  } finally {
    db.query = originalQuery;
    db.connect = originalConnect;
    await pg.close();
  }
});
