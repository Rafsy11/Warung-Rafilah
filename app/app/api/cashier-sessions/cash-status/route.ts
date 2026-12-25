import { NextRequest, NextResponse } from 'next/server';
import { requireRole, resolveTenantContext } from '@/lib/rbac';
import { withTenantRead } from '@/lib/transaction';
import { queryShiftCashSummary } from '@/lib/cashier-session';
import { apiError } from '@/lib/api/response';

const MIN_CASH_CRITICAL_IDR = 100_000;

/**
 * GET /api/cashier-sessions/cash-status
 * Computes physical cash drawer balance for the cashier's currently open retail shift
 * using the exact same formula as shift closing (`starting_cash + cash_sales - qris_change_given + cash_in - cash_out - cash_opex`).
 *
 * @param req Authenticated NextRequest with `x-user-id` header
 * @returns JSON payload with `{ active_session, current_cash, status, alerts, recommendations, ...breakdown }`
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
    const result = await withTenantRead(tenantCtx, async client => {
      const sessionRes = await client.query<{ id: string; starting_cash: string | number }>(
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
      const summary = await queryShiftCashSummary(
        client,
        session.id,
        Number(session.starting_cash) || 0
      );

      return { sessionId: session.id, summary };
    });

    if (!result) {
      return NextResponse.json({
        active_session: false,
        message: 'Buka sesi kasir terlebih dahulu untuk memantau status kas.',
      });
    }

    const { sessionId, summary } = result;
    const currentCash = summary.expectedCash;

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
      session_id: sessionId,
      current_cash: currentCash,
      starting_cash: summary.startingCash,
      cash_sales: summary.cashSales,
      qris_sales: summary.qrisSales,
      qris_cash_change: summary.qrisCashChange,
      transfer_sales: summary.transferSales,
      total_cash_in: summary.totalCashIn,
      total_cash_out: summary.totalCashOut,
      total_cash_opex: summary.totalCashOpex,
      voided_sales_total: summary.voidedSalesTotal,
      status,
      alerts,
      recommendations,
    });
  } catch (err) {
    console.error('Error in cash status API:', err);
    return apiError('internal_error', 'Gagal memantau status kas laci.', 500);
  }
}
