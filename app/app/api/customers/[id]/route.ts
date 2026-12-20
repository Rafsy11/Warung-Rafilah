import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuth, requireRole } from '@/lib/rbac';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { withTenantRead, withTenantTransaction } from '@/lib/transaction';
import { apiError, parseUuidParam } from '@/lib/api/response';
import { formatPhoneDisplay, normalizeIndonesianPhone } from '@/lib/loyalty/whatsapp-receipt';
import { logAudit, getClientIp, getUserAgent } from '@/lib/audit-logger';

const LEDGER_LIMIT = 40;

const patchCustomerSchema = z.object({
  name: z.string().trim().min(1, 'Nama tidak boleh kosong.').max(100).optional(),
  phone: z.string().trim().min(7).max(25).optional(),
  stamp_delta: z.number().int().min(-50).max(50).optional(),
  stamp_note: z.string().trim().max(200).optional(),
});

/**
 * GET /api/customers/[id]
 * Returns member profile and recent append-only stamp ledger history.
 */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { errorResponse, tenantContext } = requireAuth(req);
  if (errorResponse) return errorResponse;

  const forbidden = requireRole(req, ['owner', 'cashier']);
  if (forbidden) return forbidden;

  const { id: rawId } = await params;
  const id = parseUuidParam(rawId);
  if (!id) {
    return apiError('invalid_uuid', 'ID member tidak valid.', 400);
  }

  try {
    const result = await withTenantRead(tenantContext, async client => {
      const custRes = await client.query(
        `SELECT id, name, phone, phone_normalized, stamp_balance, lifetime_stamps, total_visits, last_visit_at, created_at
         FROM warung.customers
         WHERE id = $1 AND is_active = true
         LIMIT 1`,
        [id]
      );
      if (custRes.rows.length === 0) return null;

      const ledgerRes = await client.query(
        `SELECT l.id, l.sale_id, l.entry_type, l.stamps_delta, l.balance_after, l.note, l.created_at,
                COALESCE(u.full_name, u.username, 'Sistem') AS actor_name,
                s.transaction_code
         FROM warung.loyalty_stamp_ledger l
         LEFT JOIN core.users u ON u.id = l.created_by
         LEFT JOIN warung.sales s ON s.id = l.sale_id
         WHERE l.customer_id = $1
         ORDER BY l.created_at DESC, l.id DESC
         LIMIT $2`,
        [id, LEDGER_LIMIT]
      );

      return {
        customer: custRes.rows[0],
        ledger: ledgerRes.rows,
      };
    });

    if (!result) {
      return apiError('not_found', 'Member tidak ditemukan.', 404);
    }

    return NextResponse.json({
      customer: {
        ...result.customer,
        stamp_balance: Number(result.customer.stamp_balance || 0),
        lifetime_stamps: Number(result.customer.lifetime_stamps || 0),
        total_visits: Number(result.customer.total_visits || 0),
      },
      ledger: result.ledger.map(r => ({
        ...r,
        stamps_delta: Number(r.stamps_delta || 0),
        balance_after: Number(r.balance_after || 0),
      })),
    });
  } catch (err) {
    console.error('GET /api/customers/[id] error:', err);
    return apiError('internal_error', 'Gagal memuat detail member.', 500);
  }
}

