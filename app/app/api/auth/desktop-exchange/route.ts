import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '@/lib/db';
import { rateLimiter, getRateLimitActor } from '@/lib/rate-limiter';
import { getClientIp, getUserAgent, logAudit } from '@/lib/audit-logger';
import { apiError } from '@/lib/api/response';
import {
  resolveLoginSessionDurationSec,
  setSessionCookie,
  signSessionJwt,
} from '@/lib/auth/session-token';
import { DEFAULT_GRACE_DAYS, evaluateTenantSubscription } from '@/lib/saas/plans';

const EXCHANGE_RATE_LIMIT_MAX = 15;
const EXCHANGE_RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const MIN_CODE_LENGTH = 32;
const MAX_CODE_LENGTH = 128;

const exchangeSchema = z.object({
  code: z.string().trim().min(MIN_CODE_LENGTH).max(MAX_CODE_LENGTH),
});

interface GrantLookupRow {
  id: string;
  user_id: string;
  tenant_id: string;
  outlet_id: string;
  session_family_id: string;
  is_usable: boolean;
  family_active: boolean;
  username: string;
  email: string | null;
  full_name: string;
  user_is_active: boolean;
  membership_role: string;
  membership_is_active: boolean;
  tenant_name: string;
  tenant_slug: string;
  plan_tier: string;
  tenant_status: string;
  trial_ends_at: string | Date | null;
  subscription_ends_at: string | Date | null;
  grace_days: number | null;
  outlet_name: string;
  outlet_is_active: boolean;
  session_duration_hours: number | null;
}

function hashGrantCode(code: string): string {
  return createHash('sha256').update(code, 'utf8').digest('hex');
}

/**
 * Atomically exchanges a single-use opaque desktop grant code for an HttpOnly `pos_session`
 * cookie sharing the exact `session_family_id` of the originating WebView login.
 * Rate-limited to 15 attempts per 5 minutes per IP/actor.
 *
 * @param req - Public POST request with `{ code }`.
 * @returns Combined `/api/auth/login` + `/api/auth/me` JSON payload plus `Set-Cookie: pos_session=...`.
 */
