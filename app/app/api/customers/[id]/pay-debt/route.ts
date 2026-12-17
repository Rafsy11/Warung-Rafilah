import { payDebt } from '@/lib/debt';
import { beginTransaction } from '@/lib/transaction';
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireRole, resolveTenantContext } from '@/lib/rbac';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { apiError, parseUuidParam } from '@/lib/api/response';

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const forbidden = requireRole(req, ['owner', 'cashier']);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/customers/pay-debt');
  if (rateLimited) return rateLimited;

  const userId = req.headers.get('x-user-id');
  const { id: rawId } = await params;
  const id = parseUuidParam(rawId);
  if (!id) {
    return apiError('invalid_uuid', 'Format ID pelanggan tidak valid.', 400);
  }

  try {
    const { amount, note, payment_method = 'cash' } = await req.json();
    const payAmount = Number(amount);
    if (!Number.isFinite(payAmount) || payAmount <= 0) {
      return apiError('validation_error', 'Jumlah pembayaran harus lebih besar dari 0.', 400);
    }

    const safeMethod = payment_method === 'qris' || payment_method === 'transfer' ? payment_method : 'cash';

    const client = await db.connect();
    let inTx = false;
    try {
      await beginTransaction(client, tenantCtx);
      inTx = true;

      const newDebt = await payDebt(
        client,
        id,
        payAmount,
        userId!,
        typeof note === 'string' && note.trim() ? note.trim() : 'Pembayaran hutang',
        safeMethod
      );

      await client.query('COMMIT');
      inTx = false;
      return NextResponse.json({ success: true, newDebt });
    } catch (e) {
      if (inTx) {
        await client.query('ROLLBACK').catch(() => {});
      }
      const error = e as Error;
      return apiError('payment_failed', error.message || 'Gagal memproses pembayaran.', 400);
    } finally {
      client.release();
    }
  } catch (err) {
    console.error('pay-debt POST error:', err);
    return apiError('internal_error', 'Gagal memproses pembayaran hutang.', 500);
  }
}
