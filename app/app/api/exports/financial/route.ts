import { NextRequest } from 'next/server';
import { requireAuth, requireRole } from '@/lib/rbac';
import { withTenantRead } from '@/lib/transaction';
import { apiError, parseIsoDateParam, rejectFutureIsoDate, wibDateRangeBounds } from '@/lib/api/response';
import { jakartaDate } from '@/lib/date';
import { slugifyStoreName } from '@/lib/store-settings-types';
import {
  buildFinancialReportWorkbook,
  type ReportExpenseRecord,
  type ReportShrinkageRecord,
} from '@/lib/exports/reports-workbook';
import { workbookToResponse } from '@/lib/exports/workbook-theme';

/**
 * GET /api/exports/financial?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD
 * Exports a 3-sheet styled financial P&L, balance sheet, payment mix, and shrinkage workbook (.xlsx).
 */
export async function GET(req: NextRequest) {
  const { errorResponse, tenantContext } = requireAuth(req);
  if (errorResponse) return errorResponse;

  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const searchParams = req.nextUrl.searchParams;
  const rawStart = searchParams.get('startDate') || searchParams.get('date');
  const rawEnd = searchParams.get('endDate');

  const startDate = rawStart ? parseIsoDateParam(rawStart) : jakartaDate();
  if (!startDate) {
    return apiError('bad_request', 'Format parameter startDate harus YYYY-MM-DD.', 400);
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

  try {
    const result = await withTenantRead(tenantContext, async client => {
      const metaRes = await client.query<{ outlet_name: string | null }>(
        'SELECT name AS outlet_name FROM core.outlets WHERE id = $1 LIMIT 1',
        [tenantContext.outletId]
      );

      const marginRes = await client.query<{
        gross_margin: number;
        gross_revenue: number;
        total_cogs: number;
        total_transactions: number;
      }>(
        `SELECT COALESCE(SUM(si.subtotal - (COALESCE(si.consignment_cost_snapshot, (SELECT cl.cost_share FROM warung.consignment_ledger cl WHERE cl.sale_item_id=si.id LIMIT 1), si.cost_price_snapshot) * si.qty)), 0)::float AS gross_margin,
                COALESCE(SUM(si.subtotal), 0)::float AS gross_revenue,
                COALESCE(SUM(COALESCE(si.consignment_cost_snapshot, (SELECT cl.cost_share FROM warung.consignment_ledger cl WHERE cl.sale_item_id=si.id LIMIT 1), si.cost_price_snapshot) * si.qty), 0)::float AS total_cogs,
                COALESCE(COUNT(DISTINCT s.id), 0)::int AS total_transactions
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

      const paymentMethodRes = await client.query<{
        payment_method: string;
        total_amount: number;
        count: number;
      }>(
        `SELECT payment_method,
                COALESCE(SUM(total_amount), 0)::float AS total_amount,
                COALESCE(COUNT(id), 0)::int AS count
         FROM warung.sales
         WHERE status = 'completed'
           AND created_at >= $1::timestamptz
           AND created_at < $2::timestamptz
         GROUP BY payment_method
         ORDER BY total_amount DESC`,
        [startIso, endIso]
      );

      const shrinkRes = await client.query<{
        shrinkage_loss: number;
        unknown_cost_count: number;
        shrinkage_details: ReportShrinkageRecord[] | null;
      }>(
        `SELECT COALESCE(SUM(ABS(sm.qty_change) * sm.cost_price_snapshot), 0)::float AS shrinkage_loss,
                COUNT(*) FILTER (WHERE sm.cost_price_snapshot IS NULL)::int AS unknown_cost_count,
                json_agg(json_build_object(
                  'type', sm.movement_type,
                  'product_name', p.name,
                  'qty', ABS(sm.qty_change),
                  'loss', ABS(sm.qty_change) * sm.cost_price_snapshot,
                  'created_at', sm.created_at
                ) ORDER BY sm.created_at DESC) FILTER (WHERE sm.id IS NOT NULL) AS shrinkage_details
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

      const opexRes = await client.query<{
        operating_expenses: number;
        expense_details: ReportExpenseRecord[] | null;
      }>(
        `SELECT COALESCE(SUM(amount), 0)::float AS operating_expenses,
                json_agg(json_build_object(
                  'expense_date', TO_CHAR(expense_date, 'YYYY-MM-DD'),
                  'category', category,
                  'description', description,
                  'amount', amount::float,
                  'payment_source', payment_source
                ) ORDER BY expense_date DESC, created_at DESC) FILTER (WHERE id IS NOT NULL) AS expense_details
         FROM warung.operational_expenses
         WHERE expense_date >= $1::date
           AND expense_date <= $2::date`,
        [startDate, endDate]
      );

      const inventoryRes = await client.query<{
        total_inventory_valuation: number;
        total_active_items: number;
        low_stock_count: number;
      }>(
        `SELECT COALESCE(SUM(stock_qty * cost_price), 0)::float AS total_inventory_valuation,
                COALESCE(COUNT(id), 0)::int AS total_active_items,
                COALESCE(SUM(CASE WHEN stock_qty <= reorder_threshold THEN 1 ELSE 0 END), 0)::int AS low_stock_count
         FROM warung.products
         WHERE is_active = true`
      );

      const totalDiscounts = Number(discountRes.rows[0]?.total_discounts || 0);
      const grossMargin = Number(marginRes.rows[0]?.gross_margin || 0) - totalDiscounts;
      const grossRevenue = Math.max(0, Number(marginRes.rows[0]?.gross_revenue || 0) - totalDiscounts);
      const totalCogs = Number(marginRes.rows[0]?.total_cogs || 0);
      const shrinkageLoss = Number(shrinkRes.rows[0]?.shrinkage_loss || 0);
      const operatingExpenses = Number(opexRes.rows[0]?.operating_expenses || 0);
      const totalInventoryValuation = Number(inventoryRes.rows[0]?.total_inventory_valuation || 0);

      return {
        storeName: metaRes.rows[0]?.outlet_name || 'Toko Saya',
        payload: {
          startDate,
          endDate,
          gross_revenue: grossRevenue,
          total_cogs: totalCogs,
          gross_margin: grossMargin,
          total_discounts: totalDiscounts,
          total_transactions: Number(marginRes.rows[0]?.total_transactions || 0),
          shrinkage_loss: shrinkageLoss,
          unknown_shrinkage_cost_count: Number(shrinkRes.rows[0]?.unknown_cost_count || 0),
          operating_expenses: operatingExpenses,
          consignment_cost: Number(consignRes.rows[0]?.consignment_cost || 0),
          net_profit: grossMargin - shrinkageLoss - operatingExpenses,
          payment_methods: paymentMethodRes.rows,
          shrinkage_details: shrinkRes.rows[0]?.shrinkage_details || [],
          expense_details: opexRes.rows[0]?.expense_details || [],
          balance_sheet: {
            total_inventory_valuation: totalInventoryValuation,
            total_active_items: Number(inventoryRes.rows[0]?.total_active_items || 0),
            low_stock_count: Number(inventoryRes.rows[0]?.low_stock_count || 0),
            total_store_wealth: totalInventoryValuation,
          },
        },
      };
    });

    const workbook = buildFinancialReportWorkbook(
      { storeName: result.storeName, outletName: result.storeName },
      result.payload
    );
    const filename = `Laporan_Keuangan_${slugifyStoreName(result.storeName)}_${startDate}_sd_${endDate}.xlsx`;
    return await workbookToResponse(workbook, filename);
  } catch (err) {
    console.error('GET /api/exports/financial error:', err instanceof Error ? err.message : err);
    return apiError('internal_error', 'Gagal membuat file Excel laporan keuangan.', 500);
  }
}
