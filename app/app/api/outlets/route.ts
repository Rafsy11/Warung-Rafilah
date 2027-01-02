import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, requireRole } from '@/lib/rbac';
import { withTenantRead, withTenantTransaction } from '@/lib/transaction';
import { apiError } from '@/lib/api/response';
import { createOutletSchema, validateRequest } from '@/lib/validation';
import { logAudit, getClientIp, getUserAgent } from '@/lib/audit-logger';
import { getPlanLimits } from '@/lib/saas/plans';

const OUTLET_SELECT_FIELDS = `
  o.id,
  o.tenant_id,
  o.name,
  o.subtitle,
  o.address,
  o.phone,
  o.print_mode,
  o.receipt_paper_width,
  o.auto_print_receipt,
  o.split_payment_enabled,
  o.transfer_payment_enabled,
  o.session_duration_hours,
  o.remember_me_enabled,
  o.is_default,
  o.is_active,
  o.created_at,
  o.updated_at,
  (SELECT COUNT(*)::int FROM warung.products p WHERE p.outlet_id = o.id AND p.is_active = true) AS product_count,
  (SELECT COUNT(*)::int FROM warung.sales s WHERE s.outlet_id = o.id) AS sales_count,
  (SELECT COUNT(*)::int FROM core.tenant_memberships m WHERE m.tenant_id = o.tenant_id AND m.outlet_id = o.id AND m.role <> 'owner') AS staff_count
`;

/**
 * Lists outlets accessible to the authenticated user within the active tenant (RLS-enforced).
 */
export async function GET(req: NextRequest) {
  const { errorResponse, userId, userRole, tenantContext } = requireAuth(req);
  if (errorResponse) return errorResponse;

  const includeInactive =
    userRole === 'owner' && req.nextUrl.searchParams.get('include_inactive') === 'true';

  try {
    // Owners need cross-branch product/sales counts within their own tenant while keeping tenant RLS enforced
    const readScope =
      userRole === 'owner'
        ? { tenantId: tenantContext.tenantId, outletId: '' }
        : tenantContext;
    const items = await withTenantRead(readScope, async client => {
      if (userRole === 'owner') {
        const res = await client.query(
          `SELECT ${OUTLET_SELECT_FIELDS}
           FROM core.outlets o
           ${includeInactive ? '' : 'WHERE o.is_active = true'}
           ORDER BY o.is_default DESC, o.created_at ASC`
        );
        return res.rows;
      }

      const memRes = await client.query<{ outlet_id: string | null }>(
        `SELECT outlet_id
         FROM core.tenant_memberships
         WHERE user_id = $1 AND is_active = true
         LIMIT 1`,
        [userId]
      );
      const pinnedOutletId = memRes.rows[0]?.outlet_id ?? null;
      const res = await client.query(
        `SELECT ${OUTLET_SELECT_FIELDS}
         FROM core.outlets o
         WHERE o.is_active = true AND ($1::uuid IS NULL OR o.id = $1)
         ORDER BY o.is_default DESC, o.created_at ASC`,
        [pinnedOutletId]
      );
      return res.rows;
    });

    return NextResponse.json({
      active_outlet_id: tenantContext.outletId,
      items,
    });
  } catch (err) {
    console.error('GET /api/outlets error:', err instanceof Error ? err.message : err);
    return apiError('internal_error', 'Gagal memuat daftar cabang.', 500);
  }
}

/**
 * Creates a new outlet branch inside the authenticated owner's tenant (RLS-enforced).
 */
