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
import { proxy } from '../proxy';
import {
  closeAccountSchema,
  createOutletSchema,
  loginSchema,
  signupSchema,
  validateRequest,
} from '../lib/validation';
import {
  deriveUsernameFromEmail,
  scrubIdentifierForLog,
  slugifyTenantName,
} from '../lib/auth/session-token';
import { POST as signupRoute } from '../app/api/auth/signup/route';
import { POST as loginRoute } from '../app/api/auth/login/route';
import { GET as meRoute } from '../app/api/auth/me/route';
import { POST as switchOutletRoute } from '../app/api/auth/switch-outlet/route';
import { GET as outletsGet, POST as outletsPost } from '../app/api/outlets/route';
import { PATCH as outletPatch } from '../app/api/outlets/[id]/route';
import { GET as productsGet, POST as productsPost } from '../app/api/products/route';
import { POST as staffPost } from '../app/api/staff/route';
import { GET as tenantExportGet } from '../app/api/tenant/export/route';
import { POST as closeAccountPost } from '../app/api/tenant/close-account/route';
import { DEFAULT_OUTLET_ID, DEFAULT_TENANT_ID } from '../lib/tenant';

test('Chunk 4 pure auth, validation, slug, and PII scrubbing helpers enforce SaaS invariants', () => {
  // Email login & legacy username login both accepted
  assert.equal(validateRequest(loginSchema, { username: 'admin', pin: '123456' }).success, true);
  assert.equal(
    validateRequest(loginSchema, { username: 'owner@kopisenja.id', pin: 'Rahasia2026' }).success,
    true
  );

  // Unicode-safe owner name & strong password checks
  assert.equal(
    validateRequest(signupSchema, {
      fullName: 'Siti Aisyah (Śrī)',
      storeName: 'Kopi Senja Nusantara',
      email: 'OWNER@KopiSenja.id',
      password: 'Password123',
    }).success,
    true
  );
  assert.equal(
    validateRequest(signupSchema, {
      fullName: 'Budi',
      storeName: 'Toko',
      email: 'budi@example.com',
      password: 'onlyletters',
    }).success,
    false
  );

  assert.equal(validateRequest(createOutletSchema, { name: 'Cabang Kemang', receipt_paper_width: 80 }).success, true);
  assert.equal(validateRequest(closeAccountSchema, { password: 'Password123', confirmText: 'tutup' }).success, true);
  assert.equal(validateRequest(closeAccountSchema, { password: 'Password123', confirmText: 'batal' }).success, false);

  assert.equal(slugifyTenantName('Kopi Senja Nusantara!'), 'kopi-senja-nusantara');
  assert.equal(deriveUsernameFromEmail('Owner.Test@Example.com'), 'owner.test');
  assert.equal(scrubIdentifierForLog('owner@kopisenja.id'), 'o***@kopisenja.id');
  assert.equal(scrubIdentifierForLog('kasir01'), 'k***1');
});

