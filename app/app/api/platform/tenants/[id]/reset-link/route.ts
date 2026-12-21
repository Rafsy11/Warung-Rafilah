import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requirePlatformAdmin } from '@/lib/auth/platform-admin';
import { issuePasswordResetToken, resolvePublicAppUrl } from '@/lib/auth/password-reset';
import { scrubIdentifierForLog } from '@/lib/auth/session-token';
import { getClientIp, getUserAgent, logAudit } from '@/lib/audit-logger';
import { isValidUuid } from '@/lib/tenant';

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const denied = requirePlatformAdmin(req);
  if (denied) return denied;

  const { id } = await context.params;
  if (!isValidUuid(id)) {
    return NextResponse.json(
      { error: { code: 'invalid_tenant_id', message: 'Format tenant ID tidak valid.' } },
      { status: 400 }
    );
  }
  const tenantId = id.toLowerCase();

  try {
    const tenantRes = await db.query(
      'SELECT id, name, status FROM core.tenants WHERE id = $1 LIMIT 1',
      [tenantId]
    );
    if (!tenantRes.rows[0]) {
      return NextResponse.json(
        { error: { code: 'tenant_not_found', message: 'Tenant tidak ditemukan.' } },
        { status: 404 }
      );
    }

    const ownerRes = await db.query(
      `SELECT u.id, u.email, u.username, u.full_name
       FROM core.tenant_memberships m
       JOIN core.users u ON u.id = m.user_id
       WHERE m.tenant_id = $1
         AND m.role = 'owner'
         AND m.is_active = true
         AND u.is_active = true
       ORDER BY m.created_at ASC
       LIMIT 1`,
      [tenantId]
    );

    const owner = ownerRes.rows[0];
    if (!owner) {
      return NextResponse.json(
        { error: { code: 'owner_not_found', message: 'Owner aktif untuk tenant ini tidak ditemukan.' } },
        { status: 404 }
      );
    }

    const ownerId = String(owner.id);
    const ownerEmail = owner.email ? String(owner.email) : null;
    const ownerUsername = owner.username ? String(owner.username) : null;

    const { rawToken, expiresAt } = await issuePasswordResetToken(db, {
      userId: ownerId,
      tenantId,
      requestedBy: 'platform_admin',
    });

    const baseUrl = resolvePublicAppUrl(req);
    const resetUrl = `${baseUrl}/reset-password?token=${encodeURIComponent(rawToken)}`;

    // Security invariant: never persist rawToken or resetUrl in audit metadata or logs.
    await logAudit({
      tenant_id: tenantId,
      user_id: ownerId,
      action: 'platform_reset_link_created',
      resource_type: 'password_reset_token',
      ip_address: getClientIp(req),
      user_agent: getUserAgent(req),
      status: 'success',
      metadata: {
        actor: 'platform_admin',
        requested_by: 'platform_admin',
        owner_hint: scrubIdentifierForLog(ownerEmail || ownerUsername || ownerId),
        expires_at: expiresAt.toISOString(),
      },
    });

    return NextResponse.json(
      {
        reset_url: resetUrl,
        expires_at: expiresAt.toISOString(),
        owner_email: ownerEmail,
        owner_username: ownerUsername,
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    console.error('Platform reset link error:', err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: { code: 'db_error', message: 'Gagal membuat tautan reset owner.' } },
      { status: 500 }
    );
  }
}
