import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, requireRole } from '@/lib/rbac';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { validateStaffCreateInput } from '@/lib/staff-validation';
import { getClientIp, getUserAgent, logAudit } from '@/lib/audit-logger';
import { withTenantRead, withTenantTransaction } from '@/lib/transaction';
import { apiError } from '@/lib/api/response';
import { getPlanLimits } from '@/lib/saas/plans';
import { isValidUuid } from '@/lib/tenant';

/**
 * GET /api/staff
 * Lists staff accounts belonging to the active tenant (excluding password hashes) for owners.
 * Supports `?outlet_id=<uuid>` (returns staff assigned to that outlet + tenant-wide owners)
 * or `?outlet_id=all` (returns all staff across all branches).
 */
export async function GET(req: NextRequest) {
  const { errorResponse, tenantContext } = requireAuth(req);
  if (errorResponse) return errorResponse;

  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const rateLimited = enforceRateLimit(req, 'API_GENERAL', '/api/staff');
  if (rateLimited) return rateLimited;

  const rawOutletId = req.nextUrl.searchParams.get('outlet_id')?.trim() ?? '';
  let outletFilter: string | null = null;
  if (rawOutletId && rawOutletId !== 'all') {
    if (!isValidUuid(rawOutletId)) {
      return apiError('invalid_outlet_id', 'Filter ID cabang tidak valid.', 400);
    }
    outletFilter = rawOutletId.toLowerCase();
  }

  try {
    const rows = await withTenantRead(tenantContext, async client => {
      const res = await client.query(
        `SELECT
           u.id,
           u.username,
           u.full_name,
           m.role,
           (u.is_active AND m.is_active) AS is_active,
           m.outlet_id,
           o.name AS outlet_name,
           u.created_at,
           u.updated_at
         FROM core.tenant_memberships m
         JOIN core.users u ON u.id = m.user_id
         LEFT JOIN core.outlets o ON o.id = m.outlet_id AND o.tenant_id = m.tenant_id
         WHERE m.tenant_id = $1
           AND (
             $2::uuid IS NULL
             OR m.outlet_id = $2
             OR (m.role = 'owner' AND m.outlet_id IS NULL)
             OR (
               m.role = 'owner'
               AND EXISTS (
                 SELECT 1
                 FROM core.outlets def_o
                 WHERE def_o.id = m.outlet_id
                   AND def_o.tenant_id = m.tenant_id
                   AND def_o.is_default = true
               )
             )
           )
         ORDER BY (u.is_active AND m.is_active) DESC, m.role DESC, u.created_at ASC`,
        [tenantContext.tenantId, outletFilter]
      );
      return res.rows;
    });

    return NextResponse.json({ items: rows, total: rows.length });
  } catch (err) {
    console.error('staff GET error:', err);
    return NextResponse.json({ error: 'Gagal memuat daftar karyawan.' }, { status: 500 });
  }
}

/**
 * POST /api/staff
 * Creates a new owner or cashier staff account scoped to the caller's tenant & outlet.
 */
