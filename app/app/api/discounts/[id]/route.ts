import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireRole, resolveTenantContext } from '@/lib/rbac';
import { tenantQuery, withTenantTransaction } from '@/lib/transaction';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { apiError, parseUuidParam } from '@/lib/api/response';

const discountUpdateSchema = z.object({
  name: z.string().trim().min(1, 'Nama diskon wajib diisi').max(120).optional(),
  discount_type: z.enum(['global', 'product']).optional(),
  value_type: z.enum(['fixed', 'percentage']).optional(),
  discount_value: z.number().finite().positive('Nilai diskon harus lebih besar dari 0').optional(),
  product_id: z.string().uuid().nullable().optional(),
  min_purchase_amount: z.number().finite().nonnegative().optional(),
  is_active: z.boolean().optional(),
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
      const finalProductId = 'product_id' in updates ? updates.product_id : current.product_id;

      if (finalType === 'product' && !finalProductId) {
        return { kind: 'validation' as const, message: 'Diskon produk wajib menentukan produk.' };
      }
      if (finalValueType === 'percentage' && finalValue > 100) {
        return { kind: 'validation' as const, message: 'Diskon persentase maksimal 100%.' };
      }

      const setClauses: string[] = [];
      const values: unknown[] = [];
      let idx = 1;

      for (const [key, value] of Object.entries(updates)) {
        if (value !== undefined) {
          setClauses.push(`${key} = $${idx}`);
          if (key === 'product_id' && finalType === 'global') {
            values.push(null);
          } else {
            values.push(value);
          }
          idx++;
        }
      }

      if (setClauses.length === 0) {
        return { kind: 'bad_request' as const, message: 'Tidak ada perubahan yang dikirim.' };
      }

      values.push(id);
      const query = `
        UPDATE warung.discounts
        SET ${setClauses.join(', ')}, updated_at = NOW()
        WHERE id = $${idx}
        RETURNING id, name, discount_type, value_type, discount_value::float as discount_value, product_id, min_purchase_amount::float as min_purchase_amount, is_active
      `;

      const { rows } = await client.query(query, values);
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
