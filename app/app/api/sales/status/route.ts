import { NextRequest, NextResponse } from 'next/server';
import { requireRole, resolveTenantContext } from '@/lib/rbac';
import { tenantQuery } from '@/lib/transaction';
import { apiError, parseUuidParam } from '@/lib/api/response';

export async function GET(req: NextRequest) {
  const forbidden = requireRole(req, ['owner', 'cashier']);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

  const id = parseUuidParam(req.nextUrl.searchParams.get('id'));
  if (!id) {
    return apiError('invalid_uuid', 'ID transaksi tidak valid atau kosong.', 400);
  }

  const userRole = req.headers.get('x-user-role');
  const userId = req.headers.get('x-user-id');

  try {
    const res =
      userRole === 'owner'
        ? await tenantQuery(
            tenantCtx,
            'SELECT id, transaction_code, status, total_amount, payment_method FROM warung.sales WHERE id = $1',
            [id],
            { readOnly: true }
          )
        : await tenantQuery(
            tenantCtx,
            'SELECT id, transaction_code, status, total_amount, payment_method FROM warung.sales WHERE id = $1 AND cashier_id = $2',
            [id, userId],
            { readOnly: true }
          );

    if (res.rows.length === 0) {
      return apiError('not_found', 'Transaksi tidak ditemukan.', 404);
    }

    return NextResponse.json({
      id: res.rows[0].id,
      transaction_code: res.rows[0].transaction_code,
      status: res.rows[0].status,
      total_amount: Number(res.rows[0].total_amount),
      payment_method: res.rows[0].payment_method,
    });
  } catch (err) {
    console.error('Error fetching sale status:', err);
    return apiError('internal_error', 'Gagal memeriksa status transaksi.', 500);
  }
}
