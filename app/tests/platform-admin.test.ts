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
import { migrate } from '../scripts/migrate.mjs';
import { db } from '../lib/db';
import {
  MIN_PLATFORM_SECRET_LENGTH,
  PLATFORM_ADMIN_COOKIE,
  PLATFORM_ADMIN_TTL_SEC,
  createPlatformAdminCookieValue,
  isPlatformAdminConfigured,
  verifyPlatformAdminCookieValue,
  verifyPlatformAdminSecret,
} from '../lib/auth/platform-admin';
import { hashResetToken } from '../lib/auth/password-reset';
import { GET as authGet, POST as authPost, DELETE as authDelete } from '../app/api/platform/auth/route';
import { GET as tenantsGet } from '../app/api/platform/tenants/route';
import { PATCH as tenantPatch } from '../app/api/platform/tenants/[id]/route';
import { POST as resetLinkPost } from '../app/api/platform/tenants/[id]/reset-link/route';
import { PLAN_LIMITS } from '../lib/saas/plans';

const TEST_SECRET = 'fahinex-platform-admin-test-secret-key-2026';

test('Platform admin helpers enforce fail-closed secret length, constant-time compare, and HMAC cookie TTL', () => {
  const prevSecret = process.env.PLATFORM_ADMIN_SECRET;
  try {
    delete process.env.PLATFORM_ADMIN_SECRET;
    assert.equal(MIN_PLATFORM_SECRET_LENGTH, 24);
    assert.equal(isPlatformAdminConfigured(), false);
    assert.equal(verifyPlatformAdminSecret(TEST_SECRET), false);

    process.env.PLATFORM_ADMIN_SECRET = 'too-short-secret';
    assert.equal(isPlatformAdminConfigured(), false);
    assert.equal(verifyPlatformAdminSecret('too-short-secret'), false);

    process.env.PLATFORM_ADMIN_SECRET = TEST_SECRET;
    assert.equal(isPlatformAdminConfigured(), true);
    assert.equal(verifyPlatformAdminSecret(TEST_SECRET), true);
    assert.equal(verifyPlatformAdminSecret(`${TEST_SECRET}-wrong`), false);

    const nowSec = 1_700_000_000;
    const cookieVal = createPlatformAdminCookieValue(nowSec);
    assert.equal(verifyPlatformAdminCookieValue(cookieVal, nowSec + 60), true);
    assert.equal(verifyPlatformAdminCookieValue(cookieVal, nowSec + PLATFORM_ADMIN_TTL_SEC + 1), false);
    assert.equal(verifyPlatformAdminCookieValue(`${cookieVal}tamper`, nowSec + 60), false);
  } finally {
    if (prevSecret === undefined) delete process.env.PLATFORM_ADMIN_SECRET;
    else process.env.PLATFORM_ADMIN_SECRET = prevSecret;
  }
});

