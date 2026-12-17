import { NextResponse } from 'next/server';
import { db as pool } from '@/lib/db';
import { requireRole } from '@/lib/rbac';
import { apiError, parseUuidParam } from '@/lib/api/response';

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const { id: rawId } = await params;
  const id = parseUuidParam(rawId);
  if (!id) {
    return apiError('invalid_uuid', 'Format ID produk tidak valid.', 400);
  }

  try {
    const { rows } = await pool.query(
      `SELECT
         id, product_id,
         old_sell_price, new_sell_price,
         old_cost_price, new_cost_price,
         changed_at, source
       FROM warung.product_price_history
       WHERE product_id = $1
       ORDER BY changed_at DESC
       LIMIT 50`,
      [id]
    );

    return NextResponse.json({ history: rows });
  } catch (err) {
    console.error('Price history fetch error:', err);
    return apiError('internal_error', 'Gagal memuat riwayat harga produk.', 500);
  }
}
