import { beginTransaction } from '@/lib/transaction';
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireRole, resolveTenantContext } from '@/lib/rbac';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { logAudit, getClientIp, getUserAgent } from '@/lib/audit-logger';
import { apiError, parseUuidParam } from '@/lib/api/response';

export async function POST(req: NextRequest) {
  const forbidden = requireRole(req, ['owner', 'cashier']);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/sales/confirm-manual');
  if (rateLimited) return rateLimited;

  try {
    const body = await req.json();
    const saleId = parseUuidParam(body?.saleId);
    if (!saleId) {
      return apiError('invalid_uuid', 'ID transaksi tidak valid atau kosong.', 400);
    }

    const userId = req.headers.get('x-user-id') ?? undefined;
    const client = await db.connect();
    let inTx = false;

    try {
      await beginTransaction(client, tenantCtx);
      inTx = true;

      const saleRes = await client.query(
        'SELECT id, transaction_code, status, total_amount, cashier_id, session_id FROM warung.sales WHERE id = $1 FOR UPDATE',
        [saleId]
      );

      if (saleRes.rows.length === 0) {
        throw new Error('Transaksi penjualan tidak ditemukan.');
      }

      const sale = saleRes.rows[0];

      if (req.headers.get('x-user-role') !== 'owner' && sale.cashier_id !== userId) {
        throw new Error('Transaksi bukan milik kasir ini.');
      }
      if (sale.status === 'completed') {
        await client.query('COMMIT');
        inTx = false;
        return NextResponse.json({ success: true });
      }
      const session = await client.query('SELECT status FROM warung.cashier_sessions WHERE id=$1 FOR UPDATE', [sale.session_id]);
      if (session.rows[0]?.status !== 'open') {
        throw new Error('Shift asal sudah ditutup. Transaksi perlu direkonsiliasi pemilik sebelum dikonfirmasi.');
      }
      if (sale.status !== 'pending') {
        throw new Error(`Tidak dapat mengonfirmasi transaksi dengan status '${sale.status}'.`);
      }

      await client.query(
        "UPDATE warung.sales SET status = 'completed', payment_received = CASE WHEN payment_received > 0 THEN payment_received ELSE total_amount END WHERE id = $1",
        [saleId]
      );

      await client.query('COMMIT');
      inTx = false;

      void logAudit({
        tenant_id: tenantCtx.tenantId,
        user_id: userId,
        action: 'transaction_manual_confirm',
        resource_type: 'sale',
        resource_id: saleId,
        ip_address: getClientIp(req),
        user_agent: getUserAgent(req),
        status: 'success',
        metadata: { transaction_code: sale.transaction_code },
      });

      return NextResponse.json({ success: true, message: 'Sale confirmed manually.' });
    } catch (txError) {
      if (inTx) {
        await client.query('ROLLBACK').catch(() => {});
      }
      const err = txError as { message?: string };
      return apiError('manual_confirm_failed', err.message || 'Konfirmasi manual gagal.', 400);
    } finally {
      client.release();
    }
  } catch (err) {
    console.error('Error in confirm-manual:', err);
    return apiError('internal_error', 'Gagal memproses konfirmasi manual.', 500);
  }
}