test('Platform admin routes enforce 404/401, list MRR KPIs, extend trial, suspend with session revocation, and issue owner reset links', async () => {
  const prevSecret = process.env.PLATFORM_ADMIN_SECRET;
  const prevAppUrl = process.env.APP_PUBLIC_URL;
  process.env.APP_PUBLIC_URL = 'https://app.fahinex.test';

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

  const tmpMigDir = await mkdtemp(path.join(tmpdir(), 'pos-platform-admin-'));
  try {
    await pg.exec(
      "DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='pos_admin') THEN CREATE ROLE pos_admin; END IF; END $$;"
    );
    await pg.exec(await readFile('../db/init/001_schema.sql', 'utf8'));
    await pg.exec(await readFile('../db/init/002_local_master_products.sql', 'utf8'));
    for (const file of await readdir('migrations')) {
      if (file.endsWith('.sql')) {
        await writeFile(path.join(tmpMigDir, file), await readFile(path.join('migrations', file)));
      }
    }
    await migrate(client, tmpMigDir);

    // 1. Fail-closed 404 when unset (no env name or length hint leak)
    delete process.env.PLATFORM_ADMIN_SECRET;
    const authStatusUnset = await authGet(new Request('http://localhost:3000/api/platform/auth'));
    assert.equal(authStatusUnset.status, 404);
    const authStatusBodyText = await authStatusUnset.text();
    assert.equal(authStatusBodyText.includes('PLATFORM_ADMIN_SECRET'), false);
    assert.equal(authStatusBodyText.includes('24'), false);

    const loginUnset = await authPost(
      new Request('http://localhost:3000/api/platform/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ secret: TEST_SECRET }),
      })
    );
    assert.equal(loginUnset.status, 404);
    const loginUnsetText = await loginUnset.text();
    assert.equal(JSON.parse(loginUnsetText).error.code, 'not_found');
    assert.equal(loginUnsetText.includes('PLATFORM_ADMIN_SECRET'), false);
    assert.equal(loginUnsetText.includes('24'), false);

    const listUnset = await tenantsGet(new Request('http://localhost:3000/api/platform/tenants'));
    assert.equal(listUnset.status, 404);

    // 2. Configure secret -> wrong secret returns 401
    process.env.PLATFORM_ADMIN_SECRET = TEST_SECRET;
    const wrongLogin = await authPost(
      new Request('http://localhost:3000/api/platform/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'platform-test-wrong' },
        body: JSON.stringify({ secret: 'wrong-secret-value-not-matching' }),
      })
    );
    assert.equal(wrongLogin.status, 401);

    const wrongBearer = await tenantsGet(
      new Request('http://localhost:3000/api/platform/tenants', {
        headers: { Authorization: 'Bearer wrong-bearer-secret' },
      })
    );
    assert.equal(wrongBearer.status, 401);

    // 3. Valid login sets cookie, DELETE clears cookie
    const okLogin = await authPost(
      new Request('http://localhost:3000/api/platform/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'platform-test-ok' },
        body: JSON.stringify({ secret: TEST_SECRET }),
      })
    );
    assert.equal(okLogin.status, 200);
    const setCookieHeader = okLogin.headers.get('set-cookie') ?? '';
    assert.match(setCookieHeader, new RegExp(`${PLATFORM_ADMIN_COOKIE}=`));
    assert.match(setCookieHeader.toLowerCase(), /httponly/);

    const cookiePair = setCookieHeader.split(';')[0];
    const authStatusOk = await authGet(
      new Request('http://localhost:3000/api/platform/auth', {
        headers: { cookie: cookiePair },
      })
    );
    assert.deepEqual(await authStatusOk.json(), { configured: true, authenticated: true });

    const logoutRes = await authDelete(new Request('http://localhost:3000/api/platform/auth', { method: 'DELETE' }));
    assert.equal(logoutRes.status, 200);
    assert.match(logoutRes.headers.get('set-cookie') ?? '', /Max-Age=0/i);

    // 4. Seed trial tenant + active paying pro tenant + owner + cashier + active sessions
    const trialTenantId = randomUUID();
    const trialOutletId = randomUUID();
    const trialOwnerId = randomUUID();
    const trialCashierId = randomUUID();
    const trialEnd = new Date(Date.now() + 7 * 86_400_000).toISOString();

    await client.query(
      `INSERT INTO core.tenants (id, name, slug, status, plan_tier, trial_ends_at, terms_accepted_at, terms_version, billing_note)
       VALUES ($1, 'Warung Berkah Trial', 'warung-berkah-trial', 'trial', 'starter', $2, now(), '2026-12-v1', 'VIP pilot')`,
      [trialTenantId, trialEnd]
    );
    await client.query(
      `INSERT INTO core.outlets (id, tenant_id, name, is_default, is_active) VALUES ($1, $2, 'Cabang Utama', true, true)`,
      [trialOutletId, trialTenantId]
    );
    await client.query(
      `INSERT INTO core.users (id, username, email, full_name, role, pin_hash, is_active)
       VALUES ($1, 'owner_berkah', 'owner@berkah.id', 'Bu Sari', 'owner', crypt('Secret2026', gen_salt('bf', 4)), true),
              ($2, 'kasir_berkah', 'kasir@berkah.id', 'Deni', 'cashier', crypt('Secret2026', gen_salt('bf', 4)), true)`,
      [trialOwnerId, trialCashierId]
    );
    await client.query(
      `INSERT INTO core.tenant_memberships (tenant_id, user_id, role, is_active)
       VALUES ($1, $2, 'owner', true), ($1, $3, 'cashier', true)`,
      [trialTenantId, trialOwnerId, trialCashierId]
    );
    await client.query(
      `INSERT INTO core.sessions (token_hash, user_id, tenant_id, outlet_id, expires_at)
       VALUES ($1, $2, $4, $5, now() + interval '1 day'),
              ($3, $6, $4, $5, now() + interval '1 day')`,
      [`hash-owner-${randomUUID()}`, trialOwnerId, `hash-cashier-${randomUUID()}`, trialTenantId, trialOutletId, trialCashierId]
    );

    const proTenantId = randomUUID();
    await client.query(
      `INSERT INTO core.tenants (id, name, slug, status, plan_tier, subscription_ends_at)
       VALUES ($1, 'Kopi Maju Pro', 'kopi-maju-pro', 'active', 'pro', now() + interval '20 days')`,
      [proTenantId]
    );

    // 5. Bearer auth listing tenants + MRR calculation
    const bearerHeaders = { Authorization: `Bearer ${TEST_SECRET}`, 'Content-Type': 'application/json' };
    const listRes = await tenantsGet(
      new Request('http://localhost:3000/api/platform/tenants', { headers: bearerHeaders })
    );
    assert.equal(listRes.status, 200);
    const listBody = await listRes.json();
    const berkah = listBody.tenants.find((t: { id: string }) => t.id === trialTenantId);
    assert.ok(berkah);
    assert.equal(berkah.owner_name, 'Bu Sari');
    assert.equal(berkah.owner_email, 'owner@berkah.id');
    assert.equal(berkah.outlet_count, 1);
    assert.equal(berkah.staff_count, 2);
    assert.equal(berkah.terms_version, '2026-12-v1');
    assert.equal(berkah.billing_note, 'VIP pilot');
    assert.equal(berkah.subscription.state, 'trial');
    // Only paying active tenants contribute to estimated MRR (pro = 199000 + default tenant starter if active)
    assert.ok(listBody.kpis.estimated_mrr_idr >= PLAN_LIMITS.pro.priceMonthlyIdr);

    // Search filter works
    const filteredRes = await tenantsGet(
      new Request('http://localhost:3000/api/platform/tenants?search=berkah&status=trial', {
        headers: bearerHeaders,
      })
    );
    const filteredBody = await filteredRes.json();
    assert.equal(filteredBody.tenants.length, 1);
    assert.equal(filteredBody.tenants[0].id, trialTenantId);

    // 6. Extend subscription (+30 days) promotes trial -> active and extends from trial_ends_at
    const extendRes = await tenantPatch(
      new Request(`http://localhost:3000/api/platform/tenants/${trialTenantId}`, {
        method: 'PATCH',
        headers: bearerHeaders,
        body: JSON.stringify({ extend_days: 30, plan_tier: 'pro', billing_note: 'Lunas QRIS' }),
      }),
      { params: Promise.resolve({ id: trialTenantId }) }
    );
    assert.equal(extendRes.status, 200);
    const extendBody = await extendRes.json();
    assert.equal(extendBody.tenant.status, 'active');
    assert.equal(extendBody.tenant.plan_tier, 'pro');
    assert.equal(extendBody.tenant.billing_note, 'Lunas QRIS');
    const extendedMs = new Date(extendBody.tenant.subscription_ends_at).getTime();
    const expectedMinMs = new Date(trialEnd).getTime() + 29 * 86_400_000;
    assert.ok(extendedMs >= expectedMinMs, 'subscription_ends_at must extend from existing trial_ends_at');

    // 7. Issue one-time reset link for owner (token hashed in DB, never logged raw)
    const resetRes = await resetLinkPost(
      new Request(`http://localhost:3000/api/platform/tenants/${trialTenantId}/reset-link`, {
        method: 'POST',
        headers: bearerHeaders,
      }),
      { params: Promise.resolve({ id: trialTenantId }) }
    );
    assert.equal(resetRes.status, 200);
    const resetBody = await resetRes.json();
    assert.equal(resetBody.owner_email, 'owner@berkah.id');
    assert.equal(resetBody.owner_username, 'owner_berkah');
    assert.match(resetBody.reset_url, /^https:\/\/app\.fahinex\.test\/reset-password\?token=/);
    const rawToken = new URL(resetBody.reset_url).searchParams.get('token')!;
    assert.ok(rawToken && rawToken.length >= 32);

    const tokenRows = await client.query(
      'SELECT token_hash, requested_by FROM core.password_reset_tokens WHERE user_id = $1',
      [trialOwnerId]
    );
    assert.equal(tokenRows.rows.length, 1);
    assert.equal(tokenRows.rows[0].token_hash, hashResetToken(rawToken));
    assert.equal(tokenRows.rows[0].requested_by, 'platform_admin');

    const auditRows = await client.query(
      `SELECT action, metadata FROM core.audit_logs
       WHERE action IN ('platform_tenant_update', 'platform_reset_link_created')`
    );
    assert.equal(auditRows.rows.length, 2);
    for (const row of auditRows.rows) {
      assert.equal(JSON.stringify(row.metadata ?? {}).includes(rawToken), false, 'raw token must never enter audit_logs');
    }

    // 8. Suspend tenant deletes ALL core.sessions for that tenant's users
    const beforeSess = await client.query('SELECT COUNT(*)::int AS cnt FROM core.sessions WHERE tenant_id = $1', [
      trialTenantId,
    ]);
    assert.equal(beforeSess.rows[0].cnt, 2);

    const suspendRes = await tenantPatch(
      new Request(`http://localhost:3000/api/platform/tenants/${trialTenantId}`, {
        method: 'PATCH',
        headers: bearerHeaders,
        body: JSON.stringify({ status: 'suspended' }),
      }),
      { params: Promise.resolve({ id: trialTenantId }) }
    );
    assert.equal(suspendRes.status, 200);
    const suspendBody = await suspendRes.json();
    assert.equal(suspendBody.tenant.status, 'suspended');
    assert.equal(suspendBody.tenant.subscription.access_allowed, false);
    assert.equal(suspendBody.revoked_sessions, 2);

    const afterSess = await client.query('SELECT COUNT(*)::int AS cnt FROM core.sessions WHERE tenant_id = $1', [
      trialTenantId,
    ]);
    assert.equal(afterSess.rows[0].cnt, 0);
  } finally {
    db.query = originalQuery;
    db.connect = originalConnect;
    if (prevSecret === undefined) delete process.env.PLATFORM_ADMIN_SECRET;
    else process.env.PLATFORM_ADMIN_SECRET = prevSecret;
    if (prevAppUrl === undefined) delete process.env.APP_PUBLIC_URL;
    else process.env.APP_PUBLIC_URL = prevAppUrl;
    await pg.close();
    await rm(tmpMigDir, { recursive: true, force: true });
  }
});
