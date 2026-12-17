import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { z } from 'zod';
import { requireRole } from '@/lib/rbac';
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

    const curRes = await db.query('SELECT * FROM warung.discounts WHERE id = $1', [id]);
    if (curRes.rows.length === 0) {
      return apiError('not_found', 'Diskon tidak ditemukan.', 404);
    }
    const current = curRes.rows[0];

    const updates = parsed.data;
    const finalType = updates.discount_type ?? current.discount_type;
    const finalValueType = updates.value_type ?? current.value_type;
    const finalValue = updates.discount_value ?? Number(current.discount_value);
    const finalProductId = 'product_id' in updates ? updates.product_id : current.product_id;

    if (finalType === 'product' && !finalProductId) {
      return apiError('validation_error', 'Diskon produk wajib menentukan produk.', 400);
    }
    if (finalValueType === 'percentage' && finalValue > 100) {
      return apiError('validation_error', 'Diskon persentase maksimal 100%.', 400);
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
      return apiError('bad_request', 'Tidak ada perubahan yang dikirim.', 400);
    }

    values.push(id);
    const query = `
      UPDATE warung.discounts
      SET ${setClauses.join(', ')}, updated_at = NOW()
      WHERE id = $${idx}
      RETURNING id, name, discount_type, value_type, discount_value::float as discount_value, product_id, min_purchase_amount::float as min_purchase_amount, is_active
    `;

    const { rows } = await db.query(query, values);
    return NextResponse.json({ success: true, discount: rows[0] });
  } catch (err) {
    console.error('discounts PUT error:', err);
    return apiError('internal_error', 'Gagal memperbarui diskon.', 500);
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/discounts/[id]');
  if (rateLimited) return rateLimited;

  const { id: rawId } = await params;
  const id = parseUuidParam(rawId);
  if (!id) {
    return apiError('invalid_uuid', 'Format ID diskon tidak valid.', 400);
  }

  try {
    const { rows } = await db.query('DELETE FROM warung.discounts WHERE id = $1 RETURNING id', [id]);
    if (rows.length === 0) {
      return apiError('not_found', 'Diskon tidak ditemukan.', 404);
    }
    return NextResponse.json({ success: true, message: 'Diskon berhasil dihapus.' });
  } catch (err) {
    console.error('discounts DELETE error:', err);
    return apiError('internal_error', 'Gagal menghapus diskon.', 500);
  }
}
