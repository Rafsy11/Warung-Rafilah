import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireAuth } from '@/lib/rbac';
import { apiError } from '@/lib/api/response';
import { getSessionCookieName, hashSessionToken } from '@/lib/auth/session-token';
import { getClientIp, getUserAgent, logAudit } from '@/lib/audit-logger';
import { enforceRateLimit } from '@/lib/rate-limiter';

const GRANT_TTL_SECONDS = 30;
const GRANT_BYTES = 32;

function hashGrantCode(code: string): string {
  return createHash('sha256').update(code, 'utf8').digest('hex');
}

/**
 * Issues a single-use, 30-second opaque desktop auth grant bound to the caller's
 * active `(user_id, tenant_id, outlet_id, session_family_id)`.
 * Never returns the raw session JWT or cookie value.
 *
 * @param req - Authenticated POST request from the Tauri WebView.
 * @returns JSON `{ ok, code, expires_at, expires_in }` with `Cache-Control: private, no-store`.
 */
export async function POST(req: NextRequest) {
  const { errorResponse, userId, tenantContext } = requireAuth(req);
  if (errorResponse) return errorResponse;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/auth/desktop-grant');
  if (rateLimited) return rateLimited;

  const sessionToken = req.cookies.get(getSessionCookieName())?.value;
  if (!sessionToken) {
    return apiError('unauthorized', 'Sesi aktif tidak ditemukan.', 401);
  }

  const sessionTokenHash = hashSessionToken(sessionToken);

  try {
    const sessRes = await db.query<{
      token_hash: string;
      session_family_id: string | null;
      outlet_id: string;
    }>(
      `SELECT token_hash, session_family_id, outlet_id
       FROM core.sessions
       WHERE token_hash = $1
         AND user_id = $2
         AND tenant_id = $3
         AND outlet_id = $4
         AND expires_at > now()
       LIMIT 1`,
      [sessionTokenHash, userId, tenantContext.tenantId, tenantContext.outletId]
    );

    const sessionRow = sessRes.rows[0];
    if (!sessionRow) {
      return apiError('unauthorized', 'Sesi tidak valid atau telah berakhir.', 401);
    }

    let sessionFamilyId = sessionRow.session_family_id;
    if (!sessionFamilyId) {
      sessionFamilyId = randomUUID();
      await db.query(
        'UPDATE core.sessions SET session_family_id = $1 WHERE token_hash = $2',
        [sessionFamilyId, sessionRow.token_hash]
      );
    }

    const code = randomBytes(GRANT_BYTES).toString('base64url');
    const codeHash = hashGrantCode(code);
    const expiresAt = new Date(Date.now() + GRANT_TTL_SECONDS * 1000);

    await db.query(
      `INSERT INTO core.desktop_auth_grants
         (token_hash, user_id, tenant_id, outlet_id, session_family_id, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        codeHash,
        userId,
        tenantContext.tenantId,
        tenantContext.outletId,
        sessionFamilyId,
        expiresAt.toISOString(),
      ]
    );

    // Best-effort opportunistic cleanup of expired grants
    void db
      .query('DELETE FROM core.desktop_auth_grants WHERE expires_at < now()')
      .catch(() => {});

    void logAudit({
      tenant_id: tenantContext.tenantId,
      user_id: userId,
      action: 'desktop_grant_issued',
      resource_type: 'desktop_auth_grant',
      ip_address: getClientIp(req),
      user_agent: getUserAgent(req),
      status: 'success',
      metadata: {
        outlet_id: tenantContext.outletId,
        expires_in: GRANT_TTL_SECONDS,
      },
    });

    return NextResponse.json(
      {
        ok: true,
        code,
        expires_at: expiresAt.toISOString(),
        expires_in: GRANT_TTL_SECONDS,
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    console.error('POST /api/auth/desktop-grant error:', err instanceof Error ? err.message : err);
    return apiError('internal_error', 'Gagal membuat kode autentikasi desktop.', 500);
  }
}
