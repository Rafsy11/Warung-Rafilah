/**
 * Shared Trending & Weakest Stock Analytics + Idempotent Notification Engine (`QA2-12`).
 * Uses fixed WIB (`Asia/Jakarta`, UTC+7) calendar boundaries for weekly (Mon–Sun) and monthly reports.
 */

import type { PoolClient } from 'pg';
import type { TenantContext } from '@/lib/tenant';
import { jakartaDate } from '@/lib/date';
import { withTenantTransaction } from '@/lib/transaction';

const MS_PER_DAY = 86_400_000;
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const END_OF_PERIOD_HOUR_WIB = 18;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export type StockTrendPeriodPreset = 'weekly' | 'monthly' | '7days' | 'custom';

export interface StockTrendItem {
  product_id: string;
  barcode: string;
  name: string;
  category: string;
  unit: string;
  stock_qty: number;
  reorder_threshold: number;
  sell_price: number;
  total_qty: number;
  prev_qty: number;
  qty_delta_pct: number | null;
  total_revenue: number;
  transactions: number;
  /** Owner-only metrics — omitted when caller lacks cost visibility (`admin`). */
  cost_price?: number;
  total_margin?: number;
  capital_tied_up?: number;
}

export interface StockTrendsReport {
  period: {
    preset: StockTrendPeriodPreset;
    start_date: string;
    end_date: string;
    prev_start_date: string;
    prev_end_date: string;
    days: number;
    label: string;
  };
  summary: {
    total_active_skus: number;
    sold_skus: number;
    zero_sales_skus: number;
    total_units_sold: number;
    total_revenue: number;
    total_margin?: number;
    dead_stock_capital?: number;
  };
  trending_products: StockTrendItem[];
  weakest_products: StockTrendItem[];
  categories: string[];
}

function parseIsoUtcMidnight(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 0, 0, 0, 0));
}

function formatUtcDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function shiftIsoDate(dateStr: string, days: number): string {
  const base = parseIsoUtcMidnight(dateStr);
  return formatUtcDate(new Date(base.getTime() + days * MS_PER_DAY));
}

function diffDaysInclusive(startDate: string, endDate: string): number {
  const s = parseIsoUtcMidnight(startDate).getTime();
  const e = parseIsoUtcMidnight(endDate).getTime();
  return Math.max(1, Math.round((e - s) / MS_PER_DAY) + 1);
}

function getWibParts(now: Date): { date: string; hour: number; dayOfWeek: number } {
  const wib = new Date(now.getTime() + WIB_OFFSET_MS);
  return {
    date: wib.toISOString().slice(0, 10),
    hour: wib.getUTCHours(),
    dayOfWeek: wib.getUTCDay(), // 0=Sun, 1=Mon..6=Sat
  };
}

function getLastDayOfMonth(year: number, monthIndex0: number): number {
  return new Date(Date.UTC(year, monthIndex0 + 1, 0)).getUTCDate();
}

/**
 * Resolves a WIB calendar range and its equal-length previous comparison window.
 */
