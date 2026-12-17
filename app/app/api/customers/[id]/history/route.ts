import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireRole } from '@/lib/rbac';
import { apiError, parseUuidParam } from '@/lib/api/response';

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const forbidden = requireRole(req, ['owner', 'cashier']);
  if (forbidden) return forbidden;

  const { id: rawId } = await params;
  const id = parseUuidParam(rawId);
  if (!id) {
    return apiError('invalid_uuid', 'Format ID pelanggan tidak valid.', 400);
  }

  try {
    const [ledgerRes, salesRes] = await Promise.all([
      db.query(
        `SELECT dl.id, dl.entry_type, dl.amount, dl.balance_after, dl.note, dl.created_at, u.full_name as created_by_name
         FROM warung.debt_ledger dl
         LEFT JOIN core.users u ON dl.created_by = u.id
         WHERE dl.customer_id = $1
         ORDER BY dl.created_at DESC
         LIMIT 200`,
        [id]
      ),
      db.query(
        `SELECT id, transaction_code, total_amount, payment_method, status, created_at
         FROM warung.sales
         WHERE customer_id = $1
         ORDER BY created_at DESC
         LIMIT 200`,
        [id]
      ),
    ]);

    return NextResponse.json({ ledger: ledgerRes.rows, sales: salesRes.rows });
  } catch (err) {
    console.error('customer history GET error:', err);
    return apiError('internal_error', 'Gagal memuat riwayat pelanggan.', 500);
  }
}
