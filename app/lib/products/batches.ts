import { randomBytes } from 'node:crypto';
import type { PoolClient } from 'pg';

export interface ProductBatchRecord {
  id: string;
  product_id: string;
  batch_code: string;
  expiry_date: string | null;
  qty_initial: number;
  qty_remaining: number;
  cost_price: number;
  received_at: string;
  note: string;
}

export interface BatchDeductionAllocation {
  batch_id: string;
  batch_code: string;
  qty: number;
  cost_price_snapshot: number;
  expiry_date: string | null;
}

/**
 * Generates a compact human-readable batch code (e.g. `B20270315-A4F1` or `B20270101-A4F1`).
 *
 * @param expiryDate - Optional ISO date `YYYY-MM-DD`.
 * @returns Unique batch code string (<= 64 chars).
 * @example
 * generateBatchCode('2027-03-15'); // 'B20270315-3F9A'
 */
export function generateBatchCode(expiryDate?: string | null): string {
  const datePart =
    expiryDate && /^\d{4}-\d{2}-\d{2}$/.test(expiryDate)
      ? expiryDate.replace(/-/g, '')
      : new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const suffix = randomBytes(2).toString('hex').toUpperCase();
  return `B${datePart}-${suffix}`;
}

/**
 * Synchronizes `warung.products.nearest_expiry_date` from active positive-stock batches.
 * Picks the earliest non-null `expiry_date` among batches with `qty_remaining > 0`.
 *
 * @param client - Active tenant-scoped PostgreSQL client.
 * @param productId - Target product UUID.
 * @returns Earliest active expiry date (`YYYY-MM-DD`) or `null`.
 */
export async function syncProductNearestExpiry(
  client: PoolClient,
  productId: string
): Promise<string | null> {
  const res = await client.query<{ nearest: string | null }>(
    `SELECT TO_CHAR(MIN(expiry_date), 'YYYY-MM-DD') AS nearest
     FROM warung.product_batches
     WHERE product_id = $1
       AND qty_remaining > 0
       AND expiry_date IS NOT NULL`,
    [productId]
  );
  const nearest = res.rows[0]?.nearest ?? null;
  await client.query(
    `UPDATE warung.products
     SET nearest_expiry_date = $2::date, updated_at = now()
     WHERE id = $1`,
    [productId, nearest]
  );
  return nearest;
}

/**
 * Creates a new product batch row for incoming stock (preserving separate expiry dates per receipt)
 * or increments an explicitly targeted batch when `batchCode` matches an existing row with the same expiry.
 *
 * @param client - Active tenant-scoped PostgreSQL transaction client.
 * @param params - Batch receipt metadata (`productId`, `qty`, `expiryDate`, `costPrice`, `batchCode`, `note`, `userId`).
 * @returns Created or updated batch row ID and resolved `nearest_expiry_date`.
 */
