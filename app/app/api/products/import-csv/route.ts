import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { beginTransaction } from '@/lib/transaction';
import { logStockChange } from '@/lib/product-write';
import { requireAuth, requireRole } from '@/lib/rbac';
import { getClientIp, getUserAgent, logAudit } from '@/lib/audit-logger';
import { MAX_CSV_IMPORT_ROWS, type CsvProductRow } from '@/lib/products/csv';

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
 * Atomically upserts up to 500 validated catalog products from CSV (owner-only).
 */
export async function POST(req: NextRequest) {
  const { errorResponse, userId } = requireAuth(req);
  if (errorResponse) return errorResponse;

  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  let body: { rows?: unknown[] };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Format JSON tidak valid.' }, { status: 400 });
  }

  if (!Array.isArray(body?.rows) || body.rows.length === 0) {
    return NextResponse.json({ error: 'Daftar produk untuk diimpor kosong.' }, { status: 400 });
  }
  if (body.rows.length > MAX_CSV_IMPORT_ROWS) {
    return NextResponse.json({ error: `Maksimal ${MAX_CSV_IMPORT_ROWS} produk per batch impor.` }, { status: 400 });
  }

  // Deduplicate by barcode (last row wins) while validating each row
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
    return NextResponse.json({ error: 'Tidak ada baris produk yang valid untuk diimpor.' }, { status: 400 });
  }

  const client = await db.connect();
  let created = 0;
  let updated = 0;

  try {
    await beginTransaction(client);

    for (const row of deduped.values()) {
      const existing = await client.query(
        'SELECT id, stock_qty FROM warung.products WHERE barcode = $1 LIMIT 1',
        [row.barcode]
      );

      if (existing.rows.length > 0) {
        const prevId = existing.rows[0].id as string;
        const prevStock = Number(existing.rows[0].stock_qty) || 0;
        await client.query(
          `UPDATE warung.products
           SET name = $1, category = $2, unit = $3, cost_price = $4, sell_price = $5,
               stock_qty = $6, reorder_threshold = $7, is_active = true, updated_at = NOW()
           WHERE id = $8`,
          [row.name, row.category, row.unit, row.cost_price, row.sell_price, row.stock_qty, row.reorder_threshold, prevId]
        );
        if (row.stock_qty !== prevStock) {
          await logStockChange(client, prevId, prevStock, row.stock_qty, userId, 'Impor CSV katalog');
        }
        updated++;
      } else {
        const inserted = await client.query(
          `INSERT INTO warung.products
           (barcode, name, category, unit, cost_price, sell_price, stock_qty, reorder_threshold, is_active)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true)
           RETURNING id`,
          [row.barcode, row.name, row.category, row.unit, row.cost_price, row.sell_price, row.stock_qty, row.reorder_threshold]
        );
        const newId = inserted.rows[0].id as string;
        if (row.stock_qty > 0) {
          await logStockChange(client, newId, 0, row.stock_qty, userId, 'Stok awal impor CSV');
        }
        created++;
      }
    }

    await client.query('COMMIT');

    await logAudit({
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
    await client.query('ROLLBACK').catch(() => {});
    console.error('products import-csv error:', err);
    return NextResponse.json({ error: 'Gagal memproses impor CSV produk.' }, { status: 500 });
  } finally {
    client.release();
  }
}
