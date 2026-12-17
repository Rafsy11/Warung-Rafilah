import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/rbac';
import { withTenantTransaction } from '@/lib/transaction';
import { apiError } from '@/lib/api/response';
import { switchOutletSchema, validateRequest } from '@/lib/validation';
import {
  SESSION_DURATION_DEFAULT_SEC,
  getSessionCookieName,
  hashSessionToken,
  setSessionCookie,
  signSessionJwt,
} from '@/lib/auth/session-token';
import { logAudit, getClientIp, getUserAgent } from '@/lib/audit-logger';

/**
 * Switches the authenticated user's active outlet context within the same tenant,
 * rotating the server-backed session token and issuing a fresh signed JWT cookie.
 */
export async function POST(req: NextRequest) {
  const { errorResponse, userId, userRole, tenantContext } = requireAuth(req);
  if (errorResponse) return errorResponse;

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return apiError('invalid_json', 'Format permintaan tidak valid.', 400);
  }

  const validation = validateRequest(switchOutletSchema, rawBody);
  if (!validation.success) {
    return apiError('validation_error', validation.error, 400);
  }

  const targetOutletId = validation.data.outlet_id.toLowerCase();
  const currentCookieToken = req.cookies.get(getSessionCookieName())?.value;
  const currentTokenHash = currentCookieToken ? hashSessionToken(currentCookieToken) : null;

  try {
    const result = await withTenantTransaction(tenantContext, async client => {
      // 1. Verify active outlet belongs to current tenant (RLS-enforced)
      const outletRes = await client.query<{ id: string; name: string; is_active: boolean }>(
        'SELECT id, name, is_active FROM core.outlets WHERE id = $1 LIMIT 1',
        [targetOutletId]
      );
      const targetOutlet = outletRes.rows[0];
      if (!targetOutlet || !targetOutlet.is_active) {
        return { kind: 'outlet_not_found' as const };
      }

      // 2. Verify active membership & role access to target outlet
      const userRes = await client.query<{
        username: string;
        full_name: string;
        membership_role: string;
        membership_outlet_id: string | null;
        tenant_name: string;
      }>(
        `SELECT
           u.username,
           u.full_name,
           m.role AS membership_role,
           m.outlet_id AS membership_outlet_id,
           t.name AS tenant_name
         FROM core.users u
         JOIN core.tenant_memberships m ON m.user_id = u.id AND m.tenant_id = $2
         JOIN core.tenants t ON t.id = m.tenant_id
         WHERE u.id = $1 AND u.is_active = true AND m.is_active = true
         LIMIT 1`,
        [userId, tenantContext.tenantId]
      );
      const member = userRes.rows[0];
      if (!member) {
        return { kind: 'forbidden' as const };
      }

      if (
        member.membership_role !== 'owner' &&
        member.membership_outlet_id &&
        member.membership_outlet_id !== targetOutlet.id
      ) {
        return { kind: 'forbidden' as const };
      }

      // 3. Preserve remaining session lifetime when rotating token
      let durationSec = SESSION_DURATION_DEFAULT_SEC;
      if (currentTokenHash) {
        const existingSession = await client.query<{ remaining_sec: number }>(
          `SELECT GREATEST(0, EXTRACT(EPOCH FROM (expires_at - now())))::int AS remaining_sec
           FROM core.sessions
           WHERE token_hash = $1 AND user_id = $2
           LIMIT 1`,
          [currentTokenHash, userId]
        );
        const remaining = Number(existingSession.rows[0]?.remaining_sec ?? 0);
        if (remaining > SESSION_DURATION_DEFAULT_SEC) {
          durationSec = remaining;
        }
        await client.query('DELETE FROM core.sessions WHERE token_hash = $1 AND user_id = $2', [
          currentTokenHash,
          userId,
        ]);
      }

      const signed = signSessionJwt(
        {
          sub: userId,
          username: member.username,
          full_name: member.full_name,
          role: member.membership_role || userRole,
          tenant_id: tenantContext.tenantId,
          outlet_id: targetOutlet.id,
        },
        durationSec
      );

      await client.query(
        `INSERT INTO core.sessions (token_hash, user_id, tenant_id, outlet_id, expires_at)
         VALUES ($1, $2, $3, $4, to_timestamp($5))`,
        [signed.tokenHash, userId, tenantContext.tenantId, targetOutlet.id, signed.exp]
      );

      return {
        kind: 'switched' as const,
        signed,
        durationSec,
        outletId: targetOutlet.id,
        outletName: targetOutlet.name,
        tenantName: member.tenant_name,
      };
    });

    if (result.kind === 'outlet_not_found') {
      return apiError('not_found', 'Cabang tujuan tidak ditemukan atau nonaktif.', 404);
    }
    if (result.kind === 'forbidden') {
      return apiError('forbidden', 'Akun Anda tidak memiliki akses ke cabang tersebut.', 403);
    }

    void logAudit({
      tenant_id: tenantContext.tenantId,
      user_id: userId,
      action: 'outlet_switch',
      resource_type: 'outlet',
      resource_id: result.outletId,
      ip_address: getClientIp(req),
      user_agent: getUserAgent(req),
      status: 'success',
      metadata: { from_outlet_id: tenantContext.outletId, to_outlet_id: result.outletId },
    });

    const res = NextResponse.json({
      ok: true,
      tenant_id: tenantContext.tenantId,
      tenant_name: result.tenantName,
      outlet_id: result.outletId,
      outlet_name: result.outletName,
    });

    setSessionCookie(res, req, result.signed.token, result.durationSec);
    return res;
  } catch (err) {
    console.error('POST /api/auth/switch-outlet error:', err instanceof Error ? err.message : err);
    return apiError('internal_error', 'Gagal berpindah cabang.', 500);
  }
}
