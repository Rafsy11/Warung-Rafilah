import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/rbac';
import { withTenantRead } from '@/lib/transaction';
import { apiError } from '@/lib/api/response';

export async function GET(req: Request) {
  const { errorResponse, userId, userRole, tenantContext } = requireAuth(req);
  if (errorResponse) return errorResponse;

  try {
    const profile = await withTenantRead(tenantContext, async client => {
      const { rows } = await client.query(
        `SELECT
           u.id,
           u.username,
           u.full_name,
           m.role,
           m.tenant_id,
           COALESCE(o.id, m.outlet_id) AS outlet_id,
           t.name AS tenant_name,
           t.slug AS tenant_slug,
           o.name AS outlet_name
         FROM core.users u
         JOIN core.tenant_memberships m ON m.user_id = u.id AND m.tenant_id = $2
         JOIN core.tenants t ON t.id = m.tenant_id
         LEFT JOIN core.outlets o ON o.id = $3 AND o.tenant_id = m.tenant_id
         WHERE u.id = $1 AND u.is_active = true AND m.is_active = true
         LIMIT 1`,
        [userId, tenantContext.tenantId, tenantContext.outletId]
      );
      return rows[0] ?? null;
    });

    if (!profile) {
      return apiError('unauthorized', 'Sesi tidak valid.', 401);
    }

    return NextResponse.json({
      id: profile.id,
      username: profile.username,
      full_name: profile.full_name,
      role: profile.role,
      tenant_id: profile.tenant_id,
      outlet_id: profile.outlet_id || tenantContext.outletId,
      tenant_name: profile.tenant_name,
      tenant_slug: profile.tenant_slug,
      outlet_name: profile.outlet_name,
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