export async function createOrIncrementBatch(
  client: PoolClient,
  params: {
    productId: string;
    qty: number;
    expiryDate?: string | null;
    costPrice?: number;
    batchCode?: string | null;
    note?: string;
    userId?: string | null;
    tenantId?: string | null;
    outletId?: string | null;
  }
): Promise<{ batchId: string; batchCode: string; nearestExpiryDate: string | null }> {
  const safeQty = Math.round(Number(params.qty) * 100) / 100;
  if (!Number.isFinite(safeQty) || safeQty <= 0) {
    const nearest = await syncProductNearestExpiry(client, params.productId);
    return { batchId: '', batchCode: '', nearestExpiryDate: nearest };
  }

  const normalizedExpiry =
    params.expiryDate && /^\d{4}-\d{2}-\d{2}$/.test(params.expiryDate.trim())
      ? params.expiryDate.trim()
      : null;
  const requestedCode = params.batchCode?.trim().slice(0, 64) || '';
  const safeCost = Math.max(0, Number(params.costPrice ?? 0) || 0);
  const safeNote = (params.note ?? '').trim().slice(0, 250);

  let batchId = '';
  let batchCode = requestedCode || generateBatchCode(normalizedExpiry);

  // Materialize legacy untracked stock into BATCH-AWAL before recording a newer batch
  // so FEFO/FIFO never skips older existing stock.
  const prodRes = await client.query<{
    stock_qty: string | number;
    cost_price: string | number;
    nearest_expiry_date: string | null;
    created_at: Date | string | null;
  }>(
    `SELECT stock_qty, cost_price,
            TO_CHAR(nearest_expiry_date, 'YYYY-MM-DD') AS nearest_expiry_date,
            created_at
     FROM warung.products
     WHERE id = $1
     LIMIT 1`,
    [params.productId]
  );
  const prodRow = prodRes.rows[0];
  if (prodRow) {
    const sumRes = await client.query<{ total_remaining: string | number }>(
      `SELECT COALESCE(SUM(qty_remaining), 0) AS total_remaining
       FROM warung.product_batches
       WHERE product_id = $1 AND qty_remaining > 0`,
      [params.productId]
    );
    const trackedTotal = Math.max(0, Number(sumRes.rows[0]?.total_remaining ?? 0));
    const productStock = Math.max(0, Number(prodRow.stock_qty ?? 0));
    const preExistingStock = Math.max(0, Math.round((productStock - safeQty) * 100) / 100);
    const untracked = Math.round((preExistingStock - trackedTotal) * 100) / 100;
    if (untracked > 0) {
      await client.query(
        `INSERT INTO warung.product_batches (
           product_id, batch_code, expiry_date, qty_initial, qty_remaining,
           cost_price, received_at, note, created_by
         ) VALUES (
           $1, 'BATCH-AWAL', $2::date, $3, $3,
           $4, COALESCE($5::timestamptz, clock_timestamp() - interval '1 millisecond'),
           'Stok lama sebelum pencatatan batch baru', $6
         )`,
        [
          params.productId,
          prodRow.nearest_expiry_date,
          untracked,
          Math.max(0, Number(prodRow.cost_price ?? 0)),
          prodRow.created_at ?? null,
          params.userId || null,
        ]
      );
    }
  }

  // Merge only when caller explicitly supplied the same batch_code AND expiry_date matches
  if (requestedCode) {
    const existing = await client.query<{ id: string; batch_code: string }>(
      `SELECT id, batch_code
       FROM warung.product_batches
       WHERE product_id = $1
         AND LOWER(batch_code) = LOWER($2)
         AND expiry_date IS NOT DISTINCT FROM $3::date
       LIMIT 1
       FOR UPDATE`,
      [params.productId, requestedCode, normalizedExpiry]
    );
    if (existing.rows.length > 0) {
      batchId = existing.rows[0].id;
      batchCode = existing.rows[0].batch_code;
      await client.query(
        `UPDATE warung.product_batches
         SET qty_initial = qty_initial + $2,
             qty_remaining = qty_remaining + $2,
             cost_price = CASE WHEN $3 > 0 THEN $3 ELSE cost_price END,
             updated_at = now()
         WHERE id = $1`,
        [batchId, safeQty, safeCost]
      );
    }
  }

  if (!batchId) {
    const ins = await client.query<{ id: string; batch_code: string }>(
      `INSERT INTO warung.product_batches (
         product_id, batch_code, expiry_date, qty_initial, qty_remaining,
         cost_price, received_at, note, created_by
       ) VALUES ($1, $2, $3::date, $4, $4, $5, clock_timestamp(), $6, $7)
       RETURNING id, batch_code`,
      [
        params.productId,
        batchCode,
        normalizedExpiry,
        safeQty,
        safeCost,
        safeNote,
        params.userId || null,
      ]
    );
    batchId = ins.rows[0].id;
    batchCode = ins.rows[0].batch_code;
  }

  const nearestExpiryDate = await syncProductNearestExpiry(client, params.productId);
  return { batchId, batchCode, nearestExpiryDate };
}

/**
 * Deducts stock following strict FEFO ordering (`expiry_date ASC NULLS LAST, received_at ASC, id ASC`).
 * When `saleId` is provided, records `warung.sale_item_batch_allocations` so cancel/void restores
 * the exact original batches. Optionally targets a single `preferredBatchId` for manual write-offs.
 *
 * @param client - Active tenant-scoped PostgreSQL transaction client.
 * @param params - Deduction parameters.
 * @returns Allocations applied and synchronized `nearest_expiry_date`.
 */
