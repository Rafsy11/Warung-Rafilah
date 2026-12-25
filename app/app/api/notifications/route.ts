import { NextRequest, NextResponse } from 'next/server';
import { requireRole, resolveTenantContext } from '@/lib/rbac';
import { tenantQuery } from '@/lib/transaction';
import { apiError } from '@/lib/api/response';

/**
 * GET /api/notifications
 * Returns recent owner notifications (warehouse restocks, new unpriced SKUs, discount proposals)
 * strictly scoped to the active tenant/outlet via FORCE RLS.
 */
export async function GET(req: NextRequest) {
  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

  try {
    const [listRes, countRes] = await Promise.all([
      tenantQuery(
        tenantCtx,
        `SELECT id, actor_user_id, actor_name, category, title, message, metadata,
                approval_status, is_read, resolved_by, resolved_at, resolution_note, created_at
         FROM warung.owner_notifications
         ORDER BY (approval_status = 'pending') DESC, created_at DESC
         LIMIT 50`,
        [],
        { readOnly: true }
      ),
      tenantQuery<{ unread_count: number; pending_approvals: number }>(
        tenantCtx,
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
  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

  try {
    const body = await req.json().catch(() => ({}));
    if (body?.action !== 'mark_all_read') {
      return apiError('bad_request', 'Aksi tidak dikenal.', 400);
    }

    await tenantQuery(
      tenantCtx,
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
