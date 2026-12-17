import { z } from 'zod';
import { beginTransaction, withTenantRead } from '@/lib/transaction';
import { logStockChange } from '@/lib/product-write';
import { logAudit, getClientIp, getUserAgent } from '@/lib/audit-logger';
import { apiError } from '@/lib/api/response';
import { NextResponse } from 'next/server';
import { db as pool } from '@/lib/db';
import { requireRole, resolveTenantContext } from '@/lib/rbac';
import { enforceRateLimit } from '@/lib/rate-limiter';

const masterProductSchema = z.object({
  barcode: z.string().trim().min(1, 'Barcode wajib diisi.').max(64, 'Barcode terlalu panjang.'),
  name: z.string().trim().min(1, 'Nama barang wajib diisi.').max(200, 'Nama barang terlalu panjang.'),
  category: z.string().trim().max(100).optional().default('General'),
  unit: z.string().trim().min(1).max(30).optional().default('pcs'),
  cost_price: z.coerce.number().finite().min(0, 'Harga modal tidak boleh negatif.').max(1_000_000_000).default(0),
  sell_price: z.coerce.number().finite().min(0, 'Harga jual tidak boleh negatif.').max(1_000_000_000).default(0),
  stock_qty: z.coerce.number().int('Stok harus bilangan bulat.').min(0, 'Stok tidak boleh negatif.').max(1_000_000).default(0),
  reorder_threshold: z.coerce.number().int().min(0).max(1_000_000).default(5),
  brand: z.string().trim().max(100).optional().default('Generik'),
});

/**
 * 3-STEP AUTO-LEARN & FALLBACK MASTER PRODUCT CONTROLLER
 * ------------------------------------------------------
 * GET  /api/check-master-product?barcode=[VALUE]
 * POST /api/check-master-product (Owner-only Save & Learn)
 */
export async function GET(req: Request) {
  const forbidden = requireRole(req, ['owner', 'cashier']);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

  const rateLimited = enforceRateLimit(req, 'API_GENERAL', '/api/check-master-product');
  if (rateLimited) return rateLimited;

  const { searchParams } = new URL(req.url);
  const barcode = searchParams.get('barcode')?.trim();
  const isOwner = req.headers.get('x-user-role') === 'owner';

  if (!barcode || barcode.length > 64) {
    return apiError('bad_request', 'Parameter barcode wajib diisi (maks. 64 karakter).', 400);
  }

  const startTime = performance.now();

  try {
    const activeQuery = isOwner
      ? `SELECT id, barcode, name AS nama_barang, category AS kategori, unit, cost_price, sell_price, stock_qty, reorder_threshold
         FROM warung.products WHERE barcode = $1 AND is_active = true LIMIT 1`
      : `SELECT id, barcode, name AS nama_barang, category AS kategori, unit, sell_price, stock_qty, reorder_threshold
         FROM warung.products WHERE barcode = $1 AND is_active = true LIMIT 1`;

    const { activeRows, masterRows } = await withTenantRead(tenantCtx, async client => {
      const active = await client.query(activeQuery, [barcode]);
      if (active.rows.length > 0) {
        return { activeRows: active.rows, masterRows: [] };
      }
      const master = await client.query(
        `SELECT barcode, nama_barang, kategori, brand
         FROM warung.local_master_products
         WHERE barcode = $1
         LIMIT 1`,
        [barcode]
      );
      return { activeRows: [], masterRows: master.rows };
    });

    if (activeRows.length > 0) {
      const queryTimeMs = (performance.now() - startTime).toFixed(2);
      return NextResponse.json({
        status: 'ada_di_stok',
        source: 'store_inventories',
        query_time_ms: Number(queryTimeMs),
        product: activeRows[0],
        message: 'Produk sudah ada di stok aktif toko (Restock/Edit Harga).',
      });
    }

    if (masterRows.length > 0) {
      const queryTimeMs = (performance.now() - startTime).toFixed(2);
      return NextResponse.json({
        status: 'ada_di_kamus',
        source: 'local_master_products',
        query_time_ms: Number(queryTimeMs),
        preset: masterRows[0],
        message: 'Produk ditemukan di Kamus Master Lokal! Form diisi otomatis.',
      });
    }

    const queryTimeMs = (performance.now() - startTime).toFixed(2);
    return NextResponse.json({
      status: 'baru_total',
      source: 'none',
      query_time_ms: Number(queryTimeMs),
      preset: null,
      message: 'Barcode baru_total. Silakan masukkan Nama Barang & Kategori baru.',
    });
  } catch (caught) {
    const err = caught instanceof Error ? caught : new Error(String(caught));
    console.error('Error in check-master-product controller:', err);
    return apiError('internal_error', 'Gagal mengecek database kamus produk.', 500);
  }
}

