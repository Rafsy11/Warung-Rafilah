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
  classifyStockLevel,
  getApproachingUpperBound,
} from '../lib/pos/stock-alerts';
import {
  validateStaffCreateInput,
  validateStaffPassword,
  validateStaffUsername,
} from '../lib/staff-validation';
import { POST as adjustStockPost } from '../app/api/products/adjust-stock/route';
import { POST as warehouseReceivePost } from '../app/api/products/warehouse-receive/route';
import { POST as salesPost } from '../app/api/sales/route';
import { POST as openShiftPost } from '../app/api/cashier-sessions/open/route';
import { POST as closeShiftPost } from '../app/api/cashier-sessions/close/route';
import { POST as logoutPost } from '../app/api/auth/logout/route';
import { POST as loginPost } from '../app/api/auth/login/route';
import { GET as proposalsGet, POST as proposalsPost } from '../app/api/discounts/proposals/route';
import { GET as notificationsGet } from '../app/api/notifications/route';
import { PATCH as notificationPatch } from '../app/api/notifications/[id]/route';

test('stock-alerts classifies out, critical, approaching, and ok boundaries accurately', () => {
  assert.equal(getApproachingUpperBound(0), 0);
  assert.equal(getApproachingUpperBound(5), 7);
  assert.equal(getApproachingUpperBound(20), 26);

  assert.equal(classifyStockLevel(0, 5), 'out');
  assert.equal(classifyStockLevel(-2, 5), 'out');
  assert.equal(classifyStockLevel(3, 5), 'critical');
  assert.equal(classifyStockLevel(5, 5), 'critical');
  assert.equal(classifyStockLevel(6, 5), 'approaching');
  assert.equal(classifyStockLevel(7, 5), 'approaching');
  assert.equal(classifyStockLevel(8, 5), 'ok');
  assert.equal(classifyStockLevel(1, 0), 'ok');
});

test('staff validation enforces alphanumeric username and role-specific password rules', () => {
  assert.ok(validateStaffUsername('kasir', 'cashier'));
  assert.ok(validateStaffUsername('12345', 'cashier'));
  assert.equal(validateStaffUsername('kasir01', 'cashier'), null);

  assert.ok(validateStaffPassword('123456', 'cashier'));
  assert.ok(validateStaffPassword('abcdef', 'cashier'));
  assert.equal(validateStaffPassword('abc123', 'cashier'), null);
  assert.ok(validateStaffPassword('abc123', 'owner'));
  assert.equal(validateStaffPassword('Owner123', 'owner'), null);

  assert.equal(
    validateStaffCreateInput({
      username: 'ownerbaru',
      full_name: 'Owner Baru',
      role: 'owner',
      pin: 'Owner123',
    }).valid,
    false
  );
  assert.equal(
    validateStaffCreateInput({
      username: 'owner01',
      full_name: 'Owner Baru',
      role: 'owner',
      pin: 'Owner123',
    }).valid,
    true
  );
});

