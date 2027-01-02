import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { isOwnerRole, MANAGEMENT_ROLES, requireRole, resolveTenantContext } from '@/lib/rbac';
import { withTenantTransaction } from '@/lib/transaction';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { logAudit, getClientIp, getUserAgent } from '@/lib/audit-logger';
import { apiError, parseUuidParam } from '@/lib/api/response';

const patchSchema = z.object({
  action: z.enum(['mark_read', 'approve', 'reject']),
  resolution_note: z.string().trim().max(250).optional().default(''),
});

interface ProposalMetadata {
  operation?: 'create' | 'update' | 'toggle';
  target_scope?: 'product' | 'category';
  discount_id?: string | null;
  product_id?: string | null;
  target_category?: string | null;
  name?: string;
  value_type?: 'fixed' | 'percentage';
  discount_value?: number;
  is_active?: boolean;
  starts_at?: string | null;
  expires_at?: string | null;
}

/**
 * PATCH /api/notifications/[id]
 * Marks a notification read or atomically approves/rejects a pending discount proposal.
 */
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const forbidden = requireRole(req, MANAGEMENT_ROLES);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/notifications/[id]');
  if (rateLimited) return rateLimited;

  const { id: rawId } = await params;
  const id = parseUuidParam(rawId);
  if (!id) {
    return apiError('invalid_uuid', 'Format ID notifikasi tidak valid.', 400);
  }

  const userId = req.headers.get('x-user-id') ?? undefined;
  const userRole = req.headers.get('x-user-role');
  const writeScope = isOwnerRole(userRole)
    ? { tenantId: tenantCtx.tenantId, outletId: '' }
    : tenantCtx;

  try {
    const body = await req.json();
    const parsed = patchSchema.safeParse(body);
    if (!parsed.success) {
      return apiError('validation_error', parsed.error.issues[0]?.message || 'Aksi tidak valid.', 400);
    }

    const { action, resolution_note } = parsed.data;

    const result = await withTenantTransaction(writeScope, async client => {
      const curRes = await client.query<{
        id: string;
        outlet_id: string;
        category: string;
        approval_status: string;
        metadata: ProposalMetadata;
      }>(
        `SELECT id, outlet_id, category, approval_status, metadata
         FROM warung.owner_notifications
         WHERE id = $1
         FOR UPDATE`,
        [id]
      );
      if (curRes.rows.length === 0) {
        return { kind: 'not_found' as const };
      }
      const notif = curRes.rows[0];

      if (action === 'mark_read') {
        const upd = await client.query(
          `UPDATE warung.owner_notifications
           SET is_read = true
           WHERE id = $1
           RETURNING *`,
          [id]
        );
        return { kind: 'ok' as const, notification: upd.rows[0], discount: null };
      }

      if (notif.category !== 'discount_proposal' || notif.approval_status !== 'pending') {
        return {
          kind: 'conflict' as const,
          message: 'Notifikasi ini tidak dalam status menunggu persetujuan.',
        };
      }

      if (action === 'reject') {
        const upd = await client.query(
          `UPDATE warung.owner_notifications
           SET approval_status = 'rejected',
               is_read = true,
               resolved_by = $2,
               resolved_at = now(),
               resolution_note = $3
           WHERE id = $1
           RETURNING *`,
          [id, userId || null, resolution_note || null]
        );
        return { kind: 'ok' as const, notification: upd.rows[0], discount: null };
      }

      // action === 'approve' — apply product- or category-scoped discount atomically
      const meta = notif.metadata || {};
      const scope = meta.target_scope === 'category' ? 'category' : 'product';
      const productId = scope === 'product' ? parseUuidParam(meta.product_id ?? undefined) : null;
      const targetCategory = scope === 'category' ? (meta.target_category?.trim() || null) : null;

      if (
        (scope === 'product' && !productId) ||
        (scope === 'category' && !targetCategory) ||
        !meta.name ||
        !meta.value_type ||
        !Number.isFinite(Number(meta.discount_value))
      ) {
        return { kind: 'invalid_meta' as const, message: 'Data pengajuan diskon tidak lengkap.' };
      }

      const discountValue = Number(meta.discount_value);
      if (discountValue <= 0 || (meta.value_type === 'percentage' && discountValue > 100)) {
        return { kind: 'invalid_meta' as const, message: 'Nilai diskon pengajuan di luar batas aman.' };
      }

      const startsAtIso =
        meta.starts_at && !Number.isNaN(new Date(meta.starts_at).getTime())
          ? new Date(meta.starts_at).toISOString()
          : null;
      const expiresAtIso =
        meta.expires_at && !Number.isNaN(new Date(meta.expires_at).getTime())
          ? new Date(meta.expires_at).toISOString()
          : null;

      let appliedDiscount: Record<string, unknown> | null = null;
      const op = meta.operation || 'create';
      if (op === 'create') {
        const ins = await client.query(
          `INSERT INTO warung.discounts
             (tenant_id, outlet_id, name, discount_type, value_type, discount_value, product_id, target_category, min_purchase_amount, is_active, starts_at, expires_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 0, $9, $10, $11)
           RETURNING id, name, discount_type, value_type, discount_value::float AS discount_value,
                     product_id, target_category, is_active, starts_at, expires_at`,
          [
            tenantCtx.tenantId,
            notif.outlet_id,
            meta.name,
            scope,
            meta.value_type,
            discountValue,
            productId,
            targetCategory,
            meta.is_active !== false,
            startsAtIso,
            expiresAtIso,
          ]
        );
        appliedDiscount = ins.rows[0];
      } else {
        const discountId = parseUuidParam(meta.discount_id);
        if (!discountId) {
          return { kind: 'invalid_meta' as const, message: 'ID diskon target tidak valid.' };
        }
        const updDisc = await client.query(
          `UPDATE warung.discounts
           SET name = $1,
               value_type = $2,
               discount_value = $3,
               is_active = $4,
               starts_at = $5,
               expires_at = $6,
               updated_at = now()
           WHERE id = $7 AND discount_type = $8
           RETURNING id, name, discount_type, value_type, discount_value::float AS discount_value,
                     product_id, target_category, is_active, starts_at, expires_at`,
          [
            meta.name,
            meta.value_type,
            discountValue,
            meta.is_active !== false,
            startsAtIso,
            expiresAtIso,
            discountId,
            scope,
          ]
        );
        if (updDisc.rows.length === 0) {
          return { kind: 'conflict' as const, message: 'Diskon target sudah dihapus atau berubah.' };
        }
        appliedDiscount = updDisc.rows[0];
      }

      const updNotif = await client.query(
        `UPDATE warung.owner_notifications
         SET approval_status = 'approved',
             is_read = true,
             resolved_by = $2,
             resolved_at = now(),
             resolution_note = $3
         WHERE id = $1
         RETURNING *`,
        [id, userId || null, resolution_note || null]
      );

      return { kind: 'ok' as const, notification: updNotif.rows[0], discount: appliedDiscount };
    });

    if (result.kind === 'not_found') return apiError('not_found', 'Notifikasi tidak ditemukan.', 404);
    if (result.kind === 'conflict') return apiError('conflict', result.message, 409);
    if (result.kind === 'invalid_meta') return apiError('validation_error', result.message, 400);

    if (action === 'approve' || action === 'reject') {
      void logAudit({
        tenant_id: tenantCtx.tenantId,
        user_id: userId,
        action: action === 'approve' ? 'discount_proposal_approve' : 'discount_proposal_reject',
        resource_type: 'owner_notification',
        resource_id: id,
        ip_address: getClientIp(req),
        user_agent: getUserAgent(req),
        status: 'success',
        metadata: { resolution_note: resolution_note || null },
      });
    }

    return NextResponse.json({
      ok: true,
      notification: result.notification,
      discount: result.discount,
    });
  } catch (err) {
    console.error('notifications PATCH error:', err);
    return apiError('internal_error', 'Gagal memproses notifikasi.', 500);
  }
}
