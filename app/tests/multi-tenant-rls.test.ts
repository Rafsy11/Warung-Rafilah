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
import { NextRequest } from 'next/server';
import { migrate } from '../scripts/migrate.mjs';
import { verifyUpgrade } from '../scripts/verify-upgrade.mjs';
import { db } from '../lib/db';
import {
  DEFAULT_OUTLET_ID,
  DEFAULT_TENANT_ID,
  resolveTenantContext,
} from '../lib/tenant';
import { buildPosStorageKey } from '../lib/pos/storage-keys';
import {
  clearProductCache,
  getActiveProductCacheScope,
  getProductByBarcodeLocal,
  refreshProductCache,
  searchProductsLocal,
  setProductCacheScope,
} from '../lib/cache/product-cache';
import { proxy } from '../proxy';
import { POST as loginRoute } from '../app/api/auth/login/route';
import { GET as meRoute } from '../app/api/auth/me/route';
import { GET as productsGet, POST as productsPost } from '../app/api/products/route';
import { PATCH as productPatch, DELETE as productDelete } from '../app/api/products/[id]/route';
import { GET as lookupGet } from '../app/api/products/lookup/route';
import { GET as priceHistoryGet } from '../app/api/products/[id]/price-history/route';
import { POST as openShiftRoute } from '../app/api/cashier-sessions/open/route';
import { GET as salesGet, POST as salesPost } from '../app/api/sales/route';
import { GET as dailySummaryGet } from '../app/api/sales/daily-summary/route';
import { GET as netProfitGet } from '../app/api/reports/net-profit/route';
import { GET as storeSettingsGet, PATCH as storeSettingsPatch } from '../app/api/store-settings/route';
import { GET as staffGet, POST as staffPost } from '../app/api/staff/route';
import { PATCH as staffPatch } from '../app/api/staff/[id]/route';

