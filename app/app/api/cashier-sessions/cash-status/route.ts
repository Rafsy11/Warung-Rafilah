import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';

const MIN_CASH_CRITICAL_IDR = 100_000;

/**
 * GET /api/cashier-sessions/cash-status
 * Computes physical cash drawer balance for the cashier's currently open retail shift
 * and emits low-cash warnings when drawer cash drops below `MIN_CASH_CRITICAL_IDR`.
 *
 * @param req Authenticated NextRequest with `x-user-id` header
 * @returns JSON payload with `{ active_session, current_cash, status, alerts, recommendations }`
 * @example GET /api/cashier-sessions/cash-status
 */
export async function GET(req: NextRequest) {
  const cashierId = req.headers.get('x-user-id');
  if (!cashierId) {
    return NextResponse.json({ error: 'Pengguna tidak terautentikasi.' }, { status: 401 });
  }

  try {
    const sessionRes = await db.query(
      `SELECT id, starting_cash::float as starting_cash
       FROM warung.cashier_sessions
       WHERE cashier_id = $1 AND status = 'open'
       ORDER BY opened_at DESC LIMIT 1`,
      [cashierId]
    );

    if (sessionRes.rows.length === 0) {
      return NextResponse.json({
        active_session: false,
        message: 'Buka sesi kasir terlebih dahulu untuk memantau status kas.',
      });
    }

    const session = sessionRes.rows[0];
    const sessionId = session.id;
    const startingCash = Number(session.starting_cash) || 0;

    const salesRes = await db.query(
      `SELECT payment_method,
              SUM(total_amount)::float as total,
              SUM(payment_received)::float as payment_received,
              SUM(split_cash_amount)::float as split_cash
       FROM warung.sales
       WHERE session_id = $1 AND (status = 'completed' OR status = 'pending')
       GROUP BY payment_method`,
      [sessionId]
    );

    let cashSales = 0;
    for (const row of salesRes.rows) {
      if (row.payment_method === 'cash') {
        cashSales += Number(row.total) || 0;
      } else if (row.payment_method === 'split') {
        cashSales += Number(row.split_cash) || 0;
      } else if (row.payment_method === 'debt') {
        cashSales += Number(row.payment_received) || 0;
      }
    }

    const currentCash = startingCash + cashSales;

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
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
