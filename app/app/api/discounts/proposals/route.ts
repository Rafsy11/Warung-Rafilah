import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireRole, resolveTenantContext } from '@/lib/rbac';
import { tenantQuery, withTenantTransaction } from '@/lib/transaction';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { logAudit, getClientIp, getUserAgent } from '@/lib/audit-logger';
import { apiError } from '@/lib/api/response';

function parseOptionalTimestamp(raw: string | null | undefined): string | null | 'invalid' {
  if (raw === null || raw === undefined || raw.trim() === '') return null;
  const parsed = new Date(raw.trim());
  if (Number.isNaN(parsed.getTime())) return 'invalid';
  return parsed.toISOString();
}

function formatValidityLabel(startsAt: string | null, expiresAt: string | null): string {
  if (!startsAt && !expiresAt) return 'Tanpa batas waktu';
  const fmt = (iso: string) =>
    new Date(iso).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
  if (startsAt && expiresAt) return `${fmt(startsAt)} – ${fmt(expiresAt)}`;
  if (expiresAt) return `s/d ${fmt(expiresAt)}`;
  return `mulai ${fmt(startsAt!)}`;
}

const proposalSchema = z
  .object({
    operation: z.enum(['create', 'update', 'toggle']).default('create'),
    target_scope: z.enum(['product', 'category']).optional().default('product'),
    product_id: z.string().uuid('Produk harus dipilih dengan benar.').nullable().optional(),
    target_category: z.string().trim().max(50).nullable().optional(),
    discount_id: z.string().uuid().nullable().optional(),
    name: z.string().trim().min(2, 'Nama promo minimal 2 karakter.').max(120),
    value_type: z.enum(['fixed', 'percentage']),
    discount_value: z.number().finite().positive('Nilai diskon harus lebih besar dari 0.'),
    is_active: z.boolean().optional().default(true),
    starts_at: z.string().nullable().optional(),
    expires_at: z.string().nullable().optional(),
    reason: z.string().trim().max(200).optional().default(''),
  })
  .superRefine((val, ctx) => {
    if (val.value_type === 'percentage' && val.discount_value > 100) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['discount_value'],
        message: 'Diskon persentase maksimal 100%.',
      });
    }
    if (val.target_scope === 'product' && !val.product_id) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['product_id'],
        message: 'Pilih produk target pengajuan diskon.',
      });
    }
    if (val.target_scope === 'category' && !val.target_category?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['target_category'],
        message: 'Pilih kategori target pengajuan diskon.',
      });
    }
    if ((val.operation === 'update' || val.operation === 'toggle') && !val.discount_id) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['discount_id'],
        message: 'ID diskon wajib disertakan untuk perubahan atau toggle.',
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
        message: 'Tanggal berakhir tidak valid.',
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

/**
 * GET /api/discounts/proposals
 * Lists recent product/category discount proposals submitted by Warehouse (or Owner).
 */
export async function GET(req: NextRequest) {
  const forbidden = requireRole(req, ['owner', 'warehouse']);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

  try {
    const { rows } = await tenantQuery(
      tenantCtx,
      `SELECT id, actor_user_id, actor_name, title, message, metadata, approval_status,
              is_read, resolved_at, resolution_note, created_at
       FROM warung.owner_notifications
       WHERE category = 'discount_proposal'
       ORDER BY created_at DESC
       LIMIT 50`,
      [],
      { readOnly: true }
    );
    return NextResponse.json({ items: rows });
  } catch (err) {
    console.error('discounts proposals GET error:', err);
    return apiError('internal_error', 'Gagal memuat daftar pengajuan diskon.', 500);
  }
}

/**
 * POST /api/discounts/proposals
 * Submits a product or category discount proposal (with optional validity window)
 * into `warung.owner_notifications` (`approval_status = 'pending'`) for Owner review.
 */
