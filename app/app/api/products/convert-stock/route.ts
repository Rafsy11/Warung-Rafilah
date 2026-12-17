import { beginTransaction } from '@/lib/transaction';
import { NextResponse } from 'next/server';
import { db as pool } from '@/lib/db';
import { requireRole, resolveTenantContext } from '@/lib/rbac';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { logAudit, getClientIp, getUserAgent } from '@/lib/audit-logger';
import { apiError, parseUuidParam } from '@/lib/api/response';

export async function POST(req: Request) {
  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/products/convert-stock');
  if (rateLimited) return rateLimited;

  const userId = req.headers.get('x-user-id') ?? undefined;

  try {
    const { sourceProductId: rawSource, destProductId: rawDest, sourceQty, ratio, note } = await req.json();

    const sourceProductId = parseUuidParam(rawSource);
    const destProductId = parseUuidParam(rawDest);

    if (!sourceProductId || !destProductId || !sourceQty || !ratio) {
      return apiError('bad_request', 'Parameter tidak lengkap atau ID produk tidak valid.', 400);
    }

    const sQty = Number(sourceQty);
    const cRatio = Number(ratio);

    if (!Number.isFinite(sQty) || sQty <= 0 || !Number.isFinite(cRatio) || cRatio <= 0) {
      return apiError('bad_request', 'Jumlah konversi dan rasio harus lebih besar dari 0.', 400);
    }

    if (sourceProductId === destProductId) {
      return apiError('bad_request', 'Produk sumber dan produk tujuan tidak boleh sama.', 400);
    }

    const client = await pool.connect();
    let inTx = false;
    try {
      await beginTransaction(client, tenantCtx);
      inTx = true;

      const sourceRes = await client.query(
        'SELECT id, name, stock_qty, cost_price FROM warung.products WHERE id = $1 AND is_active = true FOR UPDATE',
        [sourceProductId]
      );
      if (sourceRes.rowCount === 0) {
        throw new Error('Produk sumber tidak ditemukan atau tidak aktif.');
      }

      const sourceProduct = sourceRes.rows[0];
      const currentStock = Number(sourceProduct.stock_qty);
      if (currentStock < sQty) {
        throw new Error(`Stok produk sumber tidak mencukupi. Stok saat ini: ${currentStock}`);
      }

      const destRes = await client.query(
        'SELECT id, name, cost_price FROM warung.products WHERE id = $1 AND is_active = true FOR UPDATE',
        [destProductId]
      );
      if (destRes.rowCount === 0) {
        throw new Error('Produk tujuan tidak ditemukan atau tidak aktif.');
      }

      const destProduct = destRes.rows[0];

      await client.query(
        'UPDATE warung.products SET stock_qty = stock_qty - $1, updated_at = now() WHERE id = $2',
        [sQty, sourceProductId]
      );

      const totalDestQty = sQty * cRatio;
      await client.query(
        'UPDATE warung.products SET stock_qty = stock_qty + $1, updated_at = now() WHERE id = $2',
        [totalDestQty, destProductId]
      );

      const defaultNote = `Konversi produk: ${sQty} ${sourceProduct.name} ke ${totalDestQty} ${destProduct.name}`;
      const finalNote = typeof note === 'string' && note.trim() ? note.trim() : defaultNote;

      await client.query(
        `INSERT INTO warung.stock_movements (product_id, movement_type, qty_change, cost_price_snapshot, note, created_by)
         VALUES ($1, 'adjustment', $2, $3, $4, $5),
                ($6, 'adjustment', $7, $8, $9, $5)`,
        [
          sourceProductId,
          -sQty,
          Number(sourceProduct.cost_price) || 0,
          `${finalNote} (Produk Asal)`,
          userId || null,
          destProductId,
          totalDestQty,
          Number(destProduct.cost_price) || 0,
          `${finalNote} (Produk Tujuan)`,
        ]
      );

      await client.query('COMMIT');
      inTx = false;

      void logAudit({
        tenant_id: tenantCtx.tenantId,
        user_id: userId,
        action: 'stock_adjust',
        resource_type: 'product_conversion',
        resource_id: sourceProductId,
        ip_address: getClientIp(req),
        user_agent: getUserAgent(req),
        status: 'success',
        metadata: { sourceProductId, destProductId, sQty, totalDestQty },
      });

      return NextResponse.json({ success: true, message: 'Konversi produk berhasil diselesaikan.' });
    } catch (e) {
      if (inTx) {
        await client.query('ROLLBACK').catch(() => {});
      }
      const error = e as Error;
      return apiError('transaction_failed', error.message || 'Gagal memproses konversi.', 400);
    } finally {
      client.release();
    }
  } catch (err) {
    console.error('Error in convert-stock endpoint:', err);
    return apiError('internal_error', 'Gagal memproses konversi stok.', 500);
  }
}
