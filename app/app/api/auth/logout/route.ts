import { createHash } from 'node:crypto';
import { db } from '@/lib/db';
import { NextRequest, NextResponse } from 'next/server';
import { logAudit, getClientIp, getUserAgent } from '@/lib/audit-logger';

export async function POST(req: NextRequest) {
  const forwardedProto = req.headers.get('x-forwarded-proto');
  const cfVisitor = req.headers.get('cf-visitor');
  const isHttps =
    forwardedProto === 'https' ||
    (cfVisitor && cfVisitor.includes('https')) ||
    new URL(req.url).protocol === 'https:';
  const cookieName = process.env.SESSION_COOKIE_NAME || 'pos_session';
  const token = req.cookies.get(cookieName)?.value;
  if (token) {
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const sessRes = await db.query(
      'SELECT session_family_id FROM core.sessions WHERE token_hash = $1 LIMIT 1',
      [tokenHash]
    );
    const familyId = sessRes.rows[0]?.session_family_id
      ? String(sessRes.rows[0].session_family_id)
      : null;

    if (familyId) {
      await db.query(
        `DELETE FROM core.sessions
         WHERE token_hash = $1
            OR (session_family_id IS NOT NULL AND session_family_id = $2)`,
        [tokenHash, familyId]
      );
    } else {
      await db.query('DELETE FROM core.sessions WHERE token_hash = $1', [tokenHash]);
    }
  }

  const userId = req.headers.get('x-user-id');
  const tenantId = req.headers.get('x-tenant-id');

  if (userId) {
    try {
      await logAudit({
        tenant_id: tenantId,
        user_id: userId,
        action: 'logout',
        ip_address: getClientIp(req),
        user_agent: getUserAgent(req),
        status: 'success',
      });
    } catch {
      // Non-blocking audit log
    }
  }

  const res = NextResponse.json({ ok: true });
  res.headers.set('Clear-Site-Data', '"cookies", "storage", "cache"');
  res.cookies.set(cookieName, '', {
    httpOnly: true,
    secure: isHttps || process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
    expires: new Date(0),
  });
  return res;
}