export function resolveStockTrendRange(params: {
  preset?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  now?: Date;
}): {
  preset: StockTrendPeriodPreset;
  startDate: string;
  endDate: string;
  prevStartDate: string;
  prevEndDate: string;
  days: number;
  label: string;
} {
  const now = params.now ?? new Date();
  const today = jakartaDate(now);
  const rawPreset = (params.preset ?? 'weekly').trim().toLowerCase();

  let preset: StockTrendPeriodPreset = 'weekly';
  let startDate = today;
  let endDate = today;
  let label = 'Mingguan';

  if (rawPreset === 'custom' && params.startDate && params.endDate && ISO_DATE_RE.test(params.startDate) && ISO_DATE_RE.test(params.endDate)) {
    preset = 'custom';
    startDate = params.startDate <= params.endDate ? params.startDate : params.endDate;
    endDate = params.startDate <= params.endDate ? params.endDate : params.startDate;
    label = `${startDate} s/d ${endDate}`;
  } else if (rawPreset === '7days') {
    preset = '7days';
    endDate = today;
    startDate = shiftIsoDate(today, -6);
    label = '7 Hari Terakhir';
  } else if (rawPreset === 'monthly') {
    preset = 'monthly';
    startDate = `${today.slice(0, 7)}-01`;
    endDate = today;
    label = `Bulanan (${today.slice(0, 7)})`;
  } else {
    preset = 'weekly';
    const d = parseIsoUtcMidnight(today);
    const dow = d.getUTCDay(); // 0=Sun -> 6 days since Mon
    const daysSinceMonday = dow === 0 ? 6 : dow - 1;
    startDate = shiftIsoDate(today, -daysSinceMonday);
    endDate = today;
    label = `Mingguan (${startDate} s/d ${endDate})`;
  }

  const days = diffDaysInclusive(startDate, endDate);
  const prevEndDate = shiftIsoDate(startDate, -1);
  const prevStartDate = shiftIsoDate(prevEndDate, -(days - 1));

  return { preset, startDate, endDate, prevStartDate, prevEndDate, days, label };
}

/**
 * Resolves the latest weekly and monthly WIB periods eligible for automatic notifications.
 * Fires either immediately after period close (Mon / 1st of month) or on the final evening
 * of the period (Sunday >= 18:00 WIB / last day of month >= 18:00 WIB).
 */
export function resolveNotificationPeriods(now: Date = new Date()): Array<{
  category: 'stock_trend_weekly' | 'stock_trend_monthly';
  dedupeKey: string;
  startDate: string;
  endDate: string;
  titlePrefix: string;
  periodLabel: string;
}> {
  const { date: today, hour, dayOfWeek } = getWibParts(now);
  const [y, m, d] = today.split('-').map(Number);

  // Weekly window (Mon–Sun WIB)
  let weekStart: string;
  let weekEnd: string;
  if (dayOfWeek === 0 && hour >= END_OF_PERIOD_HOUR_WIB) {
    weekEnd = today;
    weekStart = shiftIsoDate(today, -6);
  } else {
    const daysSinceMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
    const currentMonday = shiftIsoDate(today, -daysSinceMonday);
    weekEnd = shiftIsoDate(currentMonday, -1);
    weekStart = shiftIsoDate(weekEnd, -6);
  }

  // Monthly window (1st–last day WIB)
  let monthStart: string;
  let monthEnd: string;
  const lastDayThisMonth = getLastDayOfMonth(y, m - 1);
  if (d === lastDayThisMonth && hour >= END_OF_PERIOD_HOUR_WIB) {
    monthStart = `${today.slice(0, 7)}-01`;
    monthEnd = today;
  } else {
    const prevMonthEndDate = new Date(Date.UTC(y, m - 1, 0));
    const prevYear = prevMonthEndDate.getUTCFullYear();
    const prevMonth = String(prevMonthEndDate.getUTCMonth() + 1).padStart(2, '0');
    monthStart = `${prevYear}-${prevMonth}-01`;
    monthEnd = formatUtcDate(prevMonthEndDate);
  }

  return [
    {
      category: 'stock_trend_weekly',
      dedupeKey: `stock_trend_weekly:${weekStart}..${weekEnd}`,
      startDate: weekStart,
      endDate: weekEnd,
      titlePrefix: 'Laporan Trending Stock Mingguan',
      periodLabel: `${weekStart} s/d ${weekEnd}`,
    },
    {
      category: 'stock_trend_monthly',
      dedupeKey: `stock_trend_monthly:${monthStart.slice(0, 7)}`,
      startDate: monthStart,
      endDate: monthEnd,
      titlePrefix: 'Laporan Trending Stock Bulanan',
      periodLabel: monthStart.slice(0, 7),
    },
  ];
}

