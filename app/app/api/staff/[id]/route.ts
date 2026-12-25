import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, requireRole } from '@/lib/rbac';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { validateStaffPassword, validateStaffUpdateInput, type ManageableStaffRole } from '@/lib/staff-validation';
import { getClientIp, getUserAgent, logAudit } from '@/lib/audit-logger';
import { withTenantTransaction } from '@/lib/transaction';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * PATCH /api/staff/[id]
 * Updates staff name/role/status or resets PIN strictly within the caller's tenant (owner-only).
 * Prevents self-deactivation/self-demotion and revokes active sessions on security-sensitive changes.
 */
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { errorResponse, userId, tenantContext } = requireAuth(req);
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
    const txResult = await withTenantTransaction(tenantContext, async client => {
      // Strictly verify the target staff member belongs to this tenant (RLS + explicit join)
      const existing = await client.query(
        `SELECT u.id, u.username, m.role, m.is_active, m.outlet_id
         FROM core.tenant_memberships m
         JOIN core.users u ON u.id = m.user_id
         WHERE m.tenant_id = $1 AND m.user_id = $2
         LIMIT 1`,
        [tenantContext.tenantId, id]
      );
      if (existing.rows.length === 0) {
        return { kind: 'not_found' as const };
      }

      const currentRow = existing.rows[0] as {
        id: string;
        username: string;
        role: string;
        is_active: boolean;
        outlet_id: string | null;
      };
      const effectiveRole = patch.role ?? currentRow.role;
      const effectiveOutletId =
        patch.outlet_id !== undefined ? patch.outlet_id : currentRow.outlet_id;

      if (effectiveRole !== 'owner' && !effectiveOutletId) {
        return {
          kind: 'validation_error' as const,
          error: 'Kasir dan Staf Gudang wajib ditempatkan pada cabang tertentu.',
        };
      }

      if (patch.pin !== undefined) {
        const pinError = validateStaffPassword(patch.pin, effectiveRole as ManageableStaffRole);
        if (pinError) {
          return { kind: 'validation_error' as const, error: pinError };
        }
      }

      if (patch.outlet_id !== undefined && patch.outlet_id !== null) {
        const outletCheck = await client.query(
          `SELECT id
           FROM core.outlets
           WHERE id = $1 AND tenant_id = $2 AND is_active = true
           LIMIT 1`,
          [patch.outlet_id, tenantContext.tenantId]
        );
        if (outletCheck.rows.length === 0) {
          return {
            kind: 'validation_error' as const,
            error: 'Cabang yang dipilih tidak ditemukan atau tidak aktif.',
          };
        }
      }

      const outletChanged =
        patch.outlet_id !== undefined && patch.outlet_id !== currentRow.outlet_id;
      const roleChanged = patch.role !== undefined && patch.role !== currentRow.role;
      const shouldRevokeSessions =
        patch.pin !== undefined ||
        roleChanged ||
        outletChanged ||
        patch.is_active === false;

      const userSetClauses: string[] = [];
      const userValues: unknown[] = [];

      if (patch.full_name !== undefined) {
        userValues.push(patch.full_name);
        userSetClauses.push(`full_name = $${userValues.length}`);
      }
      if (patch.role !== undefined) {
        userValues.push(patch.role);
        userSetClauses.push(`role = $${userValues.length}`);
      }
      if (patch.is_active !== undefined) {
        userValues.push(patch.is_active);
        userSetClauses.push(`is_active = $${userValues.length}`);
      }
      if (patch.pin !== undefined) {
        userValues.push(patch.pin);
        userSetClauses.push(`pin_hash = crypt($${userValues.length}, gen_salt('bf', 10))`);
      }

      if (userSetClauses.length > 0) {
        userValues.push(id);
        await client.query(
          `UPDATE core.users
           SET ${userSetClauses.join(', ')}, updated_at = NOW()
           WHERE id = $${userValues.length}`,
          userValues
        );
      }

      const membershipSetClauses: string[] = [];
      const membershipValues: unknown[] = [];
      if (patch.role !== undefined) {
        membershipValues.push(patch.role);
        membershipSetClauses.push(`role = $${membershipValues.length}`);
      }
      if (patch.is_active !== undefined) {
        membershipValues.push(patch.is_active);
        membershipSetClauses.push(`is_active = $${membershipValues.length}`);
      }
      if (patch.outlet_id !== undefined) {
        membershipValues.push(patch.outlet_id);
        membershipSetClauses.push(`outlet_id = $${membershipValues.length}`);
      }
      if (membershipSetClauses.length > 0) {
        membershipValues.push(tenantContext.tenantId, id);
        await client.query(
          `UPDATE core.tenant_memberships
           SET ${membershipSetClauses.join(', ')}, updated_at = NOW()
           WHERE tenant_id = $${membershipValues.length - 1} AND user_id = $${membershipValues.length}`,
          membershipValues
        );
      }

      if (shouldRevokeSessions && id !== userId) {
        await client.query(
          'DELETE FROM core.sessions WHERE user_id = $1 AND tenant_id = $2',
          [id, tenantContext.tenantId]
        );
      } else if (patch.pin !== undefined && id === userId) {
        await client.query(
          'DELETE FROM core.sessions WHERE user_id = $1 AND tenant_id = $2',
          [id, tenantContext.tenantId]
        );
      }

      const hydrated = await client.query(
        `SELECT
           u.id,
           u.username,
           u.full_name,
           m.role,
           (u.is_active AND m.is_active) AS is_active,
           m.outlet_id,
           o.name AS outlet_name,
           u.created_at,
           u.updated_at
         FROM core.tenant_memberships m
         JOIN core.users u ON u.id = m.user_id
         LEFT JOIN core.outlets o ON o.id = m.outlet_id AND o.tenant_id = m.tenant_id
         WHERE m.tenant_id = $1 AND m.user_id = $2
         LIMIT 1`,
        [tenantContext.tenantId, id]
      );

      return {
        kind: 'ok' as const,
        staff: hydrated.rows[0],
        sessionsRevoked: shouldRevokeSessions && (id !== userId || patch.pin !== undefined),
      };
    });

    if (txResult.kind === 'not_found') {
      return NextResponse.json({ error: 'Akun karyawan tidak ditemukan.' }, { status: 404 });
    }
    if (txResult.kind === 'validation_error') {
      return NextResponse.json({ error: txResult.error }, { status: 400 });
    }

    await logAudit({
      tenant_id: tenantContext.tenantId,
      user_id: userId,
      action: 'staff_update',
      resource_type: 'user',
      resource_id: id,
      ip_address: getClientIp(req),
      user_agent: getUserAgent(req),
      metadata: {
        updated_fields: Object.keys(patch).map(k => (k === 'pin' ? 'pin_reset' : k)),
        sessions_revoked: txResult.sessionsRevoked,
      },
      status: 'success',
    });

    return NextResponse.json({ staff: txResult.staff });
  } catch (err) {
    console.error('staff PATCH error:', err);
    return NextResponse.json({ error: 'Gagal memperbarui akun karyawan.' }, { status: 500 });
  }
}
