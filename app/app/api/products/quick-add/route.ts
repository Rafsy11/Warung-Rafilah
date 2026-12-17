import { beginTransaction } from '@/lib/transaction';
import { logStockChange } from '@/lib/product-write';
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { z } from 'zod';
import { requireRole, resolveTenantContext } from '@/lib/rbac';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { logAudit, getClientIp, getUserAgent } from '@/lib/audit-logger';
import { apiError } from '@/lib/api/response';

const quickAddSchema = z.object({
  barcode: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(200),
  sell_price: z.number().finite().positive(),
  cost_price: z.number().finite().nonnegative(),
  stock_qty: z.number().int().positive().max(1_000_000),
  category: z
    .string()
    .trim()
    .max(50)
    .optional()
    .transform(v => (v && v.length > 0 ? v : 'Lainnya')),
});

export async function POST(request: NextRequest) {
  const forbidden = requireRole(request, ['owner', 'cashier']);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(request);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

  const rateLimited = enforceRateLimit(request, 'API_WRITE', '/api/products/quick-add');
  if (rateLimited) return rateLimited;

  const userId = request.headers.get('x-user-id') ?? undefined;

  try {
    const body = await request.json();
    const parsed = quickAddSchema.safeParse(body);

    if (!parsed.success) {
      return apiError('validation_error', parsed.error.issues[0]?.message || 'Data produk tidak valid.', 400, {
        issues: parsed.error.issues,
      });
    }

    const { barcode, name, sell_price, cost_price, stock_qty, category } = parsed.data;

    const client = await db.connect();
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

        await client.query(`SELECT set_config('app.price_change_source', 'quick_add', true)`);
        const { rows } = await client.query(
          `UPDATE warung.products
           SET name = $1, sell_price = $2, category = $3,
               cost_price = $5, stock_qty = $6, is_active = true, updated_at = now()
           WHERE id = $4
           RETURNING id, barcode, name, sell_price, category, stock_qty`,
          [name, sell_price, category, prod.id, cost_price, stock_qty]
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
          ip_address: getClientIp(request),
          user_agent: getUserAgent(request),
          status: 'success',
          metadata: { source: 'quick_add', reactivated: true, barcode },
        });
        return NextResponse.json(rows[0], { status: 201 });
      }

      const REORDER_DEFAULT = 5;

      await client.query(
        `INSERT INTO warung.local_master_products (barcode, nama_barang, kategori)
         VALUES ($1, $2, $3)
         ON CONFLICT (barcode) DO UPDATE SET
           nama_barang = EXCLUDED.nama_barang,
           kategori = EXCLUDED.kategori,
           updated_at = now()`,
        [barcode, name, category]
      );

      const { rows } = await client.query(
        `INSERT INTO warung.products
           (barcode, name, category, unit, cost_price, sell_price, stock_qty, reorder_threshold)
         VALUES ($1, $2, $3, 'pcs', $4, $5, $6, $7)
         RETURNING id, barcode, name, sell_price, category, stock_qty`,
        [barcode, name, category, cost_price, sell_price, stock_qty, REORDER_DEFAULT]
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
        ip_address: getClientIp(request),
        user_agent: getUserAgent(request),
        status: 'success',
        metadata: { source: 'quick_add', barcode },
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
    console.error('Quick-add product error:', err);
    return apiError('internal_error', 'Gagal menyimpan produk.', 500);
  }
}