export async function POST(req: NextRequest) {
  const { errorResponse, userId, tenantContext } = requireAuth(req);
  if (errorResponse) return errorResponse;
  const roleError = requireRole(req, ['owner']);
  if (roleError) return roleError;

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return apiError('invalid_json', 'Format permintaan tidak valid.', 400);
  }

  const validation = validateRequest(createOutletSchema, rawBody);
  if (!validation.success) {
    return apiError('validation_error', validation.error, 400);
  }

  const data = validation.data;

  try {
    const result = await withTenantTransaction(tenantContext, async client => {
      const tenantRes = await client.query<{ plan_tier: string }>(
        `SELECT plan_tier FROM core.tenants WHERE id = $1 LIMIT 1`,
        [tenantContext.tenantId]
      );
      const planTier = tenantRes.rows[0]?.plan_tier ?? 'starter';
      const limits = getPlanLimits(planTier);

      const countRes = await client.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt FROM core.outlets WHERE tenant_id = $1 AND is_active = true`,
        [tenantContext.tenantId]
      );
      const activeCount = Number(countRes.rows[0]?.cnt ?? 0);
      if (activeCount >= limits.maxOutlets) {
        return {
          quotaExceeded: true as const,
          planTier,
          planLabel: limits.label,
          currentCount: activeCount,
          maxAllowed: limits.maxOutlets,
        };
      }

      const defaultOutletRes = await client.query<{
        shift_closing_time: string | null;
        shift_min_duration_minutes: number | null;
        shift_early_close_threshold_minutes: number | null;
      }>(
        `SELECT shift_closing_time, shift_min_duration_minutes, shift_early_close_threshold_minutes
         FROM core.outlets
         WHERE tenant_id = $1 AND is_default = true
         LIMIT 1`,
        [tenantContext.tenantId]
      );
      const defShift = defaultOutletRes.rows[0];

      const inserted = await client.query(
        `INSERT INTO core.outlets (
           tenant_id,
           name,
           subtitle,
           address,
           phone,
           receipt_paper_width,
           split_payment_enabled,
           transfer_payment_enabled,
           shift_closing_time,
           shift_min_duration_minutes,
           shift_early_close_threshold_minutes,
           is_default,
           is_active
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, false, true)
         RETURNING
           id,
           tenant_id,
           name,
           subtitle,
           address,
           phone,
           print_mode,
           receipt_paper_width,
           auto_print_receipt,
           split_payment_enabled,
           transfer_payment_enabled,
           session_duration_hours,
           remember_me_enabled,
           is_default,
           is_active,
           created_at,
           updated_at`,
        [
          tenantContext.tenantId,
          data.name,
          data.subtitle || 'Sistem Kasir & Operasional',
          data.address || '',
          data.phone || '',
          data.receipt_paper_width ?? 58,
          data.split_payment_enabled ?? true,
          data.transfer_payment_enabled ?? false,
          defShift?.shift_closing_time ?? null,
          defShift?.shift_min_duration_minutes ?? null,
          defShift?.shift_early_close_threshold_minutes ?? 30,
        ]
      );
      return { quotaExceeded: false as const, outlet: inserted.rows[0] };
    });

    if (result.quotaExceeded) {
      void logAudit({
        tenant_id: tenantContext.tenantId,
        user_id: userId,
        action: 'plan_quota_blocked',
        resource_type: 'outlet',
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
        `Batas cabang paket ${result.planLabel} (${result.maxAllowed} cabang) telah tercapai. Upgrade paket untuk menambah cabang.`,
        403,
        {
          resource: 'outlets',
          plan_tier: result.planTier,
          current: result.currentCount,
          max: result.maxAllowed,
        }
      );
    }

    const { outlet } = result;

    void logAudit({
      tenant_id: tenantContext.tenantId,
      user_id: userId,
      action: 'outlet_create',
      resource_type: 'outlet',
      resource_id: String(outlet.id),
      ip_address: getClientIp(req),
      user_agent: getUserAgent(req),
      status: 'success',
      metadata: { name: outlet.name },
    });

    return NextResponse.json({ outlet }, { status: 201 });
  } catch (err) {
    console.error('POST /api/outlets error:', err instanceof Error ? err.message : err);
    return apiError('internal_error', 'Gagal menambahkan cabang baru.', 500);
  }
}
