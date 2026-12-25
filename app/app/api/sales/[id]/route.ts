import { NextRequest, NextResponse } from 'next/server';
import { requireRole, resolveTenantContext } from '@/lib/rbac';
import { withTenantRead } from '@/lib/transaction';
import { apiError, parseUuidParam } from '@/lib/api/response';
import { DEFAULT_LOYALTY_PROGRAM } from '@/lib/loyalty/whatsapp-receipt';

/**
 * GET /api/sales/[id]
 * Returns full sale metadata + line items so cashiers can inspect or reprint their own shift receipts.
 */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const forbidden = requireRole(req, ['owner', 'cashier']);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

  const { id: rawId } = await params;
  const id = parseUuidParam(rawId);
  if (!id) {
    return apiError('invalid_uuid', 'ID transaksi tidak valid.', 400);
  }

  const userRole = req.headers.get('x-user-role');
  const userId = req.headers.get('x-user-id');

  try {
    const scopeClause = userRole === 'owner' ? '' : ' AND s.cashier_id = $2';
    const saleParams = userRole === 'owner' ? [id] : [id, userId];

    const result = await withTenantRead(tenantCtx, async client => {
      const saleRes = await client.query(
        `SELECT
           s.id,
           s.transaction_code,
           s.subtotal::float AS subtotal,
           COALESCE(s.discount, 0)::float AS discount,
           COALESCE(s.loyalty_reward_discount, 0)::float AS loyalty_reward_discount,
           COALESCE(s.loyalty_stamps_earned, 0)::int AS loyalty_stamps_earned,
           COALESCE(s.loyalty_stamps_redeemed, 0)::int AS loyalty_stamps_redeemed,
           s.customer_id,
           c.name AS customer_name,
           c.phone AS customer_phone,
           c.stamp_balance AS customer_stamp_balance,
           s.total_amount::float AS total_amount,
           s.payment_method,
           COALESCE(s.payment_received, 0)::float AS payment_received,
           COALESCE(s.change_given, 0)::float AS change_given,
           COALESCE(s.split_cash_amount, 0)::float AS split_cash_amount,
           COALESCE(s.split_qris_amount, 0)::float AS split_qris_amount,
           s.status,
           s.session_id,
           cs.status AS session_status,
           s.voided_at,
           s.void_reason,
           COALESCE(vu.full_name, vu.username) AS voided_by_name,
           s.created_at,
           COALESCE(u.full_name, u.username, 'Kasir') AS cashier_name
         FROM warung.sales s
         LEFT JOIN core.users u ON u.id = s.cashier_id
         LEFT JOIN core.users vu ON vu.id = s.voided_by
         LEFT JOIN warung.cashier_sessions cs ON cs.id = s.session_id
         LEFT JOIN warung.customers c ON c.id = s.customer_id
         WHERE s.id = $1${scopeClause}
         LIMIT 1`,
        saleParams
      );

      if (saleRes.rows.length === 0) {
        return null;
      }

      const progRes = await client.query(
        'SELECT stamps_target FROM warung.loyalty_programs LIMIT 1'
      );
      const stampsTarget = Number(progRes.rows[0]?.stamps_target ?? DEFAULT_LOYALTY_PROGRAM.stamps_target);

      const itemsRes = await client.query(
        `SELECT
           COALESCE(p.name, si.custom_name, 'Item Manual') AS name,
           si.qty::float AS qty,
           si.unit_price::float AS unit_price,
           si.subtotal::float AS subtotal
         FROM warung.sale_items si
         LEFT JOIN warung.products p ON p.id = si.product_id
         WHERE si.sale_id = $1
         ORDER BY si.id ASC`,
        [id]
      );

      return { sale: saleRes.rows[0], itemRows: itemsRes.rows, stampsTarget };
    });

    if (!result) {
      return apiError('not_found', 'Transaksi tidak ditemukan.', 404);
    }

    const s = result.sale;
    const items =
      result.itemRows.length > 0
        ? result.itemRows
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
        ...(s.customer_id
          ? {
              customer_id: s.customer_id,
              customer_name: s.customer_name,
              customer_phone: s.customer_phone,
              loyalty_reward_discount: Number(s.loyalty_reward_discount || 0),
              loyalty_stamps_earned: Number(s.loyalty_stamps_earned || 0),
              loyalty_stamps_redeemed: Number(s.loyalty_stamps_redeemed || 0),
              loyalty_stamp_balance:
                s.customer_stamp_balance !== null && s.customer_stamp_balance !== undefined
                  ? Number(s.customer_stamp_balance)
                  : undefined,
              loyalty_stamps_target: result.stampsTarget,
            }
          : {}),
      },
    });
  } catch (err) {
    console.error('sales/[id] GET error:', err);
    return apiError('internal_error', 'Gagal memuat detail transaksi.', 500);
  }
}