export async function POST(req: NextRequest) {
  const forbidden = requireRole(req, ['owner', 'warehouse']);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/discounts/proposals');
  if (rateLimited) return rateLimited;

  const userId = req.headers.get('x-user-id') ?? undefined;

  try {
    const body = await req.json();
    const parsed = proposalSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(
        'validation_error',
        parsed.error.issues[0]?.message || 'Pengajuan diskon tidak valid.',
        400
      );
    }

    const input = parsed.data;
    const startsAtIso = parseOptionalTimestamp(input.starts_at);
    const expiresAtIso = parseOptionalTimestamp(input.expires_at);
    const normalizedStartsAt = startsAtIso === 'invalid' ? null : startsAtIso;
    const normalizedExpiresAt = expiresAtIso === 'invalid' ? null : expiresAtIso;
    const normalizedCategory = input.target_scope === 'category' ? (input.target_category?.trim() || null) : null;

    const outcome = await withTenantTransaction(tenantCtx, async client => {
      let product: { id: string; name: string; barcode: string; sell_price: string } | null = null;
      let categoryProductCount = 0;

      if (input.target_scope === 'product') {
        const prodRes = await client.query<{ id: string; name: string; barcode: string; sell_price: string }>(
          'SELECT id, name, barcode, sell_price FROM warung.products WHERE id = $1 AND is_active = true LIMIT 1',
          [input.product_id]
        );
        if (prodRes.rows.length === 0) {
          return { kind: 'product_not_found' as const };
        }
        product = prodRes.rows[0];
      } else {
        const catRes = await client.query<{ cnt: number }>(
          'SELECT COUNT(*)::int AS cnt FROM warung.products WHERE is_active = true AND LOWER(category) = LOWER($1)',
          [normalizedCategory]
        );
        categoryProductCount = Number(catRes.rows[0]?.cnt ?? 0);
        if (categoryProductCount === 0) {
          return { kind: 'category_empty' as const };
        }
      }

      let previous: Record<string, unknown> | null = null;
      if (input.discount_id) {
        const discRes = await client.query<{
          id: string;
          name: string;
          discount_type: string;
          value_type: string;
          discount_value: number;
          is_active: boolean;
        }>(
          'SELECT id, name, discount_type, value_type, discount_value::float AS discount_value, is_active FROM warung.discounts WHERE id = $1 LIMIT 1',
          [input.discount_id]
        );
        if (discRes.rows.length === 0 || discRes.rows[0].discount_type === 'global') {
          return { kind: 'discount_not_found' as const };
        }
        previous = discRes.rows[0];
      }

      let actorName = req.headers.get('x-user-role') === 'owner' ? 'Pemilik' : 'Staf Gudang';
      if (userId) {
        const actorRes = await client.query<{ full_name: string }>(
          'SELECT full_name FROM core.users WHERE id = $1 LIMIT 1',
          [userId]
        );
        if (actorRes.rows[0]?.full_name) actorName = actorRes.rows[0].full_name;
      }

      const valueLabel =
        input.value_type === 'percentage'
          ? `${input.discount_value}%`
          : `Rp ${Math.round(input.discount_value).toLocaleString('id-ID')}`;
      const opLabel =
        input.operation === 'toggle'
          ? input.is_active
            ? 'Aktifkan diskon'
            : 'Nonaktifkan diskon'
          : input.operation === 'update'
            ? 'Ubah diskon'
            : 'Diskon baru';
      const targetLabel =
        input.target_scope === 'category'
          ? `kategori "${normalizedCategory}" (${categoryProductCount} produk)`
          : `produk "${product!.name}"`;
      const validityLabel = formatValidityLabel(normalizedStartsAt, normalizedExpiresAt);

      const metadata = {
        operation: input.operation,
        target_scope: input.target_scope,
        discount_id: input.discount_id ?? null,
        product_id: product?.id ?? null,
        product_name: product?.name ?? null,
        product_barcode: product?.barcode ?? null,
        product_sell_price: product ? Number(product.sell_price) : null,
        target_category: normalizedCategory,
        category_product_count: input.target_scope === 'category' ? categoryProductCount : null,
        name: input.name,
        value_type: input.value_type,
        discount_value: input.discount_value,
        is_active: input.is_active,
        starts_at: normalizedStartsAt,
        expires_at: normalizedExpiresAt,
        reason: input.reason || null,
        previous,
      };

      const titleTarget =
        input.target_scope === 'category' ? `Kategori ${normalizedCategory}` : product!.name;

      const insertRes = await client.query(
        `INSERT INTO warung.owner_notifications
           (actor_user_id, actor_name, category, title, message, metadata, approval_status, is_read)
         VALUES ($1, $2, 'discount_proposal', $3, $4, $5::jsonb, 'pending', false)
         RETURNING id, actor_user_id, actor_name, category, title, message, metadata, approval_status, is_read, created_at`,
        [
          userId || null,
          actorName,
          `${opLabel}: ${titleTarget}`,
          `${actorName} mengajukan "${input.name}" (${valueLabel}) untuk ${targetLabel}. Masa berlaku: ${validityLabel}.${input.reason ? ` Alasan: ${input.reason}.` : ''}`,
          JSON.stringify(metadata),
        ]
      );

      return { kind: 'ok' as const, proposal: insertRes.rows[0] };
    });

    if (outcome.kind === 'product_not_found') {
      return apiError('not_found', 'Produk tidak ditemukan atau tidak aktif.', 404);
    }
    if (outcome.kind === 'category_empty') {
      return apiError('validation_error', 'Tidak ada produk aktif pada kategori yang dipilih.', 400);
    }
    if (outcome.kind === 'discount_not_found') {
      return apiError('not_found', 'Diskon target tidak ditemukan.', 404);
    }

    void logAudit({
      tenant_id: tenantCtx.tenantId,
      user_id: userId,
      action: 'discount_proposal_create',
      resource_type: 'owner_notification',
      resource_id: String(outcome.proposal.id),
      ip_address: getClientIp(req),
      user_agent: getUserAgent(req),
      status: 'success',
      metadata: {
        target_scope: input.target_scope,
        product_id: input.product_id ?? null,
        target_category: normalizedCategory,
        operation: input.operation,
        value: input.discount_value,
        starts_at: normalizedStartsAt,
        expires_at: normalizedExpiresAt,
      },
    });

    return NextResponse.json({ ok: true, proposal: outcome.proposal }, { status: 202 });
  } catch (err) {
    console.error('discounts proposals POST error:', err);
    return apiError('internal_error', 'Gagal mengirim pengajuan diskon.', 500);
  }
}
