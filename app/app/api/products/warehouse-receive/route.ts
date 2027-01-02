import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '@/lib/db';
import { beginTransaction } from '@/lib/transaction';
import {
  isManagementRole,
  requireRole,
  resolveTenantContext,
  STOCK_OPERATOR_ROLES,
} from '@/lib/rbac';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { logAudit, getClientIp, getUserAgent } from '@/lib/audit-logger';
import { apiError } from '@/lib/api/response';
import { validateProofImageDataUrl } from '@/lib/pos/validate-proof-image';
import { createOrIncrementBatch } from '@/lib/products/batches';

const DEFAULT_REORDER_THRESHOLD = 5;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const warehouseReceiveSchema = z.object({
  barcode: z.string().trim().min(1, 'Barcode wajib diisi.').max(64),
  name: z.string().trim().min(1, 'Nama barang wajib diisi.').max(200),
  category: z
    .string()
    .trim()
    .max(50)
    .optional()
    .transform(v => (v && v.length > 0 ? v : 'Umum')),
  unit: z
    .string()
    .trim()
    .max(20)
    .optional()
    .transform(v => (v && v.length > 0 ? v : 'pcs')),
  stock_qty: z.number().int().positive('Jumlah barang masuk harus lebih dari 0.').max(1_000_000),
  reorder_threshold: z
    .number()
    .int()
    .min(0)
    .max(1_000_000)
    .optional()
    .default(DEFAULT_REORDER_THRESHOLD),
  nearest_expiry_date: z
    .string()
    .trim()
    .nullable()
    .optional()
    .transform(v => {
      if (!v) return null;
      return ISO_DATE_RE.test(v) ? v : '__INVALID__';
    }),
  sell_price: z.number().finite().min(0).max(1e9).optional().default(0),
  cost_price: z.number().finite().min(0).max(1e9).optional().default(0),
  note: z.string().trim().max(200).optional().default(''),
  batch_code: z.string().trim().max(64).optional(),
  proofImageData: z.string().optional(),
  proof_image_data: z.string().optional(),
});

/**
 * POST /api/products/warehouse-receive
 * Records a newly arrived product SKU from Warehouse or Owner (Opsi 3A).
 * When `sell_price` or `cost_price` is omitted (`0`), the SKU is flagged for Owner pricing
 * completion via `warung.owner_notifications` and cannot be sold at Rp 0 in POS checkout.
 */
