import { NextRequest, NextResponse } from 'next/server';
import { requireRole, resolveTenantContext } from '@/lib/rbac';
import { tenantQuery } from '@/lib/transaction';
import { apiError } from '@/lib/api/response';

export async function GET(req: NextRequest) {
  const forbidden = requireRole(req, ['owner', 'cashier']);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

  const userRole = req.headers.get('x-user-role');
  const userId = req.headers.get('x-user-id');

  try {
    const query =
      userRole === 'owner'
        ? `SELECT s.id, s.opened_at, s.closed_at, s.starting_cash, s.expected_cash, s.actual_cash, s.cash_difference,
                  s.total_cash_sales, s.total_qris_sales, s.total_transfer_sales,
                  s.total_cash_in, s.total_cash_out, s.total_cash_opex, s.total_voided_sales,
                  s.status, s.notes, u.username as cashier_name
           FROM warung.cashier_sessions s
           JOIN core.users u ON s.cashier_id = u.id
           ORDER BY s.opened_at DESC
           LIMIT 100`
        : `SELECT s.id, s.opened_at, s.closed_at, s.starting_cash, s.expected_cash, s.actual_cash, s.cash_difference,
                  s.total_cash_sales, s.total_qris_sales, s.total_transfer_sales,
                  s.total_cash_in, s.total_cash_out, s.total_cash_opex, s.total_voided_sales,
                  s.status, s.notes, u.username as cashier_name
           FROM warung.cashier_sessions s
           JOIN core.users u ON s.cashier_id = u.id
           WHERE s.cashier_id = $1
           ORDER BY s.opened_at DESC
           LIMIT 100`;

    const params = userRole === 'owner' ? [] : [userId];
    const { rows } = await tenantQuery(tenantCtx, query, params, { readOnly: true });

    return NextResponse.json({ items: rows });
  } catch (err) {
    console.error('cashier sessions list GET error:', err);
    return apiError('internal_error', 'Gagal memuat riwayat sesi kasir.', 500);
  }
}
