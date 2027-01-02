import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '@/lib/db';
import { beginTransaction, withTenantRead } from '@/lib/transaction';
import {
  CATALOG_READ_ROLES,
  requireAuth,
  requireRole,
  STOCK_OPERATOR_ROLES,
} from '@/lib/rbac';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { apiError, parseUuidParam } from '@/lib/api/response';
import { getClientIp, getUserAgent, logAudit } from '@/lib/audit-logger';
import {
  createOrIncrementBatch,
  deductStockFefo,
  syncProductNearestExpiry,
} from '@/lib/products/batches';
import { validateProofImageDataUrl } from '@/lib/pos/validate-proof-image';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const batchMutationSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('add'),
    qty: z.number().finite().positive('Jumlah batch masuk harus lebih dari 0.').max(1_000_000),
    expiry_date: z
      .string()
      .trim()
      .nullable()
      .optional()
      .transform(v => (!v ? null : ISO_DATE_RE.test(v) ? v : '__INVALID__')),
    batch_code: z.string().trim().max(64).optional(),
    cost_price: z.number().finite().min(0).max(1_000_000_000).optional(),
    note: z.string().trim().max(250).optional().default(''),
    proofImageData: z.string().optional(),
    proof_image_data: z.string().optional(),
  }),
  z.object({
    action: z.literal('adjust'),
    batch_id: z.string().uuid('ID batch tidak valid.'),
    qty_delta: z
      .number()
      .finite()
      .refine(v => v !== 0, 'Perubahan jumlah batch tidak boleh 0.'),
    reason: z
      .string()
      .trim()
      .min(1, 'Tipe alasan penyesuaian wajib dipilih.')
      .refine(v => ['adjustment', 'damaged', 'expired', 'stolen'].includes(v), {
        message: 'Alasan penyesuaian batch tidak valid.',
      })
      .default('adjustment'),
    note: z.string().trim().max(250).optional().default(''),
  }),
]);

/**
 * GET /api/products/[id]/batches
 * Lists all FEFO product batches for a SKU sorted by earliest expiry first (`qty_remaining > 0` first).
 */
export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { errorResponse, tenantContext } = requireAuth(req);
  if (errorResponse) return errorResponse;

  const forbidden = requireRole(req, CATALOG_READ_ROLES);
  if (forbidden) return forbidden;

  const { id: rawId } = await context.params;
  const productId = parseUuidParam(rawId);
  if (!productId) {
    return apiError('invalid_uuid', 'Format ID produk tidak valid.', 400);
  }

  const includeEmpty = req.nextUrl.searchParams.get('include_empty') === 'true';

  try {
    const result = await withTenantRead(tenantContext, async client => {
      const prodRes = await client.query<{
        id: string;
        name: string;
        barcode: string;
        unit: string;
        stock_qty: string | number;
        nearest_expiry_date: string | null;
      }>(
        `SELECT id, name, barcode, unit, stock_qty::float AS stock_qty,
                TO_CHAR(nearest_expiry_date, 'YYYY-MM-DD') AS nearest_expiry_date
         FROM warung.products
         WHERE id = $1
         LIMIT 1`,
        [productId]
      );
      if (prodRes.rows.length === 0) return null;

      const batchesRes = await client.query<{
        id: string;
        product_id: string;
        batch_code: string;
        expiry_date: string | null;
        days_until_expiry: number | null;
        qty_initial: number;
        qty_remaining: number;
        cost_price: number;
        received_at: string;
        note: string;
        proof_movement_id: string | null;
        has_proof_image: boolean;
      }>(
        `SELECT b.id,
                b.product_id,
                b.batch_code,
                TO_CHAR(b.expiry_date, 'YYYY-MM-DD') AS expiry_date,
                CASE
                  WHEN b.expiry_date IS NOT NULL
                  THEN (b.expiry_date - (NOW() AT TIME ZONE 'Asia/Jakarta')::date)::int
                  ELSE NULL
                END AS days_until_expiry,
                b.qty_initial::float AS qty_initial,
                b.qty_remaining::float AS qty_remaining,
                b.cost_price::float AS cost_price,
                b.received_at,
                b.note,
                proof.id AS proof_movement_id,
                (proof.id IS NOT NULL) AS has_proof_image
         FROM warung.product_batches b
         LEFT JOIN LATERAL (
           SELECT sm.id::text AS id
           FROM warung.stock_movements sm
           WHERE sm.batch_id = b.id
             AND sm.proof_image_data IS NOT NULL
           ORDER BY sm.created_at DESC, sm.id DESC
           LIMIT 1
         ) proof ON true
         WHERE b.product_id = $1
           ${includeEmpty ? '' : 'AND b.qty_remaining > 0'}
         ORDER BY (b.qty_remaining > 0) DESC,
                  b.expiry_date ASC NULLS LAST,
                  b.received_at ASC,
                  b.batch_seq ASC`,
        [productId]
      );

      const activeTotalQty = batchesRes.rows.reduce(
        (sum, b) => sum + (b.qty_remaining > 0 ? Number(b.qty_remaining) : 0),
        0
      );

      return {
        product: prodRes.rows[0],
        batches: batchesRes.rows,
        summary: {
          active_batch_count: batchesRes.rows.filter(b => b.qty_remaining > 0).length,
          total_batch_qty: Math.round(activeTotalQty * 100) / 100,
          nearest_expiry_date: prodRes.rows[0].nearest_expiry_date,
        },
      };
    });

    if (!result) {
      return apiError('not_found', 'Produk tidak ditemukan.', 404);
    }

    return NextResponse.json(result);
  } catch (err) {
    console.error('GET /api/products/[id]/batches error:', err);
    return apiError('internal_error', 'Gagal memuat daftar batch produk.', 500);
  }
}

