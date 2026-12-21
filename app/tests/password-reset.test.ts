import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { migrate } from '../scripts/migrate.mjs';
import { db } from '../lib/db';
import { DEFAULT_OUTLET_ID, DEFAULT_TENANT_ID } from '../lib/tenant';
import {
  RESET_TOKEN_TTL_MINUTES,
  generateResetTokenPair,
  hashResetToken,
  issuePasswordResetToken,
  resolvePublicAppUrl,
  sendResetEmailIfConfigured,
} from '../lib/auth/password-reset';
import { POST as forgotPasswordRoute } from '../app/api/auth/forgot-password/route';
import { POST as resetPasswordRoute } from '../app/api/auth/reset-password/route';

test('password-reset pure helpers enforce hashing, TTL, URL resolution, and safe email fallback', async () => {
  assert.equal(RESET_TOKEN_TTL_MINUTES, 15);

  const now = new Date('2026-12-21T10:00:00.000Z');
  const pair1 = generateResetTokenPair(now);
  const pair2 = generateResetTokenPair(now);

  assert.notEqual(pair1.rawToken, pair2.rawToken);
  assert.match(pair1.rawToken, /^[A-Za-z0-9_-]{43}$/);
  assert.match(pair1.tokenHash, /^[0-9a-f]{64}$/);
  assert.equal(hashResetToken(pair1.rawToken), pair1.tokenHash);
  assert.equal(
    pair1.expiresAt.getTime() - now.getTime(),
    RESET_TOKEN_TTL_MINUTES * 60 * 1000
  );

  const prevAppUrl = process.env.APP_PUBLIC_URL;
  const prevResendKey = process.env.RESEND_API_KEY;
  const prevEmailFrom = process.env.EMAIL_FROM;
  const prevFetch = globalThis.fetch;

  try {
    process.env.APP_PUBLIC_URL = 'https://pos.fahinex.com///';
    assert.equal(resolvePublicAppUrl(), 'https://pos.fahinex.com');

    delete process.env.APP_PUBLIC_URL;
    assert.equal(
      resolvePublicAppUrl(new Request('https://kasir.example.id/api/auth/forgot-password')),
      'https://kasir.example.id'
    );

    delete process.env.RESEND_API_KEY;
    delete process.env.EMAIL_FROM;
    const skipped = await sendResetEmailIfConfigured({
      to: 'owner@example.com',
      fullName: 'Budi',
      resetUrl: 'https://pos.fahinex.com/reset-password?token=secret123',
    });
    assert.deepEqual(skipped, { sent: false, provider: 'none' });

    process.env.RESEND_API_KEY = 're_test_key';
    process.env.EMAIL_FROM = 'noreply@fahinex.com';
    let capturedUrl = '';
    let capturedAuth = '';
    globalThis.fetch = (async (input: URL | RequestInfo, init?: RequestInit) => {
      capturedUrl = String(input);
      const headers = new Headers(init?.headers);
      capturedAuth = headers.get('authorization') || '';
      return new Response(JSON.stringify({ id: 'email_123' }), { status: 200 });
    }) as typeof fetch;

    const sent = await sendResetEmailIfConfigured({
      to: 'owner@example.com',
      fullName: 'Budi <Owner>',
      resetUrl: 'https://pos.fahinex.com/reset-password?token=abc',
    });
    assert.deepEqual(sent, { sent: true, provider: 'resend' });
    assert.equal(capturedUrl, 'https://api.resend.com/emails');
    assert.equal(capturedAuth, 'Bearer re_test_key');
  } finally {
    if (prevAppUrl === undefined) delete process.env.APP_PUBLIC_URL;
    else process.env.APP_PUBLIC_URL = prevAppUrl;
    if (prevResendKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = prevResendKey;
    if (prevEmailFrom === undefined) delete process.env.EMAIL_FROM;
    else process.env.EMAIL_FROM = prevEmailFrom;
    globalThis.fetch = prevFetch;
  }
});

test('forgot-password and reset-password enforce anti-enumeration, reissue invalidation, expiry, single-use, crypt update, and session revocation', async () => {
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

  const prevResendKey = process.env.RESEND_API_KEY;
  const prevEmailFrom = process.env.EMAIL_FROM;
  const prevTrustProxy = process.env.TRUST_PROXY_HEADERS;
  delete process.env.RESEND_API_KEY;
  delete process.env.EMAIL_FROM;
  process.env.TRUST_PROXY_HEADERS = 'true';

  try {
    await pg.exec(
      "DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='pos_admin') THEN CREATE ROLE pos_admin; END IF; END $$;"
    );
    await pg.exec(await readFile('../db/init/001_schema.sql', 'utf8'));
    await pg.exec(await readFile('../db/init/002_local_master_products.sql', 'utf8'));
    await migrate(client, path.resolve('migrations'));

    const targetUserId = randomUUID();
    const otherUserId = randomUUID();
    await client.query(
      `INSERT INTO core.users (id, username, email, pin_hash, full_name, role, is_active)
       VALUES
         ($1, 'owner.reset', 'owner.reset@example.com', crypt('OldPass123', gen_salt('bf', 10)), 'Pemilik Reset', 'owner', true),
         ($2, 'kasir.lain', 'kasir.lain@example.com', crypt('KeepPass123', gen_salt('bf', 10)), 'Kasir Lain', 'cashier', true)`,
      [targetUserId, otherUserId]
    );
    await client.query(
      `INSERT INTO core.tenant_memberships (tenant_id, user_id, outlet_id, role, is_active)
       VALUES
         ($1, $2, $3, 'owner', true),
         ($1, $4, $3, 'cashier', true)`,
      [DEFAULT_TENANT_ID, targetUserId, DEFAULT_OUTLET_ID, otherUserId]
    );

    // Seed two active sessions for target user + one for another user
    await client.query(
      `INSERT INTO core.sessions (token_hash, user_id, tenant_id, outlet_id, expires_at)
       VALUES
         ($1, $2, $4, $5, now() + interval '1 day'),
         ($3, $2, $4, $5, now() + interval '1 day'),
         ($6, $7, $4, $5, now() + interval '1 day')`,
      [
        'a'.repeat(64),
        targetUserId,
        'b'.repeat(64),
        DEFAULT_TENANT_ID,
        DEFAULT_OUTLET_ID,
        'c'.repeat(64),
        otherUserId,
      ]
    );

    // 1. Unknown email returns neutral 200 and creates zero tokens
    const unknownRes = await forgotPasswordRoute(
      new Request('http://127.0.0.1:3000/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.1' },
        body: JSON.stringify({ email: 'tidakada@example.com' }),
      })
    );
    assert.equal(unknownRes.status, 200);
    const unknownBody = await unknownRes.json();
    assert.equal(unknownBody.ok, true);
    assert.equal(
      unknownBody.message,
      'Jika email atau akun terdaftar dan aktif, tautan reset telah dikirim.'
    );
    const afterUnknown = await client.query('SELECT id FROM core.password_reset_tokens');
    assert.equal(afterUnknown.rows.length, 0);

    // 2. Existing active user gets neutral 200 and hashed token row + audit log (never raw token)
    const knownRes = await forgotPasswordRoute(
      new Request('http://127.0.0.1:3000/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.2' },
        body: JSON.stringify({ email: 'Owner.Reset@Example.com' }),
      })
    );
    assert.equal(knownRes.status, 200);
    const knownBody = await knownRes.json();
    assert.deepEqual(knownBody, unknownBody);

    const tokenRowsAfterForgot = await client.query(
      'SELECT id, token_hash, used_at FROM core.password_reset_tokens WHERE user_id = $1',
      [targetUserId]
    );
    assert.equal(tokenRowsAfterForgot.rows.length, 1);
    assert.equal(tokenRowsAfterForgot.rows[0].used_at, null);
    assert.match(String(tokenRowsAfterForgot.rows[0].token_hash), /^[0-9a-f]{64}$/);

    const reqAudit = await client.query(
      `SELECT action, status, metadata FROM core.audit_logs
       WHERE user_id = $1 AND action = 'password_reset_request'`,
      [targetUserId]
    );
    assert.equal(reqAudit.rows.length, 1);
    assert.equal(reqAudit.rows[0].status, 'success');

    // 3. Reissue invalidates prior unused token
    const firstIssued = await issuePasswordResetToken(client, {
      userId: targetUserId,
      tenantId: DEFAULT_TENANT_ID,
      requestedBy: 'self',
    });
    const secondIssued = await issuePasswordResetToken(client, {
      userId: targetUserId,
      tenantId: DEFAULT_TENANT_ID,
      requestedBy: 'platform_admin',
    });

    const firstTokenRow = await client.query(
      'SELECT used_at FROM core.password_reset_tokens WHERE token_hash = $1',
      [hashResetToken(firstIssued.rawToken)]
    );
    assert.ok(firstTokenRow.rows[0].used_at, 'Prior token must be marked used on reissue');

    const oldTokenResetRes = await resetPasswordRoute(
      new Request('http://127.0.0.1:3000/api/auth/reset-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.3' },
        body: JSON.stringify({ token: firstIssued.rawToken, newPassword: 'NewPassword99' }),
      })
    );
    assert.equal(oldTokenResetRes.status, 400);

    // 4. Expired token is rejected
    const expiredIssued = await issuePasswordResetToken(client, {
      userId: targetUserId,
      tenantId: DEFAULT_TENANT_ID,
      requestedBy: 'self',
      now: new Date(Date.now() - 30 * 60 * 1000),
    });
    const expiredRes = await resetPasswordRoute(
      new Request('http://127.0.0.1:3000/api/auth/reset-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.4' },
        body: JSON.stringify({ token: expiredIssued.rawToken, newPassword: 'NewPassword99' }),
      })
    );
    assert.equal(expiredRes.status, 400);

    // Re-issue a fresh valid token for weak-password & happy-path checks
    const freshIssued = await issuePasswordResetToken(client, {
      userId: targetUserId,
      tenantId: DEFAULT_TENANT_ID,
      requestedBy: 'self',
    });
    const priorSecondUsed = await client.query(
      'SELECT used_at FROM core.password_reset_tokens WHERE token_hash = $1',
      [hashResetToken(secondIssued.rawToken)]
    );
    assert.ok(priorSecondUsed.rows[0].used_at, 'Second token must be invalidated by fresh reissue');

    // 5. Weak password returns 400 and does NOT consume the valid token
    const weakRes = await resetPasswordRoute(
      new Request('http://127.0.0.1:3000/api/auth/reset-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.5' },
        body: JSON.stringify({ token: freshIssued.rawToken, newPassword: 'onlyletters' }),
      })
    );
    assert.equal(weakRes.status, 400);

    // 6. Valid reset updates pin_hash (crypt check), marks used_at, revokes ONLY target user sessions
    const okResetRes = await resetPasswordRoute(
      new Request('http://127.0.0.1:3000/api/auth/reset-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.6' },
        body: JSON.stringify({ token: freshIssued.rawToken, newPassword: 'FreshPassword2026' }),
      })
    );
    assert.equal(okResetRes.status, 200);
    const okResetBody = await okResetRes.json();
    assert.equal(okResetBody.ok, true);

    const pwCheck = await client.query(
      `SELECT
         (crypt('FreshPassword2026', pin_hash) = pin_hash) AS new_valid,
         (crypt('OldPass123', pin_hash) = pin_hash) AS old_valid
       FROM core.users WHERE id = $1`,
      [targetUserId]
    );
    assert.equal(pwCheck.rows[0].new_valid, true);
    assert.equal(pwCheck.rows[0].old_valid, false);

    const targetSessions = await client.query(
      'SELECT token_hash FROM core.sessions WHERE user_id = $1',
      [targetUserId]
    );
    assert.equal(targetSessions.rows.length, 0, 'All active sessions for reset user must be revoked');

    const otherSessions = await client.query(
      'SELECT token_hash FROM core.sessions WHERE user_id = $1',
      [otherUserId]
    );
    assert.equal(otherSessions.rows.length, 1, 'Other users sessions must remain untouched');

    // 7. Single-use enforcement: reusing the consumed token fails with 400
    const replayRes = await resetPasswordRoute(
      new Request('http://127.0.0.1:3000/api/auth/reset-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.7' },
        body: JSON.stringify({ token: freshIssued.rawToken, newPassword: 'AnotherPassword9' }),
      })
    );
    assert.equal(replayRes.status, 400);

    // 8. Audit trail records password_reset_complete without leaking raw token or password
    const completeAudit = await client.query(
      `SELECT status, metadata FROM core.audit_logs
       WHERE user_id = $1 AND action = 'password_reset_complete' AND status = 'success'`,
      [targetUserId]
    );
    assert.equal(completeAudit.rows.length, 1);
    const metaString = JSON.stringify(completeAudit.rows[0].metadata);
    assert.ok(!metaString.includes(freshIssued.rawToken), 'Audit log must not contain raw token');
    assert.ok(!metaString.includes('FreshPassword2026'), 'Audit log must not contain password');
    assert.equal((completeAudit.rows[0].metadata as { revoked_sessions?: number }).revoked_sessions, 2);
  } finally {
    if (prevResendKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = prevResendKey;
    if (prevEmailFrom === undefined) delete process.env.EMAIL_FROM;
    else process.env.EMAIL_FROM = prevEmailFrom;
    if (prevTrustProxy === undefined) delete process.env.TRUST_PROXY_HEADERS;
    else process.env.TRUST_PROXY_HEADERS = prevTrustProxy;
    db.query = originalQuery;
    db.connect = originalConnect;
    await pg.close();
  }
});
