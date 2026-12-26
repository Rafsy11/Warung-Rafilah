import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireRole, resolveTenantContext } from '@/lib/rbac';
import { tenantQuery, withTenantTransaction } from '@/lib/transaction';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { apiError, parseUuidParam } from '@/lib/api/response';

function parseOptionalTimestamp(raw: string | null | undefined): string | null | 'invalid' {
  if (raw === null || raw === undefined || raw.trim() === '') return null;
  const parsed = new Date(raw.trim());
  if (Number.isNaN(parsed.getTime())) return 'invalid';
  return parsed.toISOString();
}

const discountUpdateSchema = z.object({
  name: z.string().trim().min(1, 'Nama diskon wajib diisi').max(120).optional(),
  discount_type: z.enum(['global', 'product', 'category']).optional(),
  value_type: z.enum(['fixed', 'percentage']).optional(),
  discount_value: z.number().finite().positive('Nilai diskon harus lebih besar dari 0').optional(),
  product_id: z.string().uuid().nullable().optional(),
  target_category: z.string().trim().max(50).nullable().optional(),
  min_purchase_amount: z.number().finite().nonnegative().optional(),
  is_active: z.boolean().optional(),
  starts_at: z.string().nullable().optional(),
  expires_at: z.string().nullable().optional(),
});

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/discounts/[id]');
  if (rateLimited) return rateLimited;

  const { id: rawId } = await params;
  const id = parseUuidParam(rawId);
  if (!id) {
    return apiError('invalid_uuid', 'Format ID diskon tidak valid.', 400);
  }

  try {
    const body = await req.json();
    const parsed = discountUpdateSchema.safeParse(body);

    if (!parsed.success) {
      return apiError(
        'validation_error',
        parsed.error.issues[0]?.message || 'Data diskon tidak valid.',
        400,
        { issues: parsed.error.issues }
      );
    }

    const result = await withTenantTransaction(tenantCtx, async client => {
      const curRes = await client.query('SELECT * FROM warung.discounts WHERE id = $1 FOR UPDATE', [id]);
      if (curRes.rows.length === 0) {
        return { kind: 'not_found' as const };
      }
      const current = curRes.rows[0];

      const updates = parsed.data;
      const finalType = updates.discount_type ?? current.discount_type;
      const finalValueType = updates.value_type ?? current.value_type;
      const finalValue = updates.discount_value ?? Number(current.discount_value);
      const finalProductId =
        finalType === 'product'
          ? ('product_id' in updates ? updates.product_id : current.product_id)
          : null;
      const finalCategory =
        finalType === 'category'
          ? (('target_category' in updates ? updates.target_category : current.target_category)?.trim() || null)
          : null;
      const rawStart = 'starts_at' in updates ? updates.starts_at : (current.starts_at ? new Date(current.starts_at).toISOString() : null);
      const rawEnd = 'expires_at' in updates ? updates.expires_at : (current.expires_at ? new Date(current.expires_at).toISOString() : null);
      const finalStart = parseOptionalTimestamp(rawStart);
      const finalEnd = parseOptionalTimestamp(rawEnd);

      if (finalType === 'product' && !finalProductId) {
        return { kind: 'validation' as const, message: 'Diskon produk wajib menentukan produk.' };
      }
      if (finalType === 'category' && !finalCategory) {
        return { kind: 'validation' as const, message: 'Diskon kategori wajib memilih kategori produk.' };
      }
      if (finalValueType === 'percentage' && finalValue > 100) {
        return { kind: 'validation' as const, message: 'Diskon persentase maksimal 100%.' };
      }
      if (finalStart === 'invalid' || finalEnd === 'invalid') {
        return { kind: 'validation' as const, message: 'Format tanggal masa berlaku tidak valid.' };
      }
      if (finalStart && finalEnd && new Date(finalEnd).getTime() <= new Date(finalStart).getTime()) {
        return { kind: 'validation' as const, message: 'Tanggal berakhir harus lebih lambat dari tanggal mulai.' };
      }

      if (Object.keys(updates).length === 0) {
        return { kind: 'bad_request' as const, message: 'Tidak ada perubahan yang dikirim.' };
      }

      const finalName = updates.name ?? current.name;
      const finalMinPurchase =
        finalType === 'global'
          ? (updates.min_purchase_amount ?? Number(current.min_purchase_amount ?? 0))
          : 0;
      const finalIsActive = updates.is_active ?? Boolean(current.is_active);

      const { rows } = await client.query(
        `UPDATE warung.discounts
         SET name = $1,
             discount_type = $2,
             value_type = $3,
             discount_value = $4,
             product_id = $5,
             target_category = $6,
             min_purchase_amount = $7,
             is_active = $8,
             starts_at = $9,
             expires_at = $10,
             updated_at = NOW()
         WHERE id = $11
         RETURNING id, name, discount_type, value_type, discount_value::float as discount_value,
                   product_id, target_category, min_purchase_amount::float as min_purchase_amount,
                   is_active, starts_at, expires_at`,
        [
          finalName,
          finalType,
          finalValueType,
          finalValue,
          finalProductId,
          finalCategory,
          finalMinPurchase,
          finalIsActive,
          finalStart,
          finalEnd,
          id,
        ]
      );
      return { kind: 'ok' as const, discount: rows[0] };
    });

    if (result.kind === 'not_found') return apiError('not_found', 'Diskon tidak ditemukan.', 404);
    if (result.kind === 'validation') return apiError('validation_error', result.message, 400);
    if (result.kind === 'bad_request') return apiError('bad_request', result.message, 400);
    return NextResponse.json({ success: true, discount: result.discount });
  } catch (err) {
    console.error('discounts PUT error:', err);
    return apiError('internal_error', 'Gagal memperbarui diskon.', 500);
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/discounts/[id]');
  if (rateLimited) return rateLimited;

  const { id: rawId } = await params;
  const id = parseUuidParam(rawId);
  if (!id) {
    return apiError('invalid_uuid', 'Format ID diskon tidak valid.', 400);
  }

  try {
    const { rows } = await tenantQuery(
      tenantCtx,
      'DELETE FROM warung.discounts WHERE id = $1 RETURNING id',
      [id],
      { lock: true }
    );
    if (rows.length === 0) {
      return apiError('not_found', 'Diskon tidak ditemukan.', 404);
    }
    return NextResponse.json({ success: true, message: 'Diskon berhasil dihapus.' });
  } catch (err) {
    console.error('discounts DELETE error:', err);
    return apiError('internal_error', 'Gagal menghapus diskon.', 500);
  }
}
