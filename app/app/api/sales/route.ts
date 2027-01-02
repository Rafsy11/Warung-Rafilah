import { createHash } from 'node:crypto';
import { beginTransaction, tenantQuery } from '@/lib/transaction';
import { generateTransactionCode } from '@/lib/pos/transaction-code';
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { z } from 'zod';
import {
  isManagementRole,
  KASIR_OPERATOR_ROLES,
  POS_OPERATOR_ROLES,
  requireRole,
  requireAuth,
  resolveTenantContext,
} from '@/lib/rbac';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { logAudit, getClientIp, getUserAgent } from '@/lib/audit-logger';
import { getStoreSettings } from '@/lib/store-settings';
import { calculateOrderTax } from '@/lib/pos/tax';
import { jakartaDate } from '@/lib/date';
import { apiError, parseIntQueryParam, parseIsoDateParam, wibDateRangeBounds } from '@/lib/api/response';
import {
  DEFAULT_LOYALTY_PROGRAM,
  computeLoyaltySaleEffect,
  type LoyaltyProgramConfig,
} from '@/lib/loyalty/whatsapp-receipt';
import {
  computeMemberBenefitsEffect,
  type FreeItemAward,
  type MemberBenefitRecord,
} from '@/lib/loyalty/benefits';
import { createOrIncrementBatch, deductStockFefo } from '@/lib/products/batches';
import { computeGlobalDiscountAmount } from '@/lib/pos/discounts';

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
  global_discount_id: z.string().uuid().nullable().optional(),
  payment_method: z.enum(['CASH', 'QRIS', 'TRANSFER', 'transfer', 'SPLIT']),
  payment_received: z.number().finite().nonnegative().default(0),
  change_given: z.number().finite().nonnegative().default(0),
  items: z.array(saleItemSchema).min(1).max(200),
  split_cash_amount: z.number().finite().nonnegative().optional(),
  split_qris_amount: z.number().finite().nonnegative().optional(),
  customer_id: z.string().uuid().nullable().optional(),
  redeem_loyalty_reward: z.boolean().optional().default(false),
  redeem_cashback: z.boolean().optional().default(false),
  free_benefit_ids: z.array(z.string().uuid()).max(10).optional(),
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

class SaleBusinessError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(code: string, message: string, status: number, details?: Record<string, unknown>) {
    super(message);
    this.name = 'SaleBusinessError';
    this.code = code;
    this.status = status;
    this.details = details;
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
  const forbidden = requireRole(req, POS_OPERATOR_ROLES);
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
    const isManager = isManagementRole(userRole);
    const includeVoided = searchParams.get('includeVoided') === 'true';
    const statusFilter = includeVoided ? "status IN ('completed', 'voided')" : "status = 'completed'";
    const extraCols = includeVoided ? ', session_id, voided_at, void_reason' : '';
    const query = isManager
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

    const params = isManager ? [startIso, endIso, limitParsed.value] : [startIso, endIso, limitParsed.value, userId];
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

  const forbidden = requireRole(request, KASIR_OPERATOR_ROLES);
  if (forbidden) return forbidden;

