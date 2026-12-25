import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import NativePg from 'pg';
import { NextRequest } from 'next/server';
import { migrate } from '../scripts/migrate.mjs';
import { verifyUpgrade } from '../scripts/verify-upgrade.mjs';
import { assertSchemaReady } from '../scripts/assert-schema.mjs';
import { db } from '../lib/db';
import { DEFAULT_OUTLET_ID, DEFAULT_TENANT_ID } from '../lib/tenant';
import { POST as openShift } from '../app/api/cashier-sessions/open/route';
import { POST as closeShift } from '../app/api/cashier-sessions/close/route';
import { GET as cashStatus } from '../app/api/cashier-sessions/cash-status/route';
import { GET as getCashMovements, POST as postCashMovement } from '../app/api/cashier-sessions/cash-movements/route';
import { POST as postExpense } from '../app/api/expenses/route';
import { DELETE as deleteExpense } from '../app/api/expenses/[id]/route';
import { POST as checkout } from '../app/api/sales/route';
import { POST as voidSale } from '../app/api/sales/[id]/void/route';
import { GET as getProducts } from '../app/api/products/route';
import { PATCH as patchSettings } from '../app/api/store-settings/route';
import { POST as signup } from '../app/api/auth/signup/route';
import { POST as postStaff } from '../app/api/staff/route';
import { GET as dailySummary } from '../app/api/sales/daily-summary/route';
import { jakartaDate } from '../lib/date';

