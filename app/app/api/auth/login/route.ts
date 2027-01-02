import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { db as pool } from '@/lib/db';
import { rateLimiter, RATE_LIMITS, getRateLimitActor } from '@/lib/rate-limiter';
import { logAudit, getClientIp, getUserAgent } from '@/lib/audit-logger';
import { validateRequest, loginSchema } from '@/lib/validation';
import { DEFAULT_OUTLET_ID, DEFAULT_TENANT_ID } from '@/lib/tenant';
import {
  resolveLoginSessionDurationSec,
  scrubIdentifierForLog,
  setSessionCookie,
  signSessionJwt,
} from '@/lib/auth/session-token';
import { evaluateTenantSubscription } from '@/lib/saas/plans';

const DUMMY_PASSWORD_HASH = '$2a$12$e8Y5lqfQvM1wS5YgC6eIquP9lC6dC0x7.hEaL1lG6qJ2bC8kL4e2G';
const IP_RATE_LIMIT_MAX = 15;
const DEFAULT_SESSION_DURATION_HOURS = 24;

interface MembershipLookupRow {
  tenant_id: string;
  assigned_outlet_ref: string | null;
  membership_is_active: boolean;
  membership_role: string;
  tenant_name: string;
  tenant_slug: string;
  plan_tier: string | null;
  tenant_status: string | null;
  trial_ends_at: string | Date | null;
  subscription_ends_at: string | Date | null;
  grace_days: number | null;
  assigned_outlet_id: string | null;
  assigned_outlet_active: boolean | null;
  assigned_outlet_name: string | null;
  assigned_session_duration_hours: number | null;
  default_outlet_id: string | null;
  default_outlet_active: boolean | null;
  default_outlet_name: string | null;
  default_session_duration_hours: number | null;
}

interface ResolvedMembershipOutlet {
  outletId: string | null;
  outletActive: boolean;
  outletName: string;
  sessionDurationHours: number;
}

function resolveMembershipOutlet(row: MembershipLookupRow): ResolvedMembershipOutlet {
  // OWASP A01: never silently fall back to the default outlet when a staff assignment exists.
  if (row.assigned_outlet_ref !== null) {
    const active = row.assigned_outlet_id !== null && row.assigned_outlet_active === true;
    return {
      outletId: row.assigned_outlet_id,
      outletActive: active,
      outletName: row.assigned_outlet_name ?? '',
      sessionDurationHours: Number(row.assigned_session_duration_hours ?? DEFAULT_SESSION_DURATION_HOURS),
    };
  }
  const active = row.default_outlet_id !== null && row.default_outlet_active === true;
  return {
    outletId: row.default_outlet_id,
    outletActive: active,
    outletName: row.default_outlet_name ?? '',
    sessionDurationHours: Number(row.default_session_duration_hours ?? DEFAULT_SESSION_DURATION_HOURS),
  };
}

function isMembershipUsable(row: MembershipLookupRow): boolean {
  const statusAllowed =
    row.tenant_status === 'active' ||
    row.tenant_status === 'trial' ||
    (row.tenant_status === 'suspended' && row.membership_role === 'owner');
  return row.membership_is_active === true && statusAllowed && resolveMembershipOutlet(row).outletActive;
}

async function queryUserMemberships(userId: string): Promise<MembershipLookupRow[]> {
  const res = await pool.query<MembershipLookupRow>(
    `SELECT
       m.tenant_id,
       m.outlet_id AS assigned_outlet_ref,
       m.is_active AS membership_is_active,
       m.role AS membership_role,
       t.name AS tenant_name,
       t.slug AS tenant_slug,
       t.plan_tier,
       t.status AS tenant_status,
       t.trial_ends_at,
       t.subscription_ends_at,
       t.grace_days,
       mo.id AS assigned_outlet_id,
       mo.is_active AS assigned_outlet_active,
       mo.name AS assigned_outlet_name,
       mo.session_duration_hours AS assigned_session_duration_hours,
       o.id AS default_outlet_id,
       o.is_active AS default_outlet_active,
       o.name AS default_outlet_name,
       o.session_duration_hours AS default_session_duration_hours
     FROM core.tenant_memberships m
     JOIN core.tenants t ON t.id = m.tenant_id
     LEFT JOIN core.outlets mo ON mo.id = m.outlet_id AND mo.tenant_id = m.tenant_id
     LEFT JOIN core.outlets o ON o.tenant_id = m.tenant_id AND o.is_default = true
     WHERE m.user_id = $1
     ORDER BY m.created_at ASC`,
    [userId]
  );
  return res.rows;
}

