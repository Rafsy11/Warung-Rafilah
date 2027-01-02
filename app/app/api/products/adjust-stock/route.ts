import { beginTransaction } from '@/lib/transaction';
import { NextResponse } from 'next/server';
import { db as pool } from '@/lib/db';
import { requireRole, resolveTenantContext, STOCK_OPERATOR_ROLES } from '@/lib/rbac';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { logAudit, getClientIp, getUserAgent } from '@/lib/audit-logger';
import { apiError, parseUuidParam } from '@/lib/api/response';
import { validateProofImageDataUrl } from '@/lib/pos/validate-proof-image';
import { createOrIncrementBatch, deductStockFefo } from '@/lib/products/batches';

const ALLOWED_MOVEMENT_TYPES = new Set(['restock', 'adjustment', 'damaged', 'expired', 'stolen']);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

class StockBusinessError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(code: string, message: string, status: number, details?: Record<string, unknown>) {
    super(message);
    this.name = 'StockBusinessError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export async function POST(req: Request) {
  const forbidden = requireRole(req, STOCK_OPERATOR_ROLES);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/products/adjust-stock');
  if (rateLimited) return rateLimited;

  const userId = req.headers.get('x-user-id') ?? undefined;
  const userRole = req.headers.get('x-user-role') ?? '';

