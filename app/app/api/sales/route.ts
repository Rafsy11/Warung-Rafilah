import { createHash } from 'node:crypto';
import { beginTransaction, tenantQuery } from '@/lib/transaction';
import { generateTransactionCode } from '@/lib/pos/transaction-code';
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { z } from 'zod';
import { requireRole, requireAuth, resolveTenantContext } from '@/lib/rbac';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { logAudit, getClientIp, getUserAgent } from '@/lib/audit-logger';
import { getStoreSettings } from '@/lib/store-settings';
import { jakartaDate } from '@/lib/date';
import { apiError, parseIntQueryParam, parseIsoDateParam, wibDateRangeBounds } from '@/lib/api/response';
import {
  DEFAULT_LOYALTY_PROGRAM,
  computeLoyaltySaleEffect,
  type LoyaltyProgramConfig,
} from '@/lib/loyalty/whatsapp-receipt';

const DEFAULT_MAX_CASHIER_DISCOUNT_PCT = 25;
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
  payment_method: z.enum(['CASH', 'QRIS', 'TRANSFER', 'transfer', 'SPLIT']),
  payment_received: z.number().finite().nonnegative().default(0),
  change_given: z.number().finite().nonnegative().default(0),
  items: z.array(saleItemSchema).min(1).max(200),
  split_cash_amount: z.number().finite().nonnegative().optional(),
  split_qris_amount: z.number().finite().nonnegative().optional(),
  customer_id: z.string().uuid().nullable().optional(),
  redeem_loyalty_reward: z.boolean().optional().default(false),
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

class ProductPriceUnsetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProductPriceUnsetError';
  }
}

