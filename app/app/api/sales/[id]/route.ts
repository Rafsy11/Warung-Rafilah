import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireRole } from '@/lib/rbac';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET /api/sales/[id]
 * Returns full sale metadata + line items so cashiers can inspect or reprint any shift receipt.
 */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const forbidden = requireRole(req, ['owner', 'cashier']);
  if (forbidden) return forbidden;

  const { id } = await params;
  if (!UUID_REGEX.test(id)) {
    return NextResponse.json({ error: 'ID transaksi tidak valid.' }, { status: 400 });
  }

  try {
    const saleRes = await db.query(
      `SELECT
         s.id,
         s.transaction_code,
         s.subtotal::float AS subtotal,
         COALESCE(s.discount, 0)::float AS discount,
         s.total_amount::float AS total_amount,
         s.payment_method,
         COALESCE(s.payment_received, 0)::float AS payment_received,
         COALESCE(s.change_given, 0)::float AS change_given,
         COALESCE(s.split_cash_amount, 0)::float AS split_cash_amount,
         COALESCE(s.split_qris_amount, 0)::float AS split_qris_amount,
         s.status,
         s.created_at,
         COALESCE(u.full_name, u.username, 'Kasir') AS cashier_name
       FROM warung.sales s
       LEFT JOIN core.users u ON u.id = s.cashier_id
       WHERE s.id = $1
       LIMIT 1`,
      [id]
    );

    if (saleRes.rows.length === 0) {
      return NextResponse.json({ error: 'Transaksi tidak ditemukan.' }, { status: 404 });
    }

    const itemsRes = await db.query(
      `SELECT
         COALESCE(p.name, 'Item Manual') AS name,
         si.qty::float AS qty,
         si.unit_price::float AS unit_price,
         si.subtotal::float AS subtotal
       FROM warung.sale_items si
       LEFT JOIN warung.products p ON p.id = si.product_id
       WHERE si.sale_id = $1
       ORDER BY si.id ASC`,
      [id]
    );

    const s = saleRes.rows[0];
    const items = itemsRes.rows.length > 0
      ? itemsRes.rows
      : [{ name: 'Transaksi Kasir', qty: 1, unit_price: s.total_amount, subtotal: s.total_amount }];

    return NextResponse.json({
      sale: s,
      receipt: {
        type: 'warung',
        transaction_code: s.transaction_code,
        cashier: s.cashier_name,
        items,
        total: s.total_amount,
        discount: s.discount,
        payment_method: String(s.payment_method || 'CASH').toUpperCase(),
        payment_received: s.payment_received,
        split_cash_amount: s.split_cash_amount || undefined,
        split_qris_amount: s.split_qris_amount || undefined,
        change: s.change_given,
        timestamp: s.created_at,
      },
    });
  } catch (err) {
    console.error('sales/[id] GET error:', err);
    return NextResponse.json({ error: 'Gagal memuat detail transaksi.' }, { status: 500 });
  }
}
