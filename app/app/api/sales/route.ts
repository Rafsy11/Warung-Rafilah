import { createHash, randomUUID } from 'node:crypto';
import { beginTransaction, tenantQuery } from '@/lib/transaction';
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { z } from 'zod';
import { requireRole, requireAuth, resolveTenantContext } from '@/lib/rbac';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { logAudit, getClientIp, getUserAgent } from '@/lib/audit-logger';
import { getStoreSettings } from '@/lib/store-settings';
import { jakartaDate } from '@/lib/date';
import { apiError, parseIntQueryParam, parseIsoDateParam, wibDateRangeBounds } from '@/lib/api/response';

const DEFAULT_MAX_CASHIER_DISCOUNT_PCT = 25;
const WEBHOOK_TIMEOUT_MS = 5_000;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const saleItemSchema = z
  .object({
    product_id: z.string().nullable().optional(),
    is_manual: z.boolean().optional().default(false),
    custom_name: z.string().trim().max(150).optional(),
    quantity: z.number().int().positive().max(10_000),
    unit_price: z.number().finite().nonnegative().max(100_000_000),
    subtotal: z.number().finite().nonnegative(),
    barcode: z.string().optional(),
    name: z.string().trim().max(150).optional(),
  })
  .superRefine((item, ctx) => {
    const looksManual =
      item.is_manual ||
      !item.product_id ||
      item.product_id.startsWith('custom-');

    if (looksManual) {
      const label = (item.custom_name || item.name || '').trim();
      if (!label) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['custom_name'],
          message: 'Nama item manual wajib diisi.',
        });
      }
      if (item.unit_price <= 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['unit_price'],
          message: 'Harga item manual harus lebih dari 0.',
        });
      }
    } else if (!item.product_id || !UUID_REGEX.test(item.product_id)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['product_id'],
        message: 'ID produk harus berupa UUID yang valid.',
      });
    }
  });

const saleRequestSchema = z.object({
  checkout_key: z.string().uuid(),
  total_amount: z.number().finite().nonnegative(),
  discount: z.number().finite().nonnegative().optional().default(0),
  payment_method: z.enum(['CASH', 'QRIS', 'transfer', 'SPLIT', 'DEBT', 'debt']),
  payment_received: z.number().finite().nonnegative().default(0),
  change_given: z.number().finite().nonnegative().default(0),
  items: z.array(saleItemSchema).min(1).max(200),
  split_cash_amount: z.number().finite().nonnegative().optional(),
  split_qris_amount: z.number().finite().nonnegative().optional(),
  customer_id: z.string().uuid().optional(),
});

interface StockConflict {
  product_id: string;
  name: string;
  available: number;
  requested: number;
}

class InsufficientStockError extends Error {
  readonly conflicts: StockConflict[];

  constructor(conflicts: StockConflict[]) {
    const first = conflicts[0];
    super(
      first
        ? `Stok "${first.name}" tidak mencukupi (tersedia ${first.available}, diminta ${first.requested}).`
        : 'Stok produk tidak mencukupi.'
    );
    this.name = 'InsufficientStockError';
    this.conflicts = conflicts;
  }
}

class DiscountLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DiscountLimitError';
  }
}

function getMaxCashierDiscountPct(): number {
  const raw = Number(process.env.MAX_CASHIER_DISCOUNT_PERCENT);
  if (Number.isFinite(raw) && raw >= 0 && raw <= 100) {
    return raw;
  }
  return DEFAULT_MAX_CASHIER_DISCOUNT_PCT;
}

