import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireRole, resolveTenantContext } from '@/lib/rbac';
import { tenantQuery, withTenantTransaction } from '@/lib/transaction';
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
  const forbidden = requireRole(req, ['owner', 'cashier', 'warehouse']);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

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

    const { rows } = await tenantQuery(tenantCtx, query, [], { readOnly: true });
    return NextResponse.json({ items: rows });
  } catch (err) {
    console.error('discounts GET error:', err);
    return apiError('internal_error', 'Gagal memuat daftar diskon.', 500);
  }
}

export async function POST(req: NextRequest) {
  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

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

    const created = await withTenantTransaction(tenantCtx, async client => {
      if (discount_type === 'product' && product_id) {
        const prodCheck = await client.query('SELECT id FROM warung.products WHERE id = $1', [product_id]);
        if (prodCheck.rows.length === 0) return null;
      }
      const { rows } = await client.query(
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
      return rows[0];
    });
    if (!created) {
      return apiError('not_found', 'Produk untuk diskon tidak ditemukan.', 404);
    }

    return NextResponse.json({ success: true, discount: created }, { status: 201 });
  } catch (err) {
    console.error('discounts POST error:', err);
    return apiError('internal_error', 'Gagal menyimpan diskon baru.', 500);
  }
}
