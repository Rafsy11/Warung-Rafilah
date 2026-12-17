import { NextResponse } from 'next/server';
import { requireRole, resolveTenantContext } from '@/lib/rbac';
import { tenantQuery } from '@/lib/transaction';
import { apiError } from '@/lib/api/response';

export async function GET(req: Request) {
  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

  try {
    const { rows } = await tenantQuery(
      tenantCtx,
      `SELECT sm.id, sm.movement_type, sm.qty_change, sm.reference_id, sm.note, sm.created_at,
              p.name as product_name, p.barcode as product_barcode,
              COALESCE(sm.cost_price_snapshot, p.cost_price)::float as cost_price,
              sm.cost_price_snapshot::float as cost_price_snapshot,
              u.full_name as user_name
       FROM warung.stock_movements sm
       JOIN warung.products p ON sm.product_id = p.id
       LEFT JOIN core.users u ON sm.created_by = u.id
       ORDER BY sm.created_at DESC
       LIMIT 100`,
      [],
      { readOnly: true }
    );
    return NextResponse.json({ items: rows });
  } catch (err) {
    console.error('Error fetching stock movements:', err);
    return apiError('internal_error', 'Gagal mengambil data riwayat stok.', 500);
  }
}
