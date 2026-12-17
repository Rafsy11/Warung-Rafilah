import { beginTransaction } from '@/lib/transaction';
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireAuth, requireRole } from '@/lib/rbac';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { apiError } from '@/lib/api/response';

export async function POST(req: NextRequest) {
  const { errorResponse, userId: cashierId, tenantContext } = requireAuth(req);
  if (errorResponse) return errorResponse;

  const forbidden = requireRole(req, ['owner', 'cashier']);
  if (forbidden) return forbidden;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/cashier-sessions/open');
  if (rateLimited) return rateLimited;

  try {
    const { startingCash } = await req.json();
    const startingCashNum = Number(startingCash);

    if (!Number.isFinite(startingCashNum) || startingCashNum < 0 || startingCashNum > 1_000_000_000) {
      return apiError('validation_error', 'Modal awal tidak valid.', 400);
    }

    const client = await db.connect();
    let inTx = false;
    try {
      await beginTransaction(client, tenantContext);
      inTx = true;

      const activeRes = await client.query(
        `SELECT id FROM warung.cashier_sessions WHERE cashier_id = $1 AND status = 'open'`,
        [cashierId]
      );

      if (activeRes.rows.length > 0) {
        await client.query('ROLLBACK');
        inTx = false;
        return apiError('session_already_open', 'Anda sudah memiliki sesi kasir yang sedang aktif.', 400);
      }

      const { rows } = await client.query(
        `INSERT INTO warung.cashier_sessions (cashier_id, starting_cash, status)
         VALUES ($1, $2, 'open')
         RETURNING id, cashier_id, opened_at, starting_cash, status`,
        [cashierId, startingCashNum]
      );

      await client.query('COMMIT');
      inTx = false;
      return NextResponse.json({ success: true, session: rows[0] }, { status: 201 });
    } catch (err) {
      if (inTx) {
        await client.query('ROLLBACK').catch(() => {});
      }
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    console.error('open session POST error:', err);
    return apiError('internal_error', 'Gagal membuka sesi kasir.', 500);
  }
}
