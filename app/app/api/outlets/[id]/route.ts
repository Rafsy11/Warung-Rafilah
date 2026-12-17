import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, requireRole } from '@/lib/rbac';
import { withTenantTransaction } from '@/lib/transaction';
import { apiError, parseUuidParam } from '@/lib/api/response';
import { updateOutletSchema, validateRequest } from '@/lib/validation';
import { logAudit, getClientIp, getUserAgent } from '@/lib/audit-logger';

const OUTLET_RETURNING_FIELDS = `
  id,
  tenant_id,
  name,
  subtitle,
  address,
  phone,
  print_mode,
  receipt_paper_width,
  auto_print_receipt,
  split_payment_enabled,
  transfer_payment_enabled,
  is_default,
  is_active,
  created_at,
  updated_at
`;

/**
 * Updates metadata or active state of an existing outlet belonging to the owner's tenant.
 */
export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { errorResponse, userId, tenantContext } = requireAuth(req);
  if (errorResponse) return errorResponse;
  const roleError = requireRole(req, ['owner']);
  if (roleError) return roleError;

  const { id } = await context.params;
  const outletId = parseUuidParam(id);
  if (!outletId) {
    return apiError('invalid_id', 'ID cabang tidak valid.', 400);
  }

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return apiError('invalid_json', 'Format permintaan tidak valid.', 400);
  }

  const validation = validateRequest(updateOutletSchema, rawBody);
  if (!validation.success) {
    return apiError('validation_error', validation.error, 400);
  }

  const patch = validation.data;

  try {
    const outcome = await withTenantTransaction(tenantContext, async client => {
      const existingRes = await client.query<{ id: string; is_default: boolean; is_active: boolean }>(
        'SELECT id, is_default, is_active FROM core.outlets WHERE id = $1 FOR UPDATE',
        [outletId]
      );
      const existing = existingRes.rows[0];
      if (!existing) {
        return { kind: 'not_found' as const };
      }

      if (existing.is_default && patch.is_active === false) {
        return { kind: 'cannot_deactivate_default' as const };
      }

      const sets: string[] = ['updated_at = NOW()'];
      const vals: unknown[] = [];

      if (patch.name !== undefined) {
        vals.push(patch.name);
        sets.push(`name = $${vals.length}`);
      }
      if (patch.subtitle !== undefined) {
        vals.push(patch.subtitle);
        sets.push(`subtitle = $${vals.length}`);
      }
      if (patch.address !== undefined) {
        vals.push(patch.address);
        sets.push(`address = $${vals.length}`);
      }
      if (patch.phone !== undefined) {
        vals.push(patch.phone);
        sets.push(`phone = $${vals.length}`);
      }
      if (patch.is_active !== undefined) {
        vals.push(patch.is_active);
        sets.push(`is_active = $${vals.length}`);
      }

      vals.push(outletId);
      const updated = await client.query(
        `UPDATE core.outlets
         SET ${sets.join(', ')}
         WHERE id = $${vals.length}
         RETURNING ${OUTLET_RETURNING_FIELDS}`,
        vals
      );

      return { kind: 'updated' as const, outlet: updated.rows[0] };
    });

    if (outcome.kind === 'not_found') {
      return apiError('not_found', 'Cabang tidak ditemukan.', 404);
    }
    if (outcome.kind === 'cannot_deactivate_default') {
      return apiError(
        'cannot_deactivate_default_outlet',
        'Cabang utama tidak dapat dinonaktifkan.',
        400
      );
    }

    void logAudit({
      tenant_id: tenantContext.tenantId,
      user_id: userId,
      action: 'outlet_update',
      resource_type: 'outlet',
      resource_id: outletId,
      ip_address: getClientIp(req),
      user_agent: getUserAgent(req),
      status: 'success',
      metadata: { fields: Object.keys(patch) },
    });

    return NextResponse.json({ outlet: outcome.outlet });
  } catch (err) {
    console.error('PATCH /api/outlets/[id] error:', err instanceof Error ? err.message : err);
    return apiError('internal_error', 'Gagal memperbarui cabang.', 500);
  }
}