function getMaxCashierDiscountPct(): number {
  const configured =
    process.env.MAX_CASHIER_DISCOUNT_PCT ?? process.env.MAX_CASHIER_DISCOUNT_PERCENT;
  if (configured !== undefined && configured.trim() !== '') {
    const raw = Number(configured.trim());
    if (Number.isFinite(raw) && raw >= 0 && raw <= 100) {
      return raw;
    }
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
    const includeVoided = searchParams.get('includeVoided') === 'true';
    const statusFilter = includeVoided ? "status IN ('completed', 'voided')" : "status = 'completed'";
    const extraCols = includeVoided ? ', session_id, voided_at, void_reason' : '';
    const query = isOwner
      ? `SELECT id, transaction_code, total_amount, payment_method, status, created_at${extraCols}
         FROM warung.sales
         WHERE created_at >= $1::timestamptz AND created_at < $2::timestamptz
           AND ${statusFilter}
         ORDER BY created_at DESC
         LIMIT $3`
      : `SELECT id, transaction_code, total_amount, payment_method, status, created_at${extraCols}
         FROM warung.sales
         WHERE created_at >= $1::timestamptz AND created_at < $2::timestamptz
           AND ${statusFilter}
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
      redeem_loyalty_reward = false,
    } = parsed.data;

    const normalizedMethod = payment_method.toUpperCase() as 'CASH' | 'QRIS' | 'TRANSFER' | 'SPLIT';

    if (discount > submittedTotal) {
      return apiError('validation_error', 'Diskon tidak boleh lebih besar dari subtotal.', 400);
    }

    // Enforce optional payment methods against outlet settings on the server
    if (normalizedMethod === 'SPLIT' || normalizedMethod === 'TRANSFER') {
      const outletSettings = await getStoreSettings(tenantContext);
      if (normalizedMethod === 'SPLIT' && !outletSettings.split_payment_enabled) {
        return apiError(
          'feature_disabled',
          'Pembayaran gabungan sedang dinonaktifkan di pengaturan toko.',
          403
        );
      }
      if (normalizedMethod === 'TRANSFER' && !outletSettings.transfer_payment_enabled) {
        return apiError(
          'feature_disabled',
          'Pembayaran transfer / EDC sedang dinonaktifkan di pengaturan toko.',
          403
        );
      }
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
        category: string | null;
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
      const promoByCategory = new Map<string, { value_type: string; discount_value: number }>();

      if (catalogIds.length > 0) {
        const [prodRes, tierRes, promoRes] = await Promise.all([
          client.query(
            `SELECT id, name, category, sell_price, cost_price, stock_qty, is_consignment, consignment_supplier_name, consignment_cost_share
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
            `SELECT discount_type, product_id, target_category, value_type, discount_value::float AS discount_value
             FROM warung.discounts
             WHERE is_active = true
               AND (starts_at IS NULL OR starts_at <= NOW())
               AND (expires_at IS NULL OR expires_at >= NOW())
               AND (
                 (discount_type = 'product' AND product_id = ANY($1::uuid[]))
                 OR (discount_type = 'category' AND target_category IS NOT NULL)
               )
             ORDER BY created_at, id`,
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
        for (const row of promoRes.rows as Array<{
          discount_type: string;
          product_id: string | null;
          target_category: string | null;
          value_type: string;
          discount_value: number;
        }>) {
          if (row.discount_type === 'product' && row.product_id && !promoByProduct.has(row.product_id)) {
            promoByProduct.set(row.product_id, {
              value_type: row.value_type,
              discount_value: Number(row.discount_value),
            });
          } else if (row.discount_type === 'category' && row.target_category) {
            const key = row.target_category.trim().toLowerCase();
            if (!promoByCategory.has(key)) {
              promoByCategory.set(key, {
                value_type: row.value_type,
                discount_value: Number(row.discount_value),
              });
            }
          }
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

        if (Number(prod.sell_price) <= 0) {
          throw new ProductPriceUnsetError(
            `Harga jual "${prod.name}" belum diatur oleh Pemilik. Lengkapi harga di menu Produk terlebih dahulu.`
          );
        }

        const tiers = tiersByProduct.get(prod.id) ?? [];
        const matchedTier = tiers.find(t => t.min_qty <= item.quantity);
        let unitPrice = Number(matchedTier?.tier_price ?? prod.sell_price);

        const promo =
          promoByProduct.get(prod.id) ??
          (prod.category ? promoByCategory.get(prod.category.trim().toLowerCase()) : undefined);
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
               AND (starts_at IS NULL OR starts_at <= NOW())
               AND (expires_at IS NULL OR expires_at >= NOW())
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

      // Evaluate optional Loyalty Stamp member earn/redeem rules atomically inside transaction
      let loyaltyCustomer: {
        id: string;
        name: string;
        phone: string | null;
        phone_normalized: string | null;
        stamp_balance: number;
        lifetime_stamps: number;
      } | null = null;
      let loyaltyProgram: LoyaltyProgramConfig = { ...DEFAULT_LOYALTY_PROGRAM };
      let loyaltyRewardDiscount = 0;
      let loyaltyStampsEarned = 0;
      let loyaltyStampsRedeemed = 0;
      let loyaltyNextBalance: number | undefined;

      if (customer_id) {
        const custRes = await client.query(
          `SELECT id, name, phone, phone_normalized, stamp_balance, lifetime_stamps
           FROM warung.customers
           WHERE id = $1 AND is_active = true
           FOR UPDATE`,
          [customer_id]
        );
        if (custRes.rows.length === 0) {
          throw new Error('Data member tidak ditemukan atau sudah nonaktif.');
        }
        const row = custRes.rows[0];
        loyaltyCustomer = {
          id: row.id as string,
          name: row.name as string,
          phone: (row.phone as string | null) ?? null,
          phone_normalized: (row.phone_normalized as string | null) ?? null,
          stamp_balance: Number(row.stamp_balance || 0),
          lifetime_stamps: Number(row.lifetime_stamps || 0),
        };

        const progRes = await client.query(
          `SELECT enabled, program_name, stamps_target, min_spend_per_stamp, reward_discount_amount, earn_on_redemption
           FROM warung.loyalty_programs
           LIMIT 1`
        );
        if (progRes.rows.length > 0) {
          const p = progRes.rows[0];
          loyaltyProgram = {
            enabled: Boolean(p.enabled),
            program_name: String(p.program_name || DEFAULT_LOYALTY_PROGRAM.program_name),
            stamps_target: Number(p.stamps_target ?? DEFAULT_LOYALTY_PROGRAM.stamps_target),
            min_spend_per_stamp: Number(p.min_spend_per_stamp ?? DEFAULT_LOYALTY_PROGRAM.min_spend_per_stamp),
            reward_discount_amount: Number(p.reward_discount_amount ?? DEFAULT_LOYALTY_PROGRAM.reward_discount_amount),
            earn_on_redemption: Boolean(p.earn_on_redemption),
          };
        }

        const netBeforeReward = Math.max(0, Math.round((total_amount - discount) * 100) / 100);
        const evalRes = computeLoyaltySaleEffect({
          program: loyaltyProgram,
          currentBalance: loyaltyCustomer.stamp_balance,
          netBeforeReward,
          redeemRequested: redeem_loyalty_reward,
        });

        if (redeem_loyalty_reward && (!loyaltyProgram.enabled || !evalRes.canRedeem)) {
          throw new Error('Stempel member belum mencukupi atau program stempel sedang nonaktif.');
        }

        loyaltyRewardDiscount = evalRes.rewardDiscount;
        loyaltyStampsRedeemed = evalRes.stampsRedeemed;
        loyaltyStampsEarned = evalRes.stampsEarned;
        loyaltyNextBalance = evalRes.nextStampBalance;
      } else if (redeem_loyalty_reward) {
        throw new Error('Pilih member terlebih dahulu untuk menukar stempel.');
      }

      const payable = Math.round((total_amount - discount - loyaltyRewardDiscount) * 100) / 100;
      if (payable < 0) throw new Error('Diskon melebihi total.');
      if ((normalizedMethod === 'CASH' || normalizedMethod === 'QRIS') && payment_received < payable) {
        throw new Error('Pembayaran kurang dari tagihan.');
      }
      if (normalizedMethod === 'TRANSFER' && Math.abs((payment_received > 0 ? payment_received : payable) - payable) > 0.005) {
        throw new Error('Nominal transfer / EDC harus sesuai total tagihan.');
      }
      if (
        normalizedMethod === 'SPLIT' &&
        (split_cash_amount === undefined ||
          split_qris_amount === undefined ||
          split_cash_amount <= 0 ||
          split_qris_amount <= 0 ||
          split_cash_amount > payable ||
          Math.abs(split_cash_amount + split_qris_amount - payable) > 0.005)
      ) {
        throw new Error('Pembagian pembayaran tidak sesuai total.');
      }
      const expectedChange =
        normalizedMethod === 'CASH' || normalizedMethod === 'QRIS'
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

      const transaction_code = generateTransactionCode();
      const finalAmount = payable;
      const saleStatus = normalizedMethod === 'QRIS' || normalizedMethod === 'SPLIT' ? 'pending' : 'completed';

      const dbSplitCash = normalizedMethod === 'SPLIT' ? split_cash_amount || 0 : 0;
      const dbSplitQris = normalizedMethod === 'SPLIT' ? finalAmount - dbSplitCash : 0;
      const recordedReceived =
        normalizedMethod === 'SPLIT'
          ? dbSplitCash
          : normalizedMethod === 'QRIS' || normalizedMethod === 'TRANSFER'
            ? payment_received > 0
              ? payment_received
              : finalAmount
            : payment_received;

      const saleResult = await client.query(
        `INSERT INTO warung.sales
         (transaction_code, cashier_id, subtotal, discount, total_amount, payment_method, payment_received, change_given, status, split_cash_amount, split_qris_amount, session_id, checkout_key, request_hash, customer_id, loyalty_stamps_earned, loyalty_stamps_redeemed, loyalty_reward_discount)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18) RETURNING id`,
        [
          transaction_code,
          cashier_id,
          total_amount,
          discount,
          finalAmount,
          normalizedMethod.toLowerCase(),
          recordedReceived,
          change_given,
          saleStatus,
          dbSplitCash,
          dbSplitQris,
          session_id,
          checkout_key,
          requestHash,
          loyaltyCustomer?.id ?? null,
          loyaltyStampsEarned,
          loyaltyStampsRedeemed,
          loyaltyRewardDiscount,
        ]
      );
      const saleId = saleResult.rows[0].id as string;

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

      // Apply atomic loyalty stamp balance & append-only ledger entries
      if (loyaltyCustomer) {
        let runningBalance = loyaltyCustomer.stamp_balance;
        if (loyaltyStampsRedeemed > 0) {
          runningBalance = Math.max(0, runningBalance - loyaltyStampsRedeemed);
          await client.query(
            `INSERT INTO warung.loyalty_stamp_ledger
               (customer_id, sale_id, entry_type, stamps_delta, balance_after, note, created_by)
             VALUES ($1, $2, 'redeem', $3, $4, $5, $6)`,
            [
              loyaltyCustomer.id,
              saleId,
              -loyaltyStampsRedeemed,
              runningBalance,
              `Tukar ${loyaltyStampsRedeemed} stempel (${transaction_code})`,
              cashier_id,
            ]
          );
        }
        if (loyaltyStampsEarned > 0) {
          runningBalance += loyaltyStampsEarned;
          await client.query(
            `INSERT INTO warung.loyalty_stamp_ledger
               (customer_id, sale_id, entry_type, stamps_delta, balance_after, note, created_by)
             VALUES ($1, $2, 'earn', $3, $4, $5, $6)`,
            [
              loyaltyCustomer.id,
              saleId,
              loyaltyStampsEarned,
              runningBalance,
              `Transaksi ${transaction_code}`,
              cashier_id,
            ]
          );
        }
        loyaltyNextBalance = runningBalance;
        await client.query(
          `UPDATE warung.customers
           SET stamp_balance = $1,
               lifetime_stamps = lifetime_stamps + $2,
               total_visits = total_visits + 1,
               last_visit_at = now(),
               updated_at = now()
           WHERE id = $3`,
          [runningBalance, loyaltyStampsEarned, loyaltyCustomer.id]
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
        loyalty: loyaltyCustomer
          ? {
              customer_id: loyaltyCustomer.id,
              customer_name: loyaltyCustomer.name,
              customer_phone: loyaltyCustomer.phone,
              stamps_earned: loyaltyStampsEarned,
              stamps_redeemed: loyaltyStampsRedeemed,
              reward_discount: loyaltyRewardDiscount,
              stamp_balance: loyaltyNextBalance ?? loyaltyCustomer.stamp_balance,
              stamps_target: loyaltyProgram.stamps_target,
            }
          : null,
        receipt: {
          type: 'warung' as const,
          transaction_code,
          cashier: cashierDisplay,
          items: receiptItems,
          total: finalAmount,
          discount,
          payment_method: normalizedMethod,
          payment_received: recordedReceived,
          split_cash_amount: dbSplitCash,
          split_qris_amount: dbSplitQris,
          change: expectedChange,
          timestamp: new Date().toISOString(),
          ...(loyaltyCustomer
            ? {
                customer_id: loyaltyCustomer.id,
                customer_name: loyaltyCustomer.name,
                customer_phone: loyaltyCustomer.phone,
                loyalty_reward_discount: loyaltyRewardDiscount,
                loyalty_stamps_earned: loyaltyStampsEarned,
                loyalty_stamps_redeemed: loyaltyStampsRedeemed,
                loyalty_stamp_balance: loyaltyNextBalance ?? loyaltyCustomer.stamp_balance,
                loyalty_stamps_target: loyaltyProgram.stamps_target,
              }
            : {}),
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
          payment_method: normalizedMethod.toLowerCase(),
          item_count: preparedLineItems.length,
        },
      });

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
      if (dbError instanceof ProductPriceUnsetError) {
        return apiError('product_price_unset', dbError.message, 400);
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
