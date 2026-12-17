import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { z } from 'zod';
import { requireRole } from '@/lib/rbac';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { apiError } from '@/lib/api/response';

const discountSchema = z
  .object({
    name: z.string().trim().min(1, 'Nama diskon wajib diisi').max(120),
    discount_type: z.enum(['global', 'product']),
    value_type: z.enum(['fixed', 'percentage']),
    discount_value: z.number().finite().positive('Nilai diskon harus lebih besar dari 0'),
    product_id: z.string().uuid().nullable().optional(),
    min_purchase_amount: z.number().finite().nonnegative().optional().default(0),
    is_active: z.boolean().optional().default(true),
  })
  .superRefine((val, ctx) => {
    if (val.value_type === 'percentage' && val.discount_value > 100) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['discount_value'],
        message: 'Diskon persentase maksimal 100%.',
      });
    }
    if (val.discount_type === 'product' && !val.product_id) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['product_id'],
        message: 'Diskon produk wajib menentukan produk.',
      });
    }
  });

export async function GET(req: NextRequest) {
  const forbidden = requireRole(req, ['owner', 'cashier']);
  if (forbidden) return forbidden;

  try {
    const { searchParams } = req.nextUrl;
    const activeOnly = searchParams.get('active') === 'true';

    let query = `
      SELECT d.id, d.name, d.discount_type, d.value_type, d.discount_value::float as discount_value,
             d.product_id, d.min_purchase_amount::float as min_purchase_amount, d.is_active, d.created_at,
             p.name as product_name, p.barcode as product_barcode
      FROM warung.discounts d
      LEFT JOIN warung.products p ON d.product_id = p.id
    `;

    if (activeOnly) {
      query += ` WHERE d.is_active = true`;
    }

    query += ` ORDER BY d.created_at DESC LIMIT 200`;

    const { rows } = await db.query(query);
    return NextResponse.json({ items: rows });
  } catch (err) {
    console.error('discounts GET error:', err);
    return apiError('internal_error', 'Gagal memuat daftar diskon.', 500);
  }
}

export async function POST(req: NextRequest) {
  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/discounts');
  if (rateLimited) return rateLimited;

  try {
    const body = await req.json();
    const parsed = discountSchema.safeParse(body);

    if (!parsed.success) {
      return apiError(
        'validation_error',
        parsed.error.issues[0]?.message || 'Data diskon tidak valid.',
        400,
        { issues: parsed.error.issues }
      );
    }

    const { name, discount_type, value_type, discount_value, product_id, min_purchase_amount, is_active } = parsed.data;

    const { rows } = await db.query(
      `INSERT INTO warung.discounts (name, discount_type, value_type, discount_value, product_id, min_purchase_amount, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, name, discount_type, value_type, discount_value::float as discount_value, product_id, min_purchase_amount::float as min_purchase_amount, is_active`,
      [
        name,
        discount_type,
        value_type,
        discount_value,
        discount_type === 'product' ? product_id : null,
        discount_type === 'global' ? min_purchase_amount : 0,
        is_active,
      ]
    );

    return NextResponse.json({ success: true, discount: rows[0] }, { status: 201 });
  } catch (err) {
    console.error('discounts POST error:', err);
    return apiError('internal_error', 'Gagal menyimpan diskon baru.', 500);
  }
}