export async function POST(req: Request) {
  const ip = getClientIp(req);
  const userAgent = getUserAgent(req);
  const actorBucket = ip !== 'unknown' ? `ip:${ip}` : getRateLimitActor(req);
  const rateLimitKey = `desktop_exchange:${actorBucket}`;

  if (rateLimiter.isRateLimited(rateLimitKey, EXCHANGE_RATE_LIMIT_MAX, EXCHANGE_RATE_LIMIT_WINDOW_MS)) {
    const retryAfter = rateLimiter.getTimeUntilReset(rateLimitKey, EXCHANGE_RATE_LIMIT_WINDOW_MS);
    return NextResponse.json(
      {
        error: {
          code: 'rate_limited',
          message: `Terlalu banyak percobaan pertukaran sesi desktop. Coba lagi dalam ${retryAfter} detik.`,
        },
      },
      {
        status: 429,
        headers: { 'Retry-After': retryAfter.toString() },
      }
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return apiError('invalid_json', 'Format permintaan tidak valid.', 400);
  }

  const parsed = exchangeSchema.safeParse(rawBody);
  if (!parsed.success) {
    return apiError('invalid_grant', 'Kode autentikasi desktop tidak valid atau kedaluwarsa.', 401);
  }

  const codeHash = hashGrantCode(parsed.data.code);
  const client = await db.connect();
  let inTx = false;

  try {
    await client.query('BEGIN');
    inTx = true;

    const grantRes = await client.query<GrantLookupRow>(
      `SELECT
         g.id,
         g.user_id,
         g.tenant_id,
         g.outlet_id,
         g.session_family_id,
         (g.used_at IS NULL AND g.expires_at > now()) AS is_usable,
         EXISTS (
           SELECT 1
           FROM core.sessions s
           WHERE s.session_family_id = g.session_family_id
             AND s.user_id = g.user_id
             AND s.tenant_id = g.tenant_id
             AND s.outlet_id = g.outlet_id
             AND s.expires_at > now()
         ) AS family_active,
         u.username,
         u.email,
         u.full_name,
         u.is_active AS user_is_active,
         m.role AS membership_role,
         m.is_active AS membership_is_active,
         t.name AS tenant_name,
         t.slug AS tenant_slug,
         t.plan_tier,
         t.status AS tenant_status,
         t.trial_ends_at,
         t.subscription_ends_at,
         t.grace_days,
         o.name AS outlet_name,
         o.is_active AS outlet_is_active,
         COALESCE(o.session_duration_hours, 24) AS session_duration_hours
       FROM core.desktop_auth_grants g
       JOIN core.users u ON u.id = g.user_id
       JOIN core.tenant_memberships m ON m.user_id = g.user_id AND m.tenant_id = g.tenant_id
       JOIN core.tenants t ON t.id = g.tenant_id
       JOIN core.outlets o ON o.id = g.outlet_id AND o.tenant_id = g.tenant_id
       WHERE g.token_hash = $1
       FOR UPDATE OF g`,
      [codeHash]
    );

    const row = grantRes.rows[0];
    if (
      !row ||
      !row.is_usable ||
      !row.family_active ||
      !row.user_is_active ||
      !row.membership_is_active ||
      !row.outlet_is_active ||
      !['active', 'trial', 'suspended'].includes(row.tenant_status) ||
      (row.tenant_status === 'suspended' && row.membership_role !== 'owner')
    ) {
      await client.query('ROLLBACK');
      inTx = false;
      void logAudit({
        tenant_id: row?.tenant_id ?? null,
        user_id: row?.user_id,
        action: 'desktop_grant_exchange_failed',
        resource_type: 'desktop_auth_grant',
        resource_id: row?.id,
        ip_address: ip,
        user_agent: userAgent,
        status: 'failed',
        error_message: 'Invalid, expired, replayed, or inactive grant',
      });
      return apiError('invalid_grant', 'Kode autentikasi desktop tidak valid atau kedaluwarsa.', 401);
    }

    const subscription = evaluateTenantSubscription({
      status: row.tenant_status,
      plan_tier: row.plan_tier,
      trial_ends_at: row.trial_ends_at,
      subscription_ends_at: row.subscription_ends_at,
      grace_days: row.grace_days != null ? Number(row.grace_days) : null,
    });

    if (!subscription.access_allowed && row.membership_role !== 'owner') {
      await client.query('ROLLBACK');
      inTx = false;
      return apiError(
        'subscription_expired',
        'Masa uji coba atau langganan toko Anda telah berakhir. Hubungi admin Fahinex untuk perpanjangan.',
        402
      );
    }

    await client.query('UPDATE core.desktop_auth_grants SET used_at = now() WHERE id = $1', [
      row.id,
    ]);

    const sessionDurationSec = resolveLoginSessionDurationSec({
      sessionDurationHours: Number(row.session_duration_hours ?? 24),
      rememberMeEnabled: false,
      rememberMe: false,
    });

    const signed = signSessionJwt(
      {
        sub: row.user_id,
        username: row.username,
        full_name: row.full_name,
        role: row.membership_role,
        tenant_id: row.tenant_id,
        outlet_id: row.outlet_id,
      },
      sessionDurationSec
    );

    await client.query(
      `INSERT INTO core.sessions
         (token_hash, user_id, tenant_id, outlet_id, session_family_id, expires_at)
       VALUES ($1, $2, $3, $4, $5, to_timestamp($6))`,
      [signed.tokenHash, row.user_id, row.tenant_id, row.outlet_id, row.session_family_id, signed.exp]
    );

    await client.query('COMMIT');
    inTx = false;

    void logAudit({
      tenant_id: row.tenant_id,
      user_id: row.user_id,
      action: 'desktop_grant_exchanged',
      resource_type: 'desktop_auth_grant',
      resource_id: row.id,
      ip_address: ip,
      user_agent: userAgent,
      status: 'success',
      metadata: {
        outlet_id: row.outlet_id,
        role: row.membership_role,
      },
    });

    const userPayload = {
      id: row.user_id,
      username: row.username,
      email: row.email ?? null,
      full_name: row.full_name,
      role: row.membership_role,
      tenant_id: row.tenant_id,
      outlet_id: row.outlet_id,
      tenant_name: row.tenant_name,
      outlet_name: row.outlet_name,
    };

    const res = NextResponse.json(
      {
        ok: true,
        user: userPayload,
        ...userPayload,
        tenant_slug: row.tenant_slug,
        plan_tier: row.plan_tier,
        tenant_status: row.tenant_status,
        trial_ends_at: row.trial_ends_at ?? null,
        subscription_ends_at: row.subscription_ends_at ?? null,
        grace_days: row.grace_days != null ? Number(row.grace_days) : DEFAULT_GRACE_DAYS,
        subscription,
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );

    setSessionCookie(res, req, signed.token, sessionDurationSec);
    return res;
  } catch (err) {
    if (inTx) {
      await client.query('ROLLBACK').catch(() => {});
    }
    console.error('POST /api/auth/desktop-exchange error:', err instanceof Error ? err.message : err);
    return apiError('internal_error', 'Gagal menukar kode autentikasi desktop.', 500);
  } finally {
    client.release();
  }
}
