import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, readdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { PGlite } from '@electric-sql/pglite';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { migrate } from '../scripts/migrate.mjs';
import { verifyUpgrade } from '../scripts/verify-upgrade.mjs';
import { db } from '../lib/db';
import { proxy } from '../proxy';
import { GET as healthRoute } from '../app/api/health/route';
import { POST as loginRoute } from '../app/api/auth/login/route';
import { POST as logoutRoute } from '../app/api/auth/logout/route';
import { POST as switchOutletRoute } from '../app/api/auth/switch-outlet/route';
import { POST as desktopGrantRoute } from '../app/api/auth/desktop-grant/route';
import { POST as desktopExchangeRoute } from '../app/api/auth/desktop-exchange/route';
import { GET as platformAuthGet } from '../app/api/platform/auth/route';
import PlatformAdminPage from '../app/platform-admin/page';
import { hashSessionToken } from '../lib/auth/session-token';

function extractSessionCookie(res: Response): string {
  const header = res.headers.get('set-cookie') ?? '';
  const pair = header.split(';')[0] ?? '';
  assert.match(pair, /^pos_session=.+/);
  return pair;
}

function cookieValue(pair: string): string {
  return pair.slice('pos_session='.length);
}

test('Migration 034 unified session family, opaque grant exchange, switch-outlet, logout, restricted owner login, and platform-admin 404', async t => {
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

  const prevSecret = process.env.PLATFORM_ADMIN_SECRET;
  const preDir = await mkdtemp(path.join(tmpdir(), 'pos-desktop-sess-034-'));

  try {
    await pg.exec(
      "DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='pos_admin') THEN CREATE ROLE pos_admin; END IF; END $$;"
    );
    await pg.exec(await readFile('../db/init/001_schema.sql', 'utf8'));
    await pg.exec(await readFile('../db/init/002_local_master_products.sql', 'utf8'));
    for (const file of await readdir('migrations')) {
      if (file.endsWith('.sql') && file < '034') {
        await writeFile(path.join(preDir, file), await readFile(path.join('migrations', file)));
      }
    }
    await migrate(client, preDir);

    // Upgrade 033 -> 034 & idempotent re-run
    await verifyUpgrade(client, path.resolve('migrations'));
    await migrate(client, path.resolve('migrations'));

    const healthRes = await healthRoute();
    assert.equal(healthRes.status, 200);

    // Seed tenant (pro so 2 outlets allowed), 2 outlets, owner, cashier
    const tenantId = randomUUID();
    const outletA = randomUUID();
    const outletB = randomUUID();
    const ownerId = randomUUID();
    const cashierId = randomUUID();

    await client.query(
      `INSERT INTO core.tenants (id, slug, name, plan_tier, status, subscription_ends_at, grace_days)
       VALUES ($1, 'toko-unify', 'Toko Unify 034', 'pro', 'active', now() + interval '30 days', 3)`,
      [tenantId]
    );
    await client.query(
      `INSERT INTO core.outlets (id, tenant_id, name, is_default, is_active)
       VALUES ($1, $3, 'Cabang A', true, true),
              ($2, $3, 'Cabang B', false, true)`,
      [outletA, outletB, tenantId]
    );
    await client.query(
      `INSERT INTO core.users (id, username, email, pin_hash, full_name, role, is_active)
       VALUES ($1, 'owner_u34', 'owner-u34@example.com', crypt('Secret2026', gen_salt('bf', 4)), 'Owner U34', 'owner', true),
              ($2, 'cashier_u34', 'cashier-u34@example.com', crypt('Secret2026', gen_salt('bf', 4)), 'Cashier U34', 'cashier', true)`,
      [ownerId, cashierId]
    );
    await client.query(
      `INSERT INTO core.tenant_memberships (tenant_id, user_id, outlet_id, role, is_active)
       VALUES ($1, $2, $4, 'owner', true),
              ($1, $3, $4, 'cashier', true)`,
      [tenantId, ownerId, cashierId, outletA]
    );

    await t.test('pos_app cannot read or write core.desktop_auth_grants', async () => {
      await client.query('BEGIN');
      try {
        await client.query('SET LOCAL ROLE pos_app');
        await assert.rejects(
          () => client.query('SELECT id FROM core.desktop_auth_grants LIMIT 1'),
          (err: { code?: string }) => err.code === '42501'
        );
      } finally {
        await client.query('ROLLBACK');
      }
    });

    await t.test('login assigns session_family_id, desktop-grant/exchange share it single-use, switch-outlet preserves family & revokes old sibling, logout revokes entire family', async () => {
      // 1. Login assigns session_family_id
      const loginRes = await loginRoute(
        new Request('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.10' },
          body: JSON.stringify({ username: 'owner_u34', pin: 'Secret2026' }),
        })
      );
      assert.equal(loginRes.status, 200);
      const webCookie = extractSessionCookie(loginRes);
      const webHash = hashSessionToken(cookieValue(webCookie));

      const webSessRow = await client.query(
        'SELECT session_family_id, outlet_id FROM core.sessions WHERE token_hash = $1',
        [webHash]
      );
      assert.equal(webSessRow.rows.length, 1);
      const familyId = String(webSessRow.rows[0].session_family_id);
      assert.match(familyId, /^[0-9a-f-]{36}$/i);

      // 2. desktop-grant returns opaque code (never raw JWT) and stores SHA-256 hash only
      const grantRes = await desktopGrantRoute(
        new NextRequest('http://localhost:3000/api/auth/desktop-grant', {
          method: 'POST',
          headers: {
            cookie: webCookie,
            'x-user-id': ownerId,
            'x-user-role': 'owner',
            'x-tenant-id': tenantId,
            'x-outlet-id': outletA,
          },
        })
      );
      assert.equal(grantRes.status, 200);
      const grantBody = (await grantRes.json()) as {
        ok: boolean;
        code: string;
        expires_in: number;
      };
      assert.equal(grantBody.ok, true);
      assert.equal(grantBody.expires_in, 30);
      assert.ok(grantBody.code && grantBody.code.length >= 32);
      assert.equal(grantBody.code.includes('.'), false, 'opaque code must not be a JWT');
      assert.equal(JSON.stringify(grantBody).includes(cookieValue(webCookie)), false);

      const grantDb = await client.query(
        'SELECT token_hash, session_family_id FROM core.desktop_auth_grants WHERE token_hash = $1',
        [createHash('sha256').update(grantBody.code).digest('hex')]
      );
      assert.equal(grantDb.rows.length, 1);
      assert.equal(String(grantDb.rows[0].session_family_id), familyId);

      // 3. proxy lets /api/auth/desktop-exchange bypass auth cookie check
      const exchangeProxy = await proxy(
        new NextRequest('http://localhost:3000/api/auth/desktop-exchange', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
        })
      );
      assert.equal(exchangeProxy.status, 200);

      // 4. desktop-exchange atomically consumes grant & mints cookie sharing exact session_family_id
      const exchangeRes = await desktopExchangeRoute(
        new Request('http://localhost:3000/api/auth/desktop-exchange', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.11' },
          body: JSON.stringify({ code: grantBody.code }),
        })
      );
      assert.equal(exchangeRes.status, 200);
      assert.match((exchangeRes.headers.get('set-cookie') ?? '').toLowerCase(), /httponly/);
      const desktopCookie = extractSessionCookie(exchangeRes);
      const desktopHash = hashSessionToken(cookieValue(desktopCookie));
      assert.notEqual(desktopHash, webHash);

      const exchangeBody = await exchangeRes.json();
      assert.equal(exchangeBody.user.id, ownerId);
      assert.equal(exchangeBody.user.tenant_id, tenantId);
      assert.equal(exchangeBody.user.outlet_id, outletA);
      assert.equal(exchangeBody.id, ownerId);
      assert.equal(exchangeBody.tenant_id, tenantId);
      assert.equal(exchangeBody.outlet_id, outletA);
      assert.equal(exchangeBody.subscription.plan_tier, 'pro');

      const desktopSessRow = await client.query(
        'SELECT session_family_id FROM core.sessions WHERE token_hash = $1',
        [desktopHash]
      );
      assert.equal(String(desktopSessRow.rows[0]?.session_family_id), familyId);

      // 5. Replay of same opaque code fails with 401
      const replayRes = await desktopExchangeRoute(
        new Request('http://localhost:3000/api/auth/desktop-exchange', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.11' },
          body: JSON.stringify({ code: grantBody.code }),
        })
      );
      assert.equal(replayRes.status, 401);

      // 6. switch-outlet preserves session_family_id and revokes old-outlet sibling desktop session
      const switchRes = await switchOutletRoute(
        new NextRequest('http://localhost:3000/api/auth/switch-outlet', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: webCookie,
            'x-user-id': ownerId,
            'x-user-role': 'owner',
            'x-tenant-id': tenantId,
            'x-outlet-id': outletA,
          },
          body: JSON.stringify({ outlet_id: outletB }),
        })
      );
      assert.equal(switchRes.status, 200);
      const switchedWebCookie = extractSessionCookie(switchRes);
      const switchedWebHash = hashSessionToken(cookieValue(switchedWebCookie));

      const afterSwitchRows = await client.query(
        'SELECT token_hash, outlet_id, session_family_id FROM core.sessions WHERE session_family_id = $1',
        [familyId]
      );
      assert.equal(afterSwitchRows.rows.length, 1, 'old outlet sibling session must be deleted');
      assert.equal(String(afterSwitchRows.rows[0].token_hash), switchedWebHash);
      assert.equal(String(afterSwitchRows.rows[0].outlet_id), outletB);
      assert.equal(String(afterSwitchRows.rows[0].session_family_id), familyId);

      // 7. Issue new desktop session on outletB, then unified logout deletes BOTH sessions
      const grantB = await (
        await desktopGrantRoute(
          new NextRequest('http://localhost:3000/api/auth/desktop-grant', {
            method: 'POST',
            headers: {
              cookie: switchedWebCookie,
              'x-user-id': ownerId,
              'x-user-role': 'owner',
              'x-tenant-id': tenantId,
              'x-outlet-id': outletB,
            },
          })
        )
      ).json();
      const exchangeB = await desktopExchangeRoute(
        new Request('http://localhost:3000/api/auth/desktop-exchange', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.12' },
          body: JSON.stringify({ code: grantB.code }),
        })
      );
      assert.equal(exchangeB.status, 200);

      const beforeLogout = await client.query(
        'SELECT COUNT(*)::int AS cnt FROM core.sessions WHERE session_family_id = $1',
        [familyId]
      );
      assert.equal(beforeLogout.rows[0].cnt, 2);

      const logoutRes = await logoutRoute(
        new NextRequest('http://localhost:3000/api/auth/logout', {
          method: 'POST',
          headers: {
            cookie: switchedWebCookie,
            'x-user-id': ownerId,
            'x-tenant-id': tenantId,
          },
        })
      );
      assert.equal(logoutRes.status, 200);

      const afterLogout = await client.query(
        'SELECT COUNT(*)::int AS cnt FROM core.sessions WHERE session_family_id = $1',
        [familyId]
      );
      assert.equal(afterLogout.rows[0].cnt, 0, 'unified logout must revoke entire session family');
    });

    await t.test('expired and suspended owners log in restricted; cashiers and archived owners are blocked', async () => {
      // Expired tenant
      await client.query(
        `UPDATE core.tenants
         SET status = 'trial', trial_ends_at = now() - interval '10 days', subscription_ends_at = NULL, grace_days = 3
         WHERE id = $1`,
        [tenantId]
      );

      const expiredOwnerRes = await loginRoute(
        new Request('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.20' },
          body: JSON.stringify({ username: 'owner_u34', pin: 'Secret2026' }),
        })
      );
      assert.equal(expiredOwnerRes.status, 200);
      const expiredCookie = extractSessionCookie(expiredOwnerRes);

      assert.equal(
        (await proxy(new NextRequest('http://localhost:3000/api/auth/me', { headers: { cookie: expiredCookie } }))).status,
        200
      );
      assert.equal(
        (await proxy(new NextRequest('http://localhost:3000/api/tenant/export', { headers: { cookie: expiredCookie } }))).status,
        200
      );
      assert.equal(
        (await proxy(new NextRequest('http://localhost:3000/api/products', { headers: { cookie: expiredCookie } }))).status,
        402
      );

      const expiredCashierRes = await loginRoute(
        new Request('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.21' },
          body: JSON.stringify({ username: 'cashier_u34', pin: 'Secret2026' }),
        })
      );
      assert.equal(expiredCashierRes.status, 402);

      // Suspended tenant: owner restricted login allowed, cashier blocked
      await client.query(
        `UPDATE core.tenants SET status = 'suspended' WHERE id = $1`,
        [tenantId]
      );
      const suspendedOwnerRes = await loginRoute(
        new Request('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.22' },
          body: JSON.stringify({ username: 'owner_u34', pin: 'Secret2026' }),
        })
      );
      assert.equal(suspendedOwnerRes.status, 200);
      const suspendedCookie = extractSessionCookie(suspendedOwnerRes);
      assert.equal(
        (await proxy(new NextRequest('http://localhost:3000/api/tenant/export', { headers: { cookie: suspendedCookie } }))).status,
        200
      );
      assert.equal(
        (await proxy(new NextRequest('http://localhost:3000/api/products', { headers: { cookie: suspendedCookie } }))).status,
        402
      );

      const suspendedCashierRes = await loginRoute(
        new Request('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.23' },
          body: JSON.stringify({ username: 'cashier_u34', pin: 'Secret2026' }),
        })
      );
      assert.equal(suspendedCashierRes.status, 403);

      // Archived tenant: owner blocked
      await client.query(
        `UPDATE core.tenants SET status = 'archived' WHERE id = $1`,
        [tenantId]
      );
      const archivedOwnerRes = await loginRoute(
        new Request('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.24' },
          body: JSON.stringify({ username: 'owner_u34', pin: 'Secret2026' }),
        })
      );
      assert.equal(archivedOwnerRes.status, 403);
    });

    await t.test('/platform-admin page and API return 404 without env name leak when unconfigured', async () => {
      delete process.env.PLATFORM_ADMIN_SECRET;

      const apiRes = await platformAuthGet(new Request('http://localhost:3000/api/platform/auth'));
      assert.equal(apiRes.status, 404);
      const apiText = await apiRes.text();
      assert.equal(apiText.includes('PLATFORM_ADMIN_SECRET'), false);
      assert.equal(apiText.includes('24'), false);

      assert.throws(
        () => PlatformAdminPage(),
        (err: { digest?: string; message?: string }) =>
          String(err?.digest ?? '').includes('404') || String(err?.message ?? '').includes('NEXT_HTTP_ERROR_FALLBACK')
      );
    });
  } finally {
    db.query = originalQuery;
    db.connect = originalConnect;
    if (prevSecret === undefined) delete process.env.PLATFORM_ADMIN_SECRET;
    else process.env.PLATFORM_ADMIN_SECRET = prevSecret;
    await pg.close();
    await rm(preDir, { recursive: true, force: true });
  }
});
