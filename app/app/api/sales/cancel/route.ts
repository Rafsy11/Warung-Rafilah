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

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/sales/cancel');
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
        `SELECT id, transaction_code, status, payment_method, cashier_id,
                customer_id, loyalty_stamps_earned, loyalty_stamps_redeemed
         FROM warung.sales WHERE id = $1 FOR UPDATE`,
        [saleId]
      );

      if (saleRes.rows.length === 0) {
        throw new Error('Transaksi penjualan tidak ditemukan.');
      }

      const sale = saleRes.rows[0];

      if (req.headers.get('x-user-role') !== 'owner' && sale.cashier_id !== userId) {
        throw new Error('Transaksi bukan milik kasir ini.');
      }
      if (sale.status === 'voided') {
        await client.query('COMMIT');
        inTx = false;
        return NextResponse.json({ success: true });
      }
      if (sale.status !== 'pending') {
        throw new Error(`Tidak dapat membatalkan transaksi dengan status '${sale.status}'.`);
      }

      const itemsRes = await client.query(
        'SELECT id, product_id, qty FROM warung.sale_items WHERE sale_id = $1',
        [saleId]
      );

      const allSaleItemIds = itemsRes.rows.map(r => r.id);
      const physicalItems = itemsRes.rows.filter(r => r.product_id !== null);

      // 1. Batch restore stock & log void_return movements for physical catalog items
      if (physicalItems.length > 0) {
        const prodIds = physicalItems.map(r => r.product_id as string);
        const qtys = physicalItems.map(r => Number(r.qty));

        await client.query(
          `UPDATE warung.products p
           SET stock_qty = p.stock_qty + v.qty, updated_at = now()
           FROM (SELECT unnest($1::uuid[]) AS id, unnest($2::numeric[]) AS qty) v
           WHERE p.id = v.id`,
          [prodIds, qtys]
        );

        await client.query(
          `INSERT INTO warung.stock_movements (product_id, movement_type, qty_change, reference_id, note, created_by)
           SELECT unnest($1::uuid[]), 'void_return', unnest($2::numeric[]), $3, $4, $5`,
          [prodIds, qtys, saleId, `Pembatalan ${sale.transaction_code}`, userId || null]
        );
      }

      // 2. Clean up orphan unpaid consignment ledger rows linked to voided items
      if (allSaleItemIds.length > 0) {
        await client.query(
          `DELETE FROM warung.consignment_ledger
           WHERE sale_item_id = ANY($1::bigint[]) AND status = 'unpaid'`,
          [allSaleItemIds]
        );
      }

      // 3. Reverse loyalty stamps atomically if the cancelled sale was attached to a member
      const earnedStamps = Number(sale.loyalty_stamps_earned || 0);
      const redeemedStamps = Number(sale.loyalty_stamps_redeemed || 0);
      if (sale.customer_id && (earnedStamps > 0 || redeemedStamps > 0)) {
        const custRes = await client.query(
          'SELECT id, stamp_balance FROM warung.customers WHERE id = $1 FOR UPDATE',
          [sale.customer_id]
        );
        if (custRes.rows.length > 0) {
          const currentBalance = Number(custRes.rows[0].stamp_balance || 0);
          const reversalDelta = redeemedStamps - earnedStamps;
          const nextBalance = Math.max(0, currentBalance + reversalDelta);

          await client.query(
            `UPDATE warung.customers
             SET stamp_balance = $1,
                 lifetime_stamps = GREATEST(0, lifetime_stamps - $2),
                 total_visits = GREATEST(0, total_visits - 1),
                 updated_at = now()
             WHERE id = $3`,
            [nextBalance, earnedStamps, sale.customer_id]
          );

          await client.query(
            `INSERT INTO warung.loyalty_stamp_ledger
               (customer_id, sale_id, entry_type, stamps_delta, balance_after, note, created_by)
             VALUES ($1, $2, 'void_reversal', $3, $4, $5, $6)`,
            [
              sale.customer_id,
              saleId,
              reversalDelta,
              nextBalance,
              `Pembatalan transaksi ${sale.transaction_code}`,
              userId || null,
            ]
          );
        }
      }

      // 4. Set sale status to 'voided'
      await client.query("UPDATE warung.sales SET status = 'voided' WHERE id = $1", [saleId]);

      await client.query('COMMIT');
      inTx = false;

      void logAudit({
        tenant_id: tenantCtx.tenantId,
        user_id: userId,
        action: 'sale_cancel',
        resource_type: 'sale',
        resource_id: saleId,
        ip_address: getClientIp(req),
        user_agent: getUserAgent(req),
        status: 'success',
        metadata: { transaction_code: sale.transaction_code, restored_items: physicalItems.length },
      });

      return NextResponse.json({ success: true, message: 'Sale cancelled successfully and stock restored.' });
    } catch (txError) {
      if (inTx) {
        await client.query('ROLLBACK').catch(() => {});
      }
      const err = txError as { message?: string };
      return apiError('cancel_failed', err.message || 'Pembatalan transaksi gagal.', 400);
    } finally {
      client.release();
    }
  } catch (err) {
    console.error('Error cancelling sale:', err);
    return apiError('internal_error', 'Gagal membatalkan transaksi.', 500);
  }
}
