import { NextRequest, NextResponse } from 'next/server';
import { requireRole, resolveTenantContext } from '@/lib/rbac';
import { withTenantRead } from '@/lib/transaction';
import { jakartaDate } from '@/lib/date';
import { apiError, parseIsoDateParam, rejectFutureIsoDate, schemaNotReadyResponse, wibDateRangeBounds } from '@/lib/api/response';

type Granularity = 'day' | 'week' | 'month';

const MS_PER_DAY = 86_400_000;
const MAX_BUCKETS = 400;

function parseUtcDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1));
}

function formatUtcIso(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addUtcDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * MS_PER_DAY);
}

function resolveGranularity(raw: string | null, startDate: string, endDate: string): Granularity {
  if (raw === 'day' || raw === 'week' || raw === 'month') return raw;
  const spanDays = Math.floor((parseUtcDate(endDate).getTime() - parseUtcDate(startDate).getTime()) / MS_PER_DAY) + 1;
  if (spanDays <= 31) return 'day';
  if (spanDays <= 120) return 'week';
  return 'month';
}

function startOfIsoWeekUtc(date: Date): Date {
  const dow = date.getUTCDay(); // 0=Sun..6=Sat
  const offset = dow === 0 ? -6 : 1 - dow;
  return addUtcDays(date, offset);
}

function startOfMonthUtc(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
}

function formatBucketLabel(bucketStart: Date, bucketEnd: Date, granularity: Granularity): string {
  const shortDayMonth = new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    timeZone: 'UTC',
  });
  const shortMonthYear = new Intl.DateTimeFormat('id-ID', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
  if (granularity === 'day') return shortDayMonth.format(bucketStart);
  if (granularity === 'week') {
    const startLbl = shortDayMonth.format(bucketStart);
    const endLbl = shortDayMonth.format(bucketEnd);
    return startLbl === endLbl ? startLbl : `${startLbl}–${endLbl}`;
  }
  return shortMonthYear.format(bucketStart);
}

function buildZeroFilledBuckets(startDate: string, endDate: string, granularity: Granularity) {
  const rangeStart = parseUtcDate(startDate);
  const rangeEnd = parseUtcDate(endDate);
  const buckets: Array<{ key: string; label: string; bucket_start: string; bucket_end: string }> = [];

  let cursor =
    granularity === 'week'
      ? startOfIsoWeekUtc(rangeStart)
      : granularity === 'month'
        ? startOfMonthUtc(rangeStart)
        : rangeStart;

  while (cursor.getTime() <= rangeEnd.getTime() && buckets.length < MAX_BUCKETS) {
    const key = formatUtcIso(cursor);
    const rawEnd =
      granularity === 'week'
        ? addUtcDays(cursor, 6)
        : granularity === 'month'
          ? new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 0))
          : cursor;
    const clampedStart = cursor.getTime() < rangeStart.getTime() ? rangeStart : cursor;
    const clampedEnd = rawEnd.getTime() > rangeEnd.getTime() ? rangeEnd : rawEnd;

    buckets.push({
      key,
      label: formatBucketLabel(clampedStart, clampedEnd, granularity),
      bucket_start: formatUtcIso(clampedStart),
      bucket_end: formatUtcIso(clampedEnd),
    });

    cursor =
      granularity === 'week'
        ? addUtcDays(cursor, 7)
        : granularity === 'month'
          ? new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1))
          : addUtcDays(cursor, 1);
  }
  return buckets;
}

function truncExprForTimestamp(granularity: Granularity, col: string): string {
  switch (granularity) {
    case 'week':
      return `TO_CHAR(DATE_TRUNC('week', ${col} AT TIME ZONE 'Asia/Jakarta')::date, 'YYYY-MM-DD')`;
    case 'month':
      return `TO_CHAR(DATE_TRUNC('month', ${col} AT TIME ZONE 'Asia/Jakarta')::date, 'YYYY-MM-DD')`;
    default:
      return `TO_CHAR((${col} AT TIME ZONE 'Asia/Jakarta')::date, 'YYYY-MM-DD')`;
  }
}

