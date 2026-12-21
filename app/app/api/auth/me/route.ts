import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/rbac';
import { withTenantRead } from '@/lib/transaction';
import { apiError } from '@/lib/api/response';
import { DEFAULT_GRACE_DAYS, evaluateTenantSubscription } from '@/lib/saas/plans';

export async function GET(req: Request) {
  const { errorResponse, userId, userRole, tenantContext } = requireAuth(req);
  if (errorResponse) return errorResponse;

  try {
    const result = await withTenantRead(tenantContext, async client => {
      const { rows } = await client.query(
        `SELECT
           u.id,
           u.username,
           u.email,
           u.full_name,
           m.role,
           m.tenant_id,
           m.outlet_id AS membership_outlet_id,
           COALESCE(o.id, m.outlet_id) AS outlet_id,
           t.name AS tenant_name,
           t.slug AS tenant_slug,
           t.plan_tier,
           t.status AS tenant_status,
           t.trial_ends_at,
           t.subscription_ends_at,
           t.grace_days,
           o.name AS outlet_name
         FROM core.users u
         JOIN core.tenant_memberships m ON m.user_id = u.id AND m.tenant_id = $2
         JOIN core.tenants t ON t.id = m.tenant_id
         LEFT JOIN core.outlets o ON o.id = $3 AND o.tenant_id = m.tenant_id
         WHERE u.id = $1 AND u.is_active = true AND m.is_active = true
         LIMIT 1`,
        [userId, tenantContext.tenantId, tenantContext.outletId]
      );
      const profile = rows[0] ?? null;
      if (!profile) return null;

      const isOwner = profile.role === 'owner';
      const outletsRes = isOwner
        ? await client.query(
            `SELECT id, name, subtitle, is_default, is_active
             FROM core.outlets
             WHERE is_active = true
             ORDER BY is_default DESC, created_at ASC`
          )
        : await client.query(
            `SELECT id, name, subtitle, is_default, is_active
             FROM core.outlets
             WHERE is_active = true AND ($1::uuid IS NULL OR id = $1)
             ORDER BY is_default DESC, created_at ASC`,
            [profile.membership_outlet_id ?? null]
          );

      const [outletCountRes, staffCountRes] = await Promise.all([
        client.query<{ cnt: number }>(
          `SELECT COUNT(*)::int AS cnt FROM core.outlets WHERE is_active = true`
        ),
        client.query<{ cnt: number }>(
          `SELECT COUNT(*)::int AS cnt
           FROM core.tenant_memberships
           WHERE tenant_id = $1 AND is_active = true`,
          [tenantContext.tenantId]
        ),
      ]);

      return {
        profile,
        outlets: outletsRes.rows,
        usage: {
          outlets: Number(outletCountRes.rows[0]?.cnt ?? 0),
          staff: Number(staffCountRes.rows[0]?.cnt ?? 0),
        },
      };
    });

    if (!result) {
      return apiError('unauthorized', 'Sesi tidak valid.', 401);
    }

    const { profile, outlets, usage } = result;
    const subscription = evaluateTenantSubscription({
      status: profile.tenant_status ? String(profile.tenant_status) : null,
      plan_tier: profile.plan_tier ? String(profile.plan_tier) : null,
      trial_ends_at: profile.trial_ends_at as string | Date | null,
      subscription_ends_at: profile.subscription_ends_at as string | Date | null,
      grace_days: profile.grace_days != null ? Number(profile.grace_days) : null,
    });

    return NextResponse.json({
      id: profile.id,
      username: profile.username,
      email: profile.email ?? null,
      full_name: profile.full_name,
      role: profile.role,
      tenant_id: profile.tenant_id,
      outlet_id: profile.outlet_id || tenantContext.outletId,
      tenant_name: profile.tenant_name,
      tenant_slug: profile.tenant_slug,
      plan_tier: profile.plan_tier,
      tenant_status: profile.tenant_status,
      trial_ends_at: profile.trial_ends_at ?? null,
      subscription_ends_at: profile.subscription_ends_at ?? null,
      grace_days: profile.grace_days != null ? Number(profile.grace_days) : DEFAULT_GRACE_DAYS,
      subscription,
      usage,
      outlet_name: profile.outlet_name,
      outlets,
    });
  } catch (err) {
    console.error('auth/me GET error:', err);
    return NextResponse.json({
      id: userId,
      role: userRole,
      tenant_id: tenantContext.tenantId,
      outlet_id: tenantContext.outletId,
    });
  }
}