/**
 * Owner-only simultaneous save to active store inventory and local master dictionary.
 */
export async function POST(req: Request) {
  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/check-master-product');
  if (rateLimited) return rateLimited;

  const userId = req.headers.get('x-user-id') ?? undefined;

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return apiError('bad_request', 'Format body JSON tidak valid.', 400);
  }

  const parsed = masterProductSchema.safeParse(rawBody);
  if (!parsed.success) {
    return apiError('validation_error', parsed.error.issues[0]?.message || 'Data produk tidak valid.', 400);
  }

  const data = parsed.data;
  const client = await pool.connect();
  let inTx = false;

  try {
    await beginTransaction(client, tenantCtx);
    inTx = true;

    await client.query(`SELECT set_config('app.price_change_source', 'master_product_learn', true)`);

    // 1. Write/Learn to Local Master Product Dictionary
    await client.query(
      `INSERT INTO warung.local_master_products (barcode, nama_barang, kategori, brand)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (barcode) DO UPDATE SET
         nama_barang = EXCLUDED.nama_barang,
         kategori = EXCLUDED.kategori,
         brand = EXCLUDED.brand,
         updated_at = now()`,
      [data.barcode, data.name, data.category, data.brand]
    );

    // 2. Check existing inventory row with FOR UPDATE so stock delta is audited accurately
    const existingRes = await client.query(
      `SELECT id, stock_qty FROM warung.products WHERE barcode = $1 FOR UPDATE`,
      [data.barcode]
    );
    const prevStock = existingRes.rows.length > 0 ? Number(existingRes.rows[0].stock_qty) : 0;

    const { rows: inventoryRows } = await client.query(
      `INSERT INTO warung.products
       (tenant_id, outlet_id, barcode, name, category, unit, cost_price, sell_price, stock_qty, reorder_threshold)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (tenant_id, outlet_id, barcode) DO UPDATE SET
         name = EXCLUDED.name,
         category = EXCLUDED.category,
         unit = EXCLUDED.unit,
         cost_price = EXCLUDED.cost_price,
         sell_price = EXCLUDED.sell_price,
         stock_qty = warung.products.stock_qty + EXCLUDED.stock_qty,
         reorder_threshold = EXCLUDED.reorder_threshold,
         is_active = true,
         updated_at = now()
       RETURNING *`,
      [
        tenantCtx.tenantId,
        tenantCtx.outletId,
        data.barcode,
        data.name,
        data.category,
        data.unit,
        data.cost_price,
        data.sell_price,
        data.stock_qty,
        data.reorder_threshold,
      ]
    );

    const saved = inventoryRows[0];
    if (data.stock_qty > 0) {
      await logStockChange(
        client,
        saved.id,
        prevStock,
        prevStock + data.stock_qty,
        userId || null,
        existingRes.rows.length > 0 ? 'Penambahan stok via kamus produk' : 'Stok awal via kamus produk'
      );
    }

    await client.query('COMMIT');
    inTx = false;

    void logAudit({
      tenant_id: tenantCtx.tenantId,
      user_id: userId,
      action: existingRes.rows.length > 0 ? 'product_update' : 'product_create',
      resource_type: 'product',
      resource_id: saved.id,
      ip_address: getClientIp(req),
      user_agent: getUserAgent(req),
      status: 'success',
      metadata: { barcode: data.barcode, name: data.name, added_stock: data.stock_qty },
    });

    return NextResponse.json(
      {
        success: true,
        message: 'Produk berhasil disimpan ke Stok Toko dan dipelajari ke Kamus Lokal.',
        product: saved,
      },
      { status: 201 }
    );
  } catch (caught) {
    if (inTx) {
      await client.query('ROLLBACK').catch(() => {});
    }
    const err = caught instanceof Error ? caught : new Error(String(caught));
    console.error('Error auto-learning master product:', err);
    return apiError('internal_error', 'Gagal menyimpan data produk ke database.', 500);
  } finally {
    client.release();
  }
}