/**
 * Computes Trending (top sellers) and Weakest (slow-moving & zero-sales dead stock) rankings
 * for an active tenant/outlet scope over `[startDate, endDate]` WIB.
 */
export async function queryStockTrends(
  client: PoolClient,
  params: {
    preset?: StockTrendPeriodPreset;
    startDate: string;
    endDate: string;
    category?: string | null;
    search?: string | null;
    limit?: number;
    includeCostMetrics?: boolean;
  }
): Promise<StockTrendsReport> {
  const days = diffDaysInclusive(params.startDate, params.endDate);
  const prevEndDate = shiftIsoDate(params.startDate, -1);
  const prevStartDate = shiftIsoDate(prevEndDate, -(days - 1));
  const includeCost = params.includeCostMetrics !== false;
  const maxItems = Math.min(200, Math.max(5, Math.floor(params.limit ?? 50)));
  const categoryFilter = params.category?.trim() || null;
  const searchFilter = params.search?.trim() ? `%${params.search.trim().toLowerCase()}%` : null;

  const [catRes, rowsRes] = await Promise.all([
    client.query<{ category: string }>(
      `SELECT DISTINCT COALESCE(NULLIF(TRIM(category), ''), 'Umum') AS category
       FROM warung.products
       WHERE is_active = true
       ORDER BY 1 ASC`
    ),
    client.query<{
      product_id: string;
      barcode: string;
      name: string;
      category: string;
      unit: string;
      stock_qty: number;
      reorder_threshold: number;
      sell_price: number;
      cost_price: number;
      total_qty: number;
      prev_qty: number;
      total_revenue: number;
      total_cogs: number;
      transactions: number;
    }>(
      `WITH cur_sales AS (
         SELECT
           si.product_id,
           SUM(si.qty)::float AS total_qty,
           SUM(si.subtotal)::float AS total_revenue,
           SUM(si.qty * COALESCE(si.cost_price_snapshot, p_cost.cost_price, 0))::float AS total_cogs,
           COUNT(DISTINCT s.id)::int AS transactions
         FROM warung.sales s
         JOIN warung.sale_items si ON si.sale_id = s.id
         LEFT JOIN warung.products p_cost ON p_cost.id = si.product_id
         WHERE s.status = 'completed'
           AND si.product_id IS NOT NULL
           AND (s.created_at AT TIME ZONE 'Asia/Jakarta')::date >= $1::date
           AND (s.created_at AT TIME ZONE 'Asia/Jakarta')::date <= $2::date
         GROUP BY si.product_id
       ),
       prev_sales AS (
         SELECT
           si.product_id,
           SUM(si.qty)::float AS prev_qty
         FROM warung.sales s
         JOIN warung.sale_items si ON si.sale_id = s.id
         WHERE s.status = 'completed'
           AND si.product_id IS NOT NULL
           AND (s.created_at AT TIME ZONE 'Asia/Jakarta')::date >= $3::date
           AND (s.created_at AT TIME ZONE 'Asia/Jakarta')::date <= $4::date
         GROUP BY si.product_id
       )
       SELECT
         p.id AS product_id,
         p.barcode,
         p.name,
         COALESCE(NULLIF(TRIM(p.category), ''), 'Umum') AS category,
         COALESCE(NULLIF(TRIM(p.unit), ''), 'pcs') AS unit,
         COALESCE(p.stock_qty, 0)::float AS stock_qty,
         COALESCE(p.reorder_threshold, 0)::float AS reorder_threshold,
         COALESCE(p.sell_price, 0)::float AS sell_price,
         COALESCE(p.cost_price, 0)::float AS cost_price,
         COALESCE(cs.total_qty, 0)::float AS total_qty,
         COALESCE(ps.prev_qty, 0)::float AS prev_qty,
         COALESCE(cs.total_revenue, 0)::float AS total_revenue,
         COALESCE(cs.total_cogs, 0)::float AS total_cogs,
         COALESCE(cs.transactions, 0)::int AS transactions
       FROM warung.products p
       LEFT JOIN cur_sales cs ON cs.product_id = p.id
       LEFT JOIN prev_sales ps ON ps.product_id = p.id
       WHERE p.is_active = true
         AND ($5::text IS NULL OR LOWER(COALESCE(NULLIF(TRIM(p.category), ''), 'Umum')) = LOWER($5))
         AND ($6::text IS NULL OR LOWER(p.name) LIKE $6 OR LOWER(p.barcode) LIKE $6)`,
      [
        params.startDate,
        params.endDate,
        prevStartDate,
        prevEndDate,
        categoryFilter,
        searchFilter,
      ]
    ),
  ]);

  let soldSkus = 0;
  let zeroSalesSkus = 0;
  let totalUnitsSold = 0;
  let totalRevenue = 0;
  let totalMargin = 0;
  let deadStockCapital = 0;

  const enriched: Array<StockTrendItem & { _capital: number }> = rowsRes.rows.map(row => {
    const qty = Math.round((Number(row.total_qty) || 0) * 100) / 100;
    const prevQty = Math.round((Number(row.prev_qty) || 0) * 100) / 100;
    const revenue = Math.round(Number(row.total_revenue) || 0);
    const cogs = Math.round(Number(row.total_cogs) || 0);
    const costPrice = Math.round(Number(row.cost_price) || 0);
    const stockQty = Math.round((Number(row.stock_qty) || 0) * 100) / 100;
    const capitalTiedUp = Math.round(Math.max(0, stockQty) * costPrice);
    const margin = revenue - cogs;
    const deltaPct =
      prevQty > 0 ? Math.round(((qty - prevQty) / prevQty) * 1000) / 10 : qty > 0 ? 100 : null;

    if (qty > 0) {
      soldSkus += 1;
    } else {
      zeroSalesSkus += 1;
      deadStockCapital += capitalTiedUp;
    }
    totalUnitsSold += qty;
    totalRevenue += revenue;
    totalMargin += margin;

    const item: StockTrendItem & { _capital: number } = {
      product_id: row.product_id,
      barcode: row.barcode,
      name: row.name,
      category: row.category,
      unit: row.unit,
      stock_qty: stockQty,
      reorder_threshold: Number(row.reorder_threshold) || 0,
      sell_price: Math.round(Number(row.sell_price) || 0),
      total_qty: qty,
      prev_qty: prevQty,
      qty_delta_pct: deltaPct,
      total_revenue: revenue,
      transactions: Number(row.transactions) || 0,
      _capital: capitalTiedUp,
      ...(includeCost
        ? {
            cost_price: costPrice,
            total_margin: margin,
            capital_tied_up: capitalTiedUp,
          }
        : {}),
    };
    return item;
  });

  const stripInternal = ({ _capital, ...rest }: StockTrendItem & { _capital: number }): StockTrendItem => {
    void _capital;
    return rest;
  };

  const trending = enriched
    .filter(item => item.total_qty > 0)
    .sort((a, b) => b.total_qty - a.total_qty || b.total_revenue - a.total_revenue || a.name.localeCompare(b.name, 'id'))
    .slice(0, maxItems)
    .map(stripInternal);

  const weakest = [...enriched]
    .sort(
      (a, b) =>
        a.total_qty - b.total_qty ||
        b._capital - a._capital ||
        b.stock_qty - a.stock_qty ||
        a.name.localeCompare(b.name, 'id')
    )
    .slice(0, maxItems)
    .map(stripInternal);

  return {
    period: {
      preset: params.preset ?? 'weekly',
      start_date: params.startDate,
      end_date: params.endDate,
      prev_start_date: prevStartDate,
      prev_end_date: prevEndDate,
      days,
      label:
        params.preset === 'monthly'
          ? `Bulanan (${params.startDate.slice(0, 7)})`
          : params.preset === '7days'
            ? '7 Hari Terakhir'
            : `${params.startDate} s/d ${params.endDate}`,
    },
    summary: {
      total_active_skus: enriched.length,
      sold_skus: soldSkus,
      zero_sales_skus: zeroSalesSkus,
      total_units_sold: Math.round(totalUnitsSold * 100) / 100,
      total_revenue: Math.round(totalRevenue),
      ...(includeCost
        ? {
            total_margin: Math.round(totalMargin),
            dead_stock_capital: Math.round(deadStockCapital),
          }
        : {}),
    },
    trending_products: trending,
    weakest_products: weakest,
    categories: catRes.rows.map(r => r.category),
  };
}

