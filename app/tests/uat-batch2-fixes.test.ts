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
import { generateTransactionCode } from '../lib/pos/transaction-code';
import { buildPrintableReceiptHtml } from '../lib/print/receipt';
import { generateEscPosCommands } from '../lib/print/bluetooth';
import { validateConsignmentPricing } from '../lib/product-write';
import { sanitizePosMode } from '../lib/pos/mode';
import {
  resolveLoginSessionDurationSec,
  SESSION_DURATION_REMEMBER_SEC,
} from '../lib/auth/session-token';
import { sanitizeStoreSettingsPatch } from '../lib/store-settings-types';
import {
  formatSessionInquiryReply,
  isClosedShiftQuestion,
} from '../lib/ai/session-inquiry';
import {
  validateStaffCreateInput,
  validateStaffUpdateInput,
} from '../lib/staff-validation';
import { GET as productsGet, POST as productsPost } from '../app/api/products/route';
import { PATCH as productPatch } from '../app/api/products/[id]/route';
import { GET as expiringSoonGet } from '../app/api/products/expiring-soon/route';
import { GET as netProfitGet } from '../app/api/reports/net-profit/route';
import { GET as staffGet, POST as staffPost } from '../app/api/staff/route';
import { PATCH as staffPatch } from '../app/api/staff/[id]/route';

test('compact transaction code, thermal 58mm single-line receipt, consignment guard, warehouse mode & session TTL policy', () => {
  // 1. Compact 16-char transaction code fits 58mm (32-col) single line
  const code = generateTransactionCode(new Date('2026-12-17T10:15:00+07:00'));
  assert.match(code, /^FX-261217-[0-9A-F]{6}$/);
  assert.equal(code.length, 16);

  const escPosText = new TextDecoder().decode(
    generateEscPosCommands(
      {
        type: 'warung',
        transaction_code: code,
        cashier: 'Siti',
        items: [{ name: 'Kopi Tubruk', qty: 1, unit_price: 5000, subtotal: 5000 }],
        total: 5000,
        payment_method: 'CASH',
        payment_received: 10000,
        change: 5000,
        timestamp: '2026-12-17T10:15:00+07:00',
      },
      32
    )
  );
  const codeLine = escPosText.split('\n').find(line => line.includes(code));
  assert.ok(codeLine, 'ESC/POS receipt should contain transaction code');
  assert.ok(codeLine.length <= 32, `58mm code line must be <= 32 chars, got ${codeLine.length}: "${codeLine}"`);

  const html = buildPrintableReceiptHtml({
    type: 'warung',
    transaction_code: code,
    cashier: 'Siti',
    items: [{ name: 'Kopi Tubruk', qty: 1, unit_price: 5000, subtotal: 5000 }],
    total: 5000,
    payment_method: 'CASH',
    payment_received: 10000,
    change: 5000,
    timestamp: '2026-12-17T10:15:00+07:00',
  });
  assert.ok(html.includes('class="meta-code"'));
  assert.ok(html.includes(code));

  // 2. Consignment cross-field invariant
  assert.ok(
    validateConsignmentPricing({
      is_consignment: true,
      consignment_cost_share: 15000,
      sell_price: 12000,
    })
  );
  assert.equal(
    validateConsignmentPricing({
      is_consignment: true,
      consignment_cost_share: 12000,
      sell_price: 12000,
    }),
    null
  );
  assert.equal(
    validateConsignmentPricing({
      is_consignment: false,
      consignment_cost_share: 99999,
      sell_price: 12000,
    }),
    null
  );

  // 3. Warehouse mode locked strictly to 'warehouse'
  assert.equal(sanitizePosMode('admin', 'warehouse', true), 'warehouse');
  assert.equal(sanitizePosMode('warung', 'warehouse', false), 'warehouse');
  assert.equal(sanitizePosMode(null, 'owner', true), 'admin');

  // 4. Login session duration policy bounds & rememberMe enforcement
  assert.equal(
    resolveLoginSessionDurationSec({ sessionDurationHours: 8, rememberMeEnabled: false, rememberMe: true }),
    8 * 3600
  );
  assert.equal(
    resolveLoginSessionDurationSec({ sessionDurationHours: 8, rememberMeEnabled: true, rememberMe: true }),
    SESSION_DURATION_REMEMBER_SEC
  );
  assert.equal(
    resolveLoginSessionDurationSec({ sessionDurationHours: 999, rememberMeEnabled: false, rememberMe: false }),
    72 * 3600
  );
  assert.equal(
    resolveLoginSessionDurationSec({ sessionDurationHours: 0, rememberMeEnabled: false, rememberMe: false }),
    1 * 3600
  );

  assert.equal(sanitizeStoreSettingsPatch({ session_duration_hours: 0 }).valid, false);
  assert.equal(sanitizeStoreSettingsPatch({ session_duration_hours: 73 }).valid, false);
  assert.equal(sanitizeStoreSettingsPatch({ session_duration_hours: 12, remember_me_enabled: false }).valid, true);

  // 5. Staff validation accepts warehouse & enforces outlet_id for non-owners
  const badWarehouse = validateStaffCreateInput({
    username: 'gudang_01',
    full_name: 'Staf Gudang',
    role: 'warehouse',
    pin: '123456',
    outlet_id: null,
  });
  assert.equal(badWarehouse.valid, false);

  const okWarehouse = validateStaffCreateInput({
    username: 'gudang_01',
    full_name: 'Staf Gudang',
    role: 'warehouse',
    pin: '123456',
    outlet_id: DEFAULT_OUTLET_ID,
  });
  assert.equal(okWarehouse.valid, true);
  assert.equal(okWarehouse.data?.role, 'warehouse');
  assert.equal(okWarehouse.data?.outlet_id, DEFAULT_OUTLET_ID);

  const okPatch = validateStaffUpdateInput({ outlet_id: DEFAULT_OUTLET_ID });
  assert.equal(okPatch.valid, true);
  assert.equal(okPatch.patch?.outlet_id, DEFAULT_OUTLET_ID);
});