/**
 * POST /api/products/[id]/batches
 * Adds a new incoming stock batch (with its own expiry date) or adjusts/writes off a specific batch.
 */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { errorResponse, userId, userRole, tenantContext } = requireAuth(req);
  if (errorResponse) return errorResponse;

  const forbidden = requireRole(req, STOCK_OPERATOR_ROLES);
  if (forbidden) return forbidden;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/products/[id]/batches');
  if (rateLimited) return rateLimited;

  const { id: rawId } = await context.params;
  const productId = parseUuidParam(rawId);
  if (!productId) {
    return apiError('invalid_uuid', 'Format ID produk tidak valid.', 400);
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return apiError('invalid_json', 'Format JSON tidak valid.', 400);
  }

  const parsed = batchMutationSchema.safeParse(body);
  if (!parsed.success) {
    return apiError(
      'validation_error',
      parsed.error.issues[0]?.message || 'Payload batch produk tidak valid.',
      400
    );
  }

  const payload = parsed.data;
  if (payload.action === 'add' && payload.expiry_date === '__INVALID__') {
    return apiError('validation_error', 'Format tanggal kedaluwarsa harus YYYY-MM-DD.', 400);
  }
  let validatedProofDataUrl: string | null = null;
  if (payload.action === 'add') {
    const rawProof = payload.proofImageData ?? payload.proof_image_data;
    if (userRole === 'warehouse' || (typeof rawProof === 'string' && rawProof.trim() !== '')) {
      const proofCheck = validateProofImageDataUrl(rawProof);
      if (!proofCheck.ok) {
        return apiError('validation_error', proofCheck.message, 400);
      }
      validatedProofDataUrl = proofCheck.dataUrl;
    }
  }
  if (payload.action === 'adjust' && userRole === 'warehouse') {
    return apiError(
      'forbidden',
      'Staf Gudang tidak diizinkan mengurangi atau menghapus stok batch secara langsung.',
      403
    );
  }

  const client = await db.connect();
  let inTx = false;
  try {
    await beginTransaction(client, tenantContext);
    inTx = true;

    const prodRes = await client.query<{
      id: string;
      name: string;
      unit: string;
      stock_qty: string | number;
      cost_price: string | number;
      is_active: boolean;
    }>(
      `SELECT id, name, unit, stock_qty, cost_price, is_active
       FROM warung.products
       WHERE id = $1
       FOR UPDATE`,
      [productId]
    );
    const prod = prodRes.rows[0];
    if (!prod) {
      await client.query('ROLLBACK');
      inTx = false;
      return apiError('not_found', 'Produk tidak ditemukan.', 404);
    }
    if (!prod.is_active) {
      await client.query('ROLLBACK');
      inTx = false;
      return apiError('product_inactive', `Produk "${prod.name}" sudah dinonaktifkan.`, 409);
    }

    if (payload.action === 'add') {
      const unitCost =
        userRole !== 'warehouse' && payload.cost_price !== undefined
          ? payload.cost_price
          : Number(prod.cost_price) || 0;
      const nextStockRes = await client.query<{ stock_qty: string | number }>(
        `UPDATE warung.products
         SET stock_qty = stock_qty + $2, updated_at = now()
         WHERE id = $1
         RETURNING stock_qty`,
        [productId, payload.qty]
      );
      const created = await createOrIncrementBatch(client, {
        productId,
        qty: payload.qty,
        expiryDate: payload.expiry_date ?? null,
        costPrice: unitCost,
        batchCode: payload.batch_code,
        note: payload.note || 'Penerimaan batch baru',
        userId,
      });
      const movRes = await client.query<{ id: string }>(
        `INSERT INTO warung.stock_movements
           (product_id, batch_id, movement_type, qty_change, cost_price_snapshot, note, proof_image_data, created_by)
         VALUES ($1, $2, 'restock', $3, $4, $5, $6, $7)
         RETURNING id::text AS id`,
        [
          productId,
          created.batchId || null,
          payload.qty,
          unitCost,
          `Batch ${created.batchCode}${payload.note ? ` · ${payload.note}` : ''}`.slice(0, 250),
          validatedProofDataUrl,
          userId,
        ]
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
        const prevStock = Number(prod.stock_qty) || 0;
        const newStockVal = Number(nextStockRes.rows[0].stock_qty);
        const expText = payload.expiry_date ? ` · Exp: ${payload.expiry_date}` : '';
        const detail = payload.note ? ` · Catatan: ${payload.note}` : '';
        await client.query(
          `INSERT INTO warung.owner_notifications
             (actor_user_id, actor_name, category, title, message, metadata, approval_status, is_read)
           VALUES ($1, $2, 'warehouse_restock', $3, $4, $5::jsonb, 'info', false)`,
          [
            userId || null,
            actorName,
            `Batch baru: ${prod.name}`,
            `${actorName} menambahkan batch ${created.batchCode} (+${payload.qty} ${prod.unit}) ke "${prod.name}" (stok ${prevStock} → ${newStockVal} ${prod.unit})${expText}${detail}.`,
            JSON.stringify({
              product_id: productId,
              product_name: prod.name,
              batch_id: created.batchId,
              batch_code: created.batchCode,
              qty_added: payload.qty,
              previous_stock: prevStock,
              new_stock: newStockVal,
              unit: prod.unit,
              nearest_expiry_date: created.nearestExpiryDate,
              note: payload.note || null,
              stock_movement_id: stockMovementId,
              has_proof_image: Boolean(validatedProofDataUrl),
            }),
          ]
        );
      }

      await client.query('COMMIT');
      inTx = false;

      void logAudit({
        tenant_id: tenantContext.tenantId,
        user_id: userId,
        action: 'batch_adjust',
        resource_type: 'product_batch',
        resource_id: created.batchId,
        ip_address: getClientIp(req),
        user_agent: getUserAgent(req),
        status: 'success',
        metadata: {
          action: 'add',
          product_id: productId,
          batch_code: created.batchCode,
          qty: payload.qty,
          has_proof_image: Boolean(validatedProofDataUrl),
        },
      });

      return NextResponse.json(
        {
          ok: true,
          batch_id: created.batchId,
          batch_code: created.batchCode,
          new_stock: Number(nextStockRes.rows[0].stock_qty),
          nearest_expiry_date: created.nearestExpiryDate,
          has_proof_image: Boolean(validatedProofDataUrl),
          proof_movement_id: validatedProofDataUrl ? stockMovementId : null,
        },
        { status: 201 }
      );
    }

    // action === 'adjust'
    const batchRes = await client.query<{
      id: string;
      batch_code: string;
      qty_remaining: string | number;
      cost_price: string | number;
    }>(
      `SELECT id, batch_code, qty_remaining, cost_price
       FROM warung.product_batches
       WHERE id = $1 AND product_id = $2
       FOR UPDATE`,
      [payload.batch_id, productId]
    );
    const batch = batchRes.rows[0];
    if (!batch) {
      await client.query('ROLLBACK');
      inTx = false;
      return apiError('batch_not_found', 'Batch produk tidak ditemukan.', 404);
    }

    const signedDelta =
      ['damaged', 'expired', 'stolen'].includes(payload.reason)
        ? -Math.abs(payload.qty_delta)
        : payload.qty_delta;
    const currentBatchQty = Number(batch.qty_remaining) || 0;
    const nextBatchQty = Math.round((currentBatchQty + signedDelta) * 100) / 100;
    if (nextBatchQty < 0) {
      await client.query('ROLLBACK');
      inTx = false;
      return apiError(
        'insufficient_batch_stock',
        `Sisa batch ${batch.batch_code} hanya ${currentBatchQty} ${prod.unit}.`,
        409
      );
    }

    const currentProdStock = Number(prod.stock_qty) || 0;
    const nextProdStock = Math.round((currentProdStock + signedDelta) * 100) / 100;
    if (nextProdStock < 0) {
      await client.query('ROLLBACK');
      inTx = false;
      return apiError('insufficient_stock', 'Stok total produk tidak boleh minus.', 409);
    }

    if (signedDelta < 0) {
      await deductStockFefo(client, {
        productId,
        qty: Math.abs(signedDelta),
        preferredBatchId: batch.id,
      });
    } else {
      await client.query(
        `UPDATE warung.product_batches
         SET qty_remaining = qty_remaining + $2, qty_initial = qty_initial + $2, updated_at = now()
         WHERE id = $1`,
        [batch.id, signedDelta]
      );
    }

    const nearest = await syncProductNearestExpiry(client, productId);
    await client.query(
      `UPDATE warung.products SET stock_qty = $2, updated_at = now() WHERE id = $1`,
      [productId, nextProdStock]
    );
    await client.query(
      `INSERT INTO warung.stock_movements
         (product_id, batch_id, movement_type, qty_change, cost_price_snapshot, note, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        productId,
        batch.id,
        payload.reason,
        signedDelta,
        Number(batch.cost_price) || Number(prod.cost_price) || 0,
        `Batch ${batch.batch_code}${payload.note ? ` · ${payload.note}` : ''}`.slice(0, 250),
        userId,
      ]
    );

    await client.query('COMMIT');
    inTx = false;

    void logAudit({
      tenant_id: tenantContext.tenantId,
      user_id: userId,
      action: 'batch_adjust',
      resource_type: 'product_batch',
      resource_id: batch.id,
      ip_address: getClientIp(req),
      user_agent: getUserAgent(req),
      status: 'success',
      metadata: { action: 'adjust', product_id: productId, batch_code: batch.batch_code, delta: signedDelta, reason: payload.reason },
    });

    return NextResponse.json({
      ok: true,
      batch_id: batch.id,
      batch_code: batch.batch_code,
      batch_qty_remaining: nextBatchQty,
      new_stock: nextProdStock,
      nearest_expiry_date: nearest,
    });
  } catch (err) {
    if (inTx) await client.query('ROLLBACK').catch(() => {});
    console.error('POST /api/products/[id]/batches error:', err);
    return apiError('internal_error', 'Gagal memproses perubahan batch produk.', 500);
  } finally {
    client.release();
  }
}
