import { NextRequest, NextResponse } from 'next/server';
import { isOwnerRole, MANAGEMENT_ROLES, requireRole, resolveTenantContext } from '@/lib/rbac';
import { tenantQuery } from '@/lib/transaction';
import { apiError } from '@/lib/api/response';
import { ensureStockTrendNotifications } from '@/lib/reports/stock-trends';

/**
 * GET /api/notifications
 * Returns recent notifications (warehouse restocks, early shift closes, discount proposals,
 * and weekly/monthly stock trend reports). Owners view alerts across all branches in their tenant;
 * Admin Toko remains strictly scoped to their assigned outlet via FORCE RLS.
 */
export async function GET(req: NextRequest) {
  const forbidden = requireRole(req, MANAGEMENT_ROLES);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;
  const userRole = req.headers.get('x-user-role');
  const readScope = isOwnerRole(userRole)
    ? { tenantId: tenantCtx.tenantId, outletId: '' }
    : tenantCtx;

  try {
    try {
      await ensureStockTrendNotifications(tenantCtx);
    } catch (trendErr) {
      console.error('ensureStockTrendNotifications skipped:', trendErr);
    }

    const [listRes, countRes] = await Promise.all([
      tenantQuery(
        readScope,
        `SELECT n.id, n.outlet_id, o.name AS outlet_name, n.actor_user_id, n.actor_name, n.category,
                n.title, n.message, n.metadata, n.approval_status, n.is_read,
                n.resolved_by, n.resolved_at, n.resolution_note, n.created_at
         FROM warung.owner_notifications n
         LEFT JOIN core.outlets o ON o.id = n.outlet_id AND o.tenant_id = n.tenant_id
         ORDER BY (n.approval_status = 'pending') DESC, n.created_at DESC
         LIMIT 50`,
        [],
        { readOnly: true }
      ),
      tenantQuery<{ unread_count: number; pending_approvals: number }>(
        readScope,
        `SELECT
           COUNT(*) FILTER (WHERE is_read = false)::int AS unread_count,
           COUNT(*) FILTER (WHERE approval_status = 'pending')::int AS pending_approvals
         FROM warung.owner_notifications`,
        [],
        { readOnly: true }
      ),
    ]);

    const counts = countRes.rows[0] ?? { unread_count: 0, pending_approvals: 0 };
    return NextResponse.json({
      items: listRes.rows,
      unread_count: Number(counts.unread_count || 0),
      pending_approvals: Number(counts.pending_approvals || 0),
    });
  } catch (err) {
    console.error('notifications GET error:', err);
    return apiError('internal_error', 'Gagal memuat notifikasi pemilik.', 500);
  }
}

/**
 * POST /api/notifications
 * Marks all informational unread notifications as read.
 */
export async function POST(req: NextRequest) {
  const forbidden = requireRole(req, MANAGEMENT_ROLES);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;
  const userRole = req.headers.get('x-user-role');
  const writeScope = isOwnerRole(userRole)
    ? { tenantId: tenantCtx.tenantId, outletId: '' }
    : tenantCtx;

  try {
    const body = await req.json().catch(() => ({}));
    if (body?.action !== 'mark_all_read') {
      return apiError('bad_request', 'Aksi tidak dikenal.', 400);
    }

    await tenantQuery(
      writeScope,
      `UPDATE warung.owner_notifications
       SET is_read = true
       WHERE is_read = false AND approval_status <> 'pending'`,
      [],
      { lock: true }
    );
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('notifications POST error:', err);
    return apiError('internal_error', 'Gagal memperbarui status notifikasi.', 500);
  }
}