test('P0 remediation: shift cash, OPEX drawer linkage, transfer summary, void/retur, schema assertion, and >1000 SKU pagination', async (t) => {
  const nativeUrl = process.env.POS_TEST_DATABASE_URL;
  if (nativeUrl && !/^\/pos_test_[a-z0-9_]+$/.test(new URL(nativeUrl).pathname)) {
    throw new Error('Use an empty pos_test_* database only.');
  }
  const nativePool = nativeUrl ? new NativePg.Pool({ connectionString: nativeUrl, max: 12 }) : null;
  const nativeClient = nativePool ? await nativePool.connect() : null;
  const pg = nativeClient
    ? {
        async query(sql: string, params?: unknown[]) {
          const r = await nativeClient.query(sql, params);
          return { rows: r.rows, affectedRows: r.rowCount };
        },
        async exec(sql: string) {
          const r = await nativeClient.query(sql);
          return (Array.isArray(r) ? r : [r]).map(item => ({ rows: item.rows, affectedRows: item.rowCount }));
        },
        async close() {
          nativeClient.release();
          await nativePool!.end();
        },
      }
    : new PGlite({ extensions: { uuid_ossp, pgcrypto, pg_trgm } });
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
  db.query = nativePool ? nativePool.query.bind(nativePool) : (client.query as typeof db.query);
  db.connect = nativePool ? nativePool.connect.bind(nativePool) : ((async () => client) as unknown as typeof db.connect);

  const oldDir = await mkdtemp(path.join(tmpdir(), 'pos-p0-upgrade-'));
  try {
    assert.equal(
      (await client.query("SELECT to_regclass('warung.products') AS name")).rows[0].name,
      null,
      'Test database must be empty'
    );
    await pg.exec("DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='pos_admin') THEN CREATE ROLE pos_admin; END IF; END $$;");
    await pg.exec(await readFile('../db/init/001_schema.sql', 'utf8'));
    await pg.exec(await readFile('../db/init/002_local_master_products.sql', 'utf8'));

    for (const file of await readdir('migrations')) {
      if (file.endsWith('.sql') && file < '035') {
        await writeFile(path.join(oldDir, file), await readFile(path.join('migrations', file)));
      }
    }
    await migrate(client, oldDir);

    // Seed pre-035 row to prove zero-loss upgrade
    await client.query(
      `INSERT INTO warung.cashier_sessions (id, tenant_id, outlet_id, cashier_id, status, starting_cash)
       SELECT $1, $2, $3, id, 'closed', 50000 FROM core.users WHERE username='admin' LIMIT 1`,
      [randomUUID(), DEFAULT_TENANT_ID, DEFAULT_OUTLET_ID]
    );

    // assertSchemaReady MUST reject when migration 035 is missing
    await assert.rejects(
      () => assertSchemaReady(client, path.resolve('migrations')),
      /035_p0_shift_cash_void_and_summary\.sql/
    );

    // Verify upgrade preserves all existing rows & is idempotent
    await verifyUpgrade(client, path.resolve('migrations'));
    await assertSchemaReady(client, path.resolve('migrations'));

    // Signup Tenant A (owner + cashier) and Tenant B (cross-tenant owner check)
    const mkReq = (
      url: string,
      method: string,
      body?: unknown,
      auth?: { userId: string; role: string; tenantId: string; outletId: string }
    ) =>
      new NextRequest(url, {
        method,
        headers: {
          'content-type': 'application/json',
          ...(auth
            ? {
                'x-user-id': auth.userId,
                'x-user-role': auth.role,
                'x-tenant-id': auth.tenantId,
                'x-outlet-id': auth.outletId,
              }
            : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });

    const signupA = await signup(
      mkReq('http://localhost/api/auth/signup', 'POST', {
        fullName: 'Owner A',
        storeName: 'Toko P0 Satu',
        email: 'ownera@p0.test',
        password: 'Password123!',
        acceptedTerms: true,
      })
    );
    assert.equal(signupA.status, 201);
    const userA = (await signupA.json()).user;
    const ownerA = {
      userId: userA.id as string,
      role: 'owner',
      tenantId: userA.tenant_id as string,
      outletId: userA.outlet_id as string,
    };

    const signupB = await signup(
      mkReq('http://localhost/api/auth/signup', 'POST', {
        fullName: 'Owner B',
        storeName: 'Toko P0 Dua',
        email: 'ownerb@p0.test',
        password: 'Password456!',
        acceptedTerms: true,
      })
    );
    assert.equal(signupB.status, 201);
    const userB = (await signupB.json()).user;
    const ownerB = {
      userId: userB.id as string,
      role: 'owner',
      tenantId: userB.tenant_id as string,
      outletId: userB.outlet_id as string,
    };

    // Create cashier inside Tenant A
    const staffRes = await postStaff(
      mkReq(
        'http://localhost/api/staff',
        'POST',
        { username: 'kasir_p0', full_name: 'Kasir P0', role: 'cashier', pin: 'k4s1rP0', outlet_id: ownerA.outletId },
        ownerA
      )
    );
    assert.equal(staffRes.status, 201, await staffRes.clone().text());
    const cashierId = (await staffRes.json()).user?.id ?? (await client.query("SELECT id FROM core.users WHERE username='kasir_p0'")).rows[0].id as string;
    const cashierA = {
      userId: cashierId,
      role: 'cashier',
      tenantId: ownerA.tenantId,
      outletId: ownerA.outletId,
    };

    // Enable transfer payment on Tenant A
    assert.equal(
      (await patchSettings(mkReq('http://localhost/api/store-settings', 'PATCH', { transfer_payment_enabled: true }, ownerA))).status,
      200
    );

    // Create regular product + consignment product + loyalty customer in Tenant A
    const prodId = randomUUID();
    const consignProdId = randomUUID();
    const custId = randomUUID();
    await client.query(
      `INSERT INTO warung.products (id, tenant_id, outlet_id, barcode, name, cost_price, sell_price, stock_qty, is_active)
       VALUES ($1, $2, $3, 'P0-REG-1', 'Kopi Regular', 6000, 10000, 10, true)`,
      [prodId, ownerA.tenantId, ownerA.outletId]
    );
    await client.query(
      `INSERT INTO warung.products (id, tenant_id, outlet_id, barcode, name, cost_price, sell_price, stock_qty, is_consignment, consignment_supplier_name, consignment_cost_share, is_active)
       VALUES ($1, $2, $3, 'P0-CON-1', 'Kue Titipan', 7000, 10000, 5, true, 'Bu Ani', 7000, true)`,
      [consignProdId, ownerA.tenantId, ownerA.outletId]
    );
    await client.query(
      `INSERT INTO warung.customers (id, tenant_id, outlet_id, name, phone, phone_normalized, stamp_balance, lifetime_stamps, total_visits, is_active)
       VALUES ($1, $2, $3, 'Member P0', '081200000001', '6281200000001', 10, 10, 5, true)`,
      [custId, ownerA.tenantId, ownerA.outletId]
    );
    await client.query(
      `INSERT INTO warung.loyalty_programs (tenant_id, enabled, program_name, stamps_target, min_spend_per_stamp, reward_discount_amount, earn_on_redemption)
       VALUES ($1, true, 'Stempel P0', 10, 5000, 2000, false)
       ON CONFLICT (tenant_id) DO UPDATE SET enabled=true, stamps_target=10, min_spend_per_stamp=5000, reward_discount_amount=2000`,
      [ownerA.tenantId]
    );

    await t.test('P0-1: cash_in/cash_out, cash OPEX drawer linkage, transfer sales, and v_daily_summary loyalty fix', async () => {
      // Open shift for cashier A with 100,000 float
      const openRes = await openShift(mkReq('http://localhost/api/cashier-sessions/open', 'POST', { startingCash: 100000 }, cashierA));
      assert.equal(openRes.status, 201);
      const shiftId = (await openRes.json()).session.id as string;

      // cash_in +50,000
      const inRes = await postCashMovement(
        mkReq('http://localhost/api/cashier-sessions/cash-movements', 'POST', {
          movement_type: 'cash_in',
          amount: 50000,
          reason: 'Tambah uang kembalian pecahan kecil',
        }, cashierA)
      );
      assert.equal(inRes.status, 201, await inRes.clone().text());
      assert.equal((await inRes.json()).current_cash, 150000);

      // cash_out exceeding drawer cash rejected (150,000 available)
      const overOut = await postCashMovement(
        mkReq('http://localhost/api/cashier-sessions/cash-movements', 'POST', {
          movement_type: 'cash_out',
          amount: 200000,
          reason: 'Setor kas berlebihan',
        }, cashierA)
      );
      assert.equal(overOut.status, 400);

      // cash_out valid -30,000 -> 120,000
      const outRes = await postCashMovement(
        mkReq('http://localhost/api/cashier-sessions/cash-movements', 'POST', {
          movement_type: 'cash_out',
          amount: 30000,
          reason: 'Beli kantong plastik',
        }, cashierA)
      );
      assert.equal(outRes.status, 201);
      assert.equal((await outRes.json()).current_cash, 120000);

      // Tenant B cannot see Tenant A's cash movements (RLS)
      const crossMov = await getCashMovements(
        mkReq(`http://localhost/api/cashier-sessions/cash-movements?sessionId=${shiftId}`, 'GET', undefined, ownerB)
      );
      assert.equal(crossMov.status, 404);

      // Cash OPEX deducting from drawer (-20,000 -> 100,000)
      const opexDrawerRes = await postExpense(
        mkReq('http://localhost/api/expenses', 'POST', {
          expense_date: jakartaDate(),
          category: 'kemasan',
          description: 'Lakban paket',
          amount: 20000,
          payment_source: 'cash',
          deduct_from_drawer: true,
        }, ownerA)
      );
      assert.equal(opexDrawerRes.status, 201, await opexDrawerRes.clone().text());
      const opexDrawerId = (await opexDrawerRes.json()).expense.id as string;

      // Cash OPEX NOT deducting from drawer (personal wallet)
      const opexPersonalRes = await postExpense(
        mkReq('http://localhost/api/expenses', 'POST', {
          expense_date: jakartaDate(),
          category: 'lainnya',
          description: 'Parkir pribadi owner',
          amount: 15000,
          payment_source: 'cash',
          deduct_from_drawer: false,
        }, ownerA)
      );
      assert.equal(opexPersonalRes.status, 201);
      assert.equal((await opexPersonalRes.json()).expense.session_id, null);

      // Sale #1: Cash 10,000 with loyalty reward redemption (-2,000 -> payable 8,000)
      const saleCash = await checkout(
        mkReq('http://localhost/api/sales', 'POST', {
          checkout_key: randomUUID(),
          total_amount: 10000,
          discount: 0,
          payment_method: 'CASH',
          payment_received: 8000,
          change_given: 0,
          customer_id: custId,
          redeem_loyalty_reward: true,
          items: [{ product_id: prodId, quantity: 1, unit_price: 10000, subtotal: 10000 }],
        }, cashierA)
      );
      assert.equal(saleCash.status, 201, await saleCash.clone().text());
      const saleCashId = (await saleCash.json()).saleId as string;

      // Sale #2: Transfer 10,000 (should appear in total_transfer_sales, NOT expectedCash)
      const saleTransfer = await checkout(
        mkReq('http://localhost/api/sales', 'POST', {
          checkout_key: randomUUID(),
          total_amount: 10000,
          discount: 0,
          payment_method: 'TRANSFER',
          payment_received: 10000,
          change_given: 0,
          items: [{ product_id: prodId, quantity: 1, unit_price: 10000, subtotal: 10000 }],
        }, cashierA)
      );
      assert.equal(saleTransfer.status, 201, await saleTransfer.clone().text());

      // Check v_daily_summary gross_margin deducts loyalty_reward_discount:
      // Sale1 margin = (10000-6000) - 2000 = 2000; Sale2 margin = 4000; Total = 6000
      const dsRes = await dailySummary(
        mkReq(`http://localhost/api/sales/daily-summary?date=${jakartaDate()}`, 'GET', undefined, ownerA)
      );
      assert.equal(dsRes.status, 200);
      const ds = await dsRes.json();
      assert.equal(Number(ds.gross_margin), 6000);
      assert.equal(Number(ds.transfer_revenue), 10000);

      // Verify live cash status: 100k + 50k - 30k - 20k + 8k = 108,000
      const statusRes = await cashStatus(mkReq('http://localhost/api/cashier-sessions/cash-status', 'GET', undefined, cashierA));
      assert.equal(statusRes.status, 200);
      const st = await statusRes.json();
      assert.equal(st.current_cash, 108000);
      assert.equal(st.transfer_sales, 10000);
      assert.equal(st.total_cash_in, 50000);
      assert.equal(st.total_cash_out, 30000);
      assert.equal(st.total_cash_opex, 20000);

      // Test P0-2 void on open shift with cashier requiring owner override
      const noPinRes = await voidSale(
        mkReq(`http://localhost/api/sales/${saleCashId}/void`, 'POST', { reason: 'Salah input item' }, cashierA),
        { params: Promise.resolve({ id: saleCashId }) }
      );
      assert.equal(noPinRes.status, 403);

      // Cross-tenant owner PIN MUST fail (403)
      const crossPinRes = await voidSale(
        mkReq(`http://localhost/api/sales/${saleCashId}/void`, 'POST', {
          reason: 'Coba PIN toko lain',
          owner_username: 'ownerb@p0.test',
          owner_pin: 'Password456!',
        }, cashierA),
        { params: Promise.resolve({ id: saleCashId }) }
      );
      assert.equal(crossPinRes.status, 403);

      // Valid same-tenant owner PIN succeeds!
      const voidOk = await voidSale(
        mkReq(`http://localhost/api/sales/${saleCashId}/void`, 'POST', {
          reason: 'Pelanggan batal membeli',
          owner_username: 'ownera@p0.test',
          owner_pin: 'Password123!',
        }, cashierA),
        { params: Promise.resolve({ id: saleCashId }) }
      );
      assert.equal(voidOk.status, 200, await voidOk.clone().text());

      // Double void blocked (409)
      const doubleVoid = await voidSale(
        mkReq(`http://localhost/api/sales/${saleCashId}/void`, 'POST', { reason: 'Void kedua' }, ownerA),
        { params: Promise.resolve({ id: saleCashId }) }
      );
      assert.equal(doubleVoid.status, 409);

      // Verify stock restored (10 - 2 + 1 = 9) & loyalty stamps reversed (10 -> 0 -> 10)
      const prodRow = (await client.query('SELECT stock_qty FROM warung.products WHERE id=$1', [prodId])).rows[0];
      assert.equal(Number(prodRow.stock_qty), 9);
      const custRow = (await client.query('SELECT stamp_balance FROM warung.customers WHERE id=$1', [custId])).rows[0];
      assert.equal(Number(custRow.stamp_balance), 10);

      // Verify close shift computes 100,000 (cash sale was voided!) and records transfer_sales=10,000 & voided_sales=8,000
      const closeRes = await closeShift(
        mkReq('http://localhost/api/cashier-sessions/close', 'POST', { actualCash: 100000 }, cashierA)
      );
      assert.equal(closeRes.status, 200, await closeRes.clone().text());
      const closed = (await closeRes.json()).session;
      assert.equal(Number(closed.expected_cash), 100000);
      assert.equal(Number(closed.cash_difference), 0);
      assert.equal(Number(closed.total_transfer_sales), 10000);
      assert.equal(Number(closed.total_cash_in), 50000);
      assert.equal(Number(closed.total_cash_out), 30000);
      assert.equal(Number(closed.total_cash_opex), 20000);
      assert.equal(Number(closed.total_voided_sales), 8000);

      // Deleting OPEX linked to closed shift MUST fail (409)
      const delClosedOpex = await deleteExpense(
        mkReq(`http://localhost/api/expenses/${opexDrawerId}`, 'DELETE', undefined, ownerA),
        { params: Promise.resolve({ id: opexDrawerId }) }
      );
      assert.equal(delClosedOpex.status, 409);
    });

    await t.test('P0-2: void blocks paid consignment and records cash_out when refunding closed-shift cash sale', async () => {
      // Shift 1: sell consignment item & cash regular item
      const s1 = await openShift(mkReq('http://localhost/api/cashier-sessions/open', 'POST', { startingCash: 100000 }, cashierA));
      assert.equal(s1.status, 201);

      const conSale = await checkout(
        mkReq('http://localhost/api/sales', 'POST', {
          checkout_key: randomUUID(),
          total_amount: 10000,
          discount: 0,
          payment_method: 'CASH',
          payment_received: 10000,
          change_given: 0,
          items: [{ product_id: consignProdId, quantity: 1, unit_price: 10000, subtotal: 10000 }],
        }, cashierA)
      );
      assert.equal(conSale.status, 201);
      const conSaleId = (await conSale.json()).saleId as string;

      const regSale = await checkout(
        mkReq('http://localhost/api/sales', 'POST', {
          checkout_key: randomUUID(),
          total_amount: 10000,
          discount: 0,
          payment_method: 'CASH',
          payment_received: 10000,
          change_given: 0,
          items: [{ product_id: prodId, quantity: 1, unit_price: 10000, subtotal: 10000 }],
        }, cashierA)
      );
      assert.equal(regSale.status, 201);
      const regSaleId = (await regSale.json()).saleId as string;

      // Mark consignment paid -> void MUST fail (409)
      await client.query(
        `UPDATE warung.consignment_ledger SET status='paid', paid_at=now() WHERE product_id=$1`,
        [consignProdId]
      );
      const blockedConVoid = await voidSale(
        mkReq(`http://localhost/api/sales/${conSaleId}/void`, 'POST', { reason: 'Retur kue titipan' }, ownerA),
        { params: Promise.resolve({ id: conSaleId }) }
      );
      assert.equal(blockedConVoid.status, 409);

      // Close shift 1
      assert.equal(
        (await closeShift(mkReq('http://localhost/api/cashier-sessions/close', 'POST', { actualCash: 120000 }, cashierA))).status,
        200
      );

      // Open shift 2 with 50,000 float, void regSale from closed shift 1 with refund_from_active_shift=true
      assert.equal(
        (await openShift(mkReq('http://localhost/api/cashier-sessions/open', 'POST', { startingCash: 50000 }, cashierA))).status,
        201
      );
      const refundVoid = await voidSale(
        mkReq(`http://localhost/api/sales/${regSaleId}/void`, 'POST', {
          reason: 'Retur barang shift kemarin',
          refund_from_active_shift: true,
        }, ownerA),
        { params: Promise.resolve({ id: regSaleId }) }
      );
      assert.equal(refundVoid.status, 200, await refundVoid.clone().text());
      const refundBody = await refundVoid.json();
      assert.equal(refundBody.shift_was_closed, true);
      assert.equal(refundBody.cash_refund_recorded, 10000);

      // Active shift 2 cash balance should be 50,000 - 10,000 = 40,000
      const st2 = await (await cashStatus(mkReq('http://localhost/api/cashier-sessions/cash-status', 'GET', undefined, cashierA))).json();
      assert.equal(st2.current_cash, 40000);
      assert.equal(st2.total_cash_out, 10000);
    });

    await t.test('P0-4: GET /api/products keyset cursor paginates >1000 SKUs completely without duplicates', async () => {
      // Batch-insert 1,250 active products in Tenant B
      const count = 1250;
      const values: string[] = [];
      for (let i = 0; i < count; i++) {
        const id = `10000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
        values.push(
          `('${id}','${ownerB.tenantId}','${ownerB.outletId}','SKU-${i}','Produk ${i}','Umum','pcs',1000,2000,5,true)`
        );
      }
      await pg.exec(
        `INSERT INTO warung.products (id, tenant_id, outlet_id, barcode, name, category, unit, cost_price, sell_price, stock_qty, is_active) VALUES ${values.join(',')}`
      );

      const collectedIds = new Set<string>();
      let cursor: string | null = null;
      let pages = 0;
      while (pages < 10) {
        const qs = new URLSearchParams({ sort: 'id', limit: '500' });
        if (cursor) qs.set('after_id', cursor);
        const res = await getProducts(
          mkReq(`http://localhost/api/products?${qs.toString()}`, 'GET', undefined, ownerB)
        );
        assert.equal(res.status, 200);
        const body = await res.json();
        assert.equal(body.total, count);
        for (const item of body.items as Array<{ id: string }>) {
          assert.ok(!collectedIds.has(item.id), `duplicate product id ${item.id}`);
          collectedIds.add(item.id);
        }
        pages += 1;
        if (!body.has_more) break;
        cursor = body.next_cursor;
        assert.ok(cursor, 'next_cursor must be present when has_more=true');
      }

      assert.equal(pages, 3);
      assert.equal(collectedIds.size, count);
    });

    await t.test(
      'P0 concurrency: simultaneous void and cash_out serialize cleanly on PostgreSQL',
      { skip: !nativePool },
      async () => {
        const stockBeforeRes = await client.query('SELECT stock_qty FROM warung.products WHERE id=$1', [prodId]);
        const stockBefore = Number(stockBeforeRes.rows[0].stock_qty);

        // Create one completed cash sale on cashierA's open shift
        const saleRes = await checkout(
          mkReq(
            'http://localhost/api/sales',
            'POST',
            {
              checkout_key: randomUUID(),
              total_amount: 20000,
              discount: 0,
              payment_method: 'CASH',
              payment_received: 20000,
              change_given: 0,
              items: [{ product_id: prodId, quantity: 2, unit_price: 10000, subtotal: 20000 }],
            },
            cashierA
          )
        );
        assert.equal(saleRes.status, 201, await saleRes.clone().text());
        const raceSaleId = (await saleRes.json()).saleId as string;

        // 5 simultaneous void requests -> exactly 1 succeeds (200), 4 return 409, stock restores exactly +2
        const voidResults = await Promise.all(
          Array.from({ length: 5 }, (_, idx) =>
            voidSale(
              mkReq(
                `http://localhost/api/sales/${raceSaleId}/void`,
                'POST',
                { reason: `Tes void paralel #${idx + 1}` },
                ownerA
              ),
              { params: Promise.resolve({ id: raceSaleId }) }
            )
          )
        );
        const voidStatuses = voidResults.map(r => r.status);
        assert.equal(voidStatuses.filter(s => s === 200).length, 1, `Expected 1x200, got ${voidStatuses}`);
        assert.equal(voidStatuses.filter(s => s === 409).length, 4, `Expected 4x409, got ${voidStatuses}`);

        const stockAfterRes = await client.query('SELECT stock_qty FROM warung.products WHERE id=$1', [prodId]);
        assert.equal(Number(stockAfterRes.rows[0].stock_qty), stockBefore);

        // Fresh cashier with dedicated open shift (startingCash = 50,000)
        const raceStaffRes = await postStaff(
          mkReq(
            'http://localhost/api/staff',
            'POST',
            {
              username: 'kasir_race1',
              full_name: 'Kasir Race',
              role: 'cashier',
              pin: 'r4ceP1n',
              outlet_id: ownerA.outletId,
            },
            ownerA
          )
        );
        assert.equal(raceStaffRes.status, 201, await raceStaffRes.clone().text());
        const raceCashierId =
          (await raceStaffRes.json()).user?.id ??
          ((await client.query("SELECT id FROM core.users WHERE username='kasir_race1'")).rows[0].id as string);
        const raceCashier = {
          userId: raceCashierId,
          role: 'cashier',
          tenantId: ownerA.tenantId,
          outletId: ownerA.outletId,
        };

        const openRaceRes = await openShift(
          mkReq('http://localhost/api/cashier-sessions/open', 'POST', { startingCash: 50000 }, raceCashier)
        );
        assert.equal(openRaceRes.status, 201, await openRaceRes.clone().text());

        // 4 simultaneous cash_out requests of 30,000 against 50,000 drawer -> 1x201, 3x400, balance=20,000
        const outResults = await Promise.all(
          Array.from({ length: 4 }, () =>
            postCashMovement(
              mkReq(
                'http://localhost/api/cashier-sessions/cash-movements',
                'POST',
                { movement_type: 'cash_out', amount: 30000, reason: 'Tes race cash out' },
                raceCashier
              )
            )
          )
        );
        const outStatuses = outResults.map(r => r.status);
        assert.equal(outStatuses.filter(s => s === 201).length, 1, `Expected 1x201, got ${outStatuses}`);
        assert.equal(outStatuses.filter(s => s === 400).length, 3, `Expected 3x400, got ${outStatuses}`);

        const raceStatus = await (
          await cashStatus(mkReq('http://localhost/api/cashier-sessions/cash-status', 'GET', undefined, raceCashier))
        ).json();
        assert.equal(raceStatus.current_cash, 20000);
        assert.equal(raceStatus.total_cash_out, 30000);
      }
    );
  } finally {
    db.query = originalQuery;
    db.connect = originalConnect;
    await pg.close();
    await rm(oldDir, { recursive: true, force: true });
    await db.end();
  }
});
