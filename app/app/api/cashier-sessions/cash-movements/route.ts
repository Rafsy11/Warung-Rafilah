import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuth, requireRole } from '@/lib/rbac';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { withTenantRead, withTenantTransaction } from '@/lib/transaction';
import { queryShiftCashSummary } from '@/lib/cashier-session';
import { apiError, parseUuidParam, schemaNotReadyResponse } from '@/lib/api/response';
import { getClientIp, getUserAgent, logAudit } from '@/lib/audit-logger';

const createCashMovementSchema = z.object({
  movement_type: z.enum(['cash_in', 'cash_out']),
  amount: z.number().finite().positive('Nominal mutasi kas harus lebih besar dari Rp 0.').max(1_000_000_000),
  reason: z.string().trim().min(3, 'Alasan mutasi kas minimal 3 karakter.').max(200),
});

/**
 * GET /api/cashier-sessions/cash-movements?sessionId=<uuid>
 * Lists drawer cash-in / cash-out movements for the specified shift (or caller's active open shift).
 *
 * @param req - Authenticated NextRequest.
 * @returns JSON `{ session_id, items, total_cash_in, total_cash_out }`.
 * @example GET /api/cashier-sessions/cash-movements
 */
export async function GET(req: NextRequest) {
  const { errorResponse, userId, userRole, tenantContext } = requireAuth(req);
  if (errorResponse) return errorResponse;

  const forbidden = requireRole(req, ['owner', 'cashier']);
  if (forbidden) return forbidden;

  const rawSessionId = req.nextUrl.searchParams.get('sessionId');
  const requestedSessionId = rawSessionId ? parseUuidParam(rawSessionId) : null;
  if (rawSessionId && !requestedSessionId) {
    return apiError('invalid_uuid', 'ID sesi kasir tidak valid.', 400);
  }

  try {
    const result = await withTenantRead(tenantContext, async client => {
      let targetSessionId = requestedSessionId;
      if (!targetSessionId) {
        const activeRes = await client.query<{ id: string }>(
          `SELECT id
           FROM warung.cashier_sessions
           WHERE cashier_id = $1 AND status = 'open'
           ORDER BY opened_at DESC
           LIMIT 1`,
          [userId]
        );
        targetSessionId = activeRes.rows[0]?.id ?? null;
      } else {
        const ownerCheck = await client.query<{ cashier_id: string }>(
          `SELECT cashier_id FROM warung.cashier_sessions WHERE id = $1 LIMIT 1`,
          [targetSessionId]
        );
        if (ownerCheck.rows.length === 0) {
          return { notFound: true as const };
        }
        if (userRole !== 'owner' && ownerCheck.rows[0].cashier_id !== userId) {
          return { forbidden: true as const };
        }
      }

      if (!targetSessionId) {
        return {
          notFound: false as const,
          forbidden: false as const,
          sessionId: null,
          items: [],
          totalCashIn: 0,
          totalCashOut: 0,
        };
      }

      const movRes = await client.query<{
        id: string;
        session_id: string;
        movement_type: 'cash_in' | 'cash_out';
        amount: number;
        reason: string;
        created_by_name: string;
        created_at: string;
      }>(
        `SELECT m.id,
                m.session_id,
                m.movement_type,
                m.amount::float AS amount,
                m.reason,
                COALESCE(u.full_name, u.username, 'Kasir') AS created_by_name,
                m.created_at
         FROM warung.cashier_cash_movements m
         LEFT JOIN core.users u ON u.id = m.created_by
         WHERE m.session_id = $1
         ORDER BY m.created_at DESC
         LIMIT 100`,
        [targetSessionId]
      );

      let totalCashIn = 0;
      let totalCashOut = 0;
      for (const row of movRes.rows) {
        if (row.movement_type === 'cash_in') totalCashIn += Number(row.amount || 0);
        if (row.movement_type === 'cash_out') totalCashOut += Number(row.amount || 0);
      }

      return {
        notFound: false as const,
        forbidden: false as const,
        sessionId: targetSessionId,
        items: movRes.rows,
        totalCashIn: Math.round(totalCashIn * 100) / 100,
        totalCashOut: Math.round(totalCashOut * 100) / 100,
      };
    });

    if (result.notFound) {
      return apiError('not_found', 'Sesi kasir tidak ditemukan.', 404);
    }
    if (result.forbidden) {
      return apiError('forbidden', 'Anda hanya dapat melihat mutasi kas shift Anda sendiri.', 403);
    }

    return NextResponse.json({
      session_id: result.sessionId,
      items: result.items,
      total_cash_in: result.totalCashIn,
      total_cash_out: result.totalCashOut,
    });
  } catch (err) {
    const schemaErr = schemaNotReadyResponse(err);
    if (schemaErr) return schemaErr;
    console.error('GET /api/cashier-sessions/cash-movements error:', err);
    return apiError('internal_error', 'Gagal memuat riwayat mutasi kas laci.', 500);
  }
}