export async function POST(request: NextRequest) {
  const forbidden = requireRole(request, STOCK_OPERATOR_ROLES);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(request);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

  const rateLimited = enforceRateLimit(request, 'API_WRITE', '/api/products/warehouse-receive');
  if (rateLimited) return rateLimited;

  const userId = request.headers.get('x-user-id') ?? undefined;
  const userRole = request.headers.get('x-user-role') ?? '';
  const isOwner = isManagementRole(userRole);

  try {
    const body = await request.json();
    const parsed = warehouseReceiveSchema.safeParse(body);
    if (!parsed.success) {
      return apiError('validation_error', parsed.error.issues[0]?.message || 'Data barang baru tidak valid.', 400);
    }

    const {
      barcode,
      name,
      category,
      unit,
      stock_qty,
      reorder_threshold,
      nearest_expiry_date,
      sell_price,
      cost_price,
      note,
      batch_code,
      proofImageData,
      proof_image_data,
    } = parsed.data;

    if (nearest_expiry_date === '__INVALID__') {
      return apiError('validation_error', 'Format tanggal kedaluwarsa harus YYYY-MM-DD.', 400);
    }

    const rawProof = proofImageData ?? proof_image_data;
    let validatedProofDataUrl: string | null = null;
    if (!isOwner || (typeof rawProof === 'string' && rawProof.trim() !== '')) {
      const proofCheck = validateProofImageDataUrl(rawProof);
      if (!proofCheck.ok) {
        return apiError('validation_error', proofCheck.message, 400);
      }
      validatedProofDataUrl = proofCheck.dataUrl;
    }

    if (!isOwner && (sell_price > 0 || cost_price > 0)) {
      return apiError(
        'forbidden',
        'Staf Gudang tidak diizinkan mengatur harga jual atau harga modal. Harga akan dilengkapi oleh Pemilik.',
        403
      );
    }

    const effectiveSellPrice = isOwner ? sell_price : 0;
    const effectiveCostPrice = isOwner ? cost_price : 0;
    const needsPricing = effectiveSellPrice <= 0 || effectiveCostPrice <= 0;

    const client = await db.connect();
    let inTx = false;
    try {
      await beginTransaction(client, tenantCtx);
      inTx = true;

      const { rows: existing } = await client.query(
        'SELECT id, name, is_active FROM warung.products WHERE LOWER(BTRIM(barcode)) = LOWER(BTRIM($1)) FOR UPDATE',
        [barcode]
      );
      if (existing.length > 0 && existing[0].is_active) {
        await client.query('ROLLBACK');
        inTx = false;
        return apiError(
          'barcode_exists',
          `Barcode "${barcode}" sudah terdaftar sebagai "${existing[0].name}". Gunakan tombol + Terima Stok pada barang tersebut.`,
          409,
          { conflictProductId: existing[0].id, conflictProductName: existing[0].name }
        );
      }

      let productRow: Record<string, unknown>;
      if (existing.length > 0) {
        const res = await client.query(
          `UPDATE warung.products
           SET name = $1, category = $2, unit = $3, cost_price = $4, sell_price = $5,
               stock_qty = $6, reorder_threshold = $7, nearest_expiry_date = $8::date,
               is_active = true, updated_at = now()
           WHERE id = $9
           RETURNING id, barcode, name, category, unit, sell_price, stock_qty, reorder_threshold,
                     TO_CHAR(nearest_expiry_date, 'YYYY-MM-DD') AS nearest_expiry_date`,
          [name, category, unit, effectiveCostPrice, effectiveSellPrice, stock_qty, reorder_threshold, nearest_expiry_date, existing[0].id]
        );
        productRow = res.rows[0];
      } else {
        const res = await client.query(
          `INSERT INTO warung.products
             (barcode, name, category, unit, cost_price, sell_price, stock_qty, reorder_threshold, nearest_expiry_date)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::date)
           RETURNING id, barcode, name, category, unit, sell_price, stock_qty, reorder_threshold,
                     TO_CHAR(nearest_expiry_date, 'YYYY-MM-DD') AS nearest_expiry_date`,
          [barcode, name, category, unit, effectiveCostPrice, effectiveSellPrice, stock_qty, reorder_threshold, nearest_expiry_date]
        );
        productRow = res.rows[0];
      }

      const createdBatch = await createOrIncrementBatch(client, {
        productId: String(productRow.id),
        qty: stock_qty,
        expiryDate: nearest_expiry_date,
        costPrice: effectiveCostPrice,
        batchCode: batch_code,
        note: note || 'Barang baru diterima oleh Gudang',
        userId: userId || null,
      });

      const movRes = await client.query<{ id: string }>(
        `INSERT INTO warung.stock_movements
           (product_id, batch_id, movement_type, qty_change, cost_price_snapshot, note, proof_image_data, created_by)
         VALUES ($1, $2, 'restock', $3, $4, $5, $6, $7)
         RETURNING id`,
        [
          productRow.id,
          createdBatch.batchId || null,
          stock_qty,
          effectiveCostPrice,
          note || 'Barang baru diterima oleh Gudang',
          validatedProofDataUrl,
          userId || null,
        ]
      );
      const stockMovementId = movRes.rows[0]?.id ?? null;

      let actorName =
        userRole === 'owner' ? 'Pemilik' : userRole === 'admin' ? 'Admin Toko' : 'Staf Gudang';
      if (userId) {
        const actorRes = await client.query<{ full_name: string }>(
          'SELECT full_name FROM core.users WHERE id = $1 LIMIT 1',
          [userId]
        );
        if (actorRes.rows[0]?.full_name) actorName = actorRes.rows[0].full_name;
      }

      if (!isOwner || needsPricing) {
        const pricingFlag = needsPricing
          ? ' Harga jual/modal belum lengkap — mohon lengkapi di tab Produk.'
          : '';
        await client.query(
          `INSERT INTO warung.owner_notifications
             (actor_user_id, actor_name, category, title, message, metadata, approval_status, is_read)
           VALUES ($1, $2, 'warehouse_product_create', $3, $4, $5::jsonb, 'info', false)`,
          [
            userId || null,
            actorName,
            needsPricing ? `Barang baru perlu harga: ${name}` : `Barang baru: ${name}`,
            `${actorName} menginput barang baru "${name}" (${barcode}) sebanyak ${stock_qty} ${unit}.${pricingFlag}`,
            JSON.stringify({
              product_id: productRow.id,
              barcode,
              product_name: name,
              stock_qty,
              unit,
              needs_pricing: needsPricing,
              nearest_expiry_date,
              note: note || null,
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
        action: 'warehouse_product_create',
        resource_type: 'product',
        resource_id: String(productRow.id),
        ip_address: getClientIp(request),
        user_agent: getUserAgent(request),
        status: 'success',
        metadata: { barcode, stock_qty, needs_pricing: needsPricing, role: userRole },
      });

      return NextResponse.json(
        {
          success: true,
          product: isOwner ? { ...productRow, cost_price: effectiveCostPrice } : productRow,
          needs_pricing: needsPricing,
        },
        { status: 201 }
      );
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
    console.error('warehouse-receive error:', err);
    return apiError('internal_error', 'Gagal menyimpan barang baru.', 500);
  }
}
