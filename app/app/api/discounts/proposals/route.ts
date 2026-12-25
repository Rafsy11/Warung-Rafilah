import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireRole, resolveTenantContext } from '@/lib/rbac';
import { tenantQuery, withTenantTransaction } from '@/lib/transaction';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { logAudit, getClientIp, getUserAgent } from '@/lib/audit-logger';
import { apiError } from '@/lib/api/response';

const proposalSchema = z
  .object({
    operation: z.enum(['create', 'update', 'toggle']).default('create'),
    product_id: z.string().uuid('Produk harus dipilih dengan benar.'),
    discount_id: z.string().uuid().nullable().optional(),
    name: z.string().trim().min(2, 'Nama promo minimal 2 karakter.').max(120),
    value_type: z.enum(['fixed', 'percentage']),
    discount_value: z.number().finite().positive('Nilai diskon harus lebih besar dari 0.'),
    is_active: z.boolean().optional().default(true),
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
    if ((val.operation === 'update' || val.operation === 'toggle') && !val.discount_id) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['discount_id'],
        message: 'ID diskon wajib disertakan untuk perubahan atau toggle.',
      });
    }
  });

/**
 * GET /api/discounts/proposals
 * Lists recent product discount proposals submitted by Warehouse (or Owner) for transparency.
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
 * Submits a product-only discount proposal into `warung.owner_notifications` (`approval_status = 'pending'`)
 * so the Owner can approve or reject with 1 click (Opsi 5A).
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
    const outcome = await withTenantTransaction(tenantCtx, async client => {
      const prodRes = await client.query<{ id: string; name: string; barcode: string; sell_price: string }>(
        'SELECT id, name, barcode, sell_price FROM warung.products WHERE id = $1 AND is_active = true LIMIT 1',
        [input.product_id]
      );
      if (prodRes.rows.length === 0) {
        return { kind: 'product_not_found' as const };
      }
      const product = prodRes.rows[0];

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
        if (discRes.rows.length === 0 || discRes.rows[0].discount_type !== 'product') {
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

      const metadata = {
        operation: input.operation,
        discount_id: input.discount_id ?? null,
        product_id: product.id,
        product_name: product.name,
        product_barcode: product.barcode,
        product_sell_price: Number(product.sell_price),
        name: input.name,
        value_type: input.value_type,
        discount_value: input.discount_value,
        is_active: input.is_active,
        reason: input.reason || null,
        previous,
      };

      const insertRes = await client.query(
        `INSERT INTO warung.owner_notifications
           (actor_user_id, actor_name, category, title, message, metadata, approval_status, is_read)
         VALUES ($1, $2, 'discount_proposal', $3, $4, $5::jsonb, 'pending', false)
         RETURNING id, actor_user_id, actor_name, category, title, message, metadata, approval_status, is_read, created_at`,
        [
          userId || null,
          actorName,
          `${opLabel}: ${product.name}`,
          `${actorName} mengajukan "${input.name}" (${valueLabel}) untuk produk "${product.name}".${input.reason ? ` Alasan: ${input.reason}.` : ''}`,
          JSON.stringify(metadata),
        ]
      );

      return { kind: 'ok' as const, proposal: insertRes.rows[0] };
    });

    if (outcome.kind === 'product_not_found') {
      return apiError('not_found', 'Produk tidak ditemukan atau tidak aktif.', 404);
    }
    if (outcome.kind === 'discount_not_found') {
      return apiError('not_found', 'Diskon produk tidak ditemukan.', 404);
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
      metadata: { product_id: input.product_id, operation: input.operation, value: input.discount_value },
    });

    return NextResponse.json({ ok: true, proposal: outcome.proposal }, { status: 202 });
  } catch (err) {
    console.error('discounts proposals POST error:', err);
    return apiError('internal_error', 'Gagal mengirim pengajuan diskon.', 500);
  }
}
