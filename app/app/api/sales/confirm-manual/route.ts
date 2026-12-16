import { beginTransaction } from '@/lib/transaction';
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireRole } from '@/lib/rbac';
import { enforceRateLimit } from '@/lib/rate-limiter';

export async function POST(req: NextRequest) {
  const forbidden = requireRole(req, ['owner', 'cashier']);
  if (forbidden) return forbidden;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/sales/confirm-manual');
  if (rateLimited) return rateLimited;

  try {
    const body = await req.json();
    const { saleId } = body;

    if (!saleId) {
      return NextResponse.json({ error: 'Missing sale ID' }, { status: 400 });
    }

    const client = await db.connect();
    
    try {
      await beginTransaction(client);

      // Lock sale row
      const saleRes = await client.query(
        "SELECT id, transaction_code, status, total_amount, cashier_id, session_id FROM warung.sales WHERE id = $1 FOR UPDATE",
        [saleId]
      );

      if (saleRes.rows.length === 0) {
        throw new Error('Sale transaction not found');
      }

      const sale = saleRes.rows[0];

      if (req.headers.get('x-user-role') !== 'owner' && sale.cashier_id !== req.headers.get('x-user-id')) throw new Error('Transaksi bukan milik kasir ini.');
      if (sale.status === 'completed') { await client.query('COMMIT'); return NextResponse.json({ success: true }); }
      const session = await client.query("SELECT status FROM warung.cashier_sessions WHERE id=$1 FOR UPDATE", [sale.session_id]);
      if (session.rows[0]?.status !== 'open') throw new Error('Shift asal sudah ditutup. Transaksi perlu direkonsiliasi pemilik sebelum dikonfirmasi.');
      if (sale.status !== 'pending') {
        throw new Error(`Cannot manually confirm a sale with status '${sale.status}'`);
      }

      // 1. Update sale status to 'completed' and set payment_received
      await client.query(
        "UPDATE warung.sales SET status = 'completed', payment_received = CASE WHEN payment_received > 0 THEN payment_received ELSE total_amount END WHERE id = $1",
        [saleId]
      );

      await client.query('COMMIT');
      return NextResponse.json({ success: true, message: 'Sale confirmed manually.' });

    } catch (txError) {
      await client.query('ROLLBACK');
      const err = txError as { message?: string };
      return NextResponse.json({ error: 'Manual confirmation failed', details: err.message || 'Unknown error' }, { status: 400 });
    } finally {
      client.release();
    }
  } catch (err) {
    console.error('Error in confirm-manual:', err);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
