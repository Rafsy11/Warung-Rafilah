import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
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
  CURRENT_TERMS_VERSION,
  DEFAULT_GRACE_DAYS,
  PLAN_LIMITS,
  evaluateTenantSubscription,
  getPlanLimits,
} from '../lib/saas/plans';
import { signSessionJwt } from '../lib/auth/session-token';
import { GET as healthRoute } from '../app/api/health/route';
import { POST as loginRoute } from '../app/api/auth/login/route';
import { GET as meRoute } from '../app/api/auth/me/route';
import { POST as outletsPost } from '../app/api/outlets/route';
import { POST as staffPost } from '../app/api/staff/route';

const MS_PER_DAY = 86_400_000;

test('plans contract exposes canonical tiers, terms version, and evaluates all subscription states accurately', () => {
  assert.equal(CURRENT_TERMS_VERSION, '2026-12-v1');
  assert.equal(DEFAULT_GRACE_DAYS, 3);
  assert.deepEqual(
    {
      starter: [PLAN_LIMITS.starter.maxOutlets, PLAN_LIMITS.starter.maxStaff, PLAN_LIMITS.starter.priceMonthlyIdr],
      pro: [PLAN_LIMITS.pro.maxOutlets, PLAN_LIMITS.pro.maxStaff, PLAN_LIMITS.pro.priceMonthlyIdr],
      enterprise: [
        PLAN_LIMITS.enterprise.maxOutlets,
        PLAN_LIMITS.enterprise.maxStaff,
        PLAN_LIMITS.enterprise.priceMonthlyIdr,
      ],
    },
    {
      starter: [1, 3, 99_000],
      pro: [3, 15, 199_000],
      enterprise: [25, 100, 499_000],
    }
  );
  assert.equal(getPlanLimits('unknown').label, 'Starter');
  assert.equal(getPlanLimits('pro').maxOutlets, 3);
  assert.equal(getPlanLimits('enterprise').maxStaff, 100);

  const now = new Date('2026-12-10T12:00:00.000Z');

  // Trial with future expiry
  const trialActive = evaluateTenantSubscription(
    {
      status: 'trial',
      plan_tier: 'starter',
      trial_ends_at: new Date(now.getTime() + 2.2 * MS_PER_DAY).toISOString(),
      grace_days: 3,
    },
    now
  );
  assert.equal(trialActive.state, 'trial');
  assert.equal(trialActive.access_allowed, true);
  assert.equal(trialActive.days_remaining, 3);
  assert.deepEqual(trialActive.limits, { max_outlets: 1, max_staff: 3 });

  // Active subscription overrides trial status & trial_ends_at
  const paidOverTrial = evaluateTenantSubscription(
    {
      status: 'trial',
      plan_tier: 'pro',
      trial_ends_at: new Date(now.getTime() - 10 * MS_PER_DAY).toISOString(),
      subscription_ends_at: new Date(now.getTime() + 10 * MS_PER_DAY).toISOString(),
      grace_days: 3,
    },
    now
  );
  assert.equal(paidOverTrial.state, 'active');
  assert.equal(paidOverTrial.access_allowed, true);
  assert.equal(paidOverTrial.days_remaining, 10);
  assert.deepEqual(paidOverTrial.limits, { max_outlets: 3, max_staff: 15 });

  // Active without expiry date (legacy perpetual store)
  const perpetualActive = evaluateTenantSubscription({ status: 'active', plan_tier: 'starter' }, now);
  assert.equal(perpetualActive.state, 'active');
  assert.equal(perpetualActive.access_allowed, true);
  assert.equal(perpetualActive.days_remaining, null);
  assert.equal(perpetualActive.expires_at, null);
  assert.equal(perpetualActive.grace_ends_at, null);

  // Grace period (past expiry, within grace_days)
  const grace = evaluateTenantSubscription(
    {
      status: 'active',
      plan_tier: 'starter',
      subscription_ends_at: new Date(now.getTime() - 1 * MS_PER_DAY).toISOString(),
      grace_days: 3,
    },
    now
  );
  assert.equal(grace.state, 'grace');
  assert.equal(grace.access_allowed, true);
  assert.equal(grace.days_remaining, 0);

  // Expired (past expiry + grace_days)
  const expired = evaluateTenantSubscription(
    {
      status: 'trial',
      plan_tier: 'starter',
      trial_ends_at: new Date(now.getTime() - 4 * MS_PER_DAY).toISOString(),
      grace_days: 3,
    },
    now
  );
  assert.equal(expired.state, 'expired');
  assert.equal(expired.access_allowed, false);
  assert.equal(expired.days_remaining, 0);

  // Suspended & archived always block access
  const suspended = evaluateTenantSubscription(
    {
      status: 'suspended',
      plan_tier: 'enterprise',
      subscription_ends_at: new Date(now.getTime() + 30 * MS_PER_DAY).toISOString(),
    },
    now
  );
  assert.equal(suspended.state, 'suspended');
  assert.equal(suspended.access_allowed, false);
  assert.equal(suspended.days_remaining, 0);

  const archived = evaluateTenantSubscription({ status: 'archived', plan_tier: 'starter' }, now);
  assert.equal(archived.state, 'archived');
  assert.equal(archived.access_allowed, false);
  assert.equal(archived.days_remaining, 0);

  // grace_days is clamped to [0, 30]
  const clampedZeroGrace = evaluateTenantSubscription(
    {
      status: 'active',
      subscription_ends_at: new Date(now.getTime() - 1000).toISOString(),
      grace_days: -5,
    },
    now
  );
  assert.equal(clampedZeroGrace.state, 'expired');
  assert.equal(clampedZeroGrace.access_allowed, false);
});

