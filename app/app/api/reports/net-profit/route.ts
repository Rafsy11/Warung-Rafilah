import { NextRequest, NextResponse } from 'next/server';
import { requireRole, resolveTenantContext } from '@/lib/rbac';
import { withTenantRead } from '@/lib/transaction';
import { jakartaDate } from '@/lib/date';
import { apiError, parseIsoDateParam, rejectFutureIsoDate, schemaNotReadyResponse, wibDateRangeBounds } from '@/lib/api/response';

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

  try {
    // Run all 7 reporting queries inside one read-only tenant RLS transaction (1 connection, PgBouncer-safe)
    const { marginRes, discountRes, paymentMethodRes, shrinkRes, consignRes, opexRes, inventoryRes } =
      await withTenantRead(tenantCtx, async client => {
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
          `SELECT COALESCE(SUM(discount + COALESCE(loyalty_reward_discount, 0)), 0)::float as total_discounts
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
        return { marginRes, discountRes, paymentMethodRes, shrinkRes, consignRes, opexRes, inventoryRes };
      });

    const totalDiscounts = Number(discountRes.rows[0].total_discounts);
    const grossMargin = Number(marginRes.rows[0].gross_margin) - totalDiscounts;
    const grossRevenue = Math.max(0, Number(marginRes.rows[0].gross_revenue) - totalDiscounts);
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

    return NextResponse.json({
      startDate,
      endDate,
      gross_revenue: grossRevenue,
      total_cogs: totalCogs,
      gross_margin: grossMargin,
      total_discounts: totalDiscounts,
      total_transactions: totalTransactions,
      shrinkage_loss: shrinkageLoss,
      shrinkage_details: shrinkageDetails,
      operating_expenses: operatingExpenses,
      expense_details: expenseDetails,
      operating_profit: operatingProfit,
      consignment_cost: consignmentCost,
      net_profit: netProfit,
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
      },
    });
  } catch (err) {
    const schemaErr = schemaNotReadyResponse(err);
    if (schemaErr) return schemaErr;
    console.error('Error in net-profit report API:', err);
    return apiError('internal_error', 'Gagal memuat laporan laba rugi.', 500);
  }
}
