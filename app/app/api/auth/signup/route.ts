import * as crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { rateLimiter, getRateLimitActor } from '@/lib/rate-limiter';
import { logAudit, getClientIp, getUserAgent } from '@/lib/audit-logger';
import { signupSchema, validateRequest } from '@/lib/validation';
import { CURRENT_TERMS_VERSION } from '@/lib/saas/plans';
import {
  SESSION_DURATION_DEFAULT_SEC,
  SIGNUP_TRIAL_DAYS,
  deriveUsernameFromEmail,
  scrubIdentifierForLog,
  setSessionCookie,
  signSessionJwt,
  slugifyTenantName,
} from '@/lib/auth/session-token';

const SIGNUP_RATE_LIMIT_MAX = 5;
const SIGNUP_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const MAX_SLUG_ATTEMPTS = 5;

/**
 * Self-service SaaS merchant registration endpoint.
 * Atomically provisions a new `core.tenants` workspace (14-day trial), default `core.outlets`
 * branch, owner `core.users` account, `core.tenant_memberships` binding, and active `core.sessions`
 * cookie in a single PostgreSQL transaction.
 */
export async function POST(req: Request) {
  const ip = getClientIp(req);
  const userAgent = getUserAgent(req);

  try {
    const actorBucket = ip !== 'unknown' ? `ip:${ip}` : getRateLimitActor(req);
    const rateKey = `signup:${actorBucket}`;
    if (rateLimiter.isRateLimited(rateKey, SIGNUP_RATE_LIMIT_MAX, SIGNUP_RATE_LIMIT_WINDOW_MS)) {
      const retryAfter = rateLimiter.getTimeUntilReset(rateKey, SIGNUP_RATE_LIMIT_WINDOW_MS);
      return NextResponse.json(
        {
          error: {
            code: 'rate_limited',
            message: `Terlalu banyak percobaan pendaftaran. Coba lagi dalam ${retryAfter} detik.`,
          },
        },
        { status: 429, headers: { 'Retry-After': retryAfter.toString() } }
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json(
        { error: { code: 'invalid_json', message: 'Format permintaan tidak valid.' } },
        { status: 400 }
      );
    }

    if (
      typeof rawBody === 'object' &&
      rawBody !== null &&
      (rawBody as { acceptedTerms?: unknown }).acceptedTerms === false
    ) {
      return NextResponse.json(
        {
          error: {
            code: 'terms_not_accepted',
            message: 'Anda wajib menyetujui Syarat & Ketentuan serta Kebijakan Privasi.',
          },
        },
        { status: 400 }
      );
    }

    const validation = validateRequest(signupSchema, rawBody);
    if (!validation.success) {
      return NextResponse.json(
        { error: { code: 'validation_error', message: validation.error } },
        { status: 400 }
      );
    }

    const { fullName, storeName, email, password } = validation.data;
    const client = await db.connect();
    let inTx = false;

    try {
      await client.query('BEGIN');
      inTx = true;

      // Ensure email is not already registered (case-insensitive)
      const existingEmail = await client.query(
        'SELECT id FROM core.users WHERE LOWER(email) = $1 OR LOWER(username) = $1 LIMIT 1',
        [email]
      );
      if (existingEmail.rows.length > 0) {
        await client.query('ROLLBACK');
        inTx = false;
        return NextResponse.json(
          {
            error: {
              code: 'email_already_registered',
              message: 'Email sudah terdaftar. Silakan masuk ke akun Anda.',
            },
          },
          { status: 409 }
        );
      }

      // Reserve a unique tenant slug
      const baseSlug = slugifyTenantName(storeName);
      let tenantSlug = baseSlug;
      for (let attempt = 0; attempt < MAX_SLUG_ATTEMPTS; attempt += 1) {
        const checkSlug = await client.query(
          'SELECT 1 FROM core.tenants WHERE slug = $1 LIMIT 1',
          [tenantSlug]
        );
        if (checkSlug.rows.length === 0) break;
        tenantSlug = `${baseSlug.slice(0, 68)}-${crypto.randomBytes(3).toString('hex')}`;
      }

      // Reserve a unique internal username derived from email local-part
      const baseUsername = deriveUsernameFromEmail(email);
      let username = baseUsername;
      for (let attempt = 0; attempt < MAX_SLUG_ATTEMPTS; attempt += 1) {
        const checkUser = await client.query(
          'SELECT 1 FROM core.users WHERE LOWER(username) = $1 LIMIT 1',
          [username.toLowerCase()]
        );
        if (checkUser.rows.length === 0) break;
        username = `${baseUsername.slice(0, 41)}_${crypto.randomBytes(3).toString('hex')}`;
      }

      const tenantId = crypto.randomUUID();
      const outletId = crypto.randomUUID();
      const userId = crypto.randomUUID();
      const trialEndsAt = new Date(Date.now() + SIGNUP_TRIAL_DAYS * 24 * 60 * 60 * 1000);

      await client.query(
        `INSERT INTO core.tenants (
           id, slug, name, plan_tier, status, trial_ends_at, terms_accepted_at, terms_version
         )
         VALUES ($1, $2, $3, 'starter', 'trial', $4, now(), $5)`,
        [tenantId, tenantSlug, storeName, trialEndsAt.toISOString(), CURRENT_TERMS_VERSION]
      );

      await client.query(
        `INSERT INTO core.outlets (
           id, tenant_id, name, subtitle, is_default, is_active,
           receipt_paper_width, split_payment_enabled, transfer_payment_enabled
         )
         VALUES ($1, $2, $3, 'Sistem Kasir & Operasional', true, true, 58, true, false)`,
        [outletId, tenantId, storeName]
      );

      await client.query(
        `INSERT INTO core.users (id, username, email, pin_hash, full_name, role, is_active)
         VALUES ($1, $2, $3, crypt($4, gen_salt('bf', 12)), $5, 'owner', true)`,
        [userId, username, email, password, fullName]
      );

      await client.query(
        `INSERT INTO core.tenant_memberships (tenant_id, user_id, outlet_id, role, is_active)
         VALUES ($1, $2, NULL, 'owner', true)`,
        [tenantId, userId]
      );

      const signed = signSessionJwt(
        {
          sub: userId,
          username,
          full_name: fullName,
          role: 'owner',
          tenant_id: tenantId,
          outlet_id: outletId,
        },
        SESSION_DURATION_DEFAULT_SEC
      );

      await client.query(
        `INSERT INTO core.sessions (token_hash, user_id, tenant_id, outlet_id, expires_at)
         VALUES ($1, $2, $3, $4, to_timestamp($5))`,
        [signed.tokenHash, userId, tenantId, outletId, signed.exp]
      );

      await client.query('COMMIT');
      inTx = false;

      void logAudit({
        tenant_id: tenantId,
        user_id: userId,
        action: 'tenant_signup',
        resource_type: 'tenant',
        resource_id: tenantId,
        ip_address: ip,
        user_agent: userAgent,
        status: 'success',
        metadata: {
          tenant_slug: tenantSlug,
          email_masked: scrubIdentifierForLog(email),
        },
      });

      const res = NextResponse.json(
        {
          user: {
            id: userId,
            username,
            email,
            full_name: fullName,
            role: 'owner',
            tenant_id: tenantId,
            outlet_id: outletId,
            tenant_name: storeName,
            tenant_slug: tenantSlug,
            outlet_name: storeName,
            trial_ends_at: trialEndsAt.toISOString(),
          },
        },
        { status: 201 }
      );

      setSessionCookie(res, req, signed.token, SESSION_DURATION_DEFAULT_SEC);
      return res;
    } catch (txErr) {
      if (inTx) {
        await client.query('ROLLBACK').catch(() => {});
      }
      const pgErr = txErr as { code?: string; constraint?: string; detail?: string };
      if (pgErr?.code === '23505') {
        const conflictTarget = `${pgErr.constraint ?? ''} ${pgErr.detail ?? ''}`.toLowerCase();
        if (conflictTarget.includes('email')) {
          return NextResponse.json(
            {
              error: {
                code: 'email_already_registered',
                message: 'Email sudah terdaftar. Silakan masuk ke akun Anda.',
              },
            },
            { status: 409 }
          );
        }
        if (conflictTarget.includes('slug')) {
          return NextResponse.json(
            {
              error: {
                code: 'slug_conflict',
                message: 'Nama usaha sedang diproses/bentrok. Coba klik Daftar sekali lagi.',
              },
            },
            { status: 409 }
          );
        }
        if (conflictTarget.includes('username')) {
          return NextResponse.json(
            {
              error: {
                code: 'username_conflict',
                message: 'Username otomatis bentrok. Silakan coba daftar kembali.',
              },
            },
            { status: 409 }
          );
        }
        return NextResponse.json(
          {
            error: {
              code: 'conflict',
              message: 'Data pendaftaran bentrok. Silakan coba kembali.',
            },
          },
          { status: 409 }
        );
      }
      throw txErr;
    } finally {
      client.release();
    }
  } catch (err) {
    console.error('Signup API error:', err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: { code: 'internal_error', message: 'Gagal mendaftarkan akun usaha. Coba kembali.' } },
      { status: 500 }
    );
  }
}
