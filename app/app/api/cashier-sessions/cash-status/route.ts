import { NextRequest, NextResponse } from 'next/server';
import { requireRole, resolveTenantContext } from '@/lib/rbac';
import { withTenantRead } from '@/lib/transaction';
import { apiError } from '@/lib/api/response';

const MIN_CASH_CRITICAL_IDR = 100_000;

/**
 * GET /api/cashier-sessions/cash-status
 * Computes physical cash drawer balance for the cashier's currently open retail shift
 * using the exact same formula as shift closing (`starting_cash + cash_sales + cash_debt_paid - qris_change_given`).
 *
 * @param req Authenticated NextRequest with `x-user-id` header
 * @returns JSON payload with `{ active_session, current_cash, status, alerts, recommendations }`
 * @example GET /api/cashier-sessions/cash-status
 */
export async function GET(req: NextRequest) {
  const forbidden = requireRole(req, ['owner', 'cashier']);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

  const cashierId = req.headers.get('x-user-id');
  if (!cashierId) {
    return apiError('unauthorized', 'Pengguna tidak terautentikasi.', 401);
  }

  try {
    const summary = await withTenantRead(tenantCtx, async client => {
      const sessionRes = await client.query(
        `SELECT id, starting_cash::float as starting_cash
         FROM warung.cashier_sessions
         WHERE cashier_id = $1 AND status = 'open'
         ORDER BY opened_at DESC LIMIT 1`,
        [cashierId]
      );

      if (sessionRes.rows.length === 0) {
        return null;
      }

      const session = sessionRes.rows[0];
      const sessionId = session.id;
      const startingCash = Number(session.starting_cash) || 0;

      const salesRes = await client.query(
        `SELECT payment_method,
                SUM(total_amount)::float as total,
                SUM(payment_received)::float as payment_received,
                SUM(change_given)::float as change_given,
                SUM(split_cash_amount)::float as split_cash
         FROM warung.sales
         WHERE session_id = $1 AND status = 'completed'
         GROUP BY payment_method`,
        [sessionId]
      );
      const debtPaidRes = await client.query(
        `SELECT COALESCE(SUM(amount), 0)::float as total
         FROM warung.debt_ledger
         WHERE entry_type = 'debt_paid' AND payment_method = 'cash' AND session_id = $1`,
        [sessionId]
      );

      return { startingCash, salesRows: salesRes.rows, totalDebtPaid: Number(debtPaidRes.rows[0]?.total) || 0 };
    });

    if (!summary) {
      return NextResponse.json({
        active_session: false,
        message: 'Buka sesi kasir terlebih dahulu untuk memantau status kas.',
      });
    }

    const { startingCash, salesRows, totalDebtPaid } = summary;

    let cashSales = 0;
    let qrisCashChange = 0;

    for (const row of salesRows) {
      if (row.payment_method === 'cash') {
        cashSales += Number(row.total) || 0;
      } else if (row.payment_method === 'qris') {
        qrisCashChange += Number(row.change_given) || 0;
      } else if (row.payment_method === 'split') {
        cashSales += Number(row.split_cash) || 0;
      } else if (row.payment_method === 'debt') {
        cashSales += Number(row.payment_received) || 0;
      }
    }

    const currentCash = startingCash + cashSales + totalDebtPaid - qrisCashChange;

    const alerts: string[] = [];
    const recommendations: string[] = [];
    let status: 'healthy' | 'critical' = 'healthy';

    if (currentCash < MIN_CASH_CRITICAL_IDR) {
      status = 'critical';
      alerts.push(
        'KAS LACI FISIK KRITIS: Uang fisik di laci sangat sedikit (< Rp 100.000). Anda terancam tidak bisa memberikan kembalian belanja pelanggan.'
      );
      recommendations.push('Tambahkan modal kas fisik (uang kembalian) ke laci kasir.');
    }

    return NextResponse.json({
      active_session: true,
      current_cash: currentCash,
      status,
      alerts,
      recommendations,
    });
  } catch (err) {
    console.error('Error in cash status API:', err);
    return apiError('internal_error', 'Gagal memantau status kas laci.', 500);
  }
}