/**
 * POST /api/cashier-sessions/cash-movements
 * Records a drawer `cash_in` (extra float) or `cash_out` (petty cash / cash drop) entry on the
 * caller's active open shift, rejecting `cash_out` that exceeds the expected drawer cash.
 *
 * @param req - Authenticated POST request with `{ movement_type, amount, reason }`.
 * @returns JSON `{ success, movement, current_cash }`.
 * @example POST /api/cashier-sessions/cash-movements
 */
export async function POST(req: NextRequest) {
  const { errorResponse, userId, tenantContext } = requireAuth(req);
  if (errorResponse) return errorResponse;

  const forbidden = requireRole(req, ['owner', 'cashier']);
  if (forbidden) return forbidden;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/cashier-sessions/cash-movements');
  if (rateLimited) return rateLimited;

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return apiError('bad_request', 'Format JSON tidak valid.', 400);
  }

  const parsed = createCashMovementSchema.safeParse(rawBody);
  if (!parsed.success) {
    return apiError(
      'validation_error',
      parsed.error.issues[0]?.message || 'Data mutasi kas tidak valid.',
      400
    );
  }

  const amount = Math.round(parsed.data.amount * 100) / 100;
  const { movement_type, reason } = parsed.data;

  try {
    const outcome = await withTenantTransaction(tenantContext, async client => {
      const sessionRes = await client.query<{ id: string; starting_cash: string | number }>(
        `SELECT id, starting_cash
         FROM warung.cashier_sessions
         WHERE cashier_id = $1 AND status = 'open'
         ORDER BY opened_at DESC
         LIMIT 1
         FOR UPDATE`,
        [userId]
      );

      if (sessionRes.rows.length === 0) {
        return { kind: 'no_active_shift' as const };
      }

      const session = sessionRes.rows[0];
      const summary = await queryShiftCashSummary(
        client,
        session.id,
        Number(session.starting_cash || 0)
      );

      if (movement_type === 'cash_out' && amount > summary.expectedCash) {
        return {
          kind: 'insufficient_cash' as const,
          available: summary.expectedCash,
        };
      }

      const insertRes = await client.query(
        `INSERT INTO warung.cashier_cash_movements
           (session_id, movement_type, amount, reason, created_by)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, session_id, movement_type, amount::float AS amount, reason, created_at`,
        [session.id, movement_type, amount, reason, userId]
      );

      const nextCash =
        Math.round(
          (summary.expectedCash + (movement_type === 'cash_in' ? amount : -amount)) * 100
        ) / 100;

      return {
        kind: 'created' as const,
        movement: insertRes.rows[0],
        currentCash: nextCash,
      };
    });

    if (outcome.kind === 'no_active_shift') {
      return apiError('no_active_shift', 'Buka sesi kasir (shift) terlebih dahulu untuk mencatat mutasi kas.', 400);
    }
    if (outcome.kind === 'insufficient_cash') {
      return apiError(
        'insufficient_drawer_cash',
        `Nominal kas keluar melebihi saldo kas laci saat ini (Rp ${Math.round(outcome.available).toLocaleString('id-ID')}).`,
        400
      );
    }

    void logAudit({
      tenant_id: tenantContext.tenantId,
      user_id: userId,
      action: 'cash_movement_create',
      resource_type: 'cashier_cash_movement',
      resource_id: outcome.movement.id,
      ip_address: getClientIp(req),
      user_agent: getUserAgent(req),
      status: 'success',
      metadata: {
        session_id: outcome.movement.session_id,
        movement_type,
        amount,
        reason,
      },
    });

    return NextResponse.json(
      {
        success: true,
        movement: outcome.movement,
        current_cash: outcome.currentCash,
      },
      { status: 201 }
    );
  } catch (err) {
    const schemaErr = schemaNotReadyResponse(err);
    if (schemaErr) return schemaErr;
    console.error('POST /api/cashier-sessions/cash-movements error:', err);
    return apiError('internal_error', 'Gagal mencatat mutasi kas laci.', 500);
  }
}
