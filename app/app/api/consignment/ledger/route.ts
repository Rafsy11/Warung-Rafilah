import { NextRequest, NextResponse } from 'next/server';
import { requireRole, resolveTenantContext } from '@/lib/rbac';
import { tenantQuery } from '@/lib/transaction';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { apiError } from '@/lib/api/response';

export async function GET(req: NextRequest) {
  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

  const { searchParams } = new URL(req.url);
  const isSummary = searchParams.get('summary') === 'true';

  try {
    if (isSummary) {
      const { rows } = await tenantQuery(
        tenantCtx,
        `SELECT 
           supplier_name,
           SUM(qty_sold)::float as total_sold_qty,
           SUM(CASE WHEN status = 'unpaid' THEN total_owed ELSE 0 END)::float as total_unpaid_owed,
           SUM(CASE WHEN status = 'paid' THEN total_owed ELSE 0 END)::float as total_paid_owed
         FROM warung.consignment_ledger cl
         WHERE EXISTS (SELECT 1 FROM warung.sale_items si JOIN warung.sales s ON s.id=si.sale_id WHERE si.id=cl.sale_item_id AND s.status='completed')
         GROUP BY supplier_name
         ORDER BY supplier_name ASC`,
        [],
        { readOnly: true }
      );
      return NextResponse.json({ summary: rows });
    }

    const { rows } = await tenantQuery(
      tenantCtx,
      `SELECT 
         cl.id, 
         cl.supplier_name, 
         cl.qty_sold::float as qty_sold, 
         cl.cost_share::float as cost_share, 
         cl.total_owed::float as total_owed, 
         cl.status, 
         cl.paid_at, 
         cl.created_at, 
         p.name as product_name,
         p.unit as product_unit
       FROM warung.consignment_ledger cl 
       JOIN warung.products p ON cl.product_id = p.id 
       WHERE EXISTS (SELECT 1 FROM warung.sale_items si JOIN warung.sales s ON s.id=si.sale_id WHERE si.id=cl.sale_item_id AND s.status='completed')
       ORDER BY cl.created_at DESC 
       LIMIT 200`,
      [],
      { readOnly: true }
    );
    return NextResponse.json({ logs: rows });
  } catch (err) {
    console.error('Error fetching consignment ledger:', err);
    return apiError('internal_error', 'Gagal memuat buku besar konsinyasi.', 500);
  }
}

export async function POST(req: NextRequest) {
  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/consignment/ledger');
  if (rateLimited) return rateLimited;

  try {
    const { supplier_name } = await req.json();
    if (!supplier_name || typeof supplier_name !== 'string' || supplier_name.trim() === '') {
      return apiError('bad_request', 'Nama supplier/penitip wajib ditentukan.', 400);
    }

    const { rowCount } = await tenantQuery(
      tenantCtx,
      `UPDATE warung.consignment_ledger 
       SET status = 'paid', paid_at = now() 
       WHERE supplier_name = $1 AND status = 'unpaid' AND EXISTS (SELECT 1 FROM warung.sale_items si JOIN warung.sales s ON s.id=si.sale_id WHERE si.id=warung.consignment_ledger.sale_item_id AND s.status='completed')`,
      [supplier_name.trim()],
      { lock: true }
    );

    return NextResponse.json({
      success: true,
      message: `Berhasil melunasi setoran barang titipan untuk ${supplier_name.trim()}.`,
      updatedRows: rowCount,
    });
  } catch (err) {
    console.error('Error settling consignment:', err);
    return apiError('internal_error', 'Gagal melunasi setoran konsinyasi.', 500);
  }
}