test('Velo AI session inquiry returns exact WIB closing timestamp for last closed shift', () => {
  assert.equal(isClosedShiftQuestion('jam tutup shift terakhir jam berapa?'), true);
  assert.equal(isClosedShiftQuestion('status shift sekarang'), false);

  const reply = formatSessionInquiryReply({
    activeSession: {
      opened_at: '2026-12-17T01:00:00.000Z', // 08:00 WIB
      starting_cash: 200000,
      total_cash_sales: 50000,
      total_qris_sales: 25000,
      full_name: 'Kasir Pagi',
    },
    lastClosedSession: {
      opened_at: '2026-12-16T06:00:00.000Z', // 13:00 WIB
      closed_at: '2026-12-16T14:45:00.000Z', // 21:45 WIB
      starting_cash: 150000,
      expected_cash: 450000,
      actual_cash: 450000,
      cash_difference: 0,
      total_cash_sales: 300000,
      total_qris_sales: 100000,
      full_name: 'Kasir Malam',
    },
    prompt: 'jam tutup shift terakhir jam berapa?',
    now: new Date('2026-12-17T03:30:00.000Z'),
  });

  assert.ok(reply.includes('Shift Terakhir Ditutup'));
  assert.ok(reply.includes('21.45 WIB') || reply.includes('21:45 WIB'), `Expected exact WIB closing time in reply: ${reply}`);
  assert.ok(reply.includes('Kasir Malam'));
  assert.ok(reply.includes('8j 45m'));
  assert.ok(reply.includes('Kasir Pagi'));
});

