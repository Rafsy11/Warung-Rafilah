import { beginTransaction } from '@/lib/transaction';
import { logStockChange, productFields } from '@/lib/product-write';
import { NextResponse } from 'next/server';
import { db as pool } from '@/lib/db';

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const search = searchParams.get('search');
  const limit = parseInt(searchParams.get('limit') || '1000', 10);

  try {
    const countQuery = search
      ? `SELECT COUNT(*) as total FROM warung.products WHERE is_active = true AND (name ILIKE $1 OR barcode ILIKE $1)`
      : `SELECT COUNT(*) as total FROM warung.products WHERE is_active = true`;
    const countParams = search ? [`%${search}%`] : [];
    const countRes = await pool.query(countQuery, countParams);
    const totalCount = parseInt(countRes.rows[0]?.total || '0', 10);

    let query = `
      SELECT p.id, p.barcode, p.name, p.category, p.unit, p.cost_price, p.sell_price, p.stock_qty, p.reorder_threshold,
             p.is_consignment, p.consignment_supplier_name, p.consignment_cost_share, p.nearest_expiry_date,
             COALESCE(ac.auto_convert_stock, 0)::int AS auto_convert_stock,
             (GREATEST(FLOOR(p.stock_qty)::int, 0) + COALESCE(ac.auto_convert_stock, 0))::int AS effective_stock,
             COALESCE(
               (SELECT json_agg(t ORDER BY min_qty) 
                FROM warung.product_pricing_tiers t 
                WHERE t.product_id = p.id), 
               '[]'::json
             ) as pricing_tiers,
             (SELECT json_build_object(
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
             ) as latest_price_change,
             (SELECT json_build_object(
                'id', d.id,
                'name', d.name,
                'discount_type', d.discount_type,
                'value_type', d.value_type,
                'discount_value', d.discount_value::float
              )
              FROM warung.discounts d
              WHERE d.product_id = p.id AND d.is_active = true
               ORDER BY d.created_at, d.id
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
    if (search) {
      query += ` AND (p.name ILIKE $1 OR p.barcode ILIKE $1 OR similarity(p.name, $2) > 0.18)`;
      params.push(`%${search}%`, search);
      query += ` ORDER BY CASE WHEN p.barcode = $2 THEN 0 WHEN p.name ILIKE $1 THEN 1 ELSE 2 END, similarity(p.name, $2) DESC, p.name ASC`;
    } else {
      query += ` ORDER BY p.name ASC`;
    }
    query += ` LIMIT $${params.length + 1}`;
    params.push(limit);

    const { rows } = await pool.query(query, params);
    return NextResponse.json({ items: rows, total: totalCount });
  } catch {
    return NextResponse.json({ error: { code: 'internal_error', message: 'Database error' } }, { status: 500 });
  }

}

export async function POST(req: Request) {
  const userRole = req.headers.get('x-user-role');
  if (userRole !== 'owner') {
    return NextResponse.json({ error: { code: 'forbidden', message: 'Only owner can perform this action' } }, { status: 403 });
  }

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
      barcode, name, category, unit, cost_price, sell_price, stock_qty, reorder_threshold,
      is_consignment, consignment_supplier_name, consignment_cost_share, nearest_expiry_date
    } = parsed.data;

    const client = await pool.connect();
    try {
    await beginTransaction(client);
    const { rows: existing } = await client.query('SELECT id, is_active, stock_qty FROM warung.products WHERE barcode = $1 FOR UPDATE', [barcode]);
    if (existing.length > 0) {
      const prod = existing[0];
      if (prod.is_active) {
        return NextResponse.json({ error: { code: 'barcode_exists', message: 'A product with this barcode already exists.' } }, { status: 409 });
      } else {
        // Reactivate and update the soft-deleted product
        await client.query(`SELECT set_config('app.price_change_source', 'reactivation', true)`);
        const { rows } = await client.query(
          `UPDATE warung.products 
           SET name = $1, category = $2, unit = $3, cost_price = $4, sell_price = $5, stock_qty = $6, reorder_threshold = $7,
               is_consignment = $8, consignment_supplier_name = $9, consignment_cost_share = $10, nearest_expiry_date = $11,
               is_active = true, updated_at = now()
           WHERE id = $12 RETURNING *`,
          [
            name, category, unit, cost_price, sell_price, stock_qty, reorder_threshold,
            is_consignment || false, consignment_supplier_name || null, consignment_cost_share || 0,
            nearest_expiry_date || null, prod.id
          ]
        );
        await logStockChange(client, rows[0].id, existing.length ? Number(existing[0].stock_qty) : 0, Number(rows[0].stock_qty), req.headers.get('x-user-id'), 'Stok awal / reaktivasi');
        await client.query('COMMIT');
        return NextResponse.json(rows[0], { status: 201 });
      }
    }

    const { rows } = await client.query(
      `INSERT INTO warung.products 
       (barcode, name, category, unit, cost_price, sell_price, stock_qty, reorder_threshold, is_consignment, consignment_supplier_name, consignment_cost_share, nearest_expiry_date)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING *`,
      [
        barcode, name, category, unit, cost_price, sell_price, stock_qty, reorder_threshold,
        is_consignment || false, consignment_supplier_name || null, consignment_cost_share || 0,
        nearest_expiry_date || null
      ]
    );

    await logStockChange(client, rows[0].id, existing.length ? Number(existing[0].stock_qty) : 0, Number(rows[0].stock_qty), req.headers.get('x-user-id'), 'Stok awal / reaktivasi');
        await client.query('COMMIT');
        return NextResponse.json(rows[0], { status: 201 });
    } finally { await client.query('ROLLBACK'); client.release(); }
  } catch (err: unknown) {
    console.error("Product Create Error:", err);
    const message = err instanceof Error ? err.message : 'Database error';
    return NextResponse.json({ error: { code: 'internal_error', message } }, { status: 500 });
  }
}