/** GET /api/sales?date=YYYY-MM-DD&limit=50 */
export async function GET(req: NextRequest) {
  const forbidden = requireRole(req, ['owner', 'cashier']);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

  const { searchParams } = req.nextUrl;
  const rawDate = searchParams.get('date');
  const date = rawDate ? parseIsoDateParam(rawDate) : jakartaDate();
  if (!date) {
    return apiError('bad_request', 'Format parameter date harus YYYY-MM-DD.', 400);
  }

  const limitParsed = parseIntQueryParam(searchParams.get('limit'), { min: 1, max: 200, fallback: 50 });
  if ('error' in limitParsed) {
    return apiError('bad_request', `Limit tidak valid: ${limitParsed.error}`, 400);
  }

  const userRole = req.headers.get('x-user-role');
  const userId = req.headers.get('x-user-id');
  const [startIso, endIso] = wibDateRangeBounds(date);

  try {
    const isOwner = userRole === 'owner';
    const query = isOwner
      ? `SELECT id, transaction_code, total_amount, payment_method, status, created_at
         FROM warung.sales
         WHERE created_at >= $1::timestamptz AND created_at < $2::timestamptz
           AND status = 'completed'
         ORDER BY created_at DESC
         LIMIT $3`
      : `SELECT id, transaction_code, total_amount, payment_method, status, created_at
         FROM warung.sales
         WHERE created_at >= $1::timestamptz AND created_at < $2::timestamptz
           AND status = 'completed'
           AND cashier_id = $4
         ORDER BY created_at DESC
         LIMIT $3`;

    const params = isOwner ? [startIso, endIso, limitParsed.value] : [startIso, endIso, limitParsed.value, userId];
    const { rows } = await tenantQuery(tenantCtx, query, params, { readOnly: true });
    return NextResponse.json({ items: rows, total: rows.length });
  } catch (err) {
    console.error('sales GET error:', err);
    return apiError('internal_error', 'Gagal memuat daftar transaksi.', 500);
  }
}