  let body: Record<string, unknown>;
  try {
    const rawBody: unknown = await req.json();
    if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
      return apiError('bad_request', 'Payload penyesuaian stok tidak valid.', 400);
    }
    body = rawBody as Record<string, unknown>;
  } catch {
    return apiError('invalid_json', 'Format JSON tidak valid.', 400);
  }

  try {
    const {
      productId: rawProductId,
      movementType,
      qtyChange,
      note,
      nearestExpiryDate,
      batchId: rawBatchId,
      batchCode: rawBatchCode,
      proofImageData,
      proof_image_data,
    } = body;
    const productId = parseUuidParam(rawProductId as string | null | undefined);
    const preferredBatchId = rawBatchId ? parseUuidParam(String(rawBatchId)) : null;
    const batchCode = typeof rawBatchCode === 'string' ? rawBatchCode.trim().slice(0, 64) : undefined;
    const parsedQty = Number(qtyChange);

    if (!productId || typeof movementType !== 'string' || !movementType || !Number.isFinite(parsedQty) || parsedQty === 0) {
      return apiError('bad_request', 'Parameter tidak lengkap atau tidak valid.', 400);
    }

    if (!ALLOWED_MOVEMENT_TYPES.has(movementType)) {
      return apiError('bad_request', 'Tipe penyesuaian tidak valid.', 400);
    }

    if (userRole === 'warehouse' && (movementType !== 'restock' || parsedQty <= 0)) {
      return apiError(
        'forbidden',
        'Staf Gudang hanya diizinkan mencatat stok masuk (restok) bernilai positif.',
        403
      );
    }

    const rawProof = proofImageData ?? proof_image_data;
    let validatedProofDataUrl: string | null = null;
    if (userRole === 'warehouse' || (typeof rawProof === 'string' && rawProof.trim() !== '')) {
      const proofCheck = validateProofImageDataUrl(rawProof);
      if (!proofCheck.ok) {
        return apiError('validation_error', proofCheck.message, 400);
      }
      validatedProofDataUrl = proofCheck.dataUrl;
    }

    const cleanedExpiry =
      typeof nearestExpiryDate === 'string' && ISO_DATE_RE.test(nearestExpiryDate.trim())
        ? nearestExpiryDate.trim()
        : null;
    if (nearestExpiryDate && typeof nearestExpiryDate === 'string' && nearestExpiryDate.trim() && !cleanedExpiry) {
      return apiError('validation_error', 'Format tanggal kedaluwarsa harus YYYY-MM-DD.', 400);
    }

    const finalQtyChange = ['damaged', 'expired', 'stolen'].includes(movementType)
      ? -Math.abs(parsedQty)
      : parsedQty;
    const cleanedNote = typeof note === 'string' ? note.trim().slice(0, 250) : '';

    const client = await pool.connect();
    let inTx = false;
    try {
      await beginTransaction(client, tenantCtx);
      inTx = true;

      const prodRes = await client.query(
        'SELECT name, stock_qty, unit, cost_price, is_active FROM warung.products WHERE id = $1 FOR UPDATE',
        [productId]
      );
      if (prodRes.rows.length === 0) {
        throw new StockBusinessError('product_not_found', 'Produk tidak ditemukan.', 404, {
          product_id: productId,
        });
      }

      const productName = String(prodRes.rows[0].name);
      if (!prodRes.rows[0].is_active) {
        throw new StockBusinessError(
          'product_inactive',
          `Produk "${productName}" sudah dinonaktifkan dan stoknya tidak dapat diubah.`,
          409,
          { product_id: productId, name: productName }
        );
      }

      const currentStock = Number(prodRes.rows[0].stock_qty);
      const unit = String(prodRes.rows[0].unit || 'pcs');
      const costPrice = Number(prodRes.rows[0].cost_price) || 0;
      const newStock = currentStock + finalQtyChange;

      if (newStock < 0) {
        throw new StockBusinessError(
          'insufficient_stock',
          `Stok tidak mencukupi untuk melakukan penyesuaian. Stok saat ini: ${currentStock} ${unit}`,
          409,
          { product_id: productId, available: currentStock, requested: Math.abs(finalQtyChange) }
        );
      }

      await client.query(
        `UPDATE warung.products
         SET stock_qty = stock_qty + $1, updated_at = now()
         WHERE id = $2 AND is_active = true`,
        [finalQtyChange, productId]
      );

      let resolvedExpiryForNotif = cleanedExpiry;
      let createdBatchId: string | null = null;
      if (finalQtyChange > 0) {
        const bRes = await createOrIncrementBatch(client, {
          productId,
          qty: finalQtyChange,
          expiryDate: cleanedExpiry,
          costPrice,
          batchCode,
          note: cleanedNote || `Penyesuaian (${movementType})`,
          userId: userId || null,
        });
        createdBatchId = bRes.batchId || null;
        resolvedExpiryForNotif = cleanedExpiry ?? bRes.nearestExpiryDate;
      } else {
        const dRes = await deductStockFefo(client, {
          productId,
          qty: Math.abs(finalQtyChange),
          preferredBatchId,
        });
        resolvedExpiryForNotif = dRes.nearestExpiryDate;
      }

      const movRes = await client.query<{ id: string }>(
        `INSERT INTO warung.stock_movements
           (product_id, batch_id, movement_type, qty_change, cost_price_snapshot, note, proof_image_data, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id`,
        [productId, createdBatchId, movementType, finalQtyChange, costPrice, cleanedNote, validatedProofDataUrl, userId || null]
      );
      const stockMovementId = movRes.rows[0]?.id ?? null;

      if (userRole === 'warehouse') {
        let actorName = 'Staf Gudang';
        if (userId) {
          const actorRes = await client.query<{ full_name: string }>(
            'SELECT full_name FROM core.users WHERE id = $1 LIMIT 1',
            [userId]
          );
          if (actorRes.rows[0]?.full_name) actorName = actorRes.rows[0].full_name;
        }
        const detail = cleanedNote ? ` · Catatan: ${cleanedNote}` : '';
        const expText = cleanedExpiry ? ` · Exp: ${cleanedExpiry}` : '';
        await client.query(
          `INSERT INTO warung.owner_notifications
             (actor_user_id, actor_name, category, title, message, metadata, approval_status, is_read)
           VALUES ($1, $2, 'warehouse_restock', $3, $4, $5::jsonb, 'info', false)`,
          [
            userId || null,
            actorName,
            `Stok masuk: ${productName}`,
            `${actorName} menambahkan +${finalQtyChange} ${unit} ke "${productName}" (stok ${currentStock} → ${newStock} ${unit})${expText}${detail}.`,
            JSON.stringify({
              product_id: productId,
              product_name: productName,
              qty_added: finalQtyChange,
              previous_stock: currentStock,
              new_stock: newStock,
              unit,
              nearest_expiry_date: resolvedExpiryForNotif,
              note: cleanedNote || null,
              stock_movement_id: stockMovementId,
              has_proof_image: Boolean(validatedProofDataUrl),
            }),
          ]
        );
      }

      await client.query('COMMIT');
      inTx = false;

      void logAudit({
        tenant_id: tenantCtx.tenantId,
        user_id: userId,
        action: userRole === 'warehouse' ? 'warehouse_restock' : 'stock_adjust',
        resource_type: 'product',
        resource_id: productId,
        ip_address: getClientIp(req),
        user_agent: getUserAgent(req),
        status: 'success',
        metadata: { movementType, qtyChange: finalQtyChange, newStock, role: userRole },
      });

      return NextResponse.json({
        success: true,
        message: 'Stok berhasil disesuaikan.',
        new_stock: newStock,
      });
    } catch (e) {
      if (inTx) {
        await client.query('ROLLBACK').catch(() => {});
      }
      if (e instanceof StockBusinessError) {
        return apiError(e.code, e.message, e.status, e.details);
      }
      console.error('Error adjusting stock tx:', e);
      return apiError('internal_error', 'Gagal menyimpan perubahan stok.', 500);
    } finally {
      client.release();
    }
  } catch (err) {
    console.error('Error adjusting stock:', err);
    return apiError('internal_error', 'Gagal memproses penyesuaian stok.', 500);
  }
}