  const rateLimited = enforceRateLimit(request, 'API_WRITE', '/api/sales');
  if (rateLimited) return rateLimited;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError('invalid_json', 'Format JSON tidak valid.', 400);
  }

  try {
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
      global_discount_id,
      payment_method,
      payment_received,
      change_given,
      items,
      split_cash_amount,
      split_qris_amount,
      customer_id,
      redeem_loyalty_reward = false,
      redeem_cashback = false,
      free_benefit_ids,
    } = parsed.data;

    const normalizedMethod = payment_method.toUpperCase() as 'CASH' | 'QRIS' | 'TRANSFER' | 'SPLIT';

    if (discount > submittedTotal) {
      return apiError('validation_error', 'Diskon tidak boleh lebih besar dari subtotal.', 400);
    }

    // Load outlet settings once to enforce optional payment methods and tax rules consistently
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
          throw new SaleBusinessError(
            'checkout_key_conflict',
            'Identitas checkout sudah digunakan untuk permintaan berbeda.',
            409
          );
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
            throw new SaleBusinessError(
              'duplicate_cart_item',
              'Produk duplikat dalam keranjang.',
              400,
              { product_id: pid }
            );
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
        is_active: boolean;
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
            `SELECT id, name, category, sell_price, cost_price, stock_qty, is_active, is_consignment, consignment_supplier_name, consignment_cost_share
             FROM warung.products
             WHERE id = ANY($1::uuid[])
             ORDER BY id ASC
             FOR UPDATE`,
            [catalogIds]
          ),
          client.query(
            `SELECT product_id, min_qty::float AS min_qty, tier_price::float AS tier_price
             FROM warung.product_pricing_tiers
             WHERE product_id = ANY($1::uuid[])
               AND (starts_at IS NULL OR starts_at <= NOW())
               AND (expires_at IS NULL OR expires_at >= NOW())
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
      const receiptItems: Array<{
        name: string;
        qty: number;
        unit_price: number;
        subtotal: number;
        batches?: Array<{
          batch_id: string;
          batch_code: string;
          qty: number;
          expiry_date: string | null;
        }>;
      }> = [];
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
          throw new SaleBusinessError(
            'product_not_found',
            'Produk tidak ditemukan di katalog cabang ini.',
            404,
            { product_id: item.catalogId }
          );
        }
        if (!prod.is_active) {
          throw new SaleBusinessError(
            'product_inactive',
            `Produk "${prod.name}" sudah dinonaktifkan dan tidak dapat dijual.`,
            409,
            { product_id: prod.id, name: prod.name }
          );
        }

        if (Number(prod.sell_price) <= 0) {
          throw new ProductPriceUnsetError(
            `Harga jual "${prod.name}" belum diatur oleh Pemilik. Lengkapi harga di menu Produk terlebih dahulu.`
          );
        }

        const tiers = tiersByProduct.get(prod.id) ?? [];
        const matchedTier = tiers.find(t => t.min_qty <= item.quantity);
        let unitPrice = Math.round(Number(matchedTier?.tier_price ?? prod.sell_price));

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

      // Validate explicit global promo if provided and enforce cashier manual discount cap
      let appliedGlobalDiscount: { id: string; name: string; amount: number } | null = null;
      if (global_discount_id) {
        const gpRes = await client.query<{
          id: string;
          name: string;
          discount_type: string;
          value_type: string;
          discount_value: number;
          min_purchase_amount: number | null;
          is_active: boolean;
          starts_at: string | Date | null;
          expires_at: string | Date | null;
        }>(
          `SELECT id, name, discount_type, value_type,
                  discount_value::float AS discount_value,
                  COALESCE(min_purchase_amount, 0)::float AS min_purchase_amount,
                  is_active, starts_at, expires_at
           FROM warung.discounts
           WHERE id = $1 AND discount_type = 'global'
           LIMIT 1`,
          [global_discount_id]
        );
        const gpRow = gpRes.rows[0];
        if (!gpRow) {
          throw new SaleBusinessError(
            'global_discount_invalid',
            'Promo diskon global tidak ditemukan.',
            409
          );
        }
        const computedAmount = computeGlobalDiscountAmount(
          {
            discount_type: 'global',
            value_type: gpRow.value_type === 'percentage' ? 'percentage' : 'fixed',
            discount_value: Number(gpRow.discount_value) || 0,
            min_purchase_amount: Number(gpRow.min_purchase_amount) || 0,
            is_active: Boolean(gpRow.is_active),
            starts_at: gpRow.starts_at ? new Date(gpRow.starts_at).toISOString() : null,
            expires_at: gpRow.expires_at ? new Date(gpRow.expires_at).toISOString() : null,
          },
          total_amount
        );
        if (computedAmount <= 0) {
          throw new SaleBusinessError(
            'global_discount_invalid',
            `Promo "${gpRow.name}" sudah tidak aktif atau belum memenuhi minimum belanja.`,
            409
          );
        }
        appliedGlobalDiscount = {
          id: gpRow.id,
          name: gpRow.name,
          amount: computedAmount,
        };
      }

      if (discount > 0 && !isManagementRole(userRole)) {
        const maxPct = getMaxCashierDiscountPct();
        const pctCapAmount = Math.round(((total_amount * maxPct) / 100) * 100) / 100;
        let maxAllowedDiscount = Math.max(pctCapAmount, appliedGlobalDiscount?.amount ?? 0);

        if (!appliedGlobalDiscount && discount > pctCapAmount) {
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
      // Evaluate optional Loyalty Stamp & Member Benefits atomically inside transaction
      let loyaltyCustomer: {
        id: string;
        name: string;
        phone: string | null;
        phone_normalized: string | null;
        stamp_balance: number;
        lifetime_stamps: number;
        cashback_balance: number;
        lifetime_cashback: number;
        total_visits: number;
      } | null = null;
      let loyaltyProgram: LoyaltyProgramConfig = { ...DEFAULT_LOYALTY_PROGRAM };
      let loyaltyRewardDiscount = 0;
      let stampRewardDiscount = 0;
      let memberDiscountAmount = 0;
      let cashbackRedeemed = 0;
      let cashbackEarned = 0;
      let cashbackNextBalance: number | undefined;
      let loyaltyStampsEarned = 0;
      let loyaltyStampsRedeemed = 0;
      let loyaltyStampsCostFreeItems = 0;
      let loyaltyShortfallForStamp = 0;
      let loyaltyNextBalance: number | undefined;
      let loyaltyTotalVisits = 0;
      let freeItemAwards: FreeItemAward[] = [];

      if (customer_id) {
        const custRes = await client.query(
          `SELECT id, name, phone, phone_normalized, stamp_balance, lifetime_stamps,
                  COALESCE(cashback_balance, 0)::float AS cashback_balance,
                  COALESCE(lifetime_cashback, 0)::float AS lifetime_cashback,
                  COALESCE(total_visits, 0)::int AS total_visits,
                  is_active
           FROM warung.customers
           WHERE id = $1
           FOR UPDATE`,
          [customer_id]
        );
        if (custRes.rows.length === 0) {
          throw new SaleBusinessError('customer_not_found', 'Data member tidak ditemukan.', 404, {
            customer_id,
          });
        }
        const row = custRes.rows[0];
        if (!row.is_active) {
          throw new SaleBusinessError(
            'customer_inactive',
            `Member "${String(row.name)}" sudah dinonaktifkan.`,
            409,
            { customer_id: row.id, name: row.name }
          );
        }
        loyaltyCustomer = {
          id: row.id as string,
          name: row.name as string,
          phone: (row.phone as string | null) ?? null,
          phone_normalized: (row.phone_normalized as string | null) ?? null,
          stamp_balance: Number(row.stamp_balance || 0),
          lifetime_stamps: Number(row.lifetime_stamps || 0),
          cashback_balance: Number(row.cashback_balance || 0),
          lifetime_cashback: Number(row.lifetime_cashback || 0),
          total_visits: Number(row.total_visits || 0),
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

        if (redeem_loyalty_reward && !loyaltyProgram.enabled) {
          throw new SaleBusinessError(
            'loyalty_disabled',
            'Program stempel member sedang nonaktif.',
            409
          );
        }
        if (redeem_loyalty_reward && !evalRes.canRedeem) {
          throw new SaleBusinessError(
            'insufficient_stamps',
            'Stempel member belum mencukupi untuk ditukar.',
            400
          );
        }

        stampRewardDiscount = evalRes.rewardDiscount;
        loyaltyStampsRedeemed = evalRes.stampsRedeemed;
        loyaltyStampsEarned = evalRes.stampsEarned;
        loyaltyShortfallForStamp = evalRes.shortfallForStamp;
        loyaltyNextBalance = evalRes.nextStampBalance;

        // Evaluate active member benefits (member_discount, cashback with anti-loop, free_item)
        const benefitRes = await client.query(
          `SELECT b.id, b.name, b.benefit_type, b.target_scope, b.product_id, b.target_category,
                  b.value_type, b.benefit_value::float AS benefit_value,
                  b.max_cashback_amount::float AS max_cashback_amount,
                  b.min_purchase_amount::float AS min_purchase_amount,
                  b.free_product_id, fp.name AS free_product_name,
                  b.free_qty, b.stamps_cost, b.is_active, b.starts_at, b.expires_at
           FROM warung.member_benefits b
           LEFT JOIN warung.products fp ON fp.id = b.free_product_id
           WHERE b.is_active = true
             AND (b.starts_at IS NULL OR b.starts_at <= NOW())
             AND (b.expires_at IS NULL OR b.expires_at >= NOW())`
        );
        const activeBenefits: MemberBenefitRecord[] = benefitRes.rows.map(r => ({
          id: String(r.id),
          name: String(r.name),
          benefit_type: r.benefit_type as MemberBenefitRecord['benefit_type'],
          target_scope: r.target_scope as MemberBenefitRecord['target_scope'],
          product_id: (r.product_id as string | null) ?? null,
          target_category: (r.target_category as string | null) ?? null,
          value_type: r.value_type as MemberBenefitRecord['value_type'],
          benefit_value: Number(r.benefit_value || 0),
          max_cashback_amount:
            r.max_cashback_amount === null || r.max_cashback_amount === undefined
              ? null
              : Number(r.max_cashback_amount),
          min_purchase_amount: Number(r.min_purchase_amount || 0),
          free_product_id: (r.free_product_id as string | null) ?? null,
          free_product_name: (r.free_product_name as string | null) ?? null,
          free_qty: Number(r.free_qty || 1),
          stamps_cost: Number(r.stamps_cost || 0),
          is_active: Boolean(r.is_active),
          starts_at: r.starts_at ? new Date(r.starts_at as string | Date).toISOString() : null,
          expires_at: r.expires_at ? new Date(r.expires_at as string | Date).toISOString() : null,
        }));

        const benefitsEval = computeMemberBenefitsEffect({
          benefits: activeBenefits,
          items: preparedLineItems.map(li => ({
            productId: li.productId,
            category: li.productId ? productMap.get(li.productId)?.category ?? null : null,
            subtotal: li.subtotal,
          })),
          netAfterManualAndStamp: Math.max(0, netBeforeReward - stampRewardDiscount),
          customerCashbackBalance: loyaltyCustomer.cashback_balance,
          customerStampBalanceAfterStampOps: evalRes.nextStampBalance,
          redeemCashbackRequested: redeem_cashback,
          requestedFreeBenefitIds: free_benefit_ids,
        });

        memberDiscountAmount = benefitsEval.memberDiscountAmount;
        cashbackRedeemed = benefitsEval.cashbackRedeemed;
        cashbackEarned = benefitsEval.cashbackEarned;
        freeItemAwards = benefitsEval.freeItems;
        loyaltyStampsCostFreeItems = benefitsEval.stampsCostForFreeItems;
        // Roll stamp reward + member discount + redeemed cashback into loyalty_reward_discount
        // so CHECK constraint sales_valid_amounts_v22 stays 100% satisfied.
        loyaltyRewardDiscount = Math.round((stampRewardDiscount + memberDiscountAmount + cashbackRedeemed) * 100) / 100;
      } else if (redeem_loyalty_reward) {
        throw new SaleBusinessError(
          'customer_required',
          'Pilih member terlebih dahulu untuk menukar stempel.',
          400
        );
      }

      const netBeforeTax = Math.max(
        0,
        Math.round((total_amount - discount - loyaltyRewardDiscount) * 100) / 100
      );
      if (total_amount - discount - loyaltyRewardDiscount < -0.005) {
        throw new SaleBusinessError('payment_validation_error', 'Diskon melebihi total.', 400);
      }
      const taxCalc = calculateOrderTax({
        netAfterDiscount: netBeforeTax,
        taxEnabled: outletSettings.tax_enabled,
        taxLabel: outletSettings.tax_label,
        taxRatePct: outletSettings.tax_rate_pct,
        taxInclusive: outletSettings.tax_inclusive,
      });
      const payable = taxCalc.grandTotal;
      if (payable < 0) {
        throw new SaleBusinessError('payment_validation_error', 'Diskon melebihi total.', 400);
      }
      if ((normalizedMethod === 'CASH' || normalizedMethod === 'QRIS') && payment_received < payable) {
        throw new SaleBusinessError('payment_validation_error', 'Pembayaran kurang dari tagihan.', 400);
      }
      if (normalizedMethod === 'TRANSFER' && Math.abs((payment_received > 0 ? payment_received : payable) - payable) > 0.005) {
        throw new SaleBusinessError(
          'payment_validation_error',
          'Nominal transfer / EDC harus sesuai total tagihan.',
          400
        );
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
        throw new SaleBusinessError(
          'payment_validation_error',
          'Pembagian pembayaran tidak sesuai total.',
          400
        );
      }
      const expectedChange =
        normalizedMethod === 'CASH' || normalizedMethod === 'QRIS'
          ? Math.round((payment_received - payable) * 100) / 100
          : 0;
      if (Math.abs(change_given - expectedChange) > 0.005) {
        throw new SaleBusinessError(
          'payment_validation_error',
          'Kembalian tidak sesuai pembayaran.',
          400
        );
      }

      // Check active cashier session
      const sessionRes = await client.query(
        `SELECT id FROM warung.cashier_sessions
         WHERE cashier_id = $1 AND status = 'open'
         ORDER BY opened_at DESC LIMIT 1 FOR UPDATE`,
        [cashier_id]
      );
      if (sessionRes.rows.length === 0) {
        throw new SaleBusinessError(
          'no_active_shift',
          'Anda harus membuka sesi kasir (shift) terlebih dahulu sebelum mencatat transaksi.',
          409
        );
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
         (transaction_code, cashier_id, subtotal, discount, total_amount, payment_method, payment_received, change_given, status, split_cash_amount, split_qris_amount, session_id, checkout_key, request_hash, customer_id, loyalty_stamps_earned, loyalty_stamps_redeemed, loyalty_reward_discount, loyalty_cashback_earned, loyalty_cashback_redeemed, tax_label, tax_rate_pct, tax_inclusive, tax_base_amount, tax_amount)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25) RETURNING id`,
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
          loyaltyStampsRedeemed + loyaltyStampsCostFreeItems,
          loyaltyRewardDiscount,
          cashbackEarned,
          cashbackRedeemed,
          taxCalc.taxLabel,
          taxCalc.taxRatePct,
          taxCalc.taxInclusive,
          taxCalc.taxBaseAmount,
          taxCalc.taxAmount,
        ]
      );
      const saleId = saleResult.rows[0].id as string;

      // Check stock & perform auto-conversion only for catalog items with deficit
      const conflicts: StockConflict[] = [];
      const catalogPrepared = preparedLineItems.filter(li => !li.isManual && li.productId);
      const directDemandByProductId = new Map<string, number>();
      for (const li of catalogPrepared) {
        directDemandByProductId.set(
          li.productId!,
          (directDemandByProductId.get(li.productId!) ?? 0) + li.qty
        );
      }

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
            const sourceId = String(conv.source_product_id);
            const sourceStock = Number(conv.source_stock);
            const reservedDirectParent = directDemandByProductId.get(sourceId) ?? 0;
            const freeSourceStock = Math.max(0, sourceStock - reservedDirectParent);
            const unitsNeeded = Math.ceil(deficit / ratio);
            availableAfterAutoConvert =
              Math.max(0, Math.floor(currentStock)) + Math.max(0, Math.floor(freeSourceStock)) * ratio;

            if (freeSourceStock >= unitsNeeded) {
              const parentDeductRes = await client.query(
                'UPDATE warung.products SET stock_qty = stock_qty - $1, updated_at = now() WHERE id = $2 AND stock_qty >= $1 RETURNING stock_qty',
                [unitsNeeded, sourceId]
              );
              if (parentDeductRes.rows.length > 0) {
                const parentProd = productMap.get(sourceId);
                if (parentProd) {
                  parentProd.stock_qty = Number(parentDeductRes.rows[0].stock_qty);
                }
                const convertedQty = unitsNeeded * ratio;
                await client.query(
                  'UPDATE warung.products SET stock_qty = stock_qty + $1, updated_at = now() WHERE id = $2',
                  [convertedQty, li.productId]
                );
                const srcDeduction = await deductStockFefo(client, {
                  productId: sourceId,
                  qty: unitsNeeded,
                });
                const inheritedExp =
                  srcDeduction.allocations.find(a => a.expiry_date)?.expiry_date ?? null;
                await createOrIncrementBatch(client, {
                  productId: li.productId!,
                  qty: convertedQty,
                  expiryDate: inheritedExp,
                  costPrice: Number(prod.cost_price) || 0,
                  note: `Auto-konversi dari ${conv.source_name}`,
                  userId: cashier_id,
                });
                currentStock += convertedQty;
                prod.stock_qty = currentStock;

                const convNote = `Auto-konversi: ${unitsNeeded} ${conv.source_name} → ${convertedQty} unit eceran (checkout)`;
                await client.query(
                  `INSERT INTO warung.stock_movements (product_id, movement_type, qty_change, cost_price_snapshot, note, created_by)
                   VALUES ($1, 'adjustment', $2, $3, $4, $5),
                          ($6, 'adjustment', $7, $8, $4, $5)`,
                  [
                    sourceId,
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
      const itemBatches: Array<{
        sale_item_id: number;
        product_id: string;
        product_name: string;
        batches: Array<{
          batch_id: string;
          batch_code: string;
          qty: number;
          expiry_date: string | null;
        }>;
      }> = [];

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

        // FEFO batch deductions + allocation logs linked to each sale_item row
        for (let idx = 0; idx < insertedItemsRes.rows.length; idx++) {
          const sRow = insertedItemsRes.rows[idx];
          const li = preparedLineItems[idx];
          if (li && !li.isManual && li.productId) {
            const deduction = await deductStockFefo(client, {
              productId: li.productId,
              qty: li.qty,
              saleId,
              saleItemId: Number(sRow.id),
            });
            const formatted = deduction.allocations.map(a => ({
              batch_id: a.batch_id,
              batch_code: a.batch_code,
              qty: a.qty,
              expiry_date: a.expiry_date,
            }));
            if (formatted.length > 0) {
              receiptItems[idx].batches = formatted;
              itemBatches.push({
                sale_item_id: Number(sRow.id),
                product_id: li.productId,
                product_name: li.productName,
                batches: formatted,
              });
            }
          }
        }
      }

      // Grant eligible free-item member benefits (unit_price=0, subtotal=0) with FEFO stock deduction
      const grantedFreeItems: FreeItemAward[] = [];
      const skippedFreeItems: Array<{ product_name: string; reason: string }> = [];
      let actualStampsCostFreeItems = 0;
      for (const fi of freeItemAwards) {
        const freeProdRes = await client.query<{
          id: string;
          name: string;
          stock_qty: string | number;
          cost_price: string | number;
          is_active: boolean;
        }>(
          `SELECT id, name, stock_qty, cost_price, is_active
           FROM warung.products
           WHERE id = $1
           FOR UPDATE`,
          [fi.product_id]
        );
        const fp = freeProdRes.rows[0];
        if (!fp) {
          skippedFreeItems.push({ product_name: fi.product_name, reason: 'Produk tidak ditemukan' });
          continue;
        }
        if (!fp.is_active) {
          skippedFreeItems.push({ product_name: fp.name, reason: 'Produk nonaktif' });
          continue;
        }
        const availStock = Number(fp.stock_qty || 0);
        if (availStock < fi.qty) {
          skippedFreeItems.push({
            product_name: fp.name,
            reason: availStock <= 0 ? 'Stok habis' : 'Stok tidak mencukupi',
          });
          continue;
        }
        const freeIns = await client.query<{ id: number }>(
          `INSERT INTO warung.sale_items
             (sale_id, product_id, custom_name, qty, unit_price, cost_price_snapshot, subtotal, product_name_snapshot)
           VALUES ($1, $2, NULL, $3, 0, $4, 0, $5)
           RETURNING id`,
          [saleId, fp.id, fi.qty, Number(fp.cost_price) || 0, `[Gratis Member] ${fp.name}`.slice(0, 150)]
        );
        await client.query(
          `UPDATE warung.products SET stock_qty = stock_qty - $2, updated_at = now() WHERE id = $1`,
          [fp.id, fi.qty]
        );
        await client.query(
          `INSERT INTO warung.stock_movements (product_id, movement_type, qty_change, reference_id, note, created_by)
           VALUES ($1, 'sale', $2, $3, $4, $5)`,
          [fp.id, -fi.qty, saleId, `Free item member (${transaction_code})`, cashier_id]
        );
        const freeDeduction = await deductStockFefo(client, {
          productId: fp.id,
          qty: fi.qty,
          saleId,
          saleItemId: Number(freeIns.rows[0].id),
        });
        const freeFormattedBatches = freeDeduction.allocations.map(a => ({
          batch_id: a.batch_id,
          batch_code: a.batch_code,
          qty: a.qty,
          expiry_date: a.expiry_date,
        }));
        if (freeFormattedBatches.length > 0) {
          itemBatches.push({
            sale_item_id: Number(freeIns.rows[0].id),
            product_id: fp.id,
            product_name: `[GRATIS] ${fp.name}`,
            batches: freeFormattedBatches,
          });
        }
        receiptItems.push({
          name: `[GRATIS] ${fp.name}`,
          qty: fi.qty,
          unit_price: 0,
          subtotal: 0,
          ...(freeFormattedBatches.length > 0 ? { batches: freeFormattedBatches } : {}),
        });
        grantedFreeItems.push({ ...fi, product_name: fp.name });
        actualStampsCostFreeItems += fi.stamps_cost;
      }

      const totalStampsRedeemedFinal = loyaltyStampsRedeemed + actualStampsCostFreeItems;
      if (actualStampsCostFreeItems !== loyaltyStampsCostFreeItems) {
        await client.query(
          `UPDATE warung.sales SET loyalty_stamps_redeemed = $2 WHERE id = $1`,
          [saleId, totalStampsRedeemedFinal]
        );
      }

      // Apply atomic loyalty stamp & cashback balance + append-only ledger entries
      if (loyaltyCustomer) {
        let runningBalance = loyaltyCustomer.stamp_balance;
        if (totalStampsRedeemedFinal > 0) {
          runningBalance = Math.max(0, runningBalance - totalStampsRedeemedFinal);
          await client.query(
            `INSERT INTO warung.loyalty_stamp_ledger
               (customer_id, sale_id, entry_type, stamps_delta, balance_after, note, created_by)
             VALUES ($1, $2, 'redeem', $3, $4, $5, $6)`,
            [
              loyaltyCustomer.id,
              saleId,
              -totalStampsRedeemedFinal,
              runningBalance,
              `Tukar ${totalStampsRedeemedFinal} stempel (${transaction_code})`,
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

        let runningCashback = loyaltyCustomer.cashback_balance;
        if (cashbackRedeemed > 0) {
          runningCashback = Math.max(0, Math.round((runningCashback - cashbackRedeemed) * 100) / 100);
          await client.query(
            `INSERT INTO warung.loyalty_cashback_ledger
               (customer_id, sale_id, entry_type, amount_delta, balance_after, note, created_by)
             VALUES ($1, $2, 'redeem', $3, $4, $5, $6)`,
            [
              loyaltyCustomer.id,
              saleId,
              -cashbackRedeemed,
              runningCashback,
              `Pakai saldo cashback (${transaction_code})`,
              cashier_id,
            ]
          );
        }
        if (cashbackEarned > 0) {
          runningCashback = Math.round((runningCashback + cashbackEarned) * 100) / 100;
          await client.query(
            `INSERT INTO warung.loyalty_cashback_ledger
               (customer_id, sale_id, entry_type, amount_delta, balance_after, note, created_by)
             VALUES ($1, $2, 'earn', $3, $4, $5, $6)`,
            [
              loyaltyCustomer.id,
              saleId,
              cashbackEarned,
              runningCashback,
              `Cashback transaksi ${transaction_code}`,
              cashier_id,
            ]
          );
        }
        cashbackNextBalance = runningCashback;

        const custUpdateRes = await client.query<{ total_visits: number }>(
          `UPDATE warung.customers
           SET stamp_balance = $1,
               lifetime_stamps = lifetime_stamps + $2,
               cashback_balance = $4,
               lifetime_cashback = lifetime_cashback + $5,
               total_visits = total_visits + 1,
               last_visit_at = now(),
               updated_at = now()
           WHERE id = $3
           RETURNING total_visits`,
          [runningBalance, loyaltyStampsEarned, loyaltyCustomer.id, runningCashback, cashbackEarned]
        );
        loyaltyTotalVisits = Number(custUpdateRes.rows[0]?.total_visits ?? loyaltyCustomer.total_visits + 1);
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
        item_batches: itemBatches,
        global_discount_id: appliedGlobalDiscount?.id ?? null,
        global_discount_name: appliedGlobalDiscount?.name ?? null,
        loyalty: loyaltyCustomer
          ? {
              customer_id: loyaltyCustomer.id,
              customer_name: loyaltyCustomer.name,
              customer_phone: loyaltyCustomer.phone,
              stamps_before: loyaltyCustomer.stamp_balance,
              stamps_earned: loyaltyStampsEarned,
              stamps_redeemed: totalStampsRedeemedFinal,
              reward_discount: loyaltyRewardDiscount,
              stamp_reward_discount: stampRewardDiscount,
              member_discount: memberDiscountAmount,
              cashback_redeemed: cashbackRedeemed,
              cashback_earned: cashbackEarned,
              cashback_balance: cashbackNextBalance ?? loyaltyCustomer.cashback_balance,
              free_items: grantedFreeItems,
              skipped_free_items: skippedFreeItems,
              total_visits: loyaltyTotalVisits,
              reward_unlocked:
                (loyaltyNextBalance ?? loyaltyCustomer.stamp_balance) >= loyaltyProgram.stamps_target,
              shortfall_for_stamp: loyaltyShortfallForStamp,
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
          ...(appliedGlobalDiscount
            ? {
                global_discount_id: appliedGlobalDiscount.id,
                global_discount_name: appliedGlobalDiscount.name,
              }
            : {}),
          payment_method: normalizedMethod,
          payment_received: recordedReceived,
          split_cash_amount: dbSplitCash,
          split_qris_amount: dbSplitQris,
          change: expectedChange,
          timestamp: new Date().toISOString(),
          ...(taxCalc.taxAmount > 0
            ? {
                tax_label: taxCalc.taxLabel,
                tax_rate_pct: taxCalc.taxRatePct,
                tax_inclusive: taxCalc.taxInclusive,
                tax_base_amount: taxCalc.taxBaseAmount,
                tax_amount: taxCalc.taxAmount,
              }
            : {}),
          ...(loyaltyCustomer
            ? {
                customer_id: loyaltyCustomer.id,
                customer_name: loyaltyCustomer.name,
                customer_phone: loyaltyCustomer.phone,
                loyalty_reward_discount: loyaltyRewardDiscount,
                loyalty_stamp_reward_discount: stampRewardDiscount,
                loyalty_stamps_earned: loyaltyStampsEarned,
                loyalty_stamps_redeemed: totalStampsRedeemedFinal,
                loyalty_total_visits: loyaltyTotalVisits,
                loyalty_cashback_earned: cashbackEarned,
                loyalty_cashback_redeemed: cashbackRedeemed,
                loyalty_cashback_balance: cashbackNextBalance ?? loyaltyCustomer.cashback_balance,
                loyalty_member_discount: memberDiscountAmount,
                loyalty_free_items: grantedFreeItems.map(fi => ({
                  qty: fi.qty,
                  product_name: fi.product_name,
                })),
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
      if (dbError instanceof SaleBusinessError) {
        return apiError(dbError.code, dbError.message, dbError.status, dbError.details);
      }
      const pgCode =
        dbError && typeof dbError === 'object' && 'code' in dbError
          ? String((dbError as { code?: unknown }).code ?? '')
          : '';
      console.error('Transaction rollback. Error:', dbError);

      if (pgCode === '40001' || pgCode === '55P03') {
        return apiError(
          'db_busy',
          'Sistem sedang sibuk memproses transaksi lain. Silakan coba lagi.',
          503
        );
      }

      return apiError('internal_error', 'Gagal memproses transaksi penjualan. Silakan coba lagi.', 500);
    } finally {
      client.release();
    }
  } catch (error) {
    console.error('Sales endpoint error:', error);
    return apiError('internal_error', 'Gagal memproses transaksi penjualan.', 500);
  }
}
