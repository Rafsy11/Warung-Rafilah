import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, requireRole } from '@/lib/rbac';
import { withTenantTransaction } from '@/lib/transaction';
import { apiError } from '@/lib/api/response';
import { closeAccountSchema, validateRequest } from '@/lib/validation';
import { clearSessionCookie } from '@/lib/auth/session-token';
import { logAudit, getClientIp, getUserAgent } from '@/lib/audit-logger';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { TENANT_BACKUP_RETENTION_DAYS, evaluateTenantRetention } from '@/lib/saas/plans';

/**
 * Self-service account/tenant closure endpoint (owner-only).
 * Re-verifies the owner's password, archives the tenant (`status = 'archived'`, `deleted_at = now()`),
 * revokes all active tenant sessions, and emits `Clear-Site-Data` + expired session cookie.
 */
export async function POST(req: NextRequest) {
  const { errorResponse, userId, tenantContext } = requireAuth(req);
  if (errorResponse) return errorResponse;
  const roleError = requireRole(req, ['owner']);
  if (roleError) return roleError;

  const rateLimited = enforceRateLimit(req, 'LOGIN', '/api/tenant/close-account');
  if (rateLimited) return rateLimited;

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return apiError('invalid_json', 'Format permintaan tidak valid.', 400);
  }

  const validation = validateRequest(closeAccountSchema, rawBody);
  if (!validation.success) {
    return apiError('validation_error', validation.error, 400);
  }

  const { password } = validation.data;

  try {
    const outcome = await withTenantTransaction(tenantContext, async client => {
      const authCheck = await client.query<{ valid: boolean }>(
        `SELECT (crypt($1, u.pin_hash) = u.pin_hash) AS valid
         FROM core.users u
         JOIN core.tenant_memberships m ON m.user_id = u.id AND m.tenant_id = $3
         WHERE u.id = $2 AND u.is_active = true AND m.is_active = true AND m.role = 'owner'
         LIMIT 1`,
        [password, userId, tenantContext.tenantId]
      );

      if (!authCheck.rows[0]?.valid) {
        return { kind: 'invalid_password' as const };
      }

      const archived = await client.query<{ id: string; status: string; deleted_at: string | Date }>(
        `UPDATE core.tenants
         SET status = 'archived', deleted_at = NOW(), updated_at = NOW()
         WHERE id = $1
         RETURNING id, status, deleted_at`,
        [tenantContext.tenantId]
      );

      if (archived.rows.length === 0) {
        return { kind: 'not_found' as const };
      }

      await client.query('DELETE FROM core.sessions WHERE tenant_id = $1', [tenantContext.tenantId]);
      return { kind: 'archived' as const, deleted_at: archived.rows[0].deleted_at };
    });

    if (outcome.kind === 'invalid_password') {
      return apiError('invalid_credentials', 'Password konfirmasi tidak sesuai.', 401);
    }
    if (outcome.kind === 'not_found') {
      return apiError('not_found', 'Tenant tidak ditemukan.', 404);
    }

    try {
      await logAudit({
        tenant_id: tenantContext.tenantId,
        user_id: userId,
        action: 'tenant_close_account',
        resource_type: 'tenant',
        resource_id: tenantContext.tenantId,
        ip_address: getClientIp(req),
        user_agent: getUserAgent(req),
        status: 'success',
      });
    } catch {
      // Non-blocking audit log
    }

    const retention = evaluateTenantRetention('archived', outcome.deleted_at);
    const res = NextResponse.json({
      ok: true,
      status: 'archived',
      deleted_at: retention.archived_at,
      retention_days: TENANT_BACKUP_RETENTION_DAYS,
      retention_ends_at: retention.retention_ends_at,
    });
    clearSessionCookie(res, req);
    return res;
  } catch (err) {
    console.error('POST /api/tenant/close-account error:', err instanceof Error ? err.message : err);
    return apiError('internal_error', 'Gagal menonaktifkan akun usaha.', 500);
  }
}
