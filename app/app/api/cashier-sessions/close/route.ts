import { beginTransaction } from '@/lib/transaction';
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireAuth, requireRole } from '@/lib/rbac';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { logAudit, getClientIp, getUserAgent } from '@/lib/audit-logger';
import { apiError } from '@/lib/api/response';

const WEBHOOK_TIMEOUT_MS = 5_000;

export async function POST(req: NextRequest) {
  const { errorResponse, userId: cashierId, tenantContext } = requireAuth(req);
  if (errorResponse) return errorResponse;

  const forbidden = requireRole(req, ['owner', 'cashier']);
  if (forbidden) return forbidden;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/cashier-sessions/close');
  if (rateLimited) return rateLimited;

  try {
    const { actualCash, notes } = await req.json();
    const actualCashNum = Number(actualCash);

    if (!Number.isFinite(actualCashNum) || actualCashNum < 0) {
      return apiError('validation_error', 'Jumlah uang fisik aktual tidak valid.', 400);
    }

    const client = await db.connect();
    let inTx = false;
    try {
      await beginTransaction(client, tenantContext);
      inTx = true;

      const activeRes = await client.query(
        `SELECT id, starting_cash, opened_at FROM warung.cashier_sessions
         WHERE cashier_id = $1 AND status = 'open'
         ORDER BY opened_at DESC LIMIT 1 FOR UPDATE`,
        [cashierId]
      );

      if (activeRes.rows.length === 0) {
        throw new Error('Tidak ditemukan sesi kasir aktif untuk ditutup.');
      }

      const session = activeRes.rows[0];
      const sessionId = session.id as string;
      const startingCash = Number(session.starting_cash);

      const pending = await client.query(
        "SELECT id FROM warung.sales WHERE session_id=$1 AND status='pending' LIMIT 1",
        [sessionId]
      );
      if (pending.rows.length) {
        throw new Error('Selesaikan atau batalkan pembayaran QRIS tertunda sebelum menutup shift.');
      }

      const [salesRes, debtPaidRes] = await Promise.all([
        client.query(
          `SELECT payment_method,
                  SUM(total_amount) as total,
                  SUM(payment_received) as payment_received,
                  SUM(change_given) as change_given,
                  SUM(split_cash_amount) as split_cash,
                  SUM(split_qris_amount) as split_qris
           FROM warung.sales
           WHERE session_id = $1 AND status = 'completed'
           GROUP BY payment_method`,
          [sessionId]
        ),
        client.query(
          `SELECT COALESCE(SUM(amount), 0) as total
           FROM warung.debt_ledger
           WHERE entry_type = 'debt_paid' AND payment_method = 'cash' AND session_id = $1`,
          [sessionId]
        ),
      ]);

      let cashSales = 0;
      let qrisSales = 0;
      let debtSales = 0;
      let qrisCashChange = 0;

      for (const row of salesRes.rows) {
        const method = row.payment_method;
        const total = Number(row.total);
        const paymentReceived = Number(row.payment_received || 0);
        const changeGiven = Number(row.change_given || 0);
        const splitCash = Number(row.split_cash || 0);
        const splitQris = Number(row.split_qris || 0);

        if (method === 'cash') {
          cashSales += total;
        } else if (method === 'qris') {
          qrisSales += paymentReceived > 0 ? paymentReceived : total;
          qrisCashChange += changeGiven;
        } else if (method === 'split') {
          cashSales += splitCash;
          qrisSales += splitQris;
        } else if (method === 'debt') {
          debtSales += total;
          cashSales += paymentReceived;
        }
      }

      const totalDebtPaid = Number(debtPaidRes.rows[0].total);
      const expectedCash = startingCash + cashSales + totalDebtPaid - qrisCashChange;
      const cashDifference = actualCashNum - expectedCash;

      const updateRes = await client.query(
        `UPDATE warung.cashier_sessions
         SET status = 'closed',
             closed_at = NOW(),
             expected_cash = $1,
             actual_cash = $2,
             cash_difference = $3,
             total_cash_sales = $4,
             total_qris_sales = $5,
             total_debt_sales = $6,
             notes = $7
         WHERE id = $8
         RETURNING id, closed_at, expected_cash, actual_cash, cash_difference`,
        [
          expectedCash,
          actualCashNum,
          cashDifference,
          cashSales,
          qrisSales,
          debtSales,
          typeof notes === 'string' && notes.trim() ? notes.trim() : null,
          sessionId,
        ]
      );

      await client.query('COMMIT');
      inTx = false;

      void logAudit({
        tenant_id: tenantContext.tenantId,
        user_id: cashierId || undefined,
        action: 'closing_perform',
        resource_type: 'cashier_session',
        resource_id: sessionId,
        ip_address: getClientIp(req),
        user_agent: getUserAgent(req),
        status: 'success',
        metadata: { expectedCash, actualCash: actualCashNum, cashDifference },
      });

      const shiftWebhookUrl = process.env.N8N_SHIFT_ALERT_WEBHOOK_URL;
      if (shiftWebhookUrl) {
        fetch(shiftWebhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ session_id: sessionId }),
          signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
        }).catch(err => console.error('Failed to trigger daily closing recap:', err));
      }

      return NextResponse.json({ success: true, session: updateRes.rows[0] });
    } catch (e) {
      if (inTx) {
        await client.query('ROLLBACK').catch(() => {});
      }
      const error = e as Error;
      return apiError('close_session_failed', error.message || 'Gagal menutup sesi.', 400);
    } finally {
      client.release();
    }
  } catch (err) {
    console.error('close session POST error:', err);
    return apiError('internal_error', 'Gagal memproses penutupan sesi kasir.', 500);
  }
}
