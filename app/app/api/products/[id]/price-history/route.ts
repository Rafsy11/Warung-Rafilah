import { NextResponse } from 'next/server';
import { requireRole, resolveTenantContext } from '@/lib/rbac';
import { tenantQuery } from '@/lib/transaction';
import { apiError, parseUuidParam } from '@/lib/api/response';

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

  const { id: rawId } = await params;
  const id = parseUuidParam(rawId);
  if (!id) {
    return apiError('invalid_uuid', 'Format ID produk tidak valid.', 400);
  }

  try {
    const { rows } = await tenantQuery(
      tenantCtx,
      `SELECT
         id, product_id,
         old_sell_price, new_sell_price,
         old_cost_price, new_cost_price,
         changed_at, source
       FROM warung.product_price_history
       WHERE product_id = $1
       ORDER BY changed_at DESC
       LIMIT 50`,
      [id],
      { readOnly: true }
    );

    return NextResponse.json({ history: rows });
  } catch (err) {
    console.error('Price history fetch error:', err);
    return apiError('internal_error', 'Gagal memuat riwayat harga produk.', 500);
  }
}