test('PGlite integration: migration 031 idempotency, consignment guard, multi-outlet staff assignment & warehouse RBAC', async () => {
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

    // Re-running migration 031 directly must be 100% idempotent
    const mig031Sql = await readFile(path.resolve('migrations/031_warehouse_role_and_session_policy.sql'), 'utf8');
    await pg.exec(mig031Sql);

    // Verify DB CHECK constraint on session_duration_hours (1..72)
    await assert.rejects(
      client.query('UPDATE core.outlets SET session_duration_hours = 0 WHERE id = $1', [DEFAULT_OUTLET_ID])
    );
    await assert.rejects(
      client.query('UPDATE core.outlets SET session_duration_hours = 73 WHERE id = $1', [DEFAULT_OUTLET_ID])
    );
    await client.query(
      'UPDATE core.outlets SET session_duration_hours = 10, remember_me_enabled = false WHERE id = $1',
      [DEFAULT_OUTLET_ID]
    );

    // Seed owner + second branch ("Makhau For All") under Pro plan capacity (2 outlets, 4 active staff)
    await client.query(`UPDATE core.tenants SET plan_tier = 'pro' WHERE id = $1`, [DEFAULT_TENANT_ID]);
    const seededOwner = await client.query(
      `INSERT INTO core.users (username, full_name, role, pin_hash, is_active)
       VALUES ('owner_batch2', 'Owner Batch 2', 'owner', crypt('owner123', gen_salt('bf', 10)), true)
       RETURNING id`
    );
    const ownerId = String(seededOwner.rows[0].id);
    await client.query(
      `INSERT INTO core.tenant_memberships (tenant_id, user_id, outlet_id, role, is_active)
       VALUES ($1, $2, NULL, 'owner', true)`,
      [DEFAULT_TENANT_ID, ownerId]
    );

    const branchBRes = await client.query(
      `INSERT INTO core.outlets (tenant_id, name, subtitle, is_default, is_active)
       VALUES ($1, 'Makhau For All', 'Cabang Kedua', false, true)
       RETURNING id`,
      [DEFAULT_TENANT_ID]
    );
    const branchBId = String(branchBRes.rows[0].id);

    const ownerHeaders = {
      'content-type': 'application/json',
      'x-user-id': ownerId,
      'x-user-role': 'owner',
      'x-tenant-id': DEFAULT_TENANT_ID,
      'x-outlet-id': DEFAULT_OUTLET_ID,
    };

    // 1. Consignment cost share > sell_price rejected on POST & PATCH
    const badConsign = await productsPost(
      new Request('http://localhost:3000/api/products', {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          barcode: 'KONS-BAD-01',
          name: 'Kue Titipan Rugi',
          category: 'Jajanan',
          unit: 'pcs',
          cost_price: 0,
          sell_price: 10000,
          stock_qty: 5,
          is_consignment: true,
          consignment_supplier_name: 'Bu Ani',
          consignment_cost_share: 12000,
        }),
      })
    );
    assert.equal(badConsign.status, 400);

    const okConsign = await productsPost(
      new Request('http://localhost:3000/api/products', {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          barcode: 'KONS-OK-01',
          name: 'Kue Titipan Aman',
          category: 'Jajanan',
          unit: 'pcs',
          cost_price: 0,
          sell_price: 10000,
          stock_qty: 5,
          is_consignment: true,
          consignment_supplier_name: 'Bu Ani',
          consignment_cost_share: 8000,
        }),
      })
    );
    assert.equal(okConsign.status, 201);
    const consignProd = await okConsign.json();

    const badConsignPatch = await productPatch(
      new Request(`http://localhost:3000/api/products/${consignProd.id}`, {
        method: 'PATCH',
        headers: ownerHeaders,
        body: JSON.stringify({ consignment_cost_share: 15000 }),
      }),
      { params: Promise.resolve({ id: consignProd.id }) }
    );
    assert.equal(badConsignPatch.status, 400);

    // 2. Owner currently on Branch A creates Cashier & Warehouse pinned explicitly to Branch B ("Makhau For All")
    const createCashierB = await staffPost(
      new NextRequest('http://localhost:3000/api/staff', {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          username: 'kasir_makhau_all',
          full_name: 'Kasir Makhau All',
          role: 'cashier',
          pin: '123456',
          outlet_id: branchBId,
        }),
      })
    );
    assert.equal(createCashierB.status, 201);
    const cashierBody = await createCashierB.json();
    assert.equal(cashierBody.staff.outlet_id, branchBId);
    assert.equal(cashierBody.staff.outlet_name, 'Makhau For All');

    const createWarehouse = await staffPost(
      new NextRequest('http://localhost:3000/api/staff', {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          username: 'staf_gudang_1',
          full_name: 'Budi Gudang',
          role: 'warehouse',
          pin: '123456',
          outlet_id: DEFAULT_OUTLET_ID,
        }),
      })
    );
    assert.equal(createWarehouse.status, 201);
    const warehouseBody = await createWarehouse.json();
    const warehouseUserId = String(warehouseBody.staff.id);
    assert.equal(warehouseBody.staff.role, 'warehouse');
    assert.equal(warehouseBody.staff.outlet_id, DEFAULT_OUTLET_ID);

    // GET /api/staff returns outlet_id & outlet_name
    const listRes = await staffGet(new NextRequest('http://localhost:3000/api/staff', { headers: ownerHeaders }));
    assert.equal(listRes.status, 200);
    const listData = await listRes.json();
    const foundCashier = listData.items.find((u: { username: string }) => u.username === 'kasir_makhau_all');
    assert.equal(foundCashier?.outlet_id, branchBId);
    assert.equal(foundCashier?.outlet_name, 'Makhau For All');

    // Reassigning cashier from Branch B -> Branch A revokes active sessions
    const cashierId = String(cashierBody.staff.id);
    await client.query(
      `INSERT INTO core.sessions (token_hash, user_id, tenant_id, outlet_id, expires_at)
       VALUES ('dummy-hash-branch-b', $1, $2, $3, now() + interval '8 hours')`,
      [cashierId, DEFAULT_TENANT_ID, branchBId]
    );
    const moveRes = await staffPatch(
      new NextRequest(`http://localhost:3000/api/staff/${cashierId}`, {
        method: 'PATCH',
        headers: ownerHeaders,
        body: JSON.stringify({ outlet_id: DEFAULT_OUTLET_ID }),
      }),
      { params: Promise.resolve({ id: cashierId }) }
    );
    assert.equal(moveRes.status, 200);
    const movedBody = await moveRes.json();
    assert.equal(movedBody.staff.outlet_id, DEFAULT_OUTLET_ID);

    const remainingSessions = await client.query(
      'SELECT COUNT(*)::int AS cnt FROM core.sessions WHERE user_id = $1',
      [cashierId]
    );
    assert.equal(Number(remainingSessions.rows[0].cnt), 0, 'Active sessions must be revoked when staff branch changes');

    // 3. Warehouse RBAC: read-only product status WITHOUT cost columns, blocked from writes & financial reports
    const warehouseHeaders = {
      'content-type': 'application/json',
      'x-user-id': warehouseUserId,
      'x-user-role': 'warehouse',
      'x-tenant-id': DEFAULT_TENANT_ID,
      'x-outlet-id': DEFAULT_OUTLET_ID,
    };

    const whProducts = await productsGet(
      new Request('http://localhost:3000/api/products?limit=20', { headers: warehouseHeaders })
    );
    assert.equal(whProducts.status, 200);
    const whProdData = await whProducts.json();
    assert.ok(whProdData.items.length > 0);
    assert.equal('cost_price' in whProdData.items[0], false, 'warehouse must never receive cost_price');
    assert.equal('consignment_cost_share' in whProdData.items[0], false, 'warehouse must never receive consignment_cost_share');

    const whExpiring = await expiringSoonGet(
      new NextRequest('http://localhost:3000/api/products/expiring-soon?days=7', { headers: warehouseHeaders })
    );
    assert.equal(whExpiring.status, 200);

    const whCreateBlocked = await productsPost(
      new Request('http://localhost:3000/api/products', {
        method: 'POST',
        headers: warehouseHeaders,
        body: JSON.stringify({
          barcode: 'WH-BLOCKED',
          name: 'Blocked',
          cost_price: 1000,
          sell_price: 2000,
          stock_qty: 1,
        }),
      })
    );
    assert.equal(whCreateBlocked.status, 403);

    const whProfitBlocked = await netProfitGet(
      new NextRequest('http://localhost:3000/api/reports/net-profit', { headers: warehouseHeaders })
    );
    assert.equal(whProfitBlocked.status, 403);

    const whStaffBlocked = await staffGet(
      new NextRequest('http://localhost:3000/api/staff', { headers: warehouseHeaders })
    );
    assert.equal(whStaffBlocked.status, 403);
  } finally {
    db.query = originalQuery;
    db.connect = originalConnect;
    await pg.close();
  }
});