export async function POST(request: NextRequest) {
  const { errorResponse, userId: cashier_id, userRole, tenantContext } = requireAuth(request);
  if (errorResponse) return errorResponse;

  const forbidden = requireRole(request, ['owner', 'cashier']);
  if (forbidden) return forbidden;

  const rateLimited = enforceRateLimit(request, 'API_WRITE', '/api/sales');
  if (rateLimited) return rateLimited;

  try {
    const body = await request.json();
    const parsed = saleRequestSchema.safeParse(body);

    if (!parsed.success) {
      return apiError('validation_error', parsed.error.issues[0]?.message || 'Data transaksi tidak valid.', 400, {
        issues: parsed.error.issues,
      });
    }

    const {
      total_amount: submittedTotal,
      checkout_key,
      discount = 0,
      payment_method,
      payment_received,
      change_given,
      items,
      split_cash_amount,
      split_qris_amount,
      customer_id,
    } = parsed.data;

    if (discount > submittedTotal) {
      return apiError('validation_error', 'Diskon tidak boleh lebih besar dari subtotal.', 400);
    }

    const client = await db.connect();
    let inTx = false;

    try {
      await beginTransaction(client, tenantContext);
      inTx = true;

      const requestHash = createHash('sha256').update(JSON.stringify(parsed.data)).digest('hex');
      const previous = await client.query(
        'SELECT cashier_id, request_hash, receipt_snapshot, status FROM warung.sales WHERE checkout_key=$1',
        [checkout_key]
      );
      if (previous.rows.length) {
        const old = previous.rows[0];
        if (old.cashier_id !== cashier_id || old.request_hash !== requestHash) {
          throw new Error('Identitas checkout sudah digunakan untuk permintaan berbeda.');
        }
        await client.query('COMMIT');
        inTx = false;
        return NextResponse.json({ ...old.receipt_snapshot, status: old.status }, { status: 200 });
      }

      // Separate catalog items from manual (non-barcode) items
      const seenCatalogIds = new Set<string>();
      const normalizedItems = items.map(item => {
        const isManual = item.is_manual || !item.product_id || item.product_id.startsWith('custom-');
        if (!isManual) {
          const pid = item.product_id!;
          if (seenCatalogIds.has(pid)) {
            throw new Error('Produk kosong atau duplikat dalam keranjang.');
          }
          seenCatalogIds.add(pid);
          return { ...item, isManual: false as const, catalogId: pid, customName: null as string | null };
        }
        const customName = (item.custom_name || item.name || '').trim();
        return { ...item, isManual: true as const, catalogId: null as string | null, customName };
      });

      const catalogIds = Array.from(seenCatalogIds).sort();

      // Batch-fetch products, pricing tiers, and product promos (3 queries total instead of 3*N)
      type ProductRow = {
        id: string;
        name: string;
        sell_price: string | number;
        cost_price: string | number;
        stock_qty: string | number;
        is_consignment: boolean;
        consignment_supplier_name: string | null;
        consignment_cost_share: string | number | null;
      };
      const productMap = new Map<string, ProductRow>();
      const tiersByProduct = new Map<string, Array<{ min_qty: number; tier_price: number }>>();
      const promoByProduct = new Map<string, { value_type: string; discount_value: number }>();

      if (catalogIds.length > 0) {
        const [prodRes, tierRes, promoRes] = await Promise.all([
          client.query(
            `SELECT id, name, sell_price, cost_price, stock_qty, is_consignment, consignment_supplier_name, consignment_cost_share
             FROM warung.products
             WHERE id = ANY($1::uuid[]) AND is_active = true
             ORDER BY id ASC
             FOR UPDATE`,
            [catalogIds]
          ),
          client.query(
            `SELECT product_id, min_qty::float AS min_qty, tier_price::float AS tier_price
             FROM warung.product_pricing_tiers
             WHERE product_id = ANY($1::uuid[])
             ORDER BY product_id, min_qty DESC`,
            [catalogIds]
          ),
          client.query(
            `SELECT DISTINCT ON (product_id) product_id, value_type, discount_value::float AS discount_value
             FROM warung.discounts
             WHERE product_id = ANY($1::uuid[]) AND is_active = true
             ORDER BY product_id, created_at, id`,
            [catalogIds]
          ),
        ]);

        for (const row of prodRes.rows as ProductRow[]) {
          productMap.set(row.id, row);
        }
        for (const row of tierRes.rows as Array<{ product_id: string; min_qty: number; tier_price: number }>) {
          const list = tiersByProduct.get(row.product_id) ?? [];
          list.push({ min_qty: Number(row.min_qty), tier_price: Number(row.tier_price) });
          tiersByProduct.set(row.product_id, list);
        }
        for (const row of promoRes.rows as Array<{ product_id: string; value_type: string; discount_value: number }>) {
          promoByProduct.set(row.product_id, { value_type: row.value_type, discount_value: Number(row.discount_value) });
        }
      }

      let total_amount = 0;
      const receiptItems: Array<{ name: string; qty: number; unit_price: number; subtotal: number }> = [];
      const preparedLineItems: Array<{
        isManual: boolean;
        productId: string | null;
        customName: string | null;
        productName: string;
        qty: number;
        unitPrice: number;
        costPriceSnapshot: number;
        consignmentCostSnapshot: number | null;
        subtotal: number;
        isConsignment: boolean;
        supplierName: string | null;
        costShare: number;
      }> = [];

      for (const item of normalizedItems) {
        if (item.isManual) {
          const unitPrice = Math.round(item.unit_price * 100) / 100;
          const subtotal = Math.round(unitPrice * item.quantity * 100) / 100;
          total_amount += subtotal;
          receiptItems.push({
            name: item.customName!,
            qty: item.quantity,
            unit_price: unitPrice,
            subtotal,
          });
          preparedLineItems.push({
            isManual: true,
            productId: null,
            customName: item.customName!,
            productName: item.customName!,
            qty: item.quantity,
            unitPrice,
            costPriceSnapshot: 0,
            consignmentCostSnapshot: null,
            subtotal,
            isConsignment: false,
            supplierName: null,
            costShare: 0,
          });
          continue;
        }

        const prod = productMap.get(item.catalogId!);
        if (!prod) {
          throw new Error('Produk tidak tersedia.');
        }

        const tiers = tiersByProduct.get(prod.id) ?? [];
        const matchedTier = tiers.find(t => t.min_qty <= item.quantity);
        let unitPrice = Number(matchedTier?.tier_price ?? prod.sell_price);

        const promo = promoByProduct.get(prod.id);
        if (promo) {
          unitPrice = Math.round(
            Math.max(
              0,
              promo.value_type === 'percentage'
                ? unitPrice * (1 - promo.discount_value / 100)
                : unitPrice - promo.discount_value
            )
          );
        }

        const subtotal = Math.round(unitPrice * item.quantity * 100) / 100;
        total_amount += subtotal;
        receiptItems.push({
          name: prod.name,
          qty: item.quantity,
          unit_price: unitPrice,
          subtotal,
        });

        const isConsignment = Boolean(prod.is_consignment);
        const costShare = Number(prod.consignment_cost_share || 0);
        const costPrice = Number(prod.cost_price || 0);
        preparedLineItems.push({
          isManual: false,
          productId: prod.id,
          customName: null,
          productName: prod.name,
          qty: item.quantity,
          unitPrice,
          costPriceSnapshot: isConsignment ? costShare : costPrice,
          consignmentCostSnapshot: isConsignment ? costShare : null,
          subtotal,
          isConsignment,
          supplierName: prod.consignment_supplier_name,
          costShare,
        });
      }

      total_amount = Math.round(total_amount * 100) / 100;
      if (
        Math.abs(total_amount - submittedTotal) > 0.005 ||
        receiptItems.some((row, i) => Math.abs(row.unit_price - items[i].unit_price) > 0.005)
      ) {
        await client.query('ROLLBACK');
        inTx = false;
        return NextResponse.json(
          {
            error: {
              code: 'price_mismatch',
              message: 'Harga berubah. Keranjang diperbarui; periksa pembayaran lalu coba lagi.',
            },
            items: receiptItems,
          },
          { status: 409 }
        );
      }

      // Enforce cashier manual discount policy (default max 25% unless covered by active global promo or owner role)
      if (discount > 0 && userRole !== 'owner') {
        const maxPct = getMaxCashierDiscountPct();
        const pctCapAmount = Math.round(((total_amount * maxPct) / 100) * 100) / 100;
        let maxAllowedDiscount = pctCapAmount;

        if (discount > pctCapAmount) {
          const globalPromoRes = await client.query(
            `SELECT value_type, discount_value::float AS discount_value
             FROM warung.discounts
             WHERE discount_type = 'global'
               AND is_active = true
               AND COALESCE(min_purchase_amount, 0) <= $1`,
            [total_amount]
          );
          for (const gp of globalPromoRes.rows as Array<{ value_type: string; discount_value: number }>) {
            const promoAmount =
              gp.value_type === 'percentage'
                ? Math.round(((total_amount * gp.discount_value) / 100) * 100) / 100
                : gp.discount_value;
            if (promoAmount > maxAllowedDiscount) {
              maxAllowedDiscount = promoAmount;
            }
          }
        }

        if (discount - maxAllowedDiscount > 0.01) {
          throw new DiscountLimitError(
            `Diskon manual kasir maksimal ${maxPct}% dari subtotal (atau sesuai promo aktif). Minta otorisasi owner untuk diskon lebih besar.`
          );
        }
      }

      const payable = Math.round((total_amount - discount) * 100) / 100;
      if (payable < 0) throw new Error('Diskon melebihi total.');
      if (['CASH', 'QRIS', 'transfer'].includes(payment_method) && payment_received < payable) {
        throw new Error('Pembayaran kurang dari tagihan.');
      }
      if (['DEBT', 'debt'].includes(payment_method) && payment_received > payable) {
        throw new Error('DP melebihi tagihan.');
      }
      if (
        payment_method === 'SPLIT' &&
        (split_cash_amount === undefined ||
          split_qris_amount === undefined ||
          split_cash_amount > payable ||
          Math.abs(split_cash_amount + split_qris_amount - payable) > 0.005)
      ) {
        throw new Error('Pembagian pembayaran tidak sesuai total.');
      }
      const expectedChange = ['CASH', 'QRIS', 'transfer'].includes(payment_method)
        ? Math.round((payment_received - payable) * 100) / 100
        : 0;
      if (Math.abs(change_given - expectedChange) > 0.005) {
        throw new Error('Kembalian tidak sesuai pembayaran.');
      }

      // Check active cashier session
      const sessionRes = await client.query(
        `SELECT id FROM warung.cashier_sessions
         WHERE cashier_id = $1 AND status = 'open'
         ORDER BY opened_at DESC LIMIT 1 FOR UPDATE`,
        [cashier_id]
      );
      if (sessionRes.rows.length === 0) {
        throw new Error('Anda harus membuka sesi kasir (shift) terlebih dahulu sebelum mencatat transaksi.');
      }
      const session_id = sessionRes.rows[0].id;

      const transaction_code = `WRG-${randomUUID().replaceAll('-', '').slice(0, 24)}`;
      const finalAmount = payable;
      const saleStatus = payment_method === 'QRIS' || payment_method === 'SPLIT' ? 'pending' : 'completed';

      let newCustomerDebt = 0;
      const debtAdded = payment_method.toLowerCase() === 'debt' ? finalAmount - (payment_received || 0) : 0;

      if (payment_method.toLowerCase() === 'debt') {
        if (!customer_id) {
          throw new Error('Pelanggan harus dipilih untuk transaksi hutang (bon).');
        }
        const custRes = await client.query(
          'SELECT current_debt, credit_limit, name FROM warung.customers WHERE id = $1 AND is_active = true FOR UPDATE',
          [customer_id]
        );
        if (custRes.rowCount === 0) {
          throw new Error('Pelanggan tidak ditemukan atau tidak aktif.');
        }

        const customer = custRes.rows[0];
        const currentDebt = Number(customer.current_debt);
        const creditLimit = Number(customer.credit_limit);

        if (currentDebt + debtAdded > creditLimit) {
          throw new Error(
            `Batas limit kredit terlampaui. Saldo hutang saat ini: Rp ${currentDebt.toLocaleString('id-ID')}, Limit: Rp ${creditLimit.toLocaleString('id-ID')}. Transaksi ini membutuhkan tambahan hutang Rp ${debtAdded.toLocaleString('id-ID')} (Total akumulasi: Rp ${(currentDebt + debtAdded).toLocaleString('id-ID')})`
          );
        }

        const updDebtRes = await client.query(
          'UPDATE warung.customers SET current_debt = current_debt + $1 WHERE id = $2 RETURNING current_debt',
          [debtAdded, customer_id]
        );
        newCustomerDebt = Number(updDebtRes.rows[0].current_debt);
      }

      const dbSplitCash = payment_method === 'SPLIT' ? split_cash_amount || 0 : 0;
      const dbSplitQris = payment_method === 'SPLIT' ? finalAmount - dbSplitCash : 0;

      const saleResult = await client.query(
        `INSERT INTO warung.sales
         (transaction_code, cashier_id, subtotal, discount, total_amount, payment_method, payment_received, change_given, status, split_cash_amount, split_qris_amount, customer_id, session_id, checkout_key, request_hash)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) RETURNING id`,
        [
          transaction_code,
          cashier_id,
          total_amount,
          discount,
          finalAmount,
          payment_method.toLowerCase(),
          payment_method === 'SPLIT'
            ? dbSplitCash
            : payment_method === 'QRIS'
              ? payment_received > 0
                ? payment_received
                : finalAmount
              : payment_received,
          change_given,
          saleStatus,
          dbSplitCash,
          dbSplitQris,
          customer_id || null,
          session_id,
          checkout_key,
          requestHash,
        ]
      );
      const saleId = saleResult.rows[0].id as string;

      if (payment_method.toLowerCase() === 'debt' && customer_id) {
        await client.query(
          `INSERT INTO warung.debt_ledger (customer_id, sale_id, entry_type, amount, balance_after, note, created_by)
           VALUES ($1, $2, 'debt_added', $3, $4, $5, $6)`,
          [
            customer_id,
            saleId,
            debtAdded,
            newCustomerDebt,
            payment_received > 0
              ? `Penambahan sisa hutang setelah DP Rp ${payment_received.toLocaleString('id-ID')} dari transaksi ritel ${transaction_code}`
              : `Penambahan hutang dari transaksi ritel ${transaction_code}`,
            cashier_id,
          ]
        );
      }

      // Check stock & perform auto-conversion only for catalog items with deficit
      const conflicts: StockConflict[] = [];
      const catalogPrepared = preparedLineItems.filter(li => !li.isManual && li.productId);

      for (const li of catalogPrepared) {
        const prod = productMap.get(li.productId!)!;
        let currentStock = Number(prod.stock_qty || 0);
        let availableAfterAutoConvert = Math.max(0, Math.floor(currentStock));

        if (currentStock < li.qty) {
          const deficit = li.qty - currentStock;
          const convRes = await client.query(
            `SELECT cm.id, cm.source_product_id, cm.conversion_ratio, sp.name as source_name, sp.stock_qty as source_stock, sp.cost_price as source_cost
             FROM warung.product_conversion_map cm
             JOIN warung.products sp ON cm.source_product_id = sp.id AND sp.is_active = true
             WHERE cm.dest_product_id = $1 AND cm.auto_convert = true
             ORDER BY sp.stock_qty DESC
             LIMIT 1 FOR UPDATE OF sp`,
            [li.productId]
          );

          if (convRes.rows.length > 0) {
            const conv = convRes.rows[0];
            const ratio = Number(conv.conversion_ratio);
            const sourceStock = Number(conv.source_stock);
            const unitsNeeded = Math.ceil(deficit / ratio);
            availableAfterAutoConvert = Math.max(0, Math.floor(currentStock)) + Math.max(0, Math.floor(sourceStock)) * ratio;

            if (sourceStock >= unitsNeeded) {
              await client.query(
                'UPDATE warung.products SET stock_qty = stock_qty - $1, updated_at = now() WHERE id = $2 AND stock_qty >= $1',
                [unitsNeeded, conv.source_product_id]
              );
              const convertedQty = unitsNeeded * ratio;
              await client.query(
                'UPDATE warung.products SET stock_qty = stock_qty + $1, updated_at = now() WHERE id = $2',
                [convertedQty, li.productId]
              );
              currentStock += convertedQty;
              prod.stock_qty = currentStock;

              const convNote = `Auto-konversi: ${unitsNeeded} ${conv.source_name} → ${convertedQty} unit eceran (checkout)`;
              await client.query(
                `INSERT INTO warung.stock_movements (product_id, movement_type, qty_change, cost_price_snapshot, note, created_by)
                 VALUES ($1, 'adjustment', $2, $3, $4, $5),
                        ($6, 'adjustment', $7, $8, $4, $5)`,
                [
                  conv.source_product_id,
                  -unitsNeeded,
                  Number(conv.source_cost) || 0,
                  convNote,
                  cashier_id,
                  li.productId,
                  convertedQty,
                  Number(prod.cost_price) || 0,
                ]
              );
            }
          }
        }

        if (currentStock < li.qty) {
          conflicts.push({
            product_id: li.productId!,
            name: li.productName,
            available: availableAfterAutoConvert,
            requested: li.qty,
          });
        }
      }

      if (conflicts.length > 0) {
        throw new InsufficientStockError(conflicts);
      }

      // Batch-insert all sale_items in 1 SQL statement
      const insertedItemsRes = await client.query(
        `INSERT INTO warung.sale_items
         (sale_id, product_id, custom_name, qty, unit_price, cost_price_snapshot, subtotal, product_name_snapshot, consignment_cost_snapshot)
         SELECT $1, u.product_id, u.custom_name, u.qty, u.unit_price, u.cost_price_snapshot, u.subtotal, u.product_name_snapshot, u.consignment_cost_snapshot
         FROM unnest(
           $2::uuid[], $3::text[], $4::numeric[], $5::numeric[], $6::numeric[], $7::numeric[], $8::text[], $9::numeric[]
         ) WITH ORDINALITY AS u(product_id, custom_name, qty, unit_price, cost_price_snapshot, subtotal, product_name_snapshot, consignment_cost_snapshot, ord)
         ORDER BY u.ord
         RETURNING id, product_id, qty`,
        [
          saleId,
          preparedLineItems.map(li => li.productId),
          preparedLineItems.map(li => li.customName),
          preparedLineItems.map(li => li.qty),
          preparedLineItems.map(li => li.unitPrice),
          preparedLineItems.map(li => li.costPriceSnapshot),
          preparedLineItems.map(li => li.subtotal),
          preparedLineItems.map(li => li.productName),
          preparedLineItems.map(li => li.consignmentCostSnapshot),
        ]
      );

      // Batch-insert consignment_ledger rows for consignment items
      const consignmentEntries: Array<{
        saleItemId: string | number;
        productId: string;
        supplierName: string;
        qty: number;
        costShare: number;
        totalOwed: number;
      }> = [];

      insertedItemsRes.rows.forEach((row, idx) => {
        const li = preparedLineItems[idx];
        if (li && !li.isManual && li.productId && li.isConsignment && li.supplierName) {
          consignmentEntries.push({
            saleItemId: row.id,
            productId: li.productId,
            supplierName: li.supplierName,
            qty: li.qty,
            costShare: li.costShare,
            totalOwed: li.qty * li.costShare,
          });
        }
      });

      if (consignmentEntries.length > 0) {
        await client.query(
          `INSERT INTO warung.consignment_ledger (sale_item_id, product_id, supplier_name, qty_sold, cost_share, total_owed, status)
           SELECT unnest($1::bigint[]), unnest($2::uuid[]), unnest($3::text[]), unnest($4::numeric[]), unnest($5::numeric[]), unnest($6::numeric[]), 'unpaid'`,
          [
            consignmentEntries.map(c => c.saleItemId),
            consignmentEntries.map(c => c.productId),
            consignmentEntries.map(c => c.supplierName),
            consignmentEntries.map(c => c.qty),
            consignmentEntries.map(c => c.costShare),
            consignmentEntries.map(c => c.totalOwed),
          ]
        );
      }

      // Batch-deduct stock & record stock_movements for catalog items
      if (catalogPrepared.length > 0) {
        const catIds = catalogPrepared.map(li => li.productId!);
        const catQtys = catalogPrepared.map(li => li.qty);

        const stockUpdateRes = await client.query(
          `UPDATE warung.products p
           SET stock_qty = p.stock_qty - v.qty, updated_at = now()
           FROM (SELECT unnest($1::uuid[]) AS id, unnest($2::numeric[]) AS qty) v
           WHERE p.id = v.id AND p.stock_qty >= v.qty
           RETURNING p.id`,
          [catIds, catQtys]
        );

        if ((stockUpdateRes.rowCount ?? 0) !== catalogPrepared.length) {
          throw new InsufficientStockError(
            catalogPrepared.map(li => ({
              product_id: li.productId!,
              name: li.productName,
              available: Math.max(0, Math.floor(Number(productMap.get(li.productId!)?.stock_qty ?? 0))),
              requested: li.qty,
            }))
          );
        }

        await client.query(
          `INSERT INTO warung.stock_movements (product_id, movement_type, qty_change, reference_id, note, created_by)
           SELECT unnest($1::uuid[]), 'sale', unnest($2::numeric[]), $3, $4, $5`,
          [catIds, catQtys.map(q => -q), saleId, transaction_code, cashier_id]
        );
      }

      const cashier = await client.query('SELECT full_name, username FROM core.users WHERE id=$1', [cashier_id]);
      const cashierDisplay = cashier.rows[0]?.full_name || cashier.rows[0]?.username || 'Kasir';

      const response = {
        saleId,
        transaction_code,
        status: saleStatus,
        total_amount: finalAmount,
        split_cash_amount: dbSplitCash,
        split_qris_amount: dbSplitQris,
        receipt: {
          type: 'warung' as const,
          transaction_code,
          cashier: cashierDisplay,
          items: receiptItems,
          total: finalAmount,
          discount,
          payment_method: payment_method.toUpperCase(),
          payment_received: payment_method === 'SPLIT' ? dbSplitCash : payment_received,
          split_cash_amount: dbSplitCash,
          split_qris_amount: dbSplitQris,
          change: expectedChange,
          timestamp: new Date().toISOString(),
        },
      };

      await client.query('UPDATE warung.sales SET receipt_snapshot=$1::jsonb WHERE id=$2', [JSON.stringify(response), saleId]);
      await client.query('COMMIT');
      inTx = false;

      void logAudit({
        tenant_id: tenantContext.tenantId,
        user_id: cashier_id || undefined,
        action: 'sale_create',
        resource_type: 'sale',
        resource_id: saleId,
        ip_address: getClientIp(request),
        user_agent: getUserAgent(request),
        status: 'success',
        metadata: {
          transaction_code,
          total_amount: finalAmount,
          discount,
          payment_method: payment_method.toLowerCase(),
          item_count: preparedLineItems.length,
        },
      });

      // Auto-trigger WhatsApp Debt Alert asynchronously ONLY when configured via ENV
      const debtWebhookUrl = process.env.N8N_DEBT_ALERT_WEBHOOK_URL;
      if (debtWebhookUrl && payment_method.toLowerCase() === 'debt' && customer_id) {
        Promise.all([
          tenantQuery(
            tenantContext,
            'SELECT name, phone, current_debt, credit_limit FROM warung.customers WHERE id = $1',
            [customer_id],
            { readOnly: true }
          ),
          getStoreSettings(tenantContext),
        ])
          .then(async ([cRes, storeSettings]) => {
            if (cRes.rows.length > 0) {
              const customer = cRes.rows[0];
              if (customer.phone && customer.phone.trim() !== '') {
                await fetch(debtWebhookUrl, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    store_name: storeSettings.store_name,
                    store_phone: storeSettings.store_phone,
                    name: customer.name,
                    phone: customer.phone,
                    current_debt: customer.current_debt,
                    credit_limit: customer.credit_limit,
                    amount: finalAmount,
                    type: 'new_debt',
                  }),
                  signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
                }).catch(err => console.error('Failed to trigger auto debt alert:', err));
              }
            }
          })
          .catch(err => console.error('Error fetching customer for auto alert:', err));
      }

      return NextResponse.json(response, { status: 201 });
    } catch (dbError) {
      if (inTx) {
        await client.query('ROLLBACK').catch(() => {});
      }
      if (dbError instanceof InsufficientStockError) {
        return NextResponse.json(
          {
            error: { code: 'insufficient_stock', message: dbError.message },
            code: 'INSUFFICIENT_STOCK',
            stock_conflicts: dbError.conflicts,
          },
          { status: 409 }
        );
      }
      if (dbError instanceof DiscountLimitError) {
        return apiError('discount_limit_exceeded', dbError.message, 403);
      }
      const err = dbError as { message?: string };
      console.error('Transaction rollback. Error:', dbError);

      return apiError(
        'transaction_failed',
        err.message || 'Transaksi gagal diproses.',
        dbError && typeof dbError === 'object' && 'code' in dbError ? 503 : 400
      );
    } finally {
      client.release();
    }
  } catch (error) {
    console.error('Sales endpoint error:', error);
    return apiError('internal_error', 'Gagal memproses transaksi penjualan.', 500);
  }
}