export async function POST(req: NextRequest) {
  const { errorResponse, userId, tenantContext } = requireAuth(req);
  if (errorResponse) return errorResponse;

  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/staff');
  if (rateLimited) return rateLimited;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Format JSON tidak valid.' }, { status: 400 });
  }

  const validation = validateStaffCreateInput(body);
  if (!validation.valid || !validation.data) {
    return NextResponse.json({ error: validation.error || 'Input tidak valid.' }, { status: 400 });
  }

  const { username, full_name, role, pin, outlet_id } = validation.data;
  const requestedOutletId =
    outlet_id !== undefined
      ? outlet_id
      : role === 'owner'
      ? null
      : tenantContext.outletId;

  if (role !== 'owner' && !requestedOutletId) {
    return NextResponse.json(
      { error: 'Admin Toko, Kasir, dan Staf Gudang wajib ditempatkan pada cabang tertentu.' },
      { status: 400 }
    );
  }

  try {
    const result = await withTenantTransaction(tenantContext, async client => {
      let resolvedOutletName: string | null = null;
      if (requestedOutletId) {
        const outletCheck = await client.query<{ id: string; name: string }>(
          `SELECT id, name
           FROM core.outlets
           WHERE id = $1 AND tenant_id = $2 AND is_active = true
           LIMIT 1`,
          [requestedOutletId, tenantContext.tenantId]
        );
        if (outletCheck.rows.length === 0) {
          return { invalidOutlet: true as const };
        }
        resolvedOutletName = outletCheck.rows[0].name;
      }

      const existing = await client.query(
        'SELECT id FROM core.users WHERE LOWER(username) = LOWER($1)',
        [username]
      );
      if (existing.rows.length > 0) {
        return { conflict: true as const };
      }

      const tenantRes = await client.query<{ plan_tier: string }>(
        `SELECT plan_tier FROM core.tenants WHERE id = $1 LIMIT 1`,
        [tenantContext.tenantId]
      );
      const planTier = tenantRes.rows[0]?.plan_tier ?? 'starter';
      const limits = getPlanLimits(planTier);

      const staffCountRes = await client.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt
         FROM core.tenant_memberships
         WHERE tenant_id = $1 AND is_active = true`,
        [tenantContext.tenantId]
      );
      const activeStaffCount = Number(staffCountRes.rows[0]?.cnt ?? 0);
      if (activeStaffCount >= limits.maxStaff) {
        return {
          quotaExceeded: true as const,
          planTier,
          planLabel: limits.label,
          currentCount: activeStaffCount,
          maxAllowed: limits.maxStaff,
        };
      }

      const { rows } = await client.query(
        `INSERT INTO core.users (username, pin_hash, full_name, role, is_active)
         VALUES ($1, crypt($2, gen_salt('bf', 10)), $3, $4, true)
         RETURNING id, username, full_name, role, is_active, created_at, updated_at`,
        [username, pin, full_name, role]
      );

      const created = rows[0];
      await client.query(
        `INSERT INTO core.tenant_memberships (tenant_id, user_id, outlet_id, role, is_active)
         VALUES ($1, $2, $3, $4, true)`,
        [tenantContext.tenantId, created.id, requestedOutletId, role]
      );

      return {
        conflict: false as const,
        invalidOutlet: false as const,
        staff: {
          ...created,
          outlet_id: requestedOutletId,
          outlet_name: resolvedOutletName,
        },
      };
    });

    if ('invalidOutlet' in result && result.invalidOutlet) {
      return NextResponse.json(
        { error: 'Cabang yang dipilih tidak ditemukan atau tidak aktif.' },
        { status: 400 }
      );
    }

    if ('conflict' in result && result.conflict) {
      return NextResponse.json({ error: `Username "${username}" sudah digunakan.` }, { status: 409 });
    }

    if ('quotaExceeded' in result && result.quotaExceeded) {
      await logAudit({
        tenant_id: tenantContext.tenantId,
        user_id: userId,
        action: 'plan_quota_blocked',
        resource_type: 'staff',
        ip_address: getClientIp(req),
        user_agent: getUserAgent(req),
        status: 'failed',
        error_message: 'plan_limit_reached',
        metadata: {
          plan_tier: result.planTier,
          current: result.currentCount,
          max: result.maxAllowed,
        },
      });
      return apiError(
        'plan_limit_reached',
        `Batas karyawan paket ${result.planLabel} (${result.maxAllowed} karyawan) telah tercapai. Upgrade paket untuk menambah karyawan.`,
        403,
        {
          resource: 'staff',
          plan_tier: result.planTier,
          current: result.currentCount,
          max: result.maxAllowed,
        }
      );
    }

    await logAudit({
      tenant_id: tenantContext.tenantId,
      user_id: userId,
      action: 'staff_create',
      resource_type: 'user',
      resource_id: String(result.staff.id),
      ip_address: getClientIp(req),
      user_agent: getUserAgent(req),
      metadata: { username, role, outlet_id: requestedOutletId },
      status: 'success',
    });

    return NextResponse.json({ staff: result.staff }, { status: 201 });
  } catch (err) {
    console.error('staff POST error:', err);
    return NextResponse.json({ error: 'Gagal membuat akun karyawan.' }, { status: 500 });
  }
}
