import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireAuth, requireRole } from '@/lib/rbac';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { validateStaffUpdateInput } from '@/lib/staff-validation';
import { getClientIp, getUserAgent, logAudit } from '@/lib/audit-logger';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * PATCH /api/staff/[id]
 * Updates staff name/role/status or resets PIN (owner-only).
 * Prevents self-deactivation/self-demotion and revokes active sessions on security-sensitive changes.
 */
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { errorResponse, userId } = requireAuth(req);
  if (errorResponse) return errorResponse;

  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/staff/[id]');
  if (rateLimited) return rateLimited;

  const { id } = await params;
  if (!UUID_REGEX.test(id)) {
    return NextResponse.json({ error: 'ID karyawan tidak valid.' }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Format JSON tidak valid.' }, { status: 400 });
  }

  const validation = validateStaffUpdateInput(body);
  if (!validation.valid || !validation.patch) {
    return NextResponse.json({ error: validation.error || 'Input tidak valid.' }, { status: 400 });
  }

  const { patch } = validation;

  if (id === userId) {
    if (patch.is_active === false) {
      return NextResponse.json({ error: 'Anda tidak dapat menonaktifkan akun Anda sendiri.' }, { status: 400 });
    }
    if (patch.role && patch.role !== 'owner') {
      return NextResponse.json({ error: 'Anda tidak dapat menurunkan role akun Anda sendiri.' }, { status: 400 });
    }
  }

  try {
    const existing = await db.query('SELECT id, username, role, is_active FROM core.users WHERE id = $1', [id]);
    if (existing.rows.length === 0) {
      return NextResponse.json({ error: 'Akun karyawan tidak ditemukan.' }, { status: 404 });
    }

    const setClauses: string[] = [];
    const values: unknown[] = [];

    if (patch.full_name !== undefined) {
      values.push(patch.full_name);
      setClauses.push(`full_name = $${values.length}`);
    }
    if (patch.role !== undefined) {
      values.push(patch.role);
      setClauses.push(`role = $${values.length}`);
    }
    if (patch.is_active !== undefined) {
      values.push(patch.is_active);
      setClauses.push(`is_active = $${values.length}`);
    }
    if (patch.pin !== undefined) {
      values.push(patch.pin);
      setClauses.push(`pin_hash = crypt($${values.length}, gen_salt('bf', 10))`);
    }

    values.push(id);
    const { rows } = await db.query(
      `UPDATE core.users
       SET ${setClauses.join(', ')}, updated_at = NOW()
       WHERE id = $${values.length}
       RETURNING id, username, full_name, role, is_active, created_at, updated_at`,
      values
    );

    // Revoke active sessions immediately whenever PIN, role, or active status changes
    const shouldRevokeSessions =
      patch.pin !== undefined || patch.role !== undefined || patch.is_active === false;
    if (shouldRevokeSessions) {
      await db.query('DELETE FROM core.sessions WHERE user_id = $1', [id]);
    }

    await logAudit({
      user_id: userId || undefined,
      action: 'staff_update',
      resource_type: 'user',
      resource_id: id,
      ip_address: getClientIp(req),
      user_agent: getUserAgent(req),
      metadata: {
        updated_fields: Object.keys(patch).map(k => (k === 'pin' ? 'pin_reset' : k)),
        sessions_revoked: shouldRevokeSessions,
      },
      status: 'success',
    });

    return NextResponse.json({ staff: rows[0] });
  } catch (err) {
    console.error('staff PATCH error:', err);
    return NextResponse.json({ error: 'Gagal memperbarui akun karyawan.' }, { status: 500 });
  }
}
