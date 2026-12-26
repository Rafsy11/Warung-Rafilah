import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireRole, resolveTenantContext } from '@/lib/rbac';
import { tenantQuery, withTenantTransaction } from '@/lib/transaction';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { apiError } from '@/lib/api/response';

function parseOptionalTimestamp(raw: string | null | undefined): string | null | 'invalid' {
  if (raw === null || raw === undefined || raw.trim() === '') return null;
  const parsed = new Date(raw.trim());
  if (Number.isNaN(parsed.getTime())) return 'invalid';
  return parsed.toISOString();
}

const discountSchema = z
  .object({
    name: z.string().trim().min(1, 'Nama diskon wajib diisi').max(120),
    discount_type: z.enum(['global', 'product', 'category']),
    value_type: z.enum(['fixed', 'percentage']),
    discount_value: z.number().finite().positive('Nilai diskon harus lebih besar dari 0'),
    product_id: z.string().uuid().nullable().optional(),
    target_category: z.string().trim().max(50).nullable().optional(),
    min_purchase_amount: z.number().finite().nonnegative().optional().default(0),
    is_active: z.boolean().optional().default(true),
    starts_at: z.string().nullable().optional(),
    expires_at: z.string().nullable().optional(),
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
    if (val.discount_type === 'category' && !val.target_category?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['target_category'],
        message: 'Diskon kategori wajib memilih kategori produk.',
      });
    }
    const startIso = parseOptionalTimestamp(val.starts_at);
    const endIso = parseOptionalTimestamp(val.expires_at);
    if (startIso === 'invalid') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['starts_at'],
        message: 'Tanggal mulai berlaku tidak valid.',
      });
    }
    if (endIso === 'invalid') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['expires_at'],
        message: 'Tanggal berakhir diskon tidak valid.',
      });
    }
    if (startIso && startIso !== 'invalid' && endIso && endIso !== 'invalid') {
      if (new Date(endIso).getTime() <= new Date(startIso).getTime()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['expires_at'],
          message: 'Tanggal berakhir harus lebih lambat dari tanggal mulai.',
        });
      }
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
             d.product_id, d.target_category, d.min_purchase_amount::float as min_purchase_amount,
             d.is_active, d.starts_at, d.expires_at, d.created_at,
             p.name as product_name, p.barcode as product_barcode
      FROM warung.discounts d
      LEFT JOIN warung.products p ON d.product_id = p.id
    `;

    if (activeOnly) {
      query += ` WHERE d.is_active = true
                 AND (d.starts_at IS NULL OR d.starts_at <= NOW())
                 AND (d.expires_at IS NULL OR d.expires_at >= NOW())`;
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

    const {
      name,
      discount_type,
      value_type,
      discount_value,
      product_id,
      target_category,
      min_purchase_amount,
      is_active,
      starts_at,
      expires_at,
    } = parsed.data;

    const startsAtIso = parseOptionalTimestamp(starts_at);
    const expiresAtIso = parseOptionalTimestamp(expires_at);
    const normalizedStartsAt = startsAtIso === 'invalid' ? null : startsAtIso;
    const normalizedExpiresAt = expiresAtIso === 'invalid' ? null : expiresAtIso;
    const normalizedCategory = discount_type === 'category' ? (target_category?.trim() || null) : null;

    const created = await withTenantTransaction(tenantCtx, async client => {
      if (discount_type === 'product' && product_id) {
        const prodCheck = await client.query('SELECT id FROM warung.products WHERE id = $1', [product_id]);
        if (prodCheck.rows.length === 0) return { kind: 'product_missing' as const };
      }
      if (discount_type === 'category' && normalizedCategory) {
        const catCheck = await client.query(
          'SELECT 1 FROM warung.products WHERE is_active = true AND LOWER(category) = LOWER($1) LIMIT 1',
          [normalizedCategory]
        );
        if (catCheck.rows.length === 0) return { kind: 'category_empty' as const };
      }
      const { rows } = await client.query(
        `INSERT INTO warung.discounts
           (name, discount_type, value_type, discount_value, product_id, target_category, min_purchase_amount, is_active, starts_at, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING id, name, discount_type, value_type, discount_value::float as discount_value,
                   product_id, target_category, min_purchase_amount::float as min_purchase_amount,
                   is_active, starts_at, expires_at`,
        [
          name,
          discount_type,
          value_type,
          discount_value,
          discount_type === 'product' ? product_id : null,
          normalizedCategory,
          discount_type === 'global' ? min_purchase_amount : 0,
          is_active,
          normalizedStartsAt,
          normalizedExpiresAt,
        ]
      );
      return { kind: 'ok' as const, discount: rows[0] };
    });

    if (created.kind === 'product_missing') {
      return apiError('not_found', 'Produk untuk diskon tidak ditemukan.', 404);
    }
    if (created.kind === 'category_empty') {
      return apiError('validation_error', 'Tidak ada produk aktif pada kategori yang dipilih.', 400);
    }

    return NextResponse.json({ success: true, discount: created.discount }, { status: 201 });
  } catch (err) {
    console.error('discounts POST error:', err);
    return apiError('internal_error', 'Gagal menyimpan diskon baru.', 500);
  }
}
