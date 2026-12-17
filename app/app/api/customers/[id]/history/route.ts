import { NextRequest, NextResponse } from 'next/server';
import { requireRole, resolveTenantContext } from '@/lib/rbac';
import { withTenantRead } from '@/lib/transaction';
import { apiError, parseUuidParam } from '@/lib/api/response';

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const forbidden = requireRole(req, ['owner', 'cashier']);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

  const { id: rawId } = await params;
  const id = parseUuidParam(rawId);
  if (!id) {
    return apiError('invalid_uuid', 'Format ID pelanggan tidak valid.', 400);
  }

  try {
    const { ledger, sales } = await withTenantRead(tenantCtx, async client => {
      const ledgerRes = await client.query(
        `SELECT dl.id, dl.entry_type, dl.amount, dl.balance_after, dl.note, dl.created_at, u.full_name as created_by_name
         FROM warung.debt_ledger dl
         LEFT JOIN core.users u ON dl.created_by = u.id
         WHERE dl.customer_id = $1
         ORDER BY dl.created_at DESC
         LIMIT 200`,
        [id]
      );
      const salesRes = await client.query(
        `SELECT id, transaction_code, total_amount, payment_method, status, created_at
         FROM warung.sales
         WHERE customer_id = $1
         ORDER BY created_at DESC
         LIMIT 200`,
        [id]
      );
      return { ledger: ledgerRes.rows, sales: salesRes.rows };
    });

    return NextResponse.json({ ledger, sales });
  } catch (err) {
    console.error('customer history GET error:', err);
    return apiError('internal_error', 'Gagal memuat riwayat pelanggan.', 500);
  }
}
