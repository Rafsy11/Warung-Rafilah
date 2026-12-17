import { NextResponse } from 'next/server';
import { requireRole, resolveTenantContext } from '@/lib/rbac';
import { tenantQuery } from '@/lib/transaction';
import { apiError, parseIsoDateParam, rejectFutureIsoDate } from '@/lib/api/response';

export async function GET(req: Request) {
  const forbidden = requireRole(req, ['owner', 'cashier']);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

  const isOwner = req.headers.get('x-user-role') === 'owner';
  const { searchParams } = new URL(req.url);
  const rawDate = searchParams.get('date');
  const date = rawDate ? parseIsoDateParam(rawDate) : null;

  if (rawDate && !date) {
    return apiError('bad_request', 'Format parameter date harus YYYY-MM-DD.', 400);
  }
  if (date) {
    const futureErr = rejectFutureIsoDate(date, 'ringkasan harian');
    if (futureErr) return futureErr;
  }

  try {
    const selectCols = isOwner
      ? `sale_date, transaction_count, gross_revenue, cash_revenue, qris_revenue, transfer_revenue, gross_margin`
      : `sale_date, transaction_count, gross_revenue, cash_revenue, qris_revenue, transfer_revenue`;

    let query = `SELECT ${selectCols} FROM warung.v_daily_summary`;
    const params: unknown[] = [];
    if (date) {
      query += ` WHERE sale_date = $1`;
      params.push(date);
    } else {
      query += ` ORDER BY sale_date DESC LIMIT 1`;
    }

    const { rows } = await tenantQuery(tenantCtx, query, params, { readOnly: true });
    if (rows.length === 0) {
      const empty: Record<string, unknown> = {
        sale_date: date,
        transaction_count: 0,
        gross_revenue: '0.00',
        cash_revenue: '0.00',
        qris_revenue: '0.00',
        transfer_revenue: '0.00',
      };
      if (isOwner) empty.gross_margin = '0.00';
      return NextResponse.json(empty);
    }
    return NextResponse.json(rows[0]);
  } catch (err) {
    console.error('daily-summary GET error:', err);
    return apiError('internal_error', 'Gagal memuat ringkasan harian.', 500);
  }
}
