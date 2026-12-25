import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireRole, resolveTenantContext } from '@/lib/rbac';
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
  discount_id?: string | null;
  product_id?: string;
  name?: string;
  value_type?: 'fixed' | 'percentage';
  discount_value?: number;
  is_active?: boolean;
}

/**
 * PATCH /api/notifications/[id]
 * Marks a notification read or atomically approves/rejects a pending discount proposal.
 */
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const forbidden = requireRole(req, ['owner']);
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

  try {
    const body = await req.json();
    const parsed = patchSchema.safeParse(body);
    if (!parsed.success) {
      return apiError('validation_error', parsed.error.issues[0]?.message || 'Aksi tidak valid.', 400);
    }

    const { action, resolution_note } = parsed.data;

    const result = await withTenantTransaction(tenantCtx, async client => {
      const curRes = await client.query<{
        id: string;
        category: string;
        approval_status: string;
        metadata: ProposalMetadata;
      }>(
        `SELECT id, category, approval_status, metadata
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

      // action === 'approve' — strictly apply product-scoped discount atomically
      const meta = notif.metadata || {};
      const productId = parseUuidParam(meta.product_id);
      if (!productId || !meta.name || !meta.value_type || !Number.isFinite(Number(meta.discount_value))) {
        return { kind: 'invalid_meta' as const, message: 'Data pengajuan diskon tidak lengkap.' };
      }

      const discountValue = Number(meta.discount_value);
      if (discountValue <= 0 || (meta.value_type === 'percentage' && discountValue > 100)) {
        return { kind: 'invalid_meta' as const, message: 'Nilai diskon pengajuan di luar batas aman.' };
      }

      let appliedDiscount: Record<string, unknown> | null = null;
      const op = meta.operation || 'create';
      if (op === 'create') {
        const ins = await client.query(
          `INSERT INTO warung.discounts
             (name, discount_type, value_type, discount_value, product_id, min_purchase_amount, is_active)
           VALUES ($1, 'product', $2, $3, $4, 0, $5)
           RETURNING id, name, discount_type, value_type, discount_value::float AS discount_value, product_id, is_active`,
          [meta.name, meta.value_type, discountValue, productId, meta.is_active !== false]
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
               updated_at = now()
           WHERE id = $5 AND discount_type = 'product' AND product_id = $6
           RETURNING id, name, discount_type, value_type, discount_value::float AS discount_value, product_id, is_active`,
          [meta.name, meta.value_type, discountValue, meta.is_active !== false, discountId, productId]
        );
        if (updDisc.rows.length === 0) {
          return { kind: 'conflict' as const, message: 'Diskon produk target sudah dihapus atau berubah.' };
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
