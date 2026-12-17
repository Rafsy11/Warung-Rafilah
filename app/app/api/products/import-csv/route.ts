import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { beginTransaction } from '@/lib/transaction';
import { requireAuth, requireRole } from '@/lib/rbac';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { getClientIp, getUserAgent, logAudit } from '@/lib/audit-logger';
import { MAX_CSV_IMPORT_ROWS, type CsvProductRow } from '@/lib/products/csv';
import { apiError } from '@/lib/api/response';

function validateImportRow(raw: unknown): CsvProductRow | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const barcode = typeof r.barcode === 'string' ? r.barcode.trim().slice(0, 64) : '';
  const name = typeof r.name === 'string' ? r.name.trim().slice(0, 150) : '';
  const category = typeof r.category === 'string' && r.category.trim() ? r.category.trim().slice(0, 60) : 'Lainnya';
  const unit = typeof r.unit === 'string' && r.unit.trim() ? r.unit.trim().slice(0, 30) : 'pcs';
  const costPrice = Number(r.cost_price ?? 0);
  const sellPrice = Number(r.sell_price ?? 0);
  const stockQty = Number(r.stock_qty ?? 0);
  const reorderThreshold = Number(r.reorder_threshold ?? 5);

  if (!barcode || !name) return null;
  if (!Number.isFinite(sellPrice) || sellPrice <= 0) return null;
  if (!Number.isFinite(costPrice) || costPrice < 0) return null;
  if (!Number.isFinite(stockQty) || stockQty < 0) return null;

  return {
    barcode,
    name,
    category,
    unit,
    cost_price: Math.round(costPrice),
    sell_price: Math.round(sellPrice),
    stock_qty: Math.round(stockQty),
    reorder_threshold: Number.isFinite(reorderThreshold) && reorderThreshold >= 0 ? Math.round(reorderThreshold) : 5,
  };
}

/**
 * POST /api/products/import-csv
 * Atomically batch-upserts up to 500 validated catalog products from CSV (owner-only).
 */
