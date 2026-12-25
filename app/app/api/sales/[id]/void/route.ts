import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '@/lib/db';
import { beginTransaction } from '@/lib/transaction';
import { queryShiftCashSummary } from '@/lib/cashier-session';
import { requireAuth, requireRole } from '@/lib/rbac';
import { enforceRateLimit, getRateLimitActor, rateLimiter } from '@/lib/rate-limiter';
import { getClientIp, getUserAgent, logAudit } from '@/lib/audit-logger';
import { apiError, parseUuidParam, schemaNotReadyResponse } from '@/lib/api/response';

const VOID_AUTH_MAX_ATTEMPTS = 5;
const VOID_AUTH_WINDOW_MS = 5 * 60 * 1000;
const DUMMY_BCRYPT_HASH = '$2a$12$e8Y5lqfQvM1wS5YgC6eIquP9lC6dC0x7.hEaL1lG6qJ2bC8kL4e2G';

const voidSaleSchema = z.object({
  reason: z.string().trim().min(5, 'Alasan pembatalan/retur minimal 5 karakter.').max(250),
  owner_username: z.string().trim().max(100).optional(),
  owner_pin: z.string().min(4).max(128).optional(),
  refund_from_active_shift: z.boolean().optional().default(false),
});

/**
 * POST /api/sales/[id]/void
 * Atomically performs a full-transaction void/retur on a `completed` sale.
 * - Owners can void directly.
 * - Cashiers must supply valid same-tenant owner credentials (supervisor override).
 * - Rejects void when linked consignment rows are already marked `paid`.
 * - Restores catalog stock (`void_return`), removes unpaid consignment rows, reverses loyalty stamps,
 *   and optionally records a `cash_out` movement on the active shift when voiding a closed-shift cash/split sale.
 *
 * @param req - Authenticated POST request with `{ reason, owner_username?, owner_pin?, refund_from_active_shift? }`.
 * @param context - Dynamic route params containing sale UUID `id`.
 * @returns JSON summary of the voided sale and restored items.
 */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { errorResponse, userId, userRole, tenantContext } = requireAuth(req);
  if (errorResponse) return errorResponse;

  const forbidden = requireRole(req, ['owner', 'cashier']);
  if (forbidden) return forbidden;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/sales/[id]/void');
  if (rateLimited) return rateLimited;

  const { id: rawId } = await context.params;
  const saleId = parseUuidParam(rawId);
  if (!saleId) {
    return apiError('invalid_uuid', 'ID transaksi tidak valid.', 400);
  }

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return apiError('bad_request', 'Format JSON tidak valid.', 400);
  }

  const parsed = voidSaleSchema.safeParse(rawBody);
  if (!parsed.success) {
    return apiError(
      'validation_error',
      parsed.error.issues[0]?.message || 'Data pembatalan transaksi tidak valid.',
      400
    );
  }

  const { reason, owner_username, owner_pin, refund_from_active_shift } = parsed.data;
  const ip = getClientIp(req);
  const userAgent = getUserAgent(req);
  let authorizedById = userId;

  // Cashiers must obtain timing-safe same-tenant owner supervisor authorization
  if (userRole !== 'owner') {
    const authRateKey = `void_auth:${getRateLimitActor(req)}`;
    if (rateLimiter.isRateLimited(authRateKey, VOID_AUTH_MAX_ATTEMPTS, VOID_AUTH_WINDOW_MS)) {
      const retryAfter = rateLimiter.getTimeUntilReset(authRateKey, VOID_AUTH_WINDOW_MS);
      return NextResponse.json(
        {
          error: {
            code: 'rate_limited',
            message: `Terlalu banyak percobaan otorisasi owner gagal. Coba lagi dalam ${retryAfter} detik.`,
          },
        },
        { status: 429, headers: { 'Retry-After': retryAfter.toString() } }
      );
    }

    const ownerIdentifier = owner_username?.trim().toLowerCase() ?? '';
    if (!ownerIdentifier || !owner_pin) {
      return apiError(
        'owner_authorization_required',
        'Void transaksi selesai wajib otorisasi Username dan PIN Owner.',
        403
      );
    }

    try {
      const ownerLookup = await db.query<{ id: string; pin_hash: string }>(
        `SELECT u.id, u.pin_hash
         FROM core.users u
         JOIN core.tenant_memberships m ON m.user_id = u.id
         WHERE m.tenant_id = $1
           AND m.role = 'owner'
           AND m.is_active = true
           AND u.is_active = true
           AND (LOWER(u.username) = $2 OR LOWER(u.email) = $2)
         LIMIT 1`,
        [tenantContext.tenantId, ownerIdentifier]
      );

      const candidate = ownerLookup.rows[0];
      const verifyRes = await db.query<{ valid: boolean }>(
        'SELECT crypt($1, $2) = $2 AS valid',
        [owner_pin, candidate?.pin_hash || DUMMY_BCRYPT_HASH]
      );

      if (!candidate || !verifyRes.rows[0]?.valid) {
        void logAudit({
          tenant_id: tenantContext.tenantId,
          user_id: userId,
          action: 'sale_void',
          resource_type: 'sale',
          resource_id: saleId,
          ip_address: ip,
          user_agent: userAgent,
          status: 'failed',
          error_message: 'Invalid owner supervisor credentials',
        });
        return apiError(
          'owner_authorization_required',
          'Username atau PIN Owner tidak valid untuk toko ini.',
          403
        );
      }

      authorizedById = candidate.id;
      rateLimiter.reset(authRateKey);
    } catch (authErr) {
      console.error('Owner authorization check failed in sale void:', authErr);
      return apiError('internal_error', 'Gagal memverifikasi otorisasi owner.', 500);
    }
  }

  const client = await db.connect();
  let inTx = false;

  try {
    await beginTransaction(client, tenantContext);
    inTx = true;

    const saleRes = await client.query<{
      id: string;
      transaction_code: string;
      status: string;
      payment_method: string;
      total_amount: string | number;
      split_cash_amount: string | number;
      session_id: string | null;
      customer_id: string | null;
      loyalty_stamps_earned: string | number | null;
      loyalty_stamps_redeemed: string | number | null;
    }>(
      `SELECT id, transaction_code, status, payment_method, total_amount, split_cash_amount,
              session_id, customer_id, loyalty_stamps_earned, loyalty_stamps_redeemed
       FROM warung.sales
       WHERE id = $1
       FOR UPDATE`,
      [saleId]
    );

    if (saleRes.rows.length === 0) {
      await client.query('ROLLBACK');
      inTx = false;
      return apiError('not_found', 'Transaksi tidak ditemukan.', 404);
    }

    const sale = saleRes.rows[0];
    if (sale.status === 'voided') {
      await client.query('ROLLBACK');
      inTx = false;
      return apiError('already_voided', 'Transaksi ini sudah dibatalkan (void) sebelumnya.', 409);
    }
    if (sale.status !== 'completed') {
      await client.query('ROLLBACK');
      inTx = false;
      return apiError(
        'invalid_status',
        `Hanya transaksi berstatus 'completed' yang dapat di-void melalui alur ini (status saat ini: '${sale.status}').`,
        400
      );
    }

    const itemsRes = await client.query<{
      id: string;
      product_id: string | null;
      qty: string | number;
    }>(
      'SELECT id, product_id, qty FROM warung.sale_items WHERE sale_id = $1',
      [saleId]
    );

    const allSaleItemIds = itemsRes.rows.map(r => r.id);
    const physicalItems = itemsRes.rows.filter(r => r.product_id !== null);

    // 1. Block void if any linked consignment entry has already been settled ('paid')
    if (allSaleItemIds.length > 0) {
      const paidConsignRes = await client.query<{ id: string; supplier_name: string }>(
        `SELECT id, supplier_name
         FROM warung.consignment_ledger
         WHERE sale_item_id = ANY($1::bigint[]) AND status = 'paid'
         LIMIT 1
         FOR UPDATE`,
        [allSaleItemIds]
      );
      if (paidConsignRes.rows.length > 0) {
        await client.query('ROLLBACK');
        inTx = false;
        return apiError(
          'consignment_already_paid',
          `Transaksi tidak dapat di-void karena setoran konsinyasi (${paidConsignRes.rows[0].supplier_name}) sudah dibayarkan ke supplier.`,
          409
        );
      }

      await client.query(
        `DELETE FROM warung.consignment_ledger
         WHERE sale_item_id = ANY($1::bigint[]) AND status = 'unpaid'`,
        [allSaleItemIds]
      );
    }

    // 2. Restore catalog stock atomically (auto-split items return to the sold retail SKU)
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
        `INSERT INTO warung.stock_movements
           (product_id, movement_type, qty_change, reference_id, note, created_by)
         SELECT unnest($1::uuid[]), 'void_return', unnest($2::numeric[]), $3, $4, $5`,
        [prodIds, qtys, saleId, `Void/Retur ${sale.transaction_code}: ${reason}`, authorizedById]
      );
    }

    // 3. Reverse loyalty stamps atomically if the sale was attached to a member
    const earnedStamps = Number(sale.loyalty_stamps_earned || 0);
    const redeemedStamps = Number(sale.loyalty_stamps_redeemed || 0);
    if (sale.customer_id && (earnedStamps > 0 || redeemedStamps > 0)) {
      const custRes = await client.query<{ id: string; stamp_balance: string | number }>(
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
            `Void/Retur ${sale.transaction_code}: ${reason}`,
            authorizedById,
          ]
        );
      }
    }

    // 4. Evaluate original shift status and optional cash refund from the active open shift
    let shiftWasClosed = false;
    if (sale.session_id) {
      const origShiftRes = await client.query<{ status: string }>(
        'SELECT status FROM warung.cashier_sessions WHERE id = $1 FOR UPDATE',
        [sale.session_id]
      );
      shiftWasClosed = origShiftRes.rows[0]?.status === 'closed';
    }

    const paymentMethod = String(sale.payment_method || '').toLowerCase();
    const cashRefundAmount =
      paymentMethod === 'cash'
        ? Math.round(Number(sale.total_amount || 0) * 100) / 100
        : paymentMethod === 'split'
          ? Math.round(Number(sale.split_cash_amount || 0) * 100) / 100
          : 0;

    let cashRefundRecorded = 0;
    if (shiftWasClosed && refund_from_active_shift && cashRefundAmount > 0) {
      const openShiftRes = await client.query<{ id: string; starting_cash: string | number }>(
        `SELECT id, starting_cash
         FROM warung.cashier_sessions
         WHERE status = 'open'
         ORDER BY (cashier_id = $1) DESC, opened_at DESC
         LIMIT 1
         FOR UPDATE`,
        [userId]
      );
      if (openShiftRes.rows.length === 0) {
        await client.query('ROLLBACK');
        inTx = false;
        return apiError(
          'no_active_shift',
          'Tidak ada shift kasir aktif untuk memotong refund tunai. Nonaktifkan opsi potong laci atau buka shift terlebih dahulu.',
          400
        );
      }

      const activeShift = openShiftRes.rows[0];
      const summary = await queryShiftCashSummary(
        client,
        activeShift.id,
        Number(activeShift.starting_cash || 0)
      );
      if (cashRefundAmount > summary.expectedCash) {
        await client.query('ROLLBACK');
        inTx = false;
        return apiError(
          'insufficient_drawer_cash',
          `Saldo kas laci shift aktif (Rp ${Math.round(summary.expectedCash).toLocaleString('id-ID')}) tidak cukup untuk refund tunai Rp ${Math.round(cashRefundAmount).toLocaleString('id-ID')}.`,
          400
        );
      }

      const movementReason = `Refund void ${sale.transaction_code}: ${reason}`.slice(0, 200);
      await client.query(
        `INSERT INTO warung.cashier_cash_movements
           (session_id, movement_type, amount, reason, created_by)
         VALUES ($1, 'cash_out', $2, $3, $4)`,
        [activeShift.id, cashRefundAmount, movementReason, authorizedById]
      );
      cashRefundRecorded = cashRefundAmount;
    }

    const allowedRefundMethod = ['cash', 'qris', 'transfer', 'split'].includes(paymentMethod)
      ? paymentMethod
      : 'none';

    // 5. Mark sale voided with metadata
    await client.query(
      `UPDATE warung.sales
       SET status = 'voided',
           voided_at = now(),
           voided_by = $1,
           void_reason = $2,
           void_refund_method = $3
       WHERE id = $4`,
      [authorizedById, reason, allowedRefundMethod, saleId]
    );

    await client.query('COMMIT');
    inTx = false;

    void logAudit({
      tenant_id: tenantContext.tenantId,
      user_id: userId,
      action: 'sale_void',
      resource_type: 'sale',
      resource_id: saleId,
      ip_address: ip,
      user_agent: userAgent,
      status: 'success',
      metadata: {
        transaction_code: sale.transaction_code,
        total_amount: Number(sale.total_amount),
        payment_method: paymentMethod,
        void_reason: reason,
        authorized_by: authorizedById,
        initiated_by: userId,
        shift_was_closed: shiftWasClosed,
        cash_refund_recorded: cashRefundRecorded,
        restored_items: physicalItems.length,
      },
    });

    return NextResponse.json({
      success: true,
      sale_id: saleId,
      transaction_code: sale.transaction_code,
      status: 'voided',
      restored_items: physicalItems.length,
      shift_was_closed: shiftWasClosed,
      cash_refund_recorded: cashRefundRecorded,
    });
  } catch (err) {
    if (inTx) {
      await client.query('ROLLBACK').catch(() => {});
    }
    const schemaErr = schemaNotReadyResponse(err);
    if (schemaErr) return schemaErr;
    console.error('POST /api/sales/[id]/void error:', err);
    return apiError('internal_error', 'Gagal memproses void/retur transaksi.', 500);
  } finally {
    client.release();
  }
}