function truncExprForDate(granularity: Granularity, col: string): string {
  switch (granularity) {
    case 'week':
      return `TO_CHAR(DATE_TRUNC('week', ${col}::timestamp)::date, 'YYYY-MM-DD')`;
    case 'month':
      return `TO_CHAR(DATE_TRUNC('month', ${col}::timestamp)::date, 'YYYY-MM-DD')`;
    default:
      return `TO_CHAR(${col}::date, 'YYYY-MM-DD')`;
  }
}

export async function GET(req: NextRequest) {
  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

  const searchParams = req.nextUrl.searchParams;
  const rawStart = searchParams.get('startDate') || searchParams.get('date');
  const rawEnd = searchParams.get('endDate');

  const startDate = rawStart ? parseIsoDateParam(rawStart) : jakartaDate();
  if (!startDate) {
    return apiError('bad_request', 'Format parameter startDate/date harus YYYY-MM-DD.', 400);
  }
  const endDate = rawEnd ? parseIsoDateParam(rawEnd) : startDate;
  if (!endDate) {
    return apiError('bad_request', 'Format parameter endDate harus YYYY-MM-DD.', 400);
  }
  if (endDate < startDate) {
    return apiError('bad_request', 'endDate tidak boleh lebih awal dari startDate.', 400);
  }
  const futureStartErr = rejectFutureIsoDate(startDate, 'mulai');
  if (futureStartErr) return futureStartErr;
  const futureEndErr = rejectFutureIsoDate(endDate, 'akhir');
  if (futureEndErr) return futureEndErr;

  const [startIso, endIso] = wibDateRangeBounds(startDate, endDate);
  const granularity = resolveGranularity(searchParams.get('granularity'), startDate, endDate);
  const salesBucketExpr = truncExprForTimestamp(granularity, 's.created_at');
  const movBucketExpr = truncExprForTimestamp(granularity, 'sm.created_at');
  const opexBucketExpr = truncExprForDate(granularity, 'expense_date');

  try {
    // Run reporting queries inside one read-only tenant RLS transaction (1 connection, PgBouncer-safe)
    const {
      marginRes,
      discountRes,
      paymentMethodRes,
      shrinkRes,
      consignRes,
      opexRes,
      inventoryRes,
      salesMarginSeriesRes,
      salesDiscountSeriesRes,
      shrinkSeriesRes,
      opexSeriesRes,
      expenseByCatRes,
      invByCatRes,
    } = await withTenantRead(tenantCtx, async client => {
        const marginRes = await client.query(
          `SELECT COALESCE(SUM(si.subtotal - (COALESCE(si.consignment_cost_snapshot, (SELECT cl.cost_share FROM warung.consignment_ledger cl WHERE cl.sale_item_id=si.id LIMIT 1), si.cost_price_snapshot) * si.qty)), 0)::float as gross_margin,
                  COALESCE(SUM(si.subtotal), 0)::float as gross_revenue,
                  COALESCE(SUM(COALESCE(si.consignment_cost_snapshot, (SELECT cl.cost_share FROM warung.consignment_ledger cl WHERE cl.sale_item_id=si.id LIMIT 1), si.cost_price_snapshot) * si.qty), 0)::float as total_cogs,
                  COALESCE(COUNT(DISTINCT s.id), 0)::int as total_transactions
           FROM warung.sale_items si
           JOIN warung.sales s ON si.sale_id = s.id
           WHERE s.status = 'completed'
             AND s.created_at >= $1::timestamptz
             AND s.created_at < $2::timestamptz`,
          [startIso, endIso]
        );
        const discountRes = await client.query(
          `SELECT COALESCE(SUM(discount + COALESCE(loyalty_reward_discount, 0)), 0)::float as total_discounts,
                  COALESCE(SUM(COALESCE(tax_amount, 0)), 0)::float as tax_collected,
                  COALESCE(SUM(CASE WHEN COALESCE(tax_inclusive, true) THEN COALESCE(tax_amount, 0) ELSE 0 END), 0)::float as inclusive_tax_collected
           FROM warung.sales
           WHERE status = 'completed'
             AND created_at >= $1::timestamptz
             AND created_at < $2::timestamptz`,
          [startIso, endIso]
        );
        const paymentMethodRes = await client.query(
          `SELECT payment_method,
                  COALESCE(SUM(total_amount), 0)::float as total_amount,
                  COALESCE(COUNT(id), 0)::int as count
           FROM warung.sales
           WHERE status = 'completed'
             AND created_at >= $1::timestamptz
             AND created_at < $2::timestamptz
           GROUP BY payment_method`,
          [startIso, endIso]
        );
        const shrinkRes = await client.query(
          `SELECT COALESCE(SUM(ABS(sm.qty_change) * sm.cost_price_snapshot), 0)::float as shrinkage_loss,
                  COUNT(*) FILTER (WHERE sm.cost_price_snapshot IS NULL)::int as unknown_cost_count,
                  json_agg(json_build_object(
                    'type', sm.movement_type,
                    'product_name', p.name,
                    'qty', ABS(sm.qty_change),
                    'loss', ABS(sm.qty_change) * sm.cost_price_snapshot,
                    'created_at', sm.created_at
                  )) FILTER (WHERE sm.id IS NOT NULL) as shrinkage_details
           FROM warung.stock_movements sm
           JOIN warung.products p ON sm.product_id = p.id
           WHERE sm.movement_type IN ('damaged', 'expired', 'stolen')
             AND sm.created_at >= $1::timestamptz
             AND sm.created_at < $2::timestamptz`,
          [startIso, endIso]
        );
        const consignRes = await client.query(
          `SELECT COALESCE(SUM(total_owed), 0)::float as consignment_cost
           FROM warung.consignment_ledger
           WHERE status = 'paid'
             AND paid_at >= $1::timestamptz
             AND paid_at < $2::timestamptz`,
          [startIso, endIso]
        );
        const opexRes = await client.query(
          `SELECT COALESCE(SUM(amount), 0)::float as operating_expenses,
                  json_agg(json_build_object(
                    'id', id,
                    'expense_date', TO_CHAR(expense_date, 'YYYY-MM-DD'),
                    'category', category,
                    'description', description,
                    'amount', amount::float,
                    'payment_source', payment_source
                  ) ORDER BY expense_date DESC, created_at DESC) FILTER (WHERE id IS NOT NULL) as expense_details
           FROM warung.operational_expenses
           WHERE expense_date >= $1::date
             AND expense_date <= $2::date`,
          [startDate, endDate]
        );
        const inventoryRes = await client.query(
          `SELECT COALESCE(SUM(stock_qty * cost_price), 0)::float as total_inventory_valuation,
                  COALESCE(COUNT(id), 0)::int as total_active_items,
                  COALESCE(SUM(CASE WHEN stock_qty <= reorder_threshold THEN 1 ELSE 0 END), 0)::int as low_stock_count
           FROM warung.products
           WHERE is_active = true`
        );
        const salesMarginSeriesRes = await client.query<{
          bucket_key: string;
          gross_revenue: number;
          total_cogs: number;
          gross_margin: number;
        }>(
          `SELECT ${salesBucketExpr} AS bucket_key,
                  COALESCE(SUM(si.subtotal), 0)::float AS gross_revenue,
                  COALESCE(SUM(COALESCE(si.consignment_cost_snapshot, (SELECT cl.cost_share FROM warung.consignment_ledger cl WHERE cl.sale_item_id=si.id LIMIT 1), si.cost_price_snapshot) * si.qty), 0)::float AS total_cogs,
                  COALESCE(SUM(si.subtotal - (COALESCE(si.consignment_cost_snapshot, (SELECT cl.cost_share FROM warung.consignment_ledger cl WHERE cl.sale_item_id=si.id LIMIT 1), si.cost_price_snapshot) * si.qty)), 0)::float AS gross_margin
           FROM warung.sale_items si
           JOIN warung.sales s ON si.sale_id = s.id
           WHERE s.status = 'completed'
             AND s.created_at >= $1::timestamptz
             AND s.created_at < $2::timestamptz
           GROUP BY bucket_key`,
          [startIso, endIso]
        );
        const salesDiscountSeriesRes = await client.query<{
          bucket_key: string;
          total_discounts: number;
          inclusive_tax: number;
          transactions: number;
        }>(
          `SELECT ${salesBucketExpr} AS bucket_key,
                  COALESCE(SUM(s.discount + COALESCE(s.loyalty_reward_discount, 0)), 0)::float AS total_discounts,
                  COALESCE(SUM(CASE WHEN COALESCE(s.tax_inclusive, true) THEN COALESCE(s.tax_amount, 0) ELSE 0 END), 0)::float AS inclusive_tax,
                  COALESCE(COUNT(s.id), 0)::int AS transactions
           FROM warung.sales s
           WHERE s.status = 'completed'
             AND s.created_at >= $1::timestamptz
             AND s.created_at < $2::timestamptz
           GROUP BY bucket_key`,
          [startIso, endIso]
        );
        const shrinkSeriesRes = await client.query<{
          bucket_key: string;
          shrinkage: number;
        }>(
          `SELECT ${movBucketExpr} AS bucket_key,
                  COALESCE(SUM(ABS(sm.qty_change) * sm.cost_price_snapshot), 0)::float AS shrinkage
           FROM warung.stock_movements sm
           WHERE sm.movement_type IN ('damaged', 'expired', 'stolen')
             AND sm.created_at >= $1::timestamptz
             AND sm.created_at < $2::timestamptz
           GROUP BY bucket_key`,
          [startIso, endIso]
        );
        const opexSeriesRes = await client.query<{
          bucket_key: string;
          opex: number;
        }>(
          `SELECT ${opexBucketExpr} AS bucket_key,
                  COALESCE(SUM(amount), 0)::float AS opex
           FROM warung.operational_expenses
           WHERE expense_date >= $1::date
             AND expense_date <= $2::date
           GROUP BY bucket_key`,
          [startDate, endDate]
        );
        const expenseByCatRes = await client.query<{ category: string; amount: number }>(
          `SELECT COALESCE(NULLIF(BTRIM(category), ''), 'Lainnya') AS category,
                  COALESCE(SUM(amount), 0)::float AS amount
           FROM warung.operational_expenses
           WHERE expense_date >= $1::date
             AND expense_date <= $2::date
           GROUP BY 1
           ORDER BY amount DESC`,
          [startDate, endDate]
        );
        const invByCatRes = await client.query<{
          category: string;
          valuation: number;
          item_count: number;
          low_stock_count: number;
        }>(
          `SELECT COALESCE(NULLIF(BTRIM(category), ''), 'Umum') AS category,
                  COALESCE(SUM(stock_qty * cost_price), 0)::float AS valuation,
                  COALESCE(COUNT(id), 0)::int AS item_count,
                  COALESCE(SUM(CASE WHEN stock_qty <= reorder_threshold THEN 1 ELSE 0 END), 0)::int AS low_stock_count
           FROM warung.products
           WHERE is_active = true
           GROUP BY 1
           ORDER BY valuation DESC`
        );
        return {
          marginRes,
          discountRes,
          paymentMethodRes,
          shrinkRes,
          consignRes,
          opexRes,
          inventoryRes,
          salesMarginSeriesRes,
          salesDiscountSeriesRes,
          shrinkSeriesRes,
          opexSeriesRes,
          expenseByCatRes,
          invByCatRes,
        };
      });

    const totalDiscounts = Number(discountRes.rows[0].total_discounts);
    const taxCollected = Number(discountRes.rows[0].tax_collected || 0);
    const inclusiveTaxCollected = Number(discountRes.rows[0].inclusive_tax_collected || 0);
    const grossMargin = Number(marginRes.rows[0].gross_margin) - totalDiscounts - inclusiveTaxCollected;
    const grossRevenue = Math.max(0, Number(marginRes.rows[0].gross_revenue) - totalDiscounts - inclusiveTaxCollected);
    const totalCogs = Number(marginRes.rows[0].total_cogs);
    const totalTransactions = Number(marginRes.rows[0].total_transactions);
    const shrinkageLoss = Number(shrinkRes.rows[0].shrinkage_loss);
    const shrinkageDetails = shrinkRes.rows[0].shrinkage_details || [];
    const consignmentCost = Number(consignRes.rows[0].consignment_cost);
    const operatingExpenses = Number(opexRes.rows[0].operating_expenses || 0);
    const expenseDetails = opexRes.rows[0].expense_details || [];
    const operatingProfit = grossMargin - shrinkageLoss;
    const netProfit = operatingProfit - operatingExpenses;

    const totalInventoryValuation = Number(inventoryRes.rows[0].total_inventory_valuation);
    const totalActiveItems = Number(inventoryRes.rows[0].total_active_items);
    const lowStockCount = Number(inventoryRes.rows[0].low_stock_count);

    const salesMarginMap = new Map(salesMarginSeriesRes.rows.map(r => [r.bucket_key, r]));
    const salesDiscountMap = new Map(salesDiscountSeriesRes.rows.map(r => [r.bucket_key, r]));
    const shrinkMap = new Map(shrinkSeriesRes.rows.map(r => [r.bucket_key, Number(r.shrinkage) || 0]));
    const opexMap = new Map(opexSeriesRes.rows.map(r => [r.bucket_key, Number(r.opex) || 0]));

    const timeSeries = buildZeroFilledBuckets(startDate, endDate, granularity).map(bucket => {
      const sm = salesMarginMap.get(bucket.key);
      const sd = salesDiscountMap.get(bucket.key);
      const discounts = Number(sd?.total_discounts ?? 0);
      const inclusiveTax = Number(sd?.inclusive_tax ?? 0);
      const revenue = Math.max(0, Number(sm?.gross_revenue ?? 0) - discounts - inclusiveTax);
      const cogs = Number(sm?.total_cogs ?? 0);
      const grossProfit = Number(sm?.gross_margin ?? 0) - discounts - inclusiveTax;
      const shrinkage = shrinkMap.get(bucket.key) ?? 0;
      const opex = opexMap.get(bucket.key) ?? 0;
      const net = grossProfit - shrinkage - opex;
      return {
        label: bucket.label,
        bucket_start: bucket.bucket_start,
        bucket_end: bucket.bucket_end,
        revenue,
        cogs,
        gross_profit: grossProfit,
        shrinkage,
        opex,
        net_profit: net,
        transactions: Number(sd?.transactions ?? 0),
      };
    });

    const expenseByCategory = expenseByCatRes.rows.map(r => ({
      category: String(r.category),
      amount: Number(r.amount) || 0,
    }));
    const inventoryByCategory = invByCatRes.rows.map(r => ({
      category: String(r.category),
      valuation: Number(r.valuation) || 0,
      item_count: Number(r.item_count) || 0,
      low_stock_count: Number(r.low_stock_count) || 0,
    }));

    return NextResponse.json({
      startDate,
      endDate,
      granularity,
      gross_revenue: grossRevenue,
      total_cogs: totalCogs,
      gross_margin: grossMargin,
      total_discounts: totalDiscounts,
      tax_collected: taxCollected,
      total_transactions: totalTransactions,
      shrinkage_loss: shrinkageLoss,
      shrinkage_details: shrinkageDetails,
      operating_expenses: operatingExpenses,
      expense_details: expenseDetails,
      expense_by_category: expenseByCategory,
      operating_profit: operatingProfit,
      consignment_cost: consignmentCost,
      net_profit: netProfit,
      time_series: timeSeries,
      report_notes: [
        'Laba bersih sudah memperhitungkan HPP, penyusutan stok, dan pengeluaran operasional (OPEX) yang tercatat pada periode ini.',
        'Setoran konsinyasi adalah pembayaran kewajiban, bukan biaya kedua.',
      ],
      unknown_shrinkage_cost_count: shrinkRes.rows[0].unknown_cost_count,
      payment_methods: paymentMethodRes.rows,
      balance_sheet: {
        total_inventory_valuation: totalInventoryValuation,
        total_active_items: totalActiveItems,
        low_stock_count: lowStockCount,
        total_store_wealth: totalInventoryValuation,
        inventory_by_category: inventoryByCategory,
      },
    });
  } catch (err) {
    const schemaErr = schemaNotReadyResponse(err);
    if (schemaErr) return schemaErr;
    console.error('Error in net-profit report API:', err);
    return apiError('internal_error', 'Gagal memuat laporan laba rugi.', 500);
  }
}