test('Chunk 4 SaaS self-service signup, email login, multi-outlet isolation, export, and account closure work end-to-end', async t => {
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

  const preDir = await mkdtemp(path.join(tmpdir(), 'pos-chunk4-upgrade-'));
  try {
    await pg.exec("DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='pos_admin') THEN CREATE ROLE pos_admin; END IF; END $$;");
    await pg.exec(await readFile('../db/init/001_schema.sql', 'utf8'));
    await pg.exec(await readFile('../db/init/002_local_master_products.sql', 'utf8'));
    for (const file of await readdir('migrations')) {
      if (file.endsWith('.sql') && file < '030') {
        await writeFile(path.join(preDir, file), await readFile(path.join('migrations', file)));
      }
    }
    await migrate(client, preDir);

    // Seed an existing default-tenant product to prove new SaaS tenant never sees it
    await client.query(
      `INSERT INTO warung.products (id, tenant_id, outlet_id, barcode, name, cost_price, sell_price, stock_qty)
       VALUES ($1, $2, $3, 'DEFAULT-ONLY', 'Produk Tenant Default', 1000, 2000, 10)`,
      [randomUUID(), DEFAULT_TENANT_ID, DEFAULT_OUTLET_ID]
    );

    // Upgrade 029 -> 030 & idempotent re-run must preserve all rows
    await verifyUpgrade(client, path.resolve('migrations'));
    await migrate(client, path.resolve('migrations'));

    let tenantId = '';
    let outlet1Id = '';
    let outlet2Id = '';
    let ownerId = '';
    let ownerCookie = '';

    await t.test('POST /api/auth/signup atomically provisions tenant/outlet/owner, blocks duplicates, and honors Fetch Metadata', async () => {
      // Cross-site POST to public /api/auth/signup is still blocked by Fetch Metadata
      const csrfRes = await proxy(
        new NextRequest('http://localhost:3000/api/auth/signup', {
          method: 'POST',
          headers: { 'sec-fetch-site': 'cross-site', host: 'localhost:3000' },
        })
      );
      assert.equal(csrfRes.status, 403);

      const res = await signupRoute(
        new Request('http://localhost:3000/api/auth/signup', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.10' },
          body: JSON.stringify({
            fullName: 'Budi Santoso',
            storeName: 'Kopi Senja Nusantara',
            email: 'owner@kopisenja.id',
            password: 'Password2026',
          }),
        })
      );
      assert.equal(res.status, 201, await res.clone().text());
      const setCookie = res.headers.get('set-cookie');
      assert.ok(setCookie && setCookie.includes('pos_session='));
      ownerCookie = setCookie.split(';')[0];

      const body = await res.json();
      assert.equal(body.user.role, 'owner');
      assert.equal(body.user.email, 'owner@kopisenja.id');
      assert.equal(body.user.tenant_name, 'Kopi Senja Nusantara');
      assert.ok(body.user.trial_ends_at);
      tenantId = body.user.tenant_id;
      outlet1Id = body.user.outlet_id;
      ownerId = body.user.id;
      assert.notEqual(tenantId, DEFAULT_TENANT_ID);

      // Duplicate email (case-insensitive) is rejected with 409
      const dupRes = await signupRoute(
        new Request('http://localhost:3000/api/auth/signup', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.11' },
          body: JSON.stringify({
            fullName: 'Duplikat',
            storeName: 'Kopi Lain',
            email: 'OWNER@kopisenja.id',
            password: 'Password2026',
          }),
        })
      );
      assert.equal(dupRes.status, 409);

      // Owner can also sign in using email via POST /api/auth/login
      const emailLogin = await loginRoute(
        new Request('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.12' },
          body: JSON.stringify({ username: 'owner@kopisenja.id', pin: 'Password2026', rememberMe: true }),
        })
      );
      assert.equal(emailLogin.status, 200, await emailLogin.clone().text());
      const loginJson = await emailLogin.json();
      assert.equal(loginJson.user.tenant_id, tenantId);
      assert.equal(loginJson.user.email, 'owner@kopisenja.id');
      ownerCookie = emailLogin.headers.get('set-cookie')!.split(';')[0];
    });

    await t.test('Multi-outlet creation, switching with cookie rotation, and branch RLS isolation work seamlessly', async () => {
      const headersOutlet1 = {
        'content-type': 'application/json',
        cookie: ownerCookie,
        'x-user-id': ownerId,
        'x-user-role': 'owner',
        'x-tenant-id': tenantId,
        'x-outlet-id': outlet1Id,
      };

      // Upgrade tenant fixture to 'pro' so multi-outlet assertions reflect Pro plan capacity (max 3 outlets)
      await client.query(`UPDATE core.tenants SET plan_tier = 'pro' WHERE id = $1`, [tenantId]);

      // Create second branch in same tenant
      const createBranch = await outletsPost(
        new NextRequest('http://localhost:3000/api/outlets', {
          method: 'POST',
          headers: headersOutlet1,
          body: JSON.stringify({
            name: 'Kopi Senja Cabang Selatan',
            address: 'Jl. Kemang Raya No. 7',
            receipt_paper_width: 80,
            split_payment_enabled: true,
          }),
        })
      );
      assert.equal(createBranch.status, 201, await createBranch.clone().text());
      const branchJson = await createBranch.json();
      outlet2Id = branchJson.outlet.id;
      assert.equal(branchJson.outlet.receipt_paper_width, 80);
      assert.equal(branchJson.outlet.split_payment_enabled, true);

      // /api/auth/me and /api/outlets return both active outlets
      const meRes = await meRoute(new Request('http://localhost:3000/api/auth/me', { headers: headersOutlet1 }));
      assert.equal(meRes.status, 200);
      const meJson = await meRes.json();
      assert.equal(meJson.outlets.length, 2);
      assert.equal(meJson.tenant_status, 'trial');

      const listOutlets = await outletsGet(new NextRequest('http://localhost:3000/api/outlets', { headers: headersOutlet1 }));
      assert.equal((await listOutlets.json()).items.length, 2);

      // Seed a product in Outlet 1
      const prod1Res = await productsPost(
        new Request('http://localhost:3000/api/products', {
          method: 'POST',
          headers: headersOutlet1,
          body: JSON.stringify({
            barcode: '8990001',
            name: 'Espresso Pusat',
            category: 'Minuman',
            unit: 'cup',
            cost_price: 8000,
            sell_price: 22000,
            stock_qty: 30,
            reorder_threshold: 5,
          }),
        })
      );
      assert.equal(prod1Res.status, 201, await prod1Res.clone().text());

      // Switch active outlet from Outlet 1 -> Outlet 2 (rotates cookie!)
      const oldCookie = ownerCookie;
      const switchRes = await switchOutletRoute(
        new NextRequest('http://localhost:3000/api/auth/switch-outlet', {
          method: 'POST',
          headers: headersOutlet1,
          body: JSON.stringify({ outlet_id: outlet2Id }),
        })
      );
      assert.equal(switchRes.status, 200, await switchRes.clone().text());
      const switchJson = await switchRes.json();
      assert.equal(switchJson.outlet_id, outlet2Id);
      const newCookie = switchRes.headers.get('set-cookie')!.split(';')[0];
      assert.notEqual(newCookie, oldCookie);
      ownerCookie = newCookie;

      // Old cookie is revoked immediately; new cookie resolves x-outlet-id = outlet2Id in proxy
      assert.equal((await proxy(new NextRequest('http://localhost:3000/api/products', { headers: { cookie: oldCookie } }))).status, 401);
      const proxyNew = await proxy(new NextRequest('http://localhost:3000/api/products', { headers: { cookie: newCookie } }));
      assert.equal(proxyNew.status, 200);
      assert.equal(proxyNew.headers.get('x-middleware-request-x-outlet-id'), outlet2Id);

      // Under Outlet 2, Outlet 1 products are invisible & identical barcode 8990001 succeeds!
      const headersOutlet2 = {
        ...headersOutlet1,
        cookie: ownerCookie,
        'x-outlet-id': outlet2Id,
      };
      const listOutlet2Before = await (await productsGet(new Request('http://localhost:3000/api/products', { headers: headersOutlet2 }))).json();
      assert.equal(listOutlet2Before.total, 0);

      const prod2Res = await productsPost(
        new Request('http://localhost:3000/api/products', {
          method: 'POST',
          headers: headersOutlet2,
          body: JSON.stringify({
            barcode: '8990001',
            name: 'Espresso Selatan',
            category: 'Minuman',
            unit: 'cup',
            cost_price: 8500,
            sell_price: 25000,
            stock_qty: 15,
            reorder_threshold: 5,
          }),
        })
      );
      assert.equal(prod2Res.status, 201, await prod2Res.clone().text());

      // Cannot deactivate default branch; cross-tenant patch returns 404
      const blockDefault = await outletPatch(
        new NextRequest(`http://localhost:3000/api/outlets/${outlet1Id}`, {
          method: 'PATCH',
          headers: headersOutlet2,
          body: JSON.stringify({ is_active: false }),
        }),
        { params: Promise.resolve({ id: outlet1Id }) }
      );
      assert.equal(blockDefault.status, 400);

      const crossTenantPatch = await outletPatch(
        new NextRequest(`http://localhost:3000/api/outlets/${outlet2Id}`, {
          method: 'PATCH',
          headers: {
            'content-type': 'application/json',
            'x-user-id': ownerId,
            'x-user-role': 'owner',
            'x-tenant-id': DEFAULT_TENANT_ID,
            'x-outlet-id': DEFAULT_OUTLET_ID,
          },
          body: JSON.stringify({ name: 'Hijacked' }),
        }),
        { params: Promise.resolve({ id: outlet2Id }) }
      );
      assert.equal(crossTenantPatch.status, 404);

      // Cashier pinned to Outlet 1 cannot switch to Outlet 2
      const cashierCreate = await staffPost(
        new NextRequest('http://localhost:3000/api/staff', {
          method: 'POST',
          headers: headersOutlet1,
          body: JSON.stringify({ username: 'kasir_senja1', full_name: 'Kasir Pusat', role: 'cashier', pin: 's3nja1' }),
        })
      );
      assert.equal(cashierCreate.status, 201);
      const cashierId = (await cashierCreate.json()).staff.id as string;

      const blockedCashierSwitch = await switchOutletRoute(
        new NextRequest('http://localhost:3000/api/auth/switch-outlet', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-user-id': cashierId,
            'x-user-role': 'cashier',
            'x-tenant-id': tenantId,
            'x-outlet-id': outlet1Id,
          },
          body: JSON.stringify({ outlet_id: outlet2Id }),
        })
      );
      assert.equal(blockedCashierSwitch.status, 403);
    });

    await t.test('GET /api/tenant/export exports all tenant outlets without leaking other tenants or pin_hash, and close-account revokes access', async () => {
      const ownerHeaders = {
        'content-type': 'application/json',
        cookie: ownerCookie,
        'x-user-id': ownerId,
        'x-user-role': 'owner',
        'x-tenant-id': tenantId,
        'x-outlet-id': outlet2Id,
      };

      const exportRes = await tenantExportGet(
        new NextRequest('http://localhost:3000/api/tenant/export', { headers: ownerHeaders })
      );
      assert.equal(exportRes.status, 200, await exportRes.clone().text());
      assert.match(exportRes.headers.get('content-disposition') || '', /Fahinex_Export_kopi-senja-nusantara/);
      const snapshot = await exportRes.json();
      assert.equal(snapshot.outlets.length, 2);
      assert.equal(snapshot.products.length, 2); // Outlet 1 + Outlet 2, ZERO default tenant products!
      assert.equal(
        snapshot.products.some((p: { barcode: string }) => p.barcode === 'DEFAULT-ONLY'),
        false
      );
      assert.equal(
        snapshot.staff.some((s: Record<string, unknown>) => 'pin_hash' in s),
        false
      );

      // Wrong password rejected 401
      const wrongPwdClose = await closeAccountPost(
        new NextRequest('http://localhost:3000/api/tenant/close-account', {
          method: 'POST',
          headers: ownerHeaders,
          body: JSON.stringify({ password: 'WrongPassword99', confirmText: 'TUTUP' }),
        })
      );
      assert.equal(wrongPwdClose.status, 401);

      // Valid password + TUTUP archives tenant, clears cookies, and revokes access immediately
      const closeRes = await closeAccountPost(
        new NextRequest('http://localhost:3000/api/tenant/close-account', {
          method: 'POST',
          headers: ownerHeaders,
          body: JSON.stringify({ password: 'Password2026', confirmText: 'TUTUP' }),
        })
      );
      assert.equal(closeRes.status, 200, await closeRes.clone().text());
      assert.equal(closeRes.headers.get('clear-site-data'), '"cookies", "storage", "cache"');

      // Existing cookie is immediately rejected by proxy
      assert.equal(
        (await proxy(new NextRequest('http://localhost:3000/api/products', { headers: { cookie: ownerCookie } }))).status,
        401
      );

      // Re-login blocked with 403 tenant_inactive
      const relogin = await loginRoute(
        new Request('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.13' },
          body: JSON.stringify({ username: 'owner@kopisenja.id', pin: 'Password2026' }),
        })
      );
      assert.equal(relogin.status, 403);
    });
  } finally {
    db.query = originalQuery;
    db.connect = originalConnect;
    await pg.close();
    await rm(preDir, { recursive: true, force: true });
  }
});