export async function POST(req: NextRequest) {
  const { errorResponse, userId, tenantContext } = requireAuth(req);
  if (errorResponse) return errorResponse;

  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/products/import-csv');
  if (rateLimited) return rateLimited;

  let body: { rows?: unknown[] };
  try {
    body = await req.json();
  } catch {
    return apiError('bad_request', 'Format JSON tidak valid.', 400);
  }

  if (!Array.isArray(body?.rows) || body.rows.length === 0) {
    return apiError('validation_error', 'Daftar produk untuk diimpor kosong.', 400);
  }
  if (body.rows.length > MAX_CSV_IMPORT_ROWS) {
    return apiError('validation_error', `Maksimal ${MAX_CSV_IMPORT_ROWS} produk per batch impor.`, 400);
  }

  const deduped = new Map<string, CsvProductRow>();
  let invalidCount = 0;
  for (const item of body.rows) {
    const valid = validateImportRow(item);
    if (!valid) {
      invalidCount++;
      continue;
    }
    deduped.set(valid.barcode, valid);
  }

  if (deduped.size === 0) {
    return apiError('validation_error', 'Tidak ada baris produk yang valid untuk diimpor.', 400);
  }

  const allRows = Array.from(deduped.values());
  const allBarcodes = allRows.map(r => r.barcode);

  const client = await db.connect();
  let inTx = false;

  try {
    await beginTransaction(client, tenantContext);
    inTx = true;

    await client.query(`SELECT set_config('app.price_change_source', 'bulk_update', true)`);

    // 1. Batch-lock existing products by barcode
    const existingRes = await client.query(
      'SELECT id, barcode, stock_qty FROM warung.products WHERE barcode = ANY($1::text[]) ORDER BY id ASC FOR UPDATE',
      [allBarcodes]
    );
    const existingMap = new Map<string, { id: string; stock_qty: number }>();
    for (const row of existingRes.rows as Array<{ id: string; barcode: string; stock_qty: string | number }>) {
      existingMap.set(row.barcode, { id: row.id, stock_qty: Number(row.stock_qty) || 0 });
    }

    const toUpdate: Array<CsvProductRow & { id: string; prev_stock: number }> = [];
    const toInsert: CsvProductRow[] = [];

    for (const row of allRows) {
      const existing = existingMap.get(row.barcode);
      if (existing) {
        toUpdate.push({ ...row, id: existing.id, prev_stock: existing.stock_qty });
      } else {
        toInsert.push(row);
      }
    }

    const movements: Array<{ productId: string; qtyDelta: number; costPrice: number; note: string }> = [];

    // 2. Batch-update existing products
    if (toUpdate.length > 0) {
      await client.query(
        `UPDATE warung.products p
         SET name = v.name,
             category = v.category,
             unit = v.unit,
             cost_price = v.cost_price,
             sell_price = v.sell_price,
             stock_qty = v.stock_qty,
             reorder_threshold = v.reorder_threshold,
             is_active = true,
             updated_at = NOW()
         FROM (
           SELECT unnest($1::uuid[]) AS id,
                  unnest($2::text[]) AS name,
                  unnest($3::text[]) AS category,
                  unnest($4::text[]) AS unit,
                  unnest($5::numeric[]) AS cost_price,
                  unnest($6::numeric[]) AS sell_price,
                  unnest($7::numeric[]) AS stock_qty,
                  unnest($8::int[]) AS reorder_threshold
         ) v
         WHERE p.id = v.id`,
        [
          toUpdate.map(r => r.id),
          toUpdate.map(r => r.name),
          toUpdate.map(r => r.category),
          toUpdate.map(r => r.unit),
          toUpdate.map(r => r.cost_price),
          toUpdate.map(r => r.sell_price),
          toUpdate.map(r => r.stock_qty),
          toUpdate.map(r => r.reorder_threshold),
        ]
      );

      for (const r of toUpdate) {
        const delta = r.stock_qty - r.prev_stock;
        if (delta !== 0) {
          movements.push({
            productId: r.id,
            qtyDelta: delta,
            costPrice: r.cost_price,
            note: 'Impor CSV katalog',
          });
        }
      }
    }

    // 3. Batch-insert new products
    if (toInsert.length > 0) {
      const insertedRes = await client.query(
        `INSERT INTO warung.products
         (barcode, name, category, unit, cost_price, sell_price, stock_qty, reorder_threshold, is_active)
         SELECT unnest($1::text[]), unnest($2::text[]), unnest($3::text[]), unnest($4::text[]),
                unnest($5::numeric[]), unnest($6::numeric[]), unnest($7::numeric[]), unnest($8::int[]), true
         RETURNING id, barcode`,
        [
          toInsert.map(r => r.barcode),
          toInsert.map(r => r.name),
          toInsert.map(r => r.category),
          toInsert.map(r => r.unit),
          toInsert.map(r => r.cost_price),
          toInsert.map(r => r.sell_price),
          toInsert.map(r => r.stock_qty),
          toInsert.map(r => r.reorder_threshold),
        ]
      );

      const insertedByBarcode = new Map<string, string>();
      for (const row of insertedRes.rows as Array<{ id: string; barcode: string }>) {
        insertedByBarcode.set(row.barcode, row.id);
      }

      for (const r of toInsert) {
        const newId = insertedByBarcode.get(r.barcode);
        if (newId && r.stock_qty > 0) {
          movements.push({
            productId: newId,
            qtyDelta: r.stock_qty,
            costPrice: r.cost_price,
            note: 'Stok awal impor CSV',
          });
        }
      }
    }

    // 4. Batch-insert stock movements
    if (movements.length > 0) {
      await client.query(
        `INSERT INTO warung.stock_movements (product_id, movement_type, qty_change, cost_price_snapshot, note, created_by)
         SELECT unnest($1::uuid[]), 'adjustment', unnest($2::numeric[]), unnest($3::numeric[]), unnest($4::text[]), $5`,
        [
          movements.map(m => m.productId),
          movements.map(m => m.qtyDelta),
          movements.map(m => m.costPrice),
          movements.map(m => m.note),
          userId || null,
        ]
      );
    }

    await client.query('COMMIT');
    inTx = false;

    const created = toInsert.length;
    const updated = toUpdate.length;

    await logAudit({
      tenant_id: tenantContext.tenantId,
      user_id: userId || undefined,
      action: 'products_csv_import',
      resource_type: 'product',
      ip_address: getClientIp(req),
      user_agent: getUserAgent(req),
      metadata: { created, updated, invalidCount },
      status: 'success',
    });

    return NextResponse.json({ created, updated, skipped: invalidCount }, { status: 200 });
  } catch (err) {
    if (inTx) {
      await client.query('ROLLBACK').catch(() => {});
    }
    console.error('products import-csv error:', err);
    return apiError('internal_error', 'Gagal memproses impor CSV produk.', 500);
  } finally {
    client.release();
  }
}