export async function deductStockFefo(
  client: PoolClient,
  params: {
    productId: string;
    qty: number;
    saleId?: string | null;
    saleItemId?: number | null;
    preferredBatchId?: string | null;
  }
): Promise<{ allocations: BatchDeductionAllocation[]; nearestExpiryDate: string | null }> {
  const needTotal = Math.round(Number(params.qty) * 100) / 100;
  if (!Number.isFinite(needTotal) || needTotal <= 0) {
    return {
      allocations: [],
      nearestExpiryDate: await syncProductNearestExpiry(client, params.productId),
    };
  }

  const batchRes = params.preferredBatchId
    ? await client.query<{
        id: string;
        batch_code: string;
        qty_remaining: string | number;
        cost_price: string | number;
        expiry_date: string | null;
      }>(
        `SELECT id, batch_code, qty_remaining, cost_price, TO_CHAR(expiry_date, 'YYYY-MM-DD') AS expiry_date
         FROM warung.product_batches
         WHERE product_id = $1 AND qty_remaining > 0
         ORDER BY CASE WHEN id = $2 THEN 0 ELSE 1 END,
                  expiry_date ASC NULLS LAST, received_at ASC, batch_seq ASC
         FOR UPDATE`,
        [params.productId, params.preferredBatchId]
      )
    : await client.query<{
        id: string;
        batch_code: string;
        qty_remaining: string | number;
        cost_price: string | number;
        expiry_date: string | null;
      }>(
        `SELECT id, batch_code, qty_remaining, cost_price, TO_CHAR(expiry_date, 'YYYY-MM-DD') AS expiry_date
         FROM warung.product_batches
         WHERE product_id = $1 AND qty_remaining > 0
         ORDER BY expiry_date ASC NULLS LAST, received_at ASC, batch_seq ASC
         FOR UPDATE`,
        [params.productId]
      );

  let remainingToTake = needTotal;
  const allocations: BatchDeductionAllocation[] = [];

  for (const batch of batchRes.rows) {
    if (remainingToTake <= 0) break;
    const available = Math.max(0, Number(batch.qty_remaining) || 0);
    if (available <= 0) continue;

    const take = Math.round(Math.min(available, remainingToTake) * 100) / 100;
    if (take <= 0) continue;

    await client.query(
      `UPDATE warung.product_batches
       SET qty_remaining = GREATEST(0, qty_remaining - $2), updated_at = now()
       WHERE id = $1`,
      [batch.id, take]
    );

    const costSnapshot = Number(batch.cost_price) || 0;
    allocations.push({
      batch_id: batch.id,
      batch_code: batch.batch_code,
      qty: take,
      cost_price_snapshot: costSnapshot,
      expiry_date: batch.expiry_date,
    });

    if (params.saleId) {
      await client.query(
        `INSERT INTO warung.sale_item_batch_allocations (
           sale_id, sale_item_id, product_id, batch_id, qty, cost_price_snapshot
         ) VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          params.saleId,
          params.saleItemId ?? null,
          params.productId,
          batch.id,
          take,
          costSnapshot,
        ]
      );
    }

    remainingToTake = Math.round((remainingToTake - take) * 100) / 100;
  }

  // Legacy gap tolerance: if sum(product_batches) < products.stock_qty, product stock is still deducted by caller.
  const nearestExpiryDate = await syncProductNearestExpiry(client, params.productId);
  return { allocations, nearestExpiryDate };
}

/**
 * Restores all batch allocations consumed by a sale during cancel or void,
 * removes the allocation rows, and refreshes `nearest_expiry_date` for affected products.
 *
 * @param client - Active tenant-scoped PostgreSQL transaction client.
 * @param params - `{ saleId }` of the cancelled/voided sale.
 * @returns Total restored allocation rows.
 */
export async function restoreSaleBatches(
  client: PoolClient,
  params: { saleId: string }
): Promise<number> {
  const allocRes = await client.query<{
    id: number;
    product_id: string;
    batch_id: string;
    qty: string | number;
  }>(
    `SELECT id, product_id, batch_id, qty
     FROM warung.sale_item_batch_allocations
     WHERE sale_id = $1
     ORDER BY id ASC
     FOR UPDATE`,
    [params.saleId]
  );

  if (allocRes.rows.length === 0) return 0;

  const affectedProducts = new Set<string>();
  for (const alloc of allocRes.rows) {
    const qty = Number(alloc.qty) || 0;
    if (qty > 0) {
      await client.query(
        `UPDATE warung.product_batches
         SET qty_remaining = qty_remaining + $2, updated_at = now()
         WHERE id = $1`,
        [alloc.batch_id, qty]
      );
      affectedProducts.add(alloc.product_id);
    }
  }

  await client.query(
    `DELETE FROM warung.sale_item_batch_allocations WHERE sale_id = $1`,
    [params.saleId]
  );

  for (const productId of affectedProducts) {
    await syncProductNearestExpiry(client, productId);
  }

  return allocRes.rows.length;
}
