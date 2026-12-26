import { beginTransaction, withTenantRead } from '@/lib/transaction';
import { logStockChange, productFields, validateConsignmentPricing } from '@/lib/product-write';
import { NextResponse } from 'next/server';
import { db as pool } from '@/lib/db';
import { requireRole, resolveTenantContext } from '@/lib/rbac';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { logAudit, getClientIp, getUserAgent } from '@/lib/audit-logger';
import { apiError, escapeLikePattern, parseIntQueryParam, parseUuidParam } from '@/lib/api/response';

const MAX_PRODUCTS_LIMIT = 1000;
const DEFAULT_PRODUCTS_LIMIT = 500;
const MAX_PRODUCTS_OFFSET = 500_000;
const DEFAULT_REORDER_THRESHOLD = 5;

export async function GET(req: Request) {
  const forbidden = requireRole(req, ['owner', 'cashier', 'warehouse']);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

  const isOwner = req.headers.get('x-user-role') === 'owner';
  const { searchParams } = new URL(req.url);
  const rawSearch = searchParams.get('search')?.trim() || '';
  const rawSort = searchParams.get('sort')?.trim().toLowerCase() || '';
  const rawAfterId = searchParams.get('after_id')?.trim() || '';
  const afterId = rawAfterId ? parseUuidParam(rawAfterId) : null;
  if (rawAfterId && !afterId) {
    return apiError('invalid_uuid', 'Parameter after_id harus berupa UUID yang valid.', 400);
  }
  const useKeysetId = !rawSearch && (rawSort === 'id' || Boolean(afterId));

  const limitParsed = parseIntQueryParam(searchParams.get('limit'), {
    min: 1,
    max: MAX_PRODUCTS_LIMIT,
    fallback: DEFAULT_PRODUCTS_LIMIT,
  });
  if ('error' in limitParsed) {
    return apiError('bad_request', `Limit tidak valid: ${limitParsed.error}`, 400);
  }
  const limit = limitParsed.value;

  const offsetParsed = parseIntQueryParam(searchParams.get('offset'), {
    min: 0,
    max: MAX_PRODUCTS_OFFSET,
    fallback: 0,
  });
  if ('error' in offsetParsed) {
    return apiError('bad_request', `Offset tidak valid: ${offsetParsed.error}`, 400);
  }
  const offset = offsetParsed.value;

  try {
    const escapedLike = rawSearch ? `%${escapeLikePattern(rawSearch)}%` : '';
    const countQuery = rawSearch
      ? `SELECT COUNT(*) as total FROM warung.products WHERE is_active = true AND (name ILIKE $1 ESCAPE '\\' OR barcode ILIKE $1 ESCAPE '\\' OR similarity(name, $2) > 0.18)`
      : `SELECT COUNT(*) as total FROM warung.products WHERE is_active = true`;
    const countParams = rawSearch ? [escapedLike, rawSearch] : [];

    const costColumns = isOwner
      ? `p.cost_price, p.consignment_cost_share,`
      : ``;

    const latestPriceSelect = isOwner
      ? `(SELECT json_build_object(
           'old_sell_price', h.old_sell_price::float,
           'new_sell_price', h.new_sell_price::float,
           'old_cost_price', h.old_cost_price::float,
           'new_cost_price', h.new_cost_price::float,
           'changed_at', h.changed_at,
           'source', h.source
         )
         FROM warung.product_price_history h
         WHERE h.product_id = p.id
         ORDER BY h.changed_at DESC
         LIMIT 1
        ) as latest_price_change,`
      : `NULL as latest_price_change,`;

    let query = `
      SELECT p.id, p.barcode, p.name, p.category, p.unit, ${costColumns} p.sell_price, p.stock_qty, p.reorder_threshold,
             p.is_consignment, p.consignment_supplier_name,
             TO_CHAR(p.nearest_expiry_date, 'YYYY-MM-DD') AS nearest_expiry_date,
             COALESCE(ac.auto_convert_stock, 0)::int AS auto_convert_stock,
             (GREATEST(FLOOR(p.stock_qty)::int, 0) + COALESCE(ac.auto_convert_stock, 0))::int AS effective_stock,
             COALESCE(
               (SELECT json_agg(t ORDER BY min_qty)
                FROM warung.product_pricing_tiers t
                WHERE t.product_id = p.id),
               '[]'::json
             ) as pricing_tiers,
             ${latestPriceSelect}
             (SELECT json_build_object(
                'id', d.id,
                'name', d.name,
                'discount_type', d.discount_type,
                'value_type', d.value_type,
                'discount_value', d.discount_value::float,
                'target_category', d.target_category,
                'starts_at', d.starts_at,
                'expires_at', d.expires_at
              )
              FROM warung.discounts d
              WHERE d.is_active = true
                AND (d.starts_at IS NULL OR d.starts_at <= NOW())
                AND (d.expires_at IS NULL OR d.expires_at >= NOW())
                AND (
                  (d.discount_type = 'product' AND d.product_id = p.id)
                  OR (d.discount_type = 'category' AND LOWER(d.target_category) = LOWER(p.category))
                )
              ORDER BY CASE WHEN d.discount_type = 'product' THEN 0 ELSE 1 END, d.created_at, d.id
              LIMIT 1
             ) as active_discount
      FROM warung.products p
      LEFT JOIN LATERAL (
        SELECT (FLOOR(GREATEST(sp.stock_qty, 0))::int * cm.conversion_ratio)::int AS auto_convert_stock
        FROM warung.product_conversion_map cm
        JOIN warung.products sp ON cm.source_product_id = sp.id AND sp.is_active = true
        WHERE cm.dest_product_id = p.id AND cm.auto_convert = true
        ORDER BY sp.stock_qty DESC
        LIMIT 1
      ) ac ON true
      WHERE p.is_active = true`;

    const params: unknown[] = [];
    if (rawSearch) {
      query += ` AND (p.name ILIKE $1 ESCAPE '\\' OR p.barcode ILIKE $1 ESCAPE '\\' OR similarity(p.name, $2) > 0.18)`;
      params.push(escapedLike, rawSearch);
      query += ` ORDER BY CASE WHEN p.barcode = $2 THEN 0 WHEN p.name ILIKE $1 ESCAPE '\\' THEN 1 ELSE 2 END, similarity(p.name, $2) DESC, p.name ASC, p.id ASC`;
    } else if (useKeysetId) {
      if (afterId) {
        params.push(afterId);
        query += ` AND p.id > $${params.length}::uuid`;
      }
      query += ` ORDER BY p.id ASC`;
    } else {
      query += ` ORDER BY p.name ASC, p.id ASC`;
    }

    query += ` LIMIT $${params.length + 1}`;
    params.push(limit + 1);
    if (!useKeysetId && offset > 0) {
      query += ` OFFSET $${params.length + 1}`;
      params.push(offset);
    }

    const { totalCount, rows } = await withTenantRead(tenantCtx, async client => {
      const countRes = await client.query(countQuery, countParams);
      const listRes = await client.query(query, params);
      return {
        totalCount: parseInt(countRes.rows[0]?.total || '0', 10),
        rows: listRes.rows,
      };
    });

    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor =
      useKeysetId && hasMore && items.length > 0 ? String(items[items.length - 1].id) : null;

    return NextResponse.json({
      items,
      total: totalCount,
      has_more: hasMore,
      next_cursor: nextCursor,
    });
  } catch (err) {
    console.error('Products GET Error:', err);
    return apiError('internal_error', 'Gagal memuat daftar produk.', 500);
  }
}