/**
 * Lazily ensures at most one weekly and one monthly trending-stock notification exists per outlet
 * for the latest completed WIB period (idempotent via `dedupe_key` unique partial index).
 */
export async function ensureStockTrendNotifications(
  tenantCtx: TenantContext,
  now: Date = new Date()
): Promise<number> {
  if (!tenantCtx.outletId) return 0;
  const periods = resolveNotificationPeriods(now);
  const dedupeKeys = periods.map(p => p.dedupeKey);

  return withTenantTransaction(
    tenantCtx,
    async client => {
      const existingRes = await client.query<{ dedupe_key: string }>(
        `SELECT dedupe_key
         FROM warung.owner_notifications
         WHERE dedupe_key = ANY($1::varchar[])`,
        [dedupeKeys]
      );
      const existingSet = new Set(existingRes.rows.map(r => r.dedupe_key));
      const missing = periods.filter(p => !existingSet.has(p.dedupeKey));
      if (missing.length === 0) return 0;

      let inserted = 0;
      for (const period of missing) {
        const report = await queryStockTrends(client, {
          preset: period.category === 'stock_trend_weekly' ? 'weekly' : 'monthly',
          startDate: period.startDate,
          endDate: period.endDate,
          limit: 5,
          includeCostMetrics: true,
        });
        if (report.summary.total_active_skus === 0 || report.trending_products.length === 0) {
          continue;
        }

        const top3 = report.trending_products.slice(0, 3);
        const weak3 = report.weakest_products.slice(0, 3);
        const topSummary = top3
          .map((item, idx) => `${idx + 1}. ${item.name} (${item.total_qty} ${item.unit})`)
          .join(', ');
        const message =
          `Produk terlaris (${period.periodLabel}): ${topSummary}. ` +
          `${report.summary.zero_sales_skus} SKU belum terjual pada periode ini.`;

        const insRes = await client.query(
          `INSERT INTO warung.owner_notifications (
             tenant_id, outlet_id, actor_user_id, actor_name, category,
             title, message, metadata, approval_status, dedupe_key
           ) VALUES ($1, $2, NULL, 'Sistem', $3, $4, $5, $6::jsonb, 'info', $7)
           ON CONFLICT (tenant_id, outlet_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
           RETURNING id`,
          [
            tenantCtx.tenantId,
            tenantCtx.outletId,
            period.category,
            `${period.titlePrefix} (${period.periodLabel})`,
            message,
            JSON.stringify({
              period_preset: period.category === 'stock_trend_weekly' ? 'weekly' : 'monthly',
              start_date: period.startDate,
              end_date: period.endDate,
              total_units_sold: report.summary.total_units_sold,
              total_revenue: report.summary.total_revenue,
              zero_sales_skus: report.summary.zero_sales_skus,
              top_products: top3.map(p => ({
                name: p.name,
                qty: p.total_qty,
                unit: p.unit,
                revenue: p.total_revenue,
              })),
              weakest_products: weak3.map(p => ({
                name: p.name,
                qty: p.total_qty,
                unit: p.unit,
                stock_qty: p.stock_qty,
              })),
            }),
            period.dedupeKey,
          ]
        );
        if (insRes.rows.length > 0) inserted += 1;
      }
      return inserted;
    },
    { lock: false }
  );
}