test('tenant context resolver, storage keys, and partitioned product cache enforce isolation', async () => {
  // 1. resolveTenantContext validates UUIDs & strict mode
  const defaultRes = resolveTenantContext(new Request('http://localhost/api/products'));
  assert.equal(defaultRes.ok, true);
  if (defaultRes.ok) {
    assert.equal(defaultRes.context.tenantId, DEFAULT_TENANT_ID);
    assert.equal(defaultRes.context.outletId, DEFAULT_OUTLET_ID);
  }

  const badUuidRes = resolveTenantContext(
    new Request('http://localhost/api/products', {
      headers: { 'x-tenant-id': 'not-a-uuid' },
    })
  );
  assert.equal(badUuidRes.ok, false);

  const nonDefaultNoOutlet = resolveTenantContext(
    new Request('http://localhost/api/products', {
      headers: { 'x-tenant-id': randomUUID() },
    })
  );
  assert.equal(nonDefaultNoOutlet.ok, false);

  const prevStrict = process.env.REQUIRE_EXPLICIT_TENANT_HEADER;
  process.env.REQUIRE_EXPLICIT_TENANT_HEADER = 'true';
  try {
    const missingStrict = resolveTenantContext(new Request('http://localhost/api/products'));
    assert.equal(missingStrict.ok, false);
  } finally {
    if (prevStrict === undefined) delete process.env.REQUIRE_EXPLICIT_TENANT_HEADER;
    else process.env.REQUIRE_EXPLICIT_TENANT_HEADER = prevStrict;
  }

  // 2. Storage keys are partitioned by tenant + outlet + user
  const keyA = buildPosStorageKey('pos-draft', { tenantId: 't-a', outletId: 'o-a', userId: 'u-1' });
  const keyB = buildPosStorageKey('pos-draft', { tenantId: 't-b', outletId: 'o-b', userId: 'u-1' });
  assert.equal(keyA, 'pos-draft:t-a:o-a:u-1');
  assert.notEqual(keyA, keyB);

  // 3. In-memory product cache partitions cleanly by tenant:outlet and clears on logout
  const originalFetch = globalThis.fetch;
  let fetchCount = 0;
  globalThis.fetch = (async () => {
    fetchCount += 1;
    const scope = getActiveProductCacheScope();
    const items =
      scope === 'tenant-a:outlet-a'
        ? [{ id: 'p-a', barcode: '8990001', name: 'Kopi Tenant A', sell_price: '5000', stock_qty: '10' }]
        : [{ id: 'p-b', barcode: '8990001', name: 'Teh Tenant B', sell_price: '7000', stock_qty: '20' }];
    return new Response(JSON.stringify({ items }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    clearProductCache();
    setProductCacheScope('tenant-a', 'outlet-a');
    await refreshProductCache(true);
    assert.equal(getProductByBarcodeLocal('8990001')?.name, 'Kopi Tenant A');
    assert.equal(searchProductsLocal('Kopi').length, 1);

    setProductCacheScope('tenant-b', 'outlet-b');
    // Before refresh, Tenant A data must NEVER leak into Tenant B scope
    assert.equal(getProductByBarcodeLocal('8990001'), undefined);
    assert.equal(searchProductsLocal('Kopi').length, 0);

    await refreshProductCache(true);
    assert.equal(getProductByBarcodeLocal('8990001')?.name, 'Teh Tenant B');
    assert.equal(fetchCount, 2);

    clearProductCache();
    assert.equal(getProductByBarcodeLocal('8990001'), undefined);
    assert.equal(getActiveProductCacheScope(), 'default');
  } finally {
    globalThis.fetch = originalFetch;
    clearProductCache();
  }
});

test('Multi-tenant migrations 026-028 preserve existing data and enforce PostgreSQL RLS across all operational routes', async t => {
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

  const preDir = await mkdtemp(path.join(tmpdir(), 'pos-mt-upgrade-'));
  try {
    await pg.exec("DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='pos_admin') THEN CREATE ROLE pos_admin; END IF; END $$;");
    await pg.exec(await readFile('../db/init/001_schema.sql', 'utf8'));
    await pg.exec(await readFile('../db/init/002_local_master_products.sql', 'utf8'));
    for (const file of await readdir('migrations')) {
      if (file.endsWith('.sql') && file < '026') {
        await writeFile(path.join(preDir, file), await readFile(path.join('migrations', file)));
      }
    }
    await migrate(client, preDir);

    // Seed pre-026 single-store data to verify zero-loss upgrade preservation
    const ownerA = (await client.query("SELECT id FROM core.users WHERE username='admin'")).rows[0].id as string;
    await client.query("UPDATE core.users SET pin_hash = crypt('owner-a-pin', gen_salt('bf', 4)) WHERE id = $1", [ownerA]);
    const legacyProdId = randomUUID();
    await client.query(
      `INSERT INTO warung.products (id, barcode, name, cost_price, sell_price, stock_qty)
       VALUES ($1, 'LEGACY-001', 'Beras Legacy', 12000, 15000, 50)`,
      [legacyProdId]
    );

    // Upgrade 025 -> 028 + idempotent re-run must preserve every pre-existing row & column
    await verifyUpgrade(client, path.resolve('migrations'));
    await migrate(client, path.resolve('migrations'));

    // Provision Tenant B (second UMKM store) with its own outlet & owner
    const tenantB = randomUUID();
    const outletB = randomUUID();
    const ownerB = randomUUID();
    await client.query(
      `INSERT INTO core.tenants (id, slug, name, plan_tier, status)
       VALUES ($1, 'toko-b', 'Toko Maju B', 'pro', 'active')`,
      [tenantB]
    );
    await client.query(
      `INSERT INTO core.outlets (id, tenant_id, name, subtitle, is_default, is_active)
       VALUES ($1, $2, 'Toko Maju B', 'Cabang Utama B', true, true)`,
      [outletB, tenantB]
    );
    await client.query(
      `INSERT INTO core.users (id, username, pin_hash, full_name, role, is_active)
       VALUES ($1, 'owner_b', crypt('owner-b-pin', gen_salt('bf', 4)), 'Pemilik B', 'owner', true)`,
      [ownerB]
    );
    await client.query(
      `INSERT INTO core.tenant_memberships (tenant_id, user_id, outlet_id, role, is_active)
       VALUES ($1, $2, $3, 'owner', true)`,
      [tenantB, ownerB, outletB]
    );

    const headersA = {
      'content-type': 'application/json',
      'x-user-id': ownerA,
      'x-user-role': 'owner',
      'x-tenant-id': DEFAULT_TENANT_ID,
      'x-outlet-id': DEFAULT_OUTLET_ID,
    };
    const headersB = {
      'content-type': 'application/json',
      'x-user-id': ownerB,
      'x-user-role': 'owner',
      'x-tenant-id': tenantB,
      'x-outlet-id': outletB,
    };

    await t.test('PostgreSQL RLS blocks reads without tenant GUC and rejects cross-tenant inserts under pos_app', async () => {
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE pos_app');
      try {
        assert.equal((await client.query('SELECT id FROM warung.products')).rows.length, 0);
        assert.equal((await client.query('SELECT id FROM core.outlets')).rows.length, 0);
        assert.equal((await client.query('SELECT id FROM core.tenant_memberships')).rows.length, 0);
        assert.equal((await client.query('SELECT sale_date FROM warung.v_daily_summary')).rows.length, 0);

        await client.query(
          `SELECT set_config('app.current_tenant_id', $1, true), set_config('app.current_outlet_id', $2, true)`,
          [DEFAULT_TENANT_ID, DEFAULT_OUTLET_ID]
        );
        assert.equal((await client.query('SELECT id FROM warung.products')).rows.length, 1);

        // Attempting to write a Tenant B row while GUC is Tenant A must be rejected by RLS WITH CHECK
        await assert.rejects(
          client.query(
            `INSERT INTO warung.products (tenant_id, outlet_id, barcode, name, cost_price, sell_price, stock_qty)
             VALUES ($1, $2, 'HACK-1', 'Cross Tenant', 1000, 2000, 1)`,
            [tenantB, outletB]
          ),
          /row-level security/i
        );
      } finally {
        await client.query('ROLLBACK');
      }
    });

    await t.test('identical barcode succeeds in both tenants and catalog/mutations/price-history remain strictly isolated', async () => {
      const createA = await productsPost(
        new Request('http://localhost/api/products', {
          method: 'POST',
          headers: headersA,
          body: JSON.stringify({
            barcode: '899123456',
            name: 'Gula Pasir Toko A',
            category: 'Sembako',
            unit: 'kg',
            cost_price: 13000,
            sell_price: 16000,
            stock_qty: 20,
            reorder_threshold: 5,
          }),
        })
      );
      assert.equal(createA.status, 201, await createA.clone().text());
      const prodA = await createA.json();

      const createB = await productsPost(
        new Request('http://localhost/api/products', {
          method: 'POST',
          headers: headersB,
          body: JSON.stringify({
            barcode: '899123456',
            name: 'Gula Pasir Toko B',
            category: 'Sembako',
            unit: 'kg',
            cost_price: 14000,
            sell_price: 18500,
            stock_qty: 35,
            reorder_threshold: 5,
          }),
        })
      );
      assert.equal(createB.status, 201, await createB.clone().text());
      const prodB = await createB.json();
      assert.notEqual(prodA.id, prodB.id);

      // Lookup returns only each tenant's product
      const lookupA = await (await lookupGet(new NextRequest('http://localhost/api/products/lookup?barcode=899123456', { headers: headersA }))).json();
      const lookupB = await (await lookupGet(new NextRequest('http://localhost/api/products/lookup?barcode=899123456', { headers: headersB }))).json();
      assert.equal(lookupA.data.name, 'Gula Pasir Toko A');
      assert.equal(lookupB.data.name, 'Gula Pasir Toko B');

      // List returns only each tenant's items
      const listA = await (await productsGet(new Request('http://localhost/api/products', { headers: headersA }))).json();
      const listB = await (await productsGet(new Request('http://localhost/api/products', { headers: headersB }))).json();
      assert.equal(listA.total, 2); // LEGACY-001 + 899123456
      assert.equal(listB.total, 1); // only 899123456

      // Tenant A cannot PATCH or DELETE Tenant B's product even with exact UUID
      const crossPatch = await productPatch(
        new Request(`http://localhost/api/products/${prodB.id}`, {
          method: 'PATCH',
          headers: headersA,
          body: JSON.stringify({ sell_price: 1 }),
        }),
        { params: Promise.resolve({ id: prodB.id }) }
      );
      assert.equal(crossPatch.status, 404);

      const crossDelete = await productDelete(
        new Request(`http://localhost/api/products/${prodB.id}`, {
          method: 'DELETE',
          headers: headersA,
        }),
        { params: Promise.resolve({ id: prodB.id }) }
      );
      assert.equal(crossDelete.status, 404);

      // Tenant B price update logs price history under Tenant B, invisible to Tenant A
      const patchB = await productPatch(
        new Request(`http://localhost/api/products/${prodB.id}`, {
          method: 'PATCH',
          headers: headersB,
          body: JSON.stringify({ sell_price: 19000 }),
        }),
        { params: Promise.resolve({ id: prodB.id }) }
      );
      assert.equal(patchB.status, 200);

      const histB = await (await priceHistoryGet(new Request(`http://localhost/api/products/${prodB.id}/price-history`, { headers: headersB }), { params: Promise.resolve({ id: prodB.id }) })).json();
      const histA = await (await priceHistoryGet(new Request(`http://localhost/api/products/${prodB.id}/price-history`, { headers: headersA }), { params: Promise.resolve({ id: prodB.id }) })).json();
      assert.equal(histB.history.length, 1);
      assert.equal(histA.history.length, 0);
    });

    await t.test('sales, v_daily_summary (security_invoker), net-profit, payment feature flags, store-settings, and staff are isolated', async () => {
      // Open shifts for both owners
      assert.equal((await openShiftRoute(new NextRequest('http://localhost/api/cashier-sessions/open', { method: 'POST', headers: headersA, body: JSON.stringify({ startingCash: 100000 }) }))).status, 201);
      assert.equal((await openShiftRoute(new NextRequest('http://localhost/api/cashier-sessions/open', { method: 'POST', headers: headersB, body: JSON.stringify({ startingCash: 250000 }) }))).status, 201);

      const lookupB = await (await lookupGet(new NextRequest('http://localhost/api/products/lookup?barcode=899123456', { headers: headersB }))).json();
      const saleB = await salesPost(
        new NextRequest('http://localhost/api/sales', {
          method: 'POST',
          headers: headersB,
          body: JSON.stringify({
            checkout_key: randomUUID(),
            total_amount: 38000,
            payment_method: 'CASH',
            payment_received: 50000,
            change_given: 12000,
            items: [{ product_id: lookupB.data.id, quantity: 2, unit_price: 19000, subtotal: 38000 }],
          }),
        })
      );
      assert.equal(saleB.status, 201, await saleB.clone().text());

      // Tenant A sees 0 sales & 0 revenue; Tenant B sees 1 sale & Rp 38.000
      const salesListA = await (await salesGet(new NextRequest('http://localhost/api/sales', { headers: headersA }))).json();
      const salesListB = await (await salesGet(new NextRequest('http://localhost/api/sales', { headers: headersB }))).json();
      assert.equal(salesListA.total, 0);
      assert.equal(salesListB.total, 1);

      const summaryA = await (await dailySummaryGet(new Request('http://localhost/api/sales/daily-summary', { headers: headersA }))).json();
      const summaryB = await (await dailySummaryGet(new Request('http://localhost/api/sales/daily-summary', { headers: headersB }))).json();
      assert.equal(Number(summaryA.gross_revenue), 0);
      assert.equal(Number(summaryB.gross_revenue), 38000);

      const profitA = await (await netProfitGet(new NextRequest('http://localhost/api/reports/net-profit', { headers: headersA }))).json();
      const profitB = await (await netProfitGet(new NextRequest('http://localhost/api/reports/net-profit', { headers: headersB }))).json();
      assert.equal(profitA.gross_revenue, 0);
      assert.equal(profitB.gross_revenue, 38000);
      assert.equal(profitB.gross_margin, 10000); // 2 * (19000 - 14000)
      assert.equal('total_receivable' in profitB.balance_sheet, false);
      assert.equal(profitB.balance_sheet.total_store_wealth, profitB.balance_sheet.total_inventory_valuation);

      // Store settings & payment feature flags isolated per outlet
      // QA2-05: split_payment_enabled defaults to true; toggle Tenant B off to prove isolation
      assert.equal(
        (
          await storeSettingsPatch(
            new NextRequest('http://localhost/api/store-settings', {
              method: 'PATCH',
              headers: headersB,
              body: JSON.stringify({
                store_name: 'Toko B Baru',
                receipt_footer: 'Footer Khusus B',
                split_payment_enabled: false,
                transfer_payment_enabled: true,
                receipt_paper_width: 80,
              }),
            })
          )
        ).status,
        200
      );
      const setA = await (await storeSettingsGet(new NextRequest('http://localhost/api/store-settings', { headers: headersA }))).json();
      const setB = await (await storeSettingsGet(new NextRequest('http://localhost/api/store-settings', { headers: headersB }))).json();
      assert.notEqual(setA.store_name, 'Toko B Baru');
      assert.equal(setA.split_payment_enabled, true);
      assert.equal(setA.transfer_payment_enabled, false);
      assert.equal(setA.receipt_paper_width, 58);
      assert.equal(setB.store_name, 'Toko B Baru');
      assert.equal(setB.receipt_footer, 'Footer Khusus B');
      assert.equal(setB.split_payment_enabled, false);
      assert.equal(setB.transfer_payment_enabled, true);
      assert.equal(setB.receipt_paper_width, 80);

      // Tenant B TRANSFER sale succeeds while Tenant A TRANSFER sale remains blocked (403)
      const transferB = await salesPost(
        new NextRequest('http://localhost/api/sales', {
          method: 'POST',
          headers: headersB,
          body: JSON.stringify({
            checkout_key: randomUUID(),
            total_amount: 15000,
            payment_method: 'TRANSFER',
            payment_received: 15000,
            change_given: 0,
            items: [{ is_manual: true, custom_name: 'Paket B', quantity: 1, unit_price: 15000, subtotal: 15000 }],
          }),
        })
      );
      assert.equal(transferB.status, 201, await transferB.clone().text());

      const transferA = await salesPost(
        new NextRequest('http://localhost/api/sales', {
          method: 'POST',
          headers: headersA,
          body: JSON.stringify({
            checkout_key: randomUUID(),
            total_amount: 15000,
            payment_method: 'TRANSFER',
            payment_received: 15000,
            change_given: 0,
            items: [{ is_manual: true, custom_name: 'Paket A', quantity: 1, unit_price: 15000, subtotal: 15000 }],
          }),
        })
      );
      assert.equal(transferA.status, 403);

      // Staff isolated: Tenant B creates staff, invisible to Tenant A, and Tenant A cannot modify Tenant B's staff
      const newStaffBRes = await staffPost(
        new NextRequest('http://localhost/api/staff', {
          method: 'POST',
          headers: headersB,
          body: JSON.stringify({ username: 'kasir_b1', full_name: 'Kasir B Satu', role: 'cashier', pin: 'k4s1rB1' }),
        })
      );
      assert.equal(newStaffBRes.status, 201);
      const staffBId = (await newStaffBRes.json()).staff.id as string;

      const listStaffA = await (await staffGet(new NextRequest('http://localhost/api/staff', { headers: headersA }))).json();
      const listStaffB = await (await staffGet(new NextRequest('http://localhost/api/staff', { headers: headersB }))).json();
      assert.equal(listStaffA.items.some((u: { id: string }) => u.id === staffBId), false);
      assert.equal(listStaffB.items.some((u: { id: string }) => u.id === staffBId), true);

      const crossStaffPatch = await staffPatch(
        new NextRequest(`http://localhost/api/staff/${staffBId}`, {
          method: 'PATCH',
          headers: headersA,
          body: JSON.stringify({ is_active: false }),
        }),
        { params: Promise.resolve({ id: staffBId }) }
      );
      assert.equal(crossStaffPatch.status, 404);
    });

    await t.test('login embeds tenant/outlet in JWT & proxy strips spoofed x-tenant-id headers and enforces tenant status', async () => {
      const loginB = await loginRoute(
        new Request('http://localhost/api/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ username: 'owner_b', pin: 'owner-b-pin' }),
        })
      );
      assert.equal(loginB.status, 200, await loginB.clone().text());
      const loginJson = await loginB.json();
      assert.equal(loginJson.user.tenant_id, tenantB);
      assert.equal(loginJson.user.outlet_id, outletB);

      const cookieB = loginB.headers.get('set-cookie')!.split(';')[0];

      // Proxy must ignore spoofed x-tenant-id=DEFAULT_TENANT_ID and inject Tenant B's real tenant_id
      const proxyRes = await proxy(
        new NextRequest('http://localhost/api/products', {
          headers: {
            cookie: cookieB,
            'x-tenant-id': DEFAULT_TENANT_ID,
            'x-outlet-id': DEFAULT_OUTLET_ID,
          },
        })
      );
      assert.equal(proxyRes.status, 200);
      assert.equal(proxyRes.headers.get('x-middleware-request-x-tenant-id'), tenantB);
      assert.equal(proxyRes.headers.get('x-middleware-request-x-outlet-id'), outletB);

      // /api/auth/me reflects Tenant B profile
      const meRes = await meRoute(new Request('http://localhost/api/auth/me', { headers: headersB }));
      assert.equal(meRes.status, 200);
      const meJson = await meRes.json();
      assert.equal(meJson.tenant_id, tenantB);
      assert.equal(meJson.outlet_id, outletB);
      assert.equal(meJson.tenant_name, 'Toko Maju B');

      // Suspending Tenant B restricts owner_b to me/logout/export (403 tenant_suspended on operational routes);
      // archiving Tenant B blocks access with 403 tenant_archived when session row still exists.
      await client.query("UPDATE core.tenants SET status = 'suspended' WHERE id = $1", [tenantB]);
      const suspendedRes = await proxy(new NextRequest('http://localhost/api/products', { headers: { cookie: cookieB } }));
      assert.equal(suspendedRes.status, 403);
      assert.equal((await suspendedRes.json()).error.code, 'tenant_suspended');

      await client.query("UPDATE core.tenants SET status = 'archived' WHERE id = $1", [tenantB]);
      const archivedRes = await proxy(new NextRequest('http://localhost/api/products', { headers: { cookie: cookieB } }));
      assert.equal(archivedRes.status, 403);
      assert.equal((await archivedRes.json()).error.code, 'tenant_archived');
    });
  } finally {
    db.query = originalQuery;
    db.connect = originalConnect;
    await pg.close();
    await rm(preDir, { recursive: true, force: true });
  }
});