test('Migration 033, password_reset_tokens least-privilege, subscription gating, and plan quotas work end-to-end', async t => {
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

  const preDir = await mkdtemp(path.join(tmpdir(), 'pos-p0-upgrade-'));
  try {
    await pg.exec(
      "DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='pos_admin') THEN CREATE ROLE pos_admin; END IF; END $$;"
    );
    await pg.exec(await readFile('../db/init/001_schema.sql', 'utf8'));
    await pg.exec(await readFile('../db/init/002_local_master_products.sql', 'utf8'));
    for (const file of await readdir('migrations')) {
      if (file.endsWith('.sql') && file < '033') {
        await writeFile(path.join(preDir, file), await readFile(path.join('migrations', file)));
      }
    }
    await migrate(client, preDir);

    // Upgrade 032 -> 033 & idempotent re-run
    await verifyUpgrade(client, path.resolve('migrations'));
    await migrate(client, path.resolve('migrations'));

    // Health route confirms 033_saas_commercial_p0.sql is applied
    const healthRes = await healthRoute();
    assert.equal(healthRes.status, 200);
    assert.equal((await healthRes.json()).status, 'ok');

    // Provision a dedicated starter tenant, outlet, and owner
    const tenantId = randomUUID();
    const outletId = randomUUID();
    const ownerId = randomUUID();

    await client.query(
      `INSERT INTO core.tenants (id, slug, name, plan_tier, status, trial_ends_at, grace_days)
       VALUES ($1, 'toko-kuota', 'Toko Kuota P0', 'starter', 'trial', now() + interval '7 days', 3)`,
      [tenantId]
    );
    await client.query(
      `INSERT INTO core.outlets (id, tenant_id, name, is_default, is_active)
       VALUES ($1, $2, 'Cabang Utama', true, true)`,
      [outletId, tenantId]
    );
    await client.query(
      `INSERT INTO core.users (id, username, email, pin_hash, full_name, role, is_active)
       VALUES ($1, 'owner_p0', 'owner-p0@example.com', crypt('Password2026', gen_salt('bf', 10)), 'Owner P0', 'owner', true)`,
      [ownerId]
    );
    await client.query(
      `INSERT INTO core.tenant_memberships (tenant_id, user_id, outlet_id, role, is_active)
       VALUES ($1, $2, $3, 'owner', true)`,
      [tenantId, ownerId, outletId]
    );

    await t.test('core.tenants grace_days constraint and pos_app denial on core.password_reset_tokens are enforced', async () => {
      await assert.rejects(
        () => client.query(`UPDATE core.tenants SET grace_days = 31 WHERE id = $1`, [tenantId]),
        /check/i
      );

      // Privileged role can insert & read reset token hashes
      const tokenHash = createHash('sha256').update('privileged-test-token').digest('hex');
      await client.query(
        `INSERT INTO core.password_reset_tokens (user_id, tenant_id, token_hash, requested_by, expires_at)
         VALUES ($1, $2, $3, 'platform_admin', now() + interval '1 hour')`,
        [ownerId, tenantId, tokenHash]
      );
      const privRead = await client.query(
        `SELECT token_hash FROM core.password_reset_tokens WHERE user_id = $1`,
        [ownerId]
      );
      assert.equal(privRead.rows.length, 1);

      // pos_app must NOT be able to SELECT or INSERT core.password_reset_tokens
      await client.query('BEGIN');
      try {
        await client.query('SET LOCAL ROLE pos_app');
        await assert.rejects(
          () => client.query('SELECT id FROM core.password_reset_tokens LIMIT 1'),
          (err: { code?: string }) => err.code === '42501'
        );
      } finally {
        await client.query('ROLLBACK');
      }

      await client.query('BEGIN');
      try {
        await client.query('SET LOCAL ROLE pos_app');
        await assert.rejects(
          () =>
            client.query(
              `INSERT INTO core.password_reset_tokens (user_id, tenant_id, token_hash, requested_by, expires_at)
               VALUES ($1, $2, $3, 'self', now() + interval '1 hour')`,
              [ownerId, tenantId, createHash('sha256').update('blocked-insert').digest('hex')]
            ),
          (err: { code?: string }) => err.code === '42501'
        );
      } finally {
        await client.query('ROLLBACK');
      }
    });

    await t.test('proxy allows new public paths while preserving CSRF check and gates expired subscriptions with 402', async () => {
      for (const pubPath of ['/terms', '/privacy', '/forgot-password', '/reset-password', '/platform-admin']) {
        const res = await proxy(new NextRequest(`http://localhost:3000${pubPath}`));
        assert.equal(res.status, 200, `${pubPath} should bypass session auth`);
      }

      // /api/platform/* bypasses session cookie check (guarded by route-level requirePlatformAdmin)
      const platformPass = await proxy(new NextRequest('http://localhost:3000/api/platform/tenants'));
      assert.equal(platformPass.status, 200);

      // Cross-site POST to /api/platform/* is still rejected by Fetch Metadata CSRF check
      const platformCsrf = await proxy(
        new NextRequest('http://localhost:3000/api/platform/tenants', {
          method: 'POST',
          headers: { 'sec-fetch-site': 'cross-site', host: 'localhost:3000' },
        })
      );
      assert.equal(platformCsrf.status, 403);

      // Create an active session cookie for owner_p0
      const signed = signSessionJwt(
        {
          sub: ownerId,
          username: 'owner_p0',
          full_name: 'Owner P0',
          role: 'owner',
          tenant_id: tenantId,
          outlet_id: outletId,
        },
        3600
      );
      await client.query(
        `INSERT INTO core.sessions (token_hash, user_id, tenant_id, outlet_id, expires_at)
         VALUES ($1, $2, $3, $4, to_timestamp($5))`,
        [signed.tokenHash, ownerId, tenantId, outletId, signed.exp]
      );
      const cookie = `pos_session=${signed.token}`;

      // Grace period tenant still allowed on login & APIs
      await client.query(
        `UPDATE core.tenants
         SET status = 'active', subscription_ends_at = now() - interval '1 day', grace_days = 3
         WHERE id = $1`,
        [tenantId]
      );
      const graceProxy = await proxy(
        new NextRequest('http://localhost:3000/api/products', { headers: { cookie } })
      );
      assert.equal(graceProxy.status, 200);

      const graceLogin = await loginRoute(
        new Request('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.50' },
          body: JSON.stringify({ username: 'owner-p0@example.com', pin: 'Password2026' }),
        })
      );
      assert.equal(graceLogin.status, 200);

      // Expired tenant (past grace_days): owner can log in restricted (200) to view banner & export data,
      // while protected APIs return 402 and /me, /logout, /tenant/export, and / remain accessible.
      await client.query(
        `UPDATE core.tenants
         SET status = 'trial', trial_ends_at = now() - interval '5 days', subscription_ends_at = NULL, grace_days = 3
         WHERE id = $1`,
        [tenantId]
      );

      const expiredLogin = await loginRoute(
        new Request('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.51' },
          body: JSON.stringify({ username: 'owner-p0@example.com', pin: 'Password2026' }),
        })
      );
      assert.equal(expiredLogin.status, 200);
      const expiredLoginBody = await expiredLogin.json();
      assert.equal(expiredLoginBody.subscription?.state, 'expired');
      assert.equal(expiredLoginBody.subscription?.access_allowed, false);

      const expiredProducts = await proxy(
        new NextRequest('http://localhost:3000/api/products', { headers: { cookie } })
      );
      assert.equal(expiredProducts.status, 402);
      assert.equal((await expiredProducts.json()).error.code, 'subscription_expired');

      for (const allowed of ['/api/auth/me', '/api/auth/logout', '/api/tenant/export', '/']) {
        const res = await proxy(
          new NextRequest(`http://localhost:3000${allowed}`, { headers: { cookie } })
        );
        assert.equal(res.status, 200, `${allowed} should remain accessible for expired tenant`);
      }

      // Restore active subscription for quota tests
      await client.query(
        `UPDATE core.tenants
         SET status = 'active', subscription_ends_at = now() + interval '30 days'
         WHERE id = $1`,
        [tenantId]
      );
    });

    await t.test('Starter plan blocks 2nd outlet & 4th staff with 403 plan_limit_reached; Pro unlocks both and /api/auth/me reports usage', async () => {
      const ownerHeaders = {
        'content-type': 'application/json',
        'x-user-id': ownerId,
        'x-user-role': 'owner',
        'x-tenant-id': tenantId,
        'x-outlet-id': outletId,
      };

      // Starter initial usage: 1 outlet, 1 staff (owner)
      const meBefore = await (await meRoute(new Request('http://localhost:3000/api/auth/me', { headers: ownerHeaders }))).json();
      assert.equal(meBefore.subscription.plan_tier, 'starter');
      assert.equal(meBefore.subscription.state, 'active');
      assert.deepEqual(meBefore.usage, { outlets: 1, staff: 1 });

      // 2nd outlet blocked on starter
      const blockedOutlet = await outletsPost(
        new NextRequest('http://localhost:3000/api/outlets', {
          method: 'POST',
          headers: ownerHeaders,
          body: JSON.stringify({ name: 'Cabang Kedua' }),
        })
      );
      assert.equal(blockedOutlet.status, 403);
      assert.equal((await blockedOutlet.json()).error.code, 'plan_limit_reached');

      // Wait briefly for non-blocking audit insert in outletsPost
      await new Promise(resolve => setTimeout(resolve, 25));

      // 2nd and 3rd staff succeed on starter (maxStaff = 3 including owner)
      const staff2 = await staffPost(
        new NextRequest('http://localhost:3000/api/staff', {
          method: 'POST',
          headers: ownerHeaders,
          body: JSON.stringify({ username: 'kasir_p0_1', full_name: 'Kasir 1', role: 'cashier', pin: 'k1p0aa' }),
        })
      );
      assert.equal(staff2.status, 201);

      const staff3 = await staffPost(
        new NextRequest('http://localhost:3000/api/staff', {
          method: 'POST',
          headers: ownerHeaders,
          body: JSON.stringify({ username: 'kasir_p0_2', full_name: 'Kasir 2', role: 'cashier', pin: 'k2p0bb' }),
        })
      );
      assert.equal(staff3.status, 201);

      // 4th staff blocked on starter
      const blockedStaff = await staffPost(
        new NextRequest('http://localhost:3000/api/staff', {
          method: 'POST',
          headers: ownerHeaders,
          body: JSON.stringify({ username: 'kasir_p0_3', full_name: 'Kasir 3', role: 'cashier', pin: 'k3p0cc' }),
        })
      );
      assert.equal(blockedStaff.status, 403);
      assert.equal((await blockedStaff.json()).error.code, 'plan_limit_reached');

      // Verify plan_quota_blocked audit logs recorded for both outlet & staff
      const quotaLogs = await client.query(
        `SELECT resource_type FROM core.audit_logs
         WHERE tenant_id = $1 AND action = 'plan_quota_blocked'
         ORDER BY resource_type ASC`,
        [tenantId]
      );
      assert.deepEqual(
        quotaLogs.rows.map(r => String(r.resource_type)),
        ['outlet', 'staff']
      );

      // Upgrade tenant to Pro: unlocks 2nd outlet & 4th staff
      await client.query(`UPDATE core.tenants SET plan_tier = 'pro' WHERE id = $1`, [tenantId]);

      const unlockedOutlet = await outletsPost(
        new NextRequest('http://localhost:3000/api/outlets', {
          method: 'POST',
          headers: ownerHeaders,
          body: JSON.stringify({ name: 'Cabang Kedua Pro' }),
        })
      );
      assert.equal(unlockedOutlet.status, 201);

      const unlockedStaff = await staffPost(
        new NextRequest('http://localhost:3000/api/staff', {
          method: 'POST',
          headers: ownerHeaders,
          body: JSON.stringify({ username: 'kasir_p0_3', full_name: 'Kasir 3', role: 'cashier', pin: 'k3p0cc' }),
        })
      );
      assert.equal(unlockedStaff.status, 201);

      const meAfter = await (await meRoute(new Request('http://localhost:3000/api/auth/me', { headers: ownerHeaders }))).json();
      assert.equal(meAfter.subscription.plan_tier, 'pro');
      assert.deepEqual(meAfter.subscription.limits, { max_outlets: 3, max_staff: 15 });
      assert.deepEqual(meAfter.usage, { outlets: 2, staff: 4 });
    });
  } finally {
    db.query = originalQuery;
    db.connect = originalConnect;
    await pg.close();
    await rm(preDir, { recursive: true, force: true });
  }
});
