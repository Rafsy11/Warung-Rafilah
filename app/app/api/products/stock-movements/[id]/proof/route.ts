import { NextResponse } from 'next/server';
import { requireRole, resolveTenantContext } from '@/lib/rbac';
import { withTenantRead } from '@/lib/transaction';
import { apiError } from '@/lib/api/response';

const POSITIVE_BIGINT_RE = /^[1-9]\d{0,18}$/;

/**
 * GET /api/products/stock-movements/[id]/proof
 * Loads the compressed receipt/physical-goods proof image on demand for Owner review.
 * Kept separate from the paginated list endpoint so list responses stay fast and lightweight.
 * `warung.stock_movements.id` is `BIGSERIAL`.
 */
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
  const id = String(rawId ?? '').trim();
  if (!POSITIVE_BIGINT_RE.test(id)) {
    return apiError('invalid_id', 'Format ID riwayat stok tidak valid.', 400);
  }

  try {
    const row = await withTenantRead(tenantCtx, async client => {
      const res = await client.query<{
        id: string;
        movement_type: string;
        qty_change: string;
        note: string | null;
        proof_image_data: string | null;
        created_at: string;
        product_name: string;
        product_barcode: string;
        user_name: string | null;
      }>(
        `SELECT sm.id::text AS id, sm.movement_type, sm.qty_change, sm.note, sm.proof_image_data, sm.created_at,
                p.name AS product_name, p.barcode AS product_barcode,
                u.full_name AS user_name
         FROM warung.stock_movements sm
         JOIN warung.products p ON sm.product_id = p.id
         LEFT JOIN core.users u ON sm.created_by = u.id
         WHERE sm.id = $1::bigint
         LIMIT 1`,
        [id]
      );
      return res.rows[0] ?? null;
    });

    if (!row || !row.proof_image_data) {
      return apiError('not_found', 'Foto bukti penerimaan barang tidak ditemukan.', 404);
    }

    return NextResponse.json({
      id: row.id,
      movement_type: row.movement_type,
      qty_change: Number(row.qty_change),
      note: row.note,
      proof_image_data: row.proof_image_data,
      created_at: row.created_at,
      product_name: row.product_name,
      product_barcode: row.product_barcode,
      user_name: row.user_name,
    });
  } catch (err) {
    console.error('stock-movements proof GET error:', err);
    return apiError('internal_error', 'Gagal memuat foto bukti penerimaan barang.', 500);
  }
}