export async function POST(req: Request) {
  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/products');
  if (rateLimited) return rateLimited;

  const userId = req.headers.get('x-user-id') ?? undefined;

  try {
    const body = await req.json();
    const parsed = productFields.safeParse(body);
    if (!parsed.success) {
      const issues = parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join(', ');
      return NextResponse.json(
        { error: { code: 'validation_error', message: `Data produk tidak valid: ${issues}`, details: parsed.error.issues } },
        { status: 400 }
      );
    }
    const {
      barcode,
      name,
      category,
      unit,
      cost_price,
      sell_price,
      stock_qty,
      reorder_threshold,
      is_consignment,
      consignment_supplier_name,
      consignment_cost_share,
      nearest_expiry_date,
    } = parsed.data;

    const consignmentError = validateConsignmentPricing({
      is_consignment,
      consignment_cost_share,
      sell_price,
    });
    if (consignmentError) {
      return apiError('validation_error', consignmentError, 400);
    }

    const normalizedCategory = category?.trim() || 'Umum';
    const normalizedUnit = unit?.trim() || 'pcs';
    const normalizedReorder = reorder_threshold ?? DEFAULT_REORDER_THRESHOLD;

    const client = await pool.connect();
    let inTx = false;
    try {
      await beginTransaction(client, tenantCtx);
      inTx = true;
      const { rows: existing } = await client.query(
        'SELECT id, name, barcode, is_active, stock_qty FROM warung.products WHERE LOWER(BTRIM(barcode)) = LOWER(BTRIM($1)) FOR UPDATE',
        [barcode]
      );
      if (existing.length > 0) {
        const prod = existing[0];
        if (prod.is_active) {
          await client.query('ROLLBACK');
          inTx = false;
          return apiError(
            'barcode_exists',
            `Barcode "${barcode}" sudah digunakan oleh produk "${prod.name}".`,
            409,
            { conflictProductId: prod.id, conflictProductName: prod.name }
          );
        }

        await client.query(`SELECT set_config('app.price_change_source', 'reactivation', true)`);
        const { rows } = await client.query(
          `UPDATE warung.products
           SET name = $1, category = $2, unit = $3, cost_price = $4, sell_price = $5, stock_qty = $6, reorder_threshold = $7,
               is_consignment = $8, consignment_supplier_name = $9, consignment_cost_share = $10, nearest_expiry_date = $11,
               is_active = true, updated_at = now()
           WHERE id = $12 RETURNING *`,
          [
            name,
            normalizedCategory,
            normalizedUnit,
            cost_price,
            sell_price,
            stock_qty,
            normalizedReorder,
            is_consignment || false,
            consignment_supplier_name || null,
            consignment_cost_share || 0,
            nearest_expiry_date || null,
            prod.id,
          ]
        );
        await logStockChange(client, rows[0].id, Number(existing[0].stock_qty), Number(rows[0].stock_qty), userId || null, 'Stok awal / reaktivasi');
        await client.query('COMMIT');
        inTx = false;

        void logAudit({
          tenant_id: tenantCtx.tenantId,
          user_id: userId,
          action: 'product_create',
          resource_type: 'product',
          resource_id: rows[0].id,
          ip_address: getClientIp(req),
          user_agent: getUserAgent(req),
          status: 'success',
          metadata: { reactivated: true, barcode, name },
        });
        return NextResponse.json(rows[0], { status: 201 });
      }

      const { rows } = await client.query(
        `INSERT INTO warung.products
         (barcode, name, category, unit, cost_price, sell_price, stock_qty, reorder_threshold, is_consignment, consignment_supplier_name, consignment_cost_share, nearest_expiry_date)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING *`,
        [
          barcode,
          name,
          normalizedCategory,
          normalizedUnit,
          cost_price,
          sell_price,
          stock_qty,
          normalizedReorder,
          is_consignment || false,
          consignment_supplier_name || null,
          consignment_cost_share || 0,
          nearest_expiry_date || null,
        ]
      );

      await logStockChange(client, rows[0].id, 0, Number(rows[0].stock_qty), userId || null, 'Stok awal / reaktivasi');
      await client.query('COMMIT');
      inTx = false;

      void logAudit({
        tenant_id: tenantCtx.tenantId,
        user_id: userId,
        action: 'product_create',
        resource_type: 'product',
        resource_id: rows[0].id,
        ip_address: getClientIp(req),
        user_agent: getUserAgent(req),
        status: 'success',
        metadata: { barcode, name },
      });
      return NextResponse.json(rows[0], { status: 201 });
    } catch (err) {
      if (inTx) {
        await client.query('ROLLBACK').catch(() => {});
      }
      throw err;
    } finally {
      client.release();
    }
  } catch (err: unknown) {
    if (typeof err === 'object' && err !== null && 'code' in err && (err as { code?: string }).code === '23505') {
      return apiError('barcode_exists', 'Barcode ini sudah digunakan oleh produk lain.', 409);
    }
    console.error('Product Create Error:', err);
    return apiError('internal_error', 'Gagal menyimpan produk baru.', 500);
  }
}
