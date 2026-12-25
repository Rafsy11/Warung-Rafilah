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

export async function POST(req: Request) {
  const ip = getClientIp(req);
  const userAgent = getUserAgent(req);

  try {
    const body = await req.json();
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

    const { username, pin, rememberMe } = validation.data;
    const normalizedUsername = username.trim().toLowerCase();

    // 1. Client/IP rate limit (15 attempts per 5 mins) without collapsing LAN terminals into ip:unknown
    const actorBucket = ip !== 'unknown' ? `ip:${ip}` : getRateLimitActor(req);
    const ipRateLimitKey = `login:${actorBucket}`;
    if (rateLimiter.isRateLimited(ipRateLimitKey, 15, RATE_LIMITS.LOGIN.windowMs)) {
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
    const dummyHash = '$2a$12$e8Y5lqfQvM1wS5YgC6eIquP9lC6dC0x7.hEaL1lG6qJ2bC8kL4e2G';
    const verified = await pool.query('SELECT crypt($1,$2) = $2 AS valid', [pin, candidate?.pin_hash || dummyHash]);
    const rows = candidate?.is_active && verified.rows[0].valid ? [candidate] : [];

    if (rows.length === 0) {
      const remaining = rateLimiter.getRemainingAttempts(rateLimitKey, RATE_LIMITS.LOGIN.limit, RATE_LIMITS.LOGIN.windowMs);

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
            message: `Username atau password salah.${remaining <= 2 && remaining > 0 ? ` Sisa percobaan: ${remaining} kali.` : ''}`,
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

    const user = rows[0];

    // Resolve active tenant, outlet membership, and outlet session policy in a single query
    const membershipRes = await pool.query(
      `SELECT
         m.tenant_id,
         COALESCE(mo.id, o.id) AS outlet_id,
         m.role AS membership_role,
         t.name AS tenant_name,
         t.slug AS tenant_slug,
         t.plan_tier,
         t.status AS tenant_status,
         t.trial_ends_at,
         t.subscription_ends_at,
         t.grace_days,
         COALESCE(mo.name, o.name) AS outlet_name,
         COALESCE(mo.session_duration_hours, o.session_duration_hours, 24) AS session_duration_hours,
         COALESCE(mo.remember_me_enabled, o.remember_me_enabled, true) AS remember_me_enabled
       FROM core.tenant_memberships m
       JOIN core.tenants t ON t.id = m.tenant_id
       LEFT JOIN core.outlets mo ON mo.id = m.outlet_id AND mo.tenant_id = m.tenant_id AND mo.is_active = true
       LEFT JOIN core.outlets o ON o.tenant_id = m.tenant_id AND o.is_default = true AND o.is_active = true
       WHERE m.user_id = $1
         AND m.is_active = true
         AND t.status IN ('active', 'trial', 'suspended')
         AND (t.status IN ('active', 'trial') OR m.role = 'owner')
         AND COALESCE(mo.id, o.id) IS NOT NULL
       ORDER BY m.created_at ASC
       LIMIT 1`,
      [user.id]
    );

    let membership = membershipRes.rows[0];
    if (!membership && process.env.REQUIRE_EXPLICIT_TENANT_MEMBERSHIP !== 'true') {
      // Single-store legacy compatibility: only attach users with zero membership rows at all
      // (e.g. CLI seed / SQL-provisioned users); suspended/deactivated tenant memberships stay blocked.
      const anyMembership = await pool.query(
        'SELECT 1 FROM core.tenant_memberships WHERE user_id = $1 LIMIT 1',
        [user.id]
      );
      if (anyMembership.rows.length === 0) {
        const defaultRole =
          user.role === 'owner'
            ? 'owner'
            : user.role === 'warehouse'
            ? 'warehouse'
            : 'cashier';
        await pool.query(
          `INSERT INTO core.tenant_memberships (tenant_id, user_id, outlet_id, role, is_active)
           VALUES ($1, $2, $3, $4, true)
           ON CONFLICT (tenant_id, user_id) DO NOTHING`,
          [DEFAULT_TENANT_ID, user.id, DEFAULT_OUTLET_ID, defaultRole]
        );
        const retryRes = await pool.query(
          `SELECT
             m.tenant_id,
             COALESCE(m.outlet_id, o.id) AS outlet_id,
             m.role AS membership_role,
             t.name AS tenant_name,
             t.slug AS tenant_slug,
             t.plan_tier,
             t.status AS tenant_status,
             t.trial_ends_at,
             t.subscription_ends_at,
             t.grace_days,
             o.name AS outlet_name,
             COALESCE(o.session_duration_hours, 24) AS session_duration_hours,
             COALESCE(o.remember_me_enabled, true) AS remember_me_enabled
           FROM core.tenant_memberships m
           JOIN core.tenants t ON t.id = m.tenant_id
           JOIN core.outlets o ON o.id = COALESCE(m.outlet_id, $2) AND o.tenant_id = m.tenant_id
           WHERE m.user_id = $1 AND m.tenant_id = $3 AND m.is_active = true AND t.status IN ('active', 'trial')
           LIMIT 1`,
          [user.id, DEFAULT_OUTLET_ID, DEFAULT_TENANT_ID]
        );
        membership = retryRes.rows[0];
      }
    }

    if (!membership) {
      await logAudit({
        user_id: user.id,
        action: 'login_failed',
        ip_address: ip,
        user_agent: userAgent,
        status: 'failed',
        error_message: 'No active tenant membership',
        metadata: { username: user.username },
      });
      return NextResponse.json(
        { error: { code: 'tenant_inactive', message: 'Akun belum terhubung ke toko aktif.' } },
        { status: 403 }
      );
    }

    const subscription = evaluateTenantSubscription({
      status: membership.tenant_status ? String(membership.tenant_status) : null,
      plan_tier: membership.plan_tier ? String(membership.plan_tier) : null,
      trial_ends_at: membership.trial_ends_at as string | Date | null,
      subscription_ends_at: membership.subscription_ends_at as string | Date | null,
      grace_days: membership.grace_days != null ? Number(membership.grace_days) : null,
    });

    const effectiveRole = String(membership.membership_role);
    const tenantId = String(membership.tenant_id);
    const outletId = String(membership.outlet_id);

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
      sessionDurationHours: Number(membership.session_duration_hours),
      rememberMeEnabled: membership.remember_me_enabled !== false,
      rememberMe,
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

    // Single Active Session policy for employee accounts (`cashier` & `warehouse`)
    if (effectiveRole === 'cashier' || effectiveRole === 'warehouse') {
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
        outlet_name: membership.outlet_name,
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