test('PGlite integration: warehouse restock/receive (3A), Rp0 checkout guard, shift-logout lock, single session, and discount proposal RLS (5A)', async () => {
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

    // Seed tenant B for cross-tenant RLS check
    const tenantBId = randomUUID();
    const outletBId = randomUUID();
    const ownerBId = randomUUID();
    await client.query(
      `INSERT INTO core.tenants (id, slug, name, plan_tier, status) VALUES ($1, 'toko-b', 'Toko B', 'pro', 'active')`,
      [tenantBId]
    );
    await client.query(
      `INSERT INTO core.outlets (id, tenant_id, name, is_default, is_active) VALUES ($1, $2, 'Cabang B', true, true)`,
      [outletBId, tenantBId]
    );
    await client.query(
      `INSERT INTO core.users (id, username, pin_hash, full_name, role, is_active)
       VALUES ($1, 'ownerb1', crypt('OwnerB123', gen_salt('bf', 6)), 'Owner B', 'owner', true)`,
      [ownerBId]
    );
    await client.query(
      `INSERT INTO core.tenant_memberships (tenant_id, user_id, outlet_id, role, is_active)
       VALUES ($1, $2, $3, 'owner', true)`,
      [tenantBId, ownerBId, outletBId]
    );

    const ownerA = (await client.query("SELECT id FROM core.users WHERE role='owner' LIMIT 1")).rows[0] as { id: string };
    const ownerAHeaders = {
      'content-type': 'application/json',
      'x-user-id': ownerA.id as string,
      'x-user-role': 'owner',
      'x-tenant-id': DEFAULT_TENANT_ID,
      'x-outlet-id': DEFAULT_OUTLET_ID,
    };
    const ownerBHeaders = {
      'content-type': 'application/json',
      'x-user-id': ownerBId,
      'x-user-role': 'owner',
      'x-tenant-id': tenantBId,
      'x-outlet-id': outletBId,
    };

    const cashierId = randomUUID();
    const whId = randomUUID();
    await client.query(
      `INSERT INTO core.users (id, username, pin_hash, full_name, role, is_active)
       VALUES
         ($1, 'kasir99', crypt('Kasir99', gen_salt('bf', 6)), 'Kasir Uji', 'cashier', true),
         ($2, 'gudang99', crypt('Gudang99', gen_salt('bf', 6)), 'Gudang Uji', 'warehouse', true)`,
      [cashierId, whId]
    );
    await client.query(
      `INSERT INTO core.tenant_memberships (tenant_id, user_id, outlet_id, role, is_active)
       VALUES
         ($1, $2, $4, 'cashier', true),
         ($1, $3, $4, 'warehouse', true)`,
      [DEFAULT_TENANT_ID, cashierId, whId, DEFAULT_OUTLET_ID]
    );

    const whHeaders = {
      'content-type': 'application/json',
      'x-user-id': whId,
      'x-user-role': 'warehouse',
      'x-tenant-id': DEFAULT_TENANT_ID,
      'x-outlet-id': DEFAULT_OUTLET_ID,
    };
    const cashierHeaders = {
      'content-type': 'application/json',
      'x-user-id': cashierId,
      'x-user-role': 'cashier',
      'x-tenant-id': DEFAULT_TENANT_ID,
      'x-outlet-id': DEFAULT_OUTLET_ID,
    };

    const TINY_PNG =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    // 1. Warehouse adds a brand-new unpriced SKU (Opsi 3A) with mandatory proof photo
    const recvRes = await warehouseReceivePost(
      new NextRequest('http://localhost:3000/api/products/warehouse-receive', {
        method: 'POST',
        headers: whHeaders,
        body: JSON.stringify({
          barcode: 'WH-NEW-001',
          name: 'Kecap Baru Gudang',
          category: 'Sembako',
          unit: 'botol',
          stock_qty: 10,
          reorder_threshold: 4,
          proofImageData: TINY_PNG,
        }),
      })
    );
    assert.equal(recvRes.status, 201);
    const recvData = await recvRes.json();
    assert.equal(recvData.needs_pricing, true);
    assert.equal('cost_price' in recvData.product, false, 'warehouse must not receive cost_price');
    const newProdId = String(recvData.product.id);

    // 2. Warehouse CAN restock positive qty with proof photo, CANNOT post shrinkage or negative qty
    const restockOk = await adjustStockPost(
      new Request('http://localhost:3000/api/products/adjust-stock', {
        method: 'POST',
        headers: whHeaders,
        body: JSON.stringify({
          productId: newProdId,
          movementType: 'restock',
          qtyChange: 5,
          note: 'SJ-101',
          proofImageData: TINY_PNG,
        }),
      })
    );
    assert.equal(restockOk.status, 200);
    assert.equal((await restockOk.json()).new_stock, 15);

    const whDamagedBlocked = await adjustStockPost(
      new Request('http://localhost:3000/api/products/adjust-stock', {
        method: 'POST',
        headers: whHeaders,
        body: JSON.stringify({
          productId: newProdId,
          movementType: 'damaged',
          qtyChange: 1,
        }),
      })
    );
    assert.equal(whDamagedBlocked.status, 403);

    const whNegativeBlocked = await adjustStockPost(
      new Request('http://localhost:3000/api/products/adjust-stock', {
        method: 'POST',
        headers: whHeaders,
        body: JSON.stringify({
          productId: newProdId,
          movementType: 'restock',
          qtyChange: -2,
        }),
      })
    );
    assert.equal(whNegativeBlocked.status, 403);

    // 3. Cashier opens shift → logout blocked (409) until shift closed
    const openRes = await openShiftPost(
      new NextRequest('http://localhost:3000/api/cashier-sessions/open', {
        method: 'POST',
        headers: cashierHeaders,
        body: JSON.stringify({ startingCash: 100000 }),
      })
    );
    assert.equal(openRes.status, 201);

    // Also verify Rp 0 unpriced product cannot be sold at checkout
    const zeroPriceSale = await salesPost(
      new NextRequest('http://localhost:3000/api/sales', {
        method: 'POST',
        headers: cashierHeaders,
        body: JSON.stringify({
          checkout_key: randomUUID(),
          total_amount: 0,
          discount: 0,
          payment_method: 'CASH',
          payment_received: 0,
          change_given: 0,
          items: [
            {
              product_id: newProdId,
              is_manual: false,
              quantity: 1,
              unit_price: 0,
              subtotal: 0,
            },
          ],
        }),
      })
    );
    assert.equal(zeroPriceSale.status, 400);
    assert.equal((await zeroPriceSale.json()).error.code, 'product_price_unset');

    const logoutBlocked = await logoutPost(
      new NextRequest('http://localhost:3000/api/auth/logout', {
        method: 'POST',
        headers: cashierHeaders,
      })
    );
    assert.equal(logoutBlocked.status, 409);
    assert.equal((await logoutBlocked.json()).error.code, 'open_shift_must_close');

    const closeRes = await closeShiftPost(
      new NextRequest('http://localhost:3000/api/cashier-sessions/close', {
        method: 'POST',
        headers: cashierHeaders,
        body: JSON.stringify({ actualCash: 100000, notes: 'Shift selesai' }),
      })
    );
    assert.equal(closeRes.status, 200);

    const logoutOk = await logoutPost(
      new NextRequest('http://localhost:3000/api/auth/logout', {
        method: 'POST',
        headers: cashierHeaders,
      })
    );
    assert.equal(logoutOk.status, 200);

    // 4. Single Active Session for cashier: 2nd login revokes 1st session
    const login1 = await loginPost(
      new Request('http://localhost:3000/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'kasir99', pin: 'Kasir99' }),
      })
    );
    assert.equal(login1.status, 200);
    const login2 = await loginPost(
      new Request('http://localhost:3000/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'kasir99', pin: 'Kasir99' }),
      })
    );
    assert.equal(login2.status, 200);
    const activeSessions = await client.query(
      'SELECT COUNT(*)::int AS cnt FROM core.sessions WHERE user_id = $1 AND expires_at > now()',
      [cashierId]
    );
    assert.equal(Number((activeSessions.rows[0] as { cnt: number }).cnt), 1, 'Only 1 active session allowed for cashier');

    // 5. Warehouse discount proposal (Opsi 5A) + Owner 1-click approve + cross-tenant RLS isolation
    const propRes = await proposalsPost(
      new NextRequest('http://localhost:3000/api/discounts/proposals', {
        method: 'POST',
        headers: whHeaders,
        body: JSON.stringify({
          operation: 'create',
          product_id: newProdId,
          name: 'Promo Gudang 10%',
          value_type: 'percentage',
          discount_value: 10,
          is_active: true,
          reason: 'Stok melimpah',
        }),
      })
    );
    assert.equal(propRes.status, 202);
    const proposalId = String((await propRes.json()).proposal.id);

    const whPropList = await (await proposalsGet(
      new NextRequest('http://localhost:3000/api/discounts/proposals', { headers: whHeaders })
    )).json();
    assert.equal(whPropList.items.length, 1);

    // Tenant B Owner must NOT see Tenant A notifications (FORCE RLS)
    const notifB = await (await notificationsGet(
      new NextRequest('http://localhost:3000/api/notifications', { headers: ownerBHeaders })
    )).json();
    assert.equal(notifB.items.length, 0);

    const notifA = await (await notificationsGet(
      new NextRequest('http://localhost:3000/api/notifications', { headers: ownerAHeaders })
    )).json();
    assert.ok(notifA.pending_approvals >= 1);

    const approveRes = await notificationPatch(
      new NextRequest(`http://localhost:3000/api/notifications/${proposalId}`, {
        method: 'PATCH',
        headers: ownerAHeaders,
        body: JSON.stringify({ action: 'approve' }),
      }),
      { params: Promise.resolve({ id: proposalId }) }
    );
    assert.equal(approveRes.status, 200);
    const approvedBody = await approveRes.json();
    assert.equal(approvedBody.notification.approval_status, 'approved');
    assert.equal(approvedBody.discount.discount_type, 'product');
    assert.equal(approvedBody.discount.is_active, true);
  } finally {
    db.query = originalQuery;
    db.connect = originalConnect;
    await pg.close();
  }
});
