import { NextResponse } from 'next/server';
import { requireRole, resolveTenantContext } from '@/lib/rbac';
import { tenantQuery } from '@/lib/transaction';
import { jakartaDate } from '@/lib/date';
import { apiError, parseIsoDateParam, rejectFutureIsoDate, wibDateRangeBounds } from '@/lib/api/response';

export async function GET(req: Request) {
  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

  const { searchParams } = new URL(req.url);
  const rawDate = searchParams.get('date');
  const date = rawDate ? parseIsoDateParam(rawDate) : jakartaDate();
  if (!date) {
    return apiError('bad_request', 'Format parameter date harus YYYY-MM-DD.', 400);
  }
  const futureErr = rejectFutureIsoDate(date, 'kinerja produk');
  if (futureErr) return futureErr;

  const [startIso, endIso] = wibDateRangeBounds(date);

  try {
    const { rows } = await tenantQuery(
      tenantCtx,
      `SELECT COALESCE(p.name, si.custom_name, si.product_name_snapshot, 'Item Manual') AS name,
              COALESCE(p.barcode, 'MANUAL') AS barcode,
              COALESCE(p.category, 'Manual') AS category,
              COALESCE(p.unit, 'pcs') AS unit,
              SUM(si.qty) as total_qty,
              SUM(si.subtotal) as total_revenue,
              SUM(si.subtotal - (COALESCE(si.consignment_cost_snapshot, (SELECT cl.cost_share FROM warung.consignment_ledger cl WHERE cl.sale_item_id=si.id LIMIT 1), si.cost_price_snapshot) * si.qty)) as total_margin
       FROM warung.sales s
       JOIN warung.sale_items si ON si.sale_id = s.id
       LEFT JOIN warung.products p ON si.product_id = p.id
       WHERE s.status = 'completed'
         AND s.created_at >= $1::timestamptz
         AND s.created_at < $2::timestamptz
       GROUP BY COALESCE(p.id::text, 'manual:' || COALESCE(si.custom_name, si.product_name_snapshot, 'Item Manual')),
                COALESCE(p.name, si.custom_name, si.product_name_snapshot, 'Item Manual'),
                COALESCE(p.barcode, 'MANUAL'),
                COALESCE(p.category, 'Manual'),
                COALESCE(p.unit, 'pcs')
       ORDER BY total_revenue DESC
       LIMIT 200`,
      [startIso, endIso],
      { readOnly: true }
    );
    return NextResponse.json({ items: rows });
  } catch (err) {
    console.error('Error fetching product performance:', err);
    return apiError('internal_error', 'Gagal mengambil data kinerja produk.', 500);
  }
}
