import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { loginSchema, validateRequest } from '../lib/validation';
import { sanitizeLoginRedirect } from '../lib/auth-redirect';
import { migrate } from '../scripts/migrate.mjs';
import { db } from '../lib/db';
import { POST as loginRoute } from '../app/api/auth/login/route';

test('loginSchema aligns with staff-validation username rules including dots and trimming', () => {
  const validDotted = validateRequest(loginSchema, {
    username: '  kasir.pagi  ',
    pin: '123456',
  });
  assert.equal(validDotted.success, true);
  if (validDotted.success) {
    assert.equal(validDotted.data.username, 'kasir.pagi');
  }

  assert.equal(validateRequest(loginSchema, { username: 'ab', pin: '123456' }).success, false);
  assert.equal(validateRequest(loginSchema, { username: 'kasir 1', pin: '123456' }).success, false);
  assert.equal(validateRequest(loginSchema, { username: 'kasir<1>', pin: '123456' }).success, false);
  assert.equal(validateRequest(loginSchema, { username: 'kasir.pagi', pin: '123' }).success, false);
});

test('sanitizeLoginRedirect allows internal targets and blocks open-redirect payloads', () => {
  assert.equal(sanitizeLoginRedirect('/mobile', false), '/mobile');
  assert.equal(sanitizeLoginRedirect('/pos/reports?range=7d', false), '/pos/reports?range=7d');
  assert.equal(sanitizeLoginRedirect(null, false), '/');
  assert.equal(sanitizeLoginRedirect(null, true), '/mobile');

  // Open-redirect & non-whitelisted paths must fall back cleanly
  assert.equal(sanitizeLoginRedirect('//evil.example/phish', false), '/');
  assert.equal(sanitizeLoginRedirect('https://evil.example', false), '/');
  assert.equal(sanitizeLoginRedirect('/\\evil.example', false), '/');
  assert.equal(sanitizeLoginRedirect('javascript:alert(1)', true), '/mobile');
  assert.equal(sanitizeLoginRedirect('/api/auth/logout', false), '/');
});

test('POST /api/auth/login authenticates dotted usernames case-insensitively and blocks inactive accounts', async () => {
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

    // Seed active dotted cashier + inactive cashier
    await client.query(
      `INSERT INTO core.users (username, pin_hash, full_name, role, is_active)
       VALUES
         ('kasir.pagi', crypt('654321', gen_salt('bf', 10)), 'Siti Pagi', 'cashier', true),
         ('kasir.nonaktif', crypt('654321', gen_salt('bf', 10)), 'Budi Nonaktif', 'cashier', false)`
    );

    // 1. Mixed-case dotted username logs in cleanly and creates a core.sessions record
    const okRes = await loginRoute(
      new Request('http://127.0.0.1:3000/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '127.0.0.10' },
        body: JSON.stringify({ username: '  Kasir.Pagi ', pin: '654321' }),
      })
    );
    assert.equal(okRes.status, 200);
    const okBody = await okRes.json();
    assert.equal(okBody.user.username, 'kasir.pagi');
    assert.equal(okBody.user.role, 'cashier');

    const sessions = await client.query(
      'SELECT token_hash, EXTRACT(EPOCH FROM (expires_at - NOW()))::int AS ttl_sec FROM core.sessions WHERE user_id = $1',
      [okBody.user.id]
    );
    assert.equal(sessions.rows.length, 1);
    const defaultTtl = Number(sessions.rows[0].ttl_sec);
    assert.ok(defaultTtl > 80_000 && defaultTtl <= 86_500, `Expected ~24h session TTL, got ${defaultTtl}`);

    // 1b. rememberMe: true extends session expiry and cookie Max-Age to 30 days
    const rememberRes = await loginRoute(
      new Request('http://127.0.0.1:3000/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '127.0.0.13' },
        body: JSON.stringify({ username: 'kasir.pagi', pin: '654321', rememberMe: true }),
      })
    );
    assert.equal(rememberRes.status, 200);
    const setCookie = rememberRes.headers.get('set-cookie') || '';
    assert.match(setCookie, /Max-Age=2592000/i);
    const rememberedSessions = await client.query(
      'SELECT EXTRACT(EPOCH FROM (expires_at - NOW()))::int AS ttl_sec FROM core.sessions WHERE user_id = $1 ORDER BY expires_at DESC LIMIT 1',
      [okBody.user.id]
    );
    const rememberTtl = Number(rememberedSessions.rows[0].ttl_sec);
    assert.ok(rememberTtl > 2_500_000, `Expected ~30d session TTL, got ${rememberTtl}`);

    // 2. Wrong PIN returns 401
    const badPinRes = await loginRoute(
      new Request('http://127.0.0.1:3000/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '127.0.0.11' },
        body: JSON.stringify({ username: 'kasir.pagi', pin: '000000' }),
      })
    );
    assert.equal(badPinRes.status, 401);

    // 3. Deactivated staff returns 401
    const inactiveRes = await loginRoute(
      new Request('http://127.0.0.1:3000/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '127.0.0.12' },
        body: JSON.stringify({ username: 'kasir.nonaktif', pin: '654321' }),
      })
    );
    assert.equal(inactiveRes.status, 401);
  } finally {
    db.query = originalQuery;
    db.connect = originalConnect;
    await pg.close();
  }
});
