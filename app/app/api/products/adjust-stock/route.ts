import { beginTransaction } from '@/lib/transaction';
import { NextResponse } from 'next/server';
import { db as pool } from '@/lib/db';
import { requireRole, resolveTenantContext } from '@/lib/rbac';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { logAudit, getClientIp, getUserAgent } from '@/lib/audit-logger';
import { apiError, parseUuidParam } from '@/lib/api/response';

const ALLOWED_MOVEMENT_TYPES = new Set(['restock', 'adjustment', 'damaged', 'expired', 'stolen']);

export async function POST(req: Request) {
  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/products/adjust-stock');
  if (rateLimited) return rateLimited;

  const userId = req.headers.get('x-user-id') ?? undefined;

  try {
    const { productId: rawProductId, movementType, qtyChange, note } = await req.json();
    const productId = parseUuidParam(rawProductId);
    const parsedQty = Number(qtyChange);

    if (!productId || !movementType || !Number.isFinite(parsedQty) || parsedQty === 0) {
      return apiError('bad_request', 'Parameter tidak lengkap atau tidak valid.', 400);
    }

    if (!ALLOWED_MOVEMENT_TYPES.has(movementType)) {
      return apiError('bad_request', 'Tipe penyesuaian tidak valid.', 400);
    }

    const finalQtyChange = ['damaged', 'expired', 'stolen'].includes(movementType)
      ? -Math.abs(parsedQty)
      : parsedQty;

    const client = await pool.connect();
    let inTx = false;
    try {
      await beginTransaction(client, tenantCtx);
      inTx = true;

      const prodRes = await client.query(
        'SELECT stock_qty, unit, cost_price FROM warung.products WHERE id = $1 AND is_active = true FOR UPDATE',
        [productId]
      );
      if (prodRes.rows.length === 0) {
        throw new Error('Produk tidak ditemukan atau tidak aktif.');
      }

      const currentStock = Number(prodRes.rows[0].stock_qty);
      const unit = prodRes.rows[0].unit;
      const costPrice = Number(prodRes.rows[0].cost_price) || 0;

      if (currentStock + finalQtyChange < 0) {
        throw new Error(`Stok tidak mencukupi untuk melakukan penyesuaian. Stok saat ini: ${currentStock} ${unit}`);
      }

      await client.query(
        `UPDATE warung.products
         SET stock_qty = stock_qty + $1, updated_at = now()
         WHERE id = $2 AND is_active = true`,
        [finalQtyChange, productId]
      );

      await client.query(
        `INSERT INTO warung.stock_movements (product_id, movement_type, qty_change, cost_price_snapshot, note, created_by)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [productId, movementType, finalQtyChange, costPrice, typeof note === 'string' ? note.trim() : '', userId || null]
      );

      await client.query('COMMIT');
      inTx = false;

      void logAudit({
        tenant_id: tenantCtx.tenantId,
        user_id: userId,
        action: 'stock_adjust',
        resource_type: 'product',
        resource_id: productId,
        ip_address: getClientIp(req),
        user_agent: getUserAgent(req),
        status: 'success',
        metadata: { movementType, qtyChange: finalQtyChange },
      });

      return NextResponse.json({ success: true, message: 'Stok berhasil disesuaikan.' });
    } catch (e) {
      if (inTx) {
        await client.query('ROLLBACK').catch(() => {});
      }
      const error = e as Error;
      return apiError('transaction_failed', error.message || 'Gagal menyimpan perubahan stok.', 400);
    } finally {
      client.release();
    }
  } catch (err) {
    console.error('Error adjusting stock:', err);
    return apiError('internal_error', 'Gagal memproses penyesuaian stok.', 500);
  }
}
