import { NextRequest, NextResponse } from 'next/server';
import { requireRole, resolveTenantContext } from '@/lib/rbac';
import { tenantQuery } from '@/lib/transaction';
import { apiError, parseIntQueryParam } from '@/lib/api/response';

export async function GET(req: NextRequest) {
  const forbidden = requireRole(req, ['owner', 'cashier', 'warehouse']);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

  const daysParsed = parseIntQueryParam(req.nextUrl.searchParams.get('days'), {
    min: 1,
    max: 365,
    fallback: 7,
  });
  if ('error' in daysParsed) {
    return apiError('bad_request', `Parameter days tidak valid: ${daysParsed.error}`, 400);
  }
  const days = daysParsed.value;

  try {
    const { rows } = await tenantQuery(
      tenantCtx,
      `SELECT id, barcode, name, category, unit, stock_qty,
              TO_CHAR(nearest_expiry_date, 'YYYY-MM-DD') AS nearest_expiry_date,
              (nearest_expiry_date - (NOW() AT TIME ZONE 'Asia/Jakarta')::date)::int AS days_until_expiry
       FROM warung.products
       WHERE is_active = true
         AND stock_qty > 0
         AND nearest_expiry_date IS NOT NULL
         AND nearest_expiry_date <= (NOW() AT TIME ZONE 'Asia/Jakarta')::date + $1::int
       ORDER BY nearest_expiry_date ASC`,
      [days],
      { readOnly: true }
    );

    return NextResponse.json({ items: rows, count: rows.length });
  } catch (err) {
    console.error('Error fetching expiring products:', err);
    return apiError('internal_error', 'Gagal memuat daftar produk mendekati kadaluarsa.', 500);
  }
}