/**
 * PATCH /api/customers/[id]
 * Updates member name/phone or applies an owner-only audited manual stamp adjustment.
 */
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { errorResponse, userId, userRole, tenantContext } = requireAuth(req);
  if (errorResponse) return errorResponse;

  const forbidden = requireRole(req, ['owner', 'cashier']);
  if (forbidden) return forbidden;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/customers/[id]');
  if (rateLimited) return rateLimited;

  const { id: rawId } = await params;
  const id = parseUuidParam(rawId);
  if (!id) {
    return apiError('invalid_uuid', 'ID member tidak valid.', 400);
  }

  try {
    const body = await req.json();
    const parsed = patchCustomerSchema.safeParse(body);
    if (!parsed.success) {
      return apiError('validation_error', parsed.error.issues[0]?.message || 'Perubahan data member tidak valid.', 400);
    }

    const { name, phone, stamp_delta, stamp_note } = parsed.data;
    if (stamp_delta !== undefined && stamp_delta !== 0 && userRole !== 'owner') {
      return apiError('forbidden', 'Penyesuaian stempel manual hanya dapat dilakukan oleh Pemilik.', 403);
    }

    let phoneNormalized: string | undefined;
    let displayPhone: string | undefined;
    if (phone !== undefined) {
      const norm = normalizeIndonesianPhone(phone);
      if (!norm) {
        return apiError('invalid_phone', 'Nomor HP tidak valid (gunakan 9–15 digit nomor Indonesia).', 400);
      }
      phoneNormalized = norm;
      displayPhone = formatPhoneDisplay(norm);
    }

    const updated = await withTenantTransaction(tenantContext, async client => {
      const currentRes = await client.query(
        `SELECT id, name, phone, phone_normalized, stamp_balance, lifetime_stamps, total_visits, last_visit_at
         FROM warung.customers
         WHERE id = $1 AND is_active = true
         FOR UPDATE`,
        [id]
      );
      if (currentRes.rows.length === 0) return { kind: 'not_found' as const };

      const cur = currentRes.rows[0];
      if (phoneNormalized && phoneNormalized !== cur.phone_normalized) {
        const dup = await client.query(
          `SELECT id, name FROM warung.customers
           WHERE phone_normalized = $1 AND is_active = true AND id <> $2
           LIMIT 1`,
          [phoneNormalized, id]
        );
        if (dup.rows.length > 0) {
          return { kind: 'duplicate_phone' as const, existingName: dup.rows[0].name as string };
        }
      }

      const nextName = name ?? cur.name;
      const nextPhone = displayPhone ?? cur.phone;
      const nextPhoneNorm = phoneNormalized ?? cur.phone_normalized;
      const delta = stamp_delta ?? 0;
      const currentBalance = Number(cur.stamp_balance || 0);
      const nextBalance = currentBalance + delta;
      if (nextBalance < 0) {
        return { kind: 'negative_balance' as const, currentBalance };
      }

      const nextLifetime = Number(cur.lifetime_stamps || 0) + (delta > 0 ? delta : 0);

      const updRes = await client.query(
        `UPDATE warung.customers
         SET name = $1,
             phone = $2,
             phone_normalized = $3,
             stamp_balance = $4,
             lifetime_stamps = $5,
             updated_at = now()
         WHERE id = $6
         RETURNING id, name, phone, phone_normalized, stamp_balance, lifetime_stamps, total_visits, last_visit_at`,
        [nextName, nextPhone, nextPhoneNorm, nextBalance, nextLifetime, id]
      );

      if (delta !== 0) {
        await client.query(
          `INSERT INTO warung.loyalty_stamp_ledger
           (customer_id, entry_type, stamps_delta, balance_after, note, created_by)
           VALUES ($1, 'manual_adjust', $2, $3, $4, $5)`,
          [id, delta, nextBalance, stamp_note || 'Penyesuaian stempel oleh pemilik', userId || null]
        );
      }

      return { kind: 'ok' as const, customer: updRes.rows[0] };
    });

    if (updated.kind === 'not_found') {
      return apiError('not_found', 'Member tidak ditemukan.', 404);
    }
    if (updated.kind === 'duplicate_phone') {
      return apiError('duplicate_phone', `Nomor HP sudah dipakai member "${updated.existingName}".`, 409);
    }
    if (updated.kind === 'negative_balance') {
      return apiError(
        'insufficient_stamps',
        `Saldo stempel saat ini hanya ${updated.currentBalance}; pengurangan tidak boleh membuat saldo negatif.`,
        400
      );
    }

    void logAudit({
      tenant_id: tenantContext.tenantId,
      user_id: userId,
      action: 'loyalty_customer_update',
      resource_type: 'customer',
      resource_id: id,
      ip_address: getClientIp(req),
      user_agent: getUserAgent(req),
      status: 'success',
      metadata: { stamp_delta: stamp_delta ?? 0 },
    });

    return NextResponse.json({
      customer: {
        ...updated.customer,
        stamp_balance: Number(updated.customer.stamp_balance || 0),
        lifetime_stamps: Number(updated.customer.lifetime_stamps || 0),
        total_visits: Number(updated.customer.total_visits || 0),
      },
    });
  } catch (err) {
    console.error('PATCH /api/customers/[id] error:', err);
    return apiError('internal_error', 'Gagal memperbarui data member.', 500);
  }
}

/**
 * DELETE /api/customers/[id]
 * Soft-deactivates a member (owner-only), preserving historical sales and stamp audit trail.
 */
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { errorResponse, userId, tenantContext } = requireAuth(req);
  if (errorResponse) return errorResponse;

  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/customers/[id]');
  if (rateLimited) return rateLimited;

  const { id: rawId } = await params;
  const id = parseUuidParam(rawId);
  if (!id) {
    return apiError('invalid_uuid', 'ID member tidak valid.', 400);
  }

  try {
    const res = await withTenantTransaction(tenantContext, async client => {
      return client.query(
        `UPDATE warung.customers
         SET is_active = false, updated_at = now()
         WHERE id = $1 AND is_active = true
         RETURNING id, name`,
        [id]
      );
    });

    if (res.rows.length === 0) {
      return apiError('not_found', 'Member tidak ditemukan.', 404);
    }

    void logAudit({
      tenant_id: tenantContext.tenantId,
      user_id: userId,
      action: 'loyalty_customer_deactivate',
      resource_type: 'customer',
      resource_id: id,
      ip_address: getClientIp(req),
      user_agent: getUserAgent(req),
      status: 'success',
      metadata: { name: res.rows[0].name },
    });

    return NextResponse.json({ success: true, id });
  } catch (err) {
    console.error('DELETE /api/customers/[id] error:', err);
    return apiError('internal_error', 'Gagal menonaktifkan member.', 500);
  }
}
