import { NextRequest } from 'next/server';
import { requireAuth, requireRole } from '@/lib/rbac';
import { withTenantRead } from '@/lib/transaction';
import { apiError, parseIsoDateParam, rejectFutureIsoDate, wibDateRangeBounds } from '@/lib/api/response';
import { jakartaDate } from '@/lib/date';
import { slugifyStoreName } from '@/lib/store-settings-types';
import {
  buildDailyReportWorkbook,
  type DailyReportExpiringRecord,
  type DailyReportProductPerformanceRecord,
  type DailyReportTransactionRecord,
  type ReportShrinkageRecord,
} from '@/lib/exports/reports-workbook';
import { workbookToResponse } from '@/lib/exports/workbook-theme';

const MAX_EXPORT_TRANSACTIONS = 5000;
const MAX_EXPORT_PERFORMANCE = 500;
const EXPIRING_WINDOW_DAYS = 7;

/**
 * GET /api/exports/daily-report?date=YYYY-MM-DD
 * Exports a complete, styled 4-sheet daily POS report (.xlsx) for the active outlet (owner-only).
 */
export async function GET(req: NextRequest) {
  const { errorResponse, tenantContext } = requireAuth(req);
  if (errorResponse) return errorResponse;

  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const rawDate = req.nextUrl.searchParams.get('date');
  const date = rawDate ? parseIsoDateParam(rawDate) : jakartaDate();
  if (!date) {
    return apiError('bad_request', 'Format parameter date harus YYYY-MM-DD.', 400);
  }
  const futureErr = rejectFutureIsoDate(date, 'laporan harian');
  if (futureErr) return futureErr;

  const [startIso, endIso] = wibDateRangeBounds(date);

  try {
    const result = await withTenantRead(tenantContext, async client => {
      const metaRes = await client.query<{ outlet_name: string | null }>(
        'SELECT name AS outlet_name FROM core.outlets WHERE id = $1 LIMIT 1',
        [tenantContext.outletId]
      );

      const summaryRes = await client.query<{
        transaction_count: number;
        gross_revenue: string | number;
        gross_margin: string | number;
        cash_revenue: string | number;
        qris_revenue: string | number;
        transfer_revenue: string | number;
      }>(
        `SELECT transaction_count, gross_revenue, gross_margin,
                cash_revenue, qris_revenue, transfer_revenue
         FROM warung.v_daily_summary
         WHERE sale_date = $1
         LIMIT 1`,
        [date]
      );

      const txRes = await client.query<DailyReportTransactionRecord>(
        `SELECT s.transaction_code,
                s.created_at,
                COALESCE(u.full_name, u.username, 'Kasir') AS cashier_name,
                s.payment_method,
                s.subtotal::float AS subtotal,
                s.discount::float AS discount,
                s.total_amount::float AS total_amount,
                s.status
         FROM warung.sales s
         LEFT JOIN core.users u ON u.id = s.cashier_id
         WHERE s.status = 'completed'
           AND s.created_at >= $1::timestamptz
           AND s.created_at < $2::timestamptz
         ORDER BY s.created_at DESC
         LIMIT $3`,
        [startIso, endIso, MAX_EXPORT_TRANSACTIONS]
      );

      const perfRes = await client.query<DailyReportProductPerformanceRecord>(
        `SELECT COALESCE(p.barcode, 'MANUAL') AS barcode,
                COALESCE(p.name, si.custom_name, si.product_name_snapshot, 'Item Manual') AS name,
                COALESCE(p.category, 'Manual') AS category,
                COALESCE(p.unit, 'pcs') AS unit,
                SUM(si.qty)::float AS total_qty,
                SUM(si.subtotal)::float AS total_revenue,
                SUM(si.subtotal - (COALESCE(si.consignment_cost_snapshot, (SELECT cl.cost_share FROM warung.consignment_ledger cl WHERE cl.sale_item_id=si.id LIMIT 1), si.cost_price_snapshot) * si.qty))::float AS total_margin
         FROM warung.sales s
         JOIN warung.sale_items si ON si.sale_id = s.id
         LEFT JOIN warung.products p ON si.product_id = p.id
         WHERE s.status = 'completed'
           AND s.created_at >= $1::timestamptz
           AND s.created_at < $2::timestamptz
         GROUP BY COALESCE(p.id::text, 'manual:' || COALESCE(si.custom_name, si.product_name_snapshot, 'Item Manual')),
                  COALESCE(p.name, si.custom_name, si.product_name_snapshot, 'Item Manual'),
                  COALESCE(p.barcode, 'MANUAL'),
                  COALESCE(p.category, 'Manual'),
                  COALESCE(p.unit, 'pcs')
         ORDER BY total_revenue DESC
         LIMIT $3`,
        [startIso, endIso, MAX_EXPORT_PERFORMANCE]
      );

      const marginRes = await client.query<{
        gross_margin: number;
        gross_revenue: number;
        total_cogs: number;
      }>(
        `SELECT COALESCE(SUM(si.subtotal - (COALESCE(si.consignment_cost_snapshot, (SELECT cl.cost_share FROM warung.consignment_ledger cl WHERE cl.sale_item_id=si.id LIMIT 1), si.cost_price_snapshot) * si.qty)), 0)::float AS gross_margin,
                COALESCE(SUM(si.subtotal), 0)::float AS gross_revenue,
                COALESCE(SUM(COALESCE(si.consignment_cost_snapshot, (SELECT cl.cost_share FROM warung.consignment_ledger cl WHERE cl.sale_item_id=si.id LIMIT 1), si.cost_price_snapshot) * si.qty), 0)::float AS total_cogs
         FROM warung.sale_items si
         JOIN warung.sales s ON si.sale_id = s.id
         WHERE s.status = 'completed'
           AND s.created_at >= $1::timestamptz
           AND s.created_at < $2::timestamptz`,
        [startIso, endIso]
      );

      const discountRes = await client.query<{ total_discounts: number }>(
        `SELECT COALESCE(SUM(discount + COALESCE(loyalty_reward_discount, 0)), 0)::float AS total_discounts
         FROM warung.sales
         WHERE status = 'completed'
           AND created_at >= $1::timestamptz
           AND created_at < $2::timestamptz`,
        [startIso, endIso]
      );

      const shrinkRes = await client.query<{
        shrinkage_loss: number;
        shrinkage_details: ReportShrinkageRecord[] | null;
      }>(
        `SELECT COALESCE(SUM(ABS(sm.qty_change) * sm.cost_price_snapshot), 0)::float AS shrinkage_loss,
                json_agg(json_build_object(
                  'type', sm.movement_type,
                  'product_name', p.name,
                  'qty', ABS(sm.qty_change),
                  'loss', ABS(sm.qty_change) * sm.cost_price_snapshot,
                  'created_at', sm.created_at
                )) FILTER (WHERE sm.id IS NOT NULL) AS shrinkage_details
         FROM warung.stock_movements sm
         JOIN warung.products p ON sm.product_id = p.id
         WHERE sm.movement_type IN ('damaged', 'expired', 'stolen')
           AND sm.created_at >= $1::timestamptz
           AND sm.created_at < $2::timestamptz`,
        [startIso, endIso]
      );

      const consignRes = await client.query<{ consignment_cost: number }>(
        `SELECT COALESCE(SUM(total_owed), 0)::float AS consignment_cost
         FROM warung.consignment_ledger
         WHERE status = 'paid'
           AND paid_at >= $1::timestamptz
           AND paid_at < $2::timestamptz`,
        [startIso, endIso]
      );

      const opexRes = await client.query<{ operating_expenses: number }>(
        `SELECT COALESCE(SUM(amount), 0)::float AS operating_expenses
         FROM warung.operational_expenses
         WHERE expense_date = $1::date`,
        [date]
      );

      const expiringRes = await client.query<DailyReportExpiringRecord>(
        `SELECT barcode, name, category, unit, stock_qty::float AS stock_qty,
                TO_CHAR(nearest_expiry_date, 'YYYY-MM-DD') AS nearest_expiry_date,
                (nearest_expiry_date - (NOW() AT TIME ZONE 'Asia/Jakarta')::date)::int AS days_until_expiry
         FROM warung.products
         WHERE is_active = true
           AND stock_qty > 0
           AND nearest_expiry_date IS NOT NULL
           AND nearest_expiry_date <= (NOW() AT TIME ZONE 'Asia/Jakarta')::date + $1::int
         ORDER BY nearest_expiry_date ASC`,
        [EXPIRING_WINDOW_DAYS]
      );

      const storeName = metaRes.rows[0]?.outlet_name || 'Toko Saya';
      const sumRow = summaryRes.rows[0];
      const totalDiscounts = Number(discountRes.rows[0]?.total_discounts || 0);
      const grossRevenue = Math.max(0, Number(marginRes.rows[0]?.gross_revenue || 0) - totalDiscounts);
      const grossMargin = Number(marginRes.rows[0]?.gross_margin || 0) - totalDiscounts;
      const totalCogs = Number(marginRes.rows[0]?.total_cogs || 0);
      const shrinkageLoss = Number(shrinkRes.rows[0]?.shrinkage_loss || 0);
      const operatingExpenses = Number(opexRes.rows[0]?.operating_expenses || 0);
      const consignmentCost = Number(consignRes.rows[0]?.consignment_cost || 0);

      return {
        storeName,
        payload: {
          date,
          summary: {
            transaction_count: Number(sumRow?.transaction_count || txRes.rows.length || 0),
            gross_revenue: Number(sumRow?.gross_revenue ?? grossRevenue),
            gross_margin: Number(sumRow?.gross_margin ?? grossMargin),
            cash_revenue: Number(sumRow?.cash_revenue || 0),
            qris_revenue: Number(sumRow?.qris_revenue || 0),
            transfer_revenue: Number(sumRow?.transfer_revenue || 0),
          },
          transactions: txRes.rows,
          performance: perfRes.rows,
          netProfit: {
            gross_revenue: grossRevenue,
            total_cogs: totalCogs,
            gross_margin: grossMargin,
            shrinkage_loss: shrinkageLoss,
            operating_expenses: operatingExpenses,
            consignment_cost: consignmentCost,
            net_profit: grossMargin - shrinkageLoss - operatingExpenses,
            shrinkage_details: shrinkRes.rows[0]?.shrinkage_details || [],
          },
          expiringProducts: expiringRes.rows,
        },
      };
    });

    const workbook = buildDailyReportWorkbook(
      { storeName: result.storeName, outletName: result.storeName },
      result.payload
    );
    const filename = `Laporan_POS_${slugifyStoreName(result.storeName)}_${date}.xlsx`;
    return await workbookToResponse(workbook, filename);
  } catch (err) {
    console.error('GET /api/exports/daily-report error:', err instanceof Error ? err.message : err);
    return apiError('internal_error', 'Gagal membuat file Excel laporan harian POS.', 500);
  }
}
