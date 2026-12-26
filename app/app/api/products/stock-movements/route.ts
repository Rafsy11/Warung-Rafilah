import { NextResponse } from 'next/server';
import { requireRole, resolveTenantContext } from '@/lib/rbac';
import { withTenantRead } from '@/lib/transaction';
import { apiError, escapeLikePattern, parseIntQueryParam } from '@/lib/api/response';

const DEFAULT_MOVEMENTS_LIMIT = 50;
const MAX_MOVEMENTS_LIMIT = 100;
const MAX_MOVEMENTS_OFFSET = 100_000;
const VALID_MOVEMENT_TYPES = new Set([
  'sale',
  'restock',
  'adjustment',
  'void_return',
  'damaged',
  'expired',
  'stolen',
]);

/**
 * GET /api/products/stock-movements
 * Returns paginated, filterable stock movements scoped strictly via FORCE RLS.
 * Supports optional query params: limit (1..100, default 50), offset (>=0),
 * type (sale|restock|adjustment|void_return|damaged|expired|stolen), and search.
 */
export async function GET(req: Request) {
  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

  const { searchParams } = new URL(req.url);

  const limitParsed = parseIntQueryParam(searchParams.get('limit'), {
    min: 1,
    max: MAX_MOVEMENTS_LIMIT,
    fallback: DEFAULT_MOVEMENTS_LIMIT,
  });
  if ('error' in limitParsed) {
    return apiError('bad_request', `Limit tidak valid: ${limitParsed.error}`, 400);
  }
  const limit = limitParsed.value;

  const offsetParsed = parseIntQueryParam(searchParams.get('offset'), {
    min: 0,
    max: MAX_MOVEMENTS_OFFSET,
    fallback: 0,
  });
  if ('error' in offsetParsed) {
    return apiError('bad_request', `Offset tidak valid: ${offsetParsed.error}`, 400);
  }
  const offset = offsetParsed.value;

  const rawType = searchParams.get('type')?.trim().toLowerCase() || '';
  if (rawType && rawType !== 'all' && !VALID_MOVEMENT_TYPES.has(rawType)) {
    return apiError('bad_request', `Tipe mutasi tidak valid: ${rawType}`, 400);
  }
  const typeFilter = rawType && rawType !== 'all' ? rawType : null;

  const rawSearch = searchParams.get('search')?.trim() || '';

  const whereClauses: string[] = [];
  const params: unknown[] = [];

  if (typeFilter) {
    params.push(typeFilter);
    whereClauses.push(`sm.movement_type = $${params.length}`);
  }

  if (rawSearch) {
    params.push(`%${escapeLikePattern(rawSearch)}%`);
    const idx = params.length;
    whereClauses.push(
      `(p.name ILIKE $${idx} ESCAPE '\\' OR p.barcode ILIKE $${idx} ESCAPE '\\' OR COALESCE(sm.note, '') ILIKE $${idx} ESCAPE '\\' OR COALESCE(sm.reference_id, '') ILIKE $${idx} ESCAPE '\\')`
    );
  }

  const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

  try {
    const result = await withTenantRead(tenantCtx, async client => {
      const countRes = await client.query<{ total: number }>(
        `SELECT COUNT(*)::int AS total
         FROM warung.stock_movements sm
         JOIN warung.products p ON sm.product_id = p.id
         ${whereSql}`,
        params
      );
      const total = Number(countRes.rows[0]?.total ?? 0);

      const listParams = [...params, limit, offset];
      const limitIdx = params.length + 1;
      const offsetIdx = params.length + 2;
      const { rows } = await client.query(
        `SELECT sm.id, sm.movement_type, sm.qty_change, sm.reference_id, sm.note, sm.created_at,
                (sm.proof_image_data IS NOT NULL) AS has_proof_image,
                p.name as product_name, p.barcode as product_barcode,
                COALESCE(sm.cost_price_snapshot, p.cost_price)::float as cost_price,
                sm.cost_price_snapshot::float as cost_price_snapshot,
                u.full_name as user_name
         FROM warung.stock_movements sm
         JOIN warung.products p ON sm.product_id = p.id
         LEFT JOIN core.users u ON sm.created_by = u.id
         ${whereSql}
         ORDER BY sm.created_at DESC, sm.id DESC
         LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
        listParams
      );
      return {
        items: rows,
        total,
        limit,
        offset,
        has_more: offset + rows.length < total,
      };
    });

    return NextResponse.json(result);
  } catch (err) {
    console.error('Error fetching stock movements:', err);
    return apiError('internal_error', 'Gagal mengambil data riwayat stok.', 500);
  }
}