export async function POST(req: Request) {
  const ip = getClientIp(req);
  const userAgent = getUserAgent(req);

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { error: { code: 'invalid_json', message: 'Format permintaan tidak valid.' } },
      { status: 400 }
    );
  }

  try {
    const validation = validateRequest(loginSchema, body);

    if (!validation.success) {
      await logAudit({
        action: 'login_failed',
        ip_address: ip,
        user_agent: userAgent,
        status: 'failed',
        error_message: validation.error,
      });
      return NextResponse.json(
        { error: { code: 'validation_error', message: validation.error } },
        { status: 400 }
      );
    }

    const { username, pin } = validation.data;
    const normalizedUsername = username.trim().toLowerCase();

    // 1. Client/IP rate limit (15 attempts per 5 mins) without collapsing LAN terminals into ip:unknown
    const actorBucket = ip !== 'unknown' ? `ip:${ip}` : getRateLimitActor(req);
    const ipRateLimitKey = `login:${actorBucket}`;
    if (rateLimiter.isRateLimited(ipRateLimitKey, IP_RATE_LIMIT_MAX, RATE_LIMITS.LOGIN.windowMs)) {
      const retryAfter = rateLimiter.getTimeUntilReset(ipRateLimitKey, RATE_LIMITS.LOGIN.windowMs);
      await logAudit({
        action: 'login_failed',
        ip_address: ip,
        user_agent: userAgent,
        status: 'failed',
        error_message: 'IP rate limit exceeded',
        metadata: { identifier: scrubIdentifierForLog(username) },
      });
      return NextResponse.json(
        {
          error: {
            code: 'rate_limited',
            message: `Terlalu banyak percobaan dari IP ini. Tunggu ${retryAfter} detik.`,
          },
        },
        {
          status: 429,
          headers: { 'Retry-After': retryAfter.toString() },
        }
      );
    }

    // 2. Account-specific rate limit (5 attempts per 5 mins)
    const rateLimitKey = `login:account:${normalizedUsername}`;
    if (rateLimiter.isRateLimited(rateLimitKey, RATE_LIMITS.LOGIN.limit, RATE_LIMITS.LOGIN.windowMs)) {
      const retryAfter = rateLimiter.getTimeUntilReset(rateLimitKey, RATE_LIMITS.LOGIN.windowMs);
      await logAudit({
        action: 'login_failed',
        ip_address: ip,
        user_agent: userAgent,
        status: 'failed',
        error_message: 'User rate limit exceeded',
        metadata: { identifier: scrubIdentifierForLog(username) },
      });
      return NextResponse.json(
        {
          error: {
            code: 'rate_limited',
            message: `Terlalu banyak percobaan untuk akun ini. Coba lagi dalam ${retryAfter} detik.`,
          },
        },
        {
          status: 429,
          headers: { 'Retry-After': retryAfter.toString() },
        }
      );
    }

    // Always perform exactly one expensive comparison, including unknown accounts.
    // Supports both legacy username and SaaS owner email login.
    const lookup = await pool.query(
      'SELECT id, username, email, full_name, role, pin_hash, is_active FROM core.users WHERE LOWER(username) = $1 OR LOWER(email) = $1 LIMIT 1',
      [normalizedUsername]
    );
    const candidate = lookup.rows[0];
    const verified = await pool.query('SELECT crypt($1,$2) = $2 AS valid', [
      pin,
      candidate?.pin_hash || DUMMY_PASSWORD_HASH,
    ]);

    if (!candidate || !verified.rows[0].valid) {
      const remaining = rateLimiter.getRemainingAttempts(
        rateLimitKey,
        RATE_LIMITS.LOGIN.limit,
        RATE_LIMITS.LOGIN.windowMs
      );

      await logAudit({
        action: 'login_failed',
        ip_address: ip,
        user_agent: userAgent,
        status: 'failed',
        error_message: 'Invalid credentials',
        metadata: { identifier: scrubIdentifierForLog(username), remaining_attempts: remaining },
      });

      return NextResponse.json(
        {
          error: {
            code: 'invalid_credentials',
            message: `Username/email atau password salah. Pastikan akun sudah terdaftar atau daftar gratis.${remaining <= 2 && remaining > 0 ? ` Sisa percobaan: ${remaining} kali.` : ''}`,
          },
        },
        {
          status: 401,
          headers: {
            'X-RateLimit-Remaining': remaining.toString(),
          },
        }
      );
    }

    // Reveal disabled state only after valid credential proof (prevents account enumeration CWE-204).
    if (!candidate.is_active) {
      await logAudit({
        user_id: candidate.id,
        action: 'login_failed',
        ip_address: ip,
        user_agent: userAgent,
        status: 'failed',
        error_message: 'account_inactive',
        metadata: { username: candidate.username },
      });
      return NextResponse.json(
        {
          error: {
            code: 'account_disabled',
            message: 'Akun Anda dinonaktifkan. Hubungi pemilik atau admin toko.',
          },
        },
        { status: 403 }
      );
    }

    const user = candidate;

    // Fetch memberships without SQL status filters so we can classify failures accurately.
    let membershipRows = await queryUserMemberships(user.id);
    if (membershipRows.length === 0 && process.env.REQUIRE_EXPLICIT_TENANT_MEMBERSHIP !== 'true') {
      // Single-store legacy compatibility: only attach users with zero membership rows at all.
      const defaultRole =
        user.role === 'owner'
          ? 'owner'
          : user.role === 'admin'
          ? 'admin'
          : user.role === 'warehouse'
          ? 'warehouse'
          : 'cashier';
      await pool.query(
        `INSERT INTO core.tenant_memberships (tenant_id, user_id, outlet_id, role, is_active)
         VALUES ($1, $2, $3, $4, true)
         ON CONFLICT (tenant_id, user_id) DO NOTHING`,
        [DEFAULT_TENANT_ID, user.id, defaultRole === 'owner' ? null : DEFAULT_OUTLET_ID, defaultRole]
      );
      membershipRows = await queryUserMemberships(user.id);
    }

    const membership = membershipRows.find(isMembershipUsable);
    if (!membership) {
      let code = 'no_tenant_membership';
      let message = 'Akun belum terhubung ke toko mana pun.';

      if (membershipRows.length > 0) {
        const primary = membershipRows[0];
        if (!primary.membership_is_active) {
          code = 'membership_inactive';
          message = 'Keanggotaan akun Anda di toko ini sedang dinonaktifkan. Hubungi pemilik toko.';
        } else if (primary.tenant_status === 'archived') {
          code = 'tenant_archived';
          message = 'Akun toko ini telah ditutup/diarsipkan.';
        } else if (primary.tenant_status === 'suspended' && primary.membership_role !== 'owner') {
          code = 'tenant_suspended';
          message = 'Toko sedang ditangguhkan sementara. Hubungi pemilik toko atau admin Fahinex.';
        } else {
          code = 'outlet_inactive';
          message = 'Cabang yang ditugaskan ke akun Anda sedang nonaktif. Hubungi pemilik toko.';
        }
      }

      await logAudit({
        user_id: user.id,
        action: 'login_failed',
        ip_address: ip,
        user_agent: userAgent,
        status: 'failed',
        error_message: code,
        metadata: { username: user.username },
      });
      return NextResponse.json({ error: { code, message } }, { status: 403 });
    }

    const resolvedOutlet = resolveMembershipOutlet(membership);
    const subscription = evaluateTenantSubscription({
      status: membership.tenant_status ? String(membership.tenant_status) : null,
      plan_tier: membership.plan_tier ? String(membership.plan_tier) : null,
      trial_ends_at: membership.trial_ends_at as string | Date | null,
      subscription_ends_at: membership.subscription_ends_at as string | Date | null,
      grace_days: membership.grace_days != null ? Number(membership.grace_days) : null,
    });

    const effectiveRole = String(membership.membership_role);
    const tenantId = String(membership.tenant_id);
    const outletId = String(resolvedOutlet.outletId);

    // Allow owners of expired/suspended (non-archived) tenants to log in restricted
    // so they can view status and export JSON data; proxy.ts gates all other APIs.
    if (!subscription.access_allowed && effectiveRole !== 'owner') {
      await logAudit({
        tenant_id: tenantId,
        user_id: user.id,
        action: 'login_failed',
        ip_address: ip,
        user_agent: userAgent,
        status: 'failed',
        error_message: 'subscription_expired',
        metadata: { username: user.username, state: subscription.state },
      });
      return NextResponse.json(
        {
          error: {
            code: 'subscription_expired',
            message:
              'Masa uji coba atau langganan toko Anda telah berakhir. Hubungi admin Fahinex untuk perpanjangan.',
          },
        },
        { status: 402 }
      );
    }

    const sessionFamilyId = randomUUID();
    const sessionDurationSec = resolveLoginSessionDurationSec({
      sessionDurationHours: resolvedOutlet.sessionDurationHours,
    });

    const signed = signSessionJwt(
      {
        sub: user.id,
        username: user.username,
        full_name: user.full_name,
        role: effectiveRole,
        tenant_id: tenantId,
        outlet_id: outletId,
      },
      sessionDurationSec
    );

    // Single Active Session policy for employee accounts (`admin`, `cashier`, & `warehouse`)
    if (effectiveRole === 'admin' || effectiveRole === 'cashier' || effectiveRole === 'warehouse') {
      const revokedRes = await pool.query(
        'DELETE FROM core.sessions WHERE user_id = $1 AND expires_at > now() RETURNING token_hash',
        [user.id]
      );
      const revokedCount = revokedRes.rowCount ?? 0;
      if (revokedCount > 0) {
        await logAudit({
          tenant_id: tenantId,
          user_id: user.id,
          action: 'session_revoked_single_device',
          resource_type: 'user',
          resource_id: String(user.id),
          ip_address: ip,
          user_agent: userAgent,
          status: 'success',
          metadata: { role: effectiveRole, revoked_count: revokedCount, outlet_id: outletId },
        });
      }
    }

    await pool.query(
      'INSERT INTO core.sessions (token_hash, user_id, tenant_id, outlet_id, session_family_id, expires_at) VALUES ($1, $2, $3, $4, $5, to_timestamp($6))',
      [signed.tokenHash, user.id, tenantId, outletId, sessionFamilyId, signed.exp]
    );
    await pool.query('DELETE FROM core.sessions WHERE expires_at < now()');
    rateLimiter.reset(rateLimitKey);

    await logAudit({
      tenant_id: tenantId,
      user_id: user.id,
      action: 'login_success',
      ip_address: ip,
      user_agent: userAgent,
      status: 'success',
      metadata: { role: effectiveRole, outlet_id: outletId },
    });

    const res = NextResponse.json({
      user: {
        id: user.id,
        username: user.username,
        email: user.email ?? null,
        full_name: user.full_name,
        role: effectiveRole,
        tenant_id: tenantId,
        outlet_id: outletId,
        tenant_name: membership.tenant_name,
        outlet_name: resolvedOutlet.outletName,
      },
      subscription,
    });

    setSessionCookie(res, req, signed.token, sessionDurationSec);

    return res;
  } catch (caught) {
    const err = caught instanceof Error ? caught : new Error(String(caught));
    console.error('Login API Error:', err);
    return NextResponse.json(
      { error: { code: 'internal_error', message: 'Terjadi kesalahan server.' } },
      { status: 500 }
    );
  }
}
