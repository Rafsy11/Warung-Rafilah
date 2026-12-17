import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireRole } from '@/lib/rbac';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { apiError, parseUuidParam } from '@/lib/api/response';

/** GET: List all conversion mappings */
export async function GET(req: NextRequest) {
  const forbidden = requireRole(req, ['owner', 'cashier']);
  if (forbidden) return forbidden;

  try {
    const { rows } = await db.query(
      `SELECT cm.id, cm.source_product_id, cm.dest_product_id, cm.conversion_ratio, cm.auto_convert,
              sp.name as source_name, sp.barcode as source_barcode, sp.unit as source_unit, sp.stock_qty as source_stock,
              dp.name as dest_name, dp.barcode as dest_barcode, dp.unit as dest_unit, dp.stock_qty as dest_stock
       FROM warung.product_conversion_map cm
       JOIN warung.products sp ON cm.source_product_id = sp.id AND sp.is_active = true
       JOIN warung.products dp ON cm.dest_product_id = dp.id AND dp.is_active = true
       ORDER BY sp.name, dp.name`
    );
    return NextResponse.json({ items: rows });
  } catch (err) {
    console.error('Error fetching conversion map:', err);
    return apiError('internal_error', 'Gagal memuat peta konversi produk.', 500);
  }
}

/** POST: Create a new conversion mapping */
export async function POST(req: NextRequest) {
  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/products/conversion-map');
  if (rateLimited) return rateLimited;

  try {
    const { source_product_id, dest_product_id, conversion_ratio, auto_convert } = await req.json();

    const sourceId = parseUuidParam(source_product_id);
    const destId = parseUuidParam(dest_product_id);
    if (!sourceId || !destId || !conversion_ratio) {
      return apiError('bad_request', 'Parameter tidak lengkap atau ID produk tidak valid.', 400);
    }

    if (sourceId === destId) {
      return apiError('bad_request', 'Produk sumber dan tujuan tidak boleh sama.', 400);
    }

    const ratio = Number(conversion_ratio);
    if (!Number.isFinite(ratio) || ratio <= 0 || ratio > 100_000) {
      return apiError('validation_error', 'Rasio konversi harus lebih besar dari 0.', 400);
    }

    const { rows } = await db.query(
      `INSERT INTO warung.product_conversion_map (source_product_id, dest_product_id, conversion_ratio, auto_convert)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (source_product_id, dest_product_id)
       DO UPDATE SET conversion_ratio = $3, auto_convert = $4
       RETURNING *`,
      [sourceId, destId, ratio, auto_convert !== false]
    );

    return NextResponse.json({ success: true, item: rows[0] });
  } catch (err) {
    console.error('Error creating conversion map:', err);
    return apiError('internal_error', 'Gagal menyimpan peta konversi.', 500);
  }
}

/** DELETE: Remove a conversion mapping */
export async function DELETE(req: NextRequest) {
  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/products/conversion-map');
  if (rateLimited) return rateLimited;

  try {
    const { id: rawId } = await req.json();
    const id = parseUuidParam(rawId);
    if (!id) {
      return apiError('invalid_uuid', 'ID peta konversi tidak valid.', 400);
    }

    await db.query('DELETE FROM warung.product_conversion_map WHERE id = $1', [id]);
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('Error deleting conversion map:', err);
    return apiError('internal_error', 'Gagal menghapus peta konversi.', 500);
  }
}
