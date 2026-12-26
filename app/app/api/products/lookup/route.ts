import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireRole, resolveTenantContext } from '@/lib/rbac';
import { tenantQuery } from '@/lib/transaction';

const querySchema = z.object({
  barcode: z.string().min(1)
});

export async function GET(request: NextRequest) {
  const forbidden = requireRole(request, ['owner', 'cashier']);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(request);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;
  try {
    const { searchParams } = new URL(request.url);
    const barcode = searchParams.get('barcode');
    
    const parsed = querySchema.safeParse({ barcode });
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid or missing barcode parameter' }, { status: 400 });
    }

    const result = await tenantQuery(
      tenantCtx,
      `SELECT p.id, p.name, p.category, p.sell_price AS price, p.stock_qty AS stock, p.barcode, p.is_active,
              COALESCE(ac.auto_convert_stock, 0)::int AS auto_convert_stock,
              (GREATEST(FLOOR(p.stock_qty)::int, 0) + COALESCE(ac.auto_convert_stock, 0))::int AS effective_stock,
              COALESCE(
                (SELECT json_agg(t ORDER BY min_qty) 
                 FROM warung.product_pricing_tiers t 
                 WHERE t.product_id = p.id), 
                '[]'::json
              ) as pricing_tiers,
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
       WHERE p.barcode = $1 AND p.is_active = true 
       LIMIT 1`,
      [parsed.data.barcode],
      { readOnly: true }
    );

    if (result.rows.length === 0) {
      return NextResponse.json({ error: 'Product not found' }, { status: 404 });
    }

    return NextResponse.json({ data: result.rows[0] });
  } catch (error) {
    console.error('DB Error in lookup:', error);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
