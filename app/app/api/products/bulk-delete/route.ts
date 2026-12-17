import { NextResponse } from 'next/server';
import { requireRole, resolveTenantContext } from '@/lib/rbac';
import { tenantQuery } from '@/lib/transaction';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { logAudit, getClientIp, getUserAgent } from '@/lib/audit-logger';
import { apiError, parseUuidParam } from '@/lib/api/response';

const MAX_BULK_DELETE = 200;

export async function POST(req: Request) {
  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/products/bulk-delete');
  if (rateLimited) return rateLimited;

  try {
    const body = await req.json();
    const rawIds = body?.ids;

    if (!Array.isArray(rawIds) || rawIds.length === 0 || rawIds.length > MAX_BULK_DELETE) {
      return apiError('bad_request', `Parameter ids harus array berisi 1-${MAX_BULK_DELETE} ID produk.`, 400);
    }

    const validIds: string[] = [];
    for (const item of rawIds) {
      const parsed = parseUuidParam(typeof item === 'string' ? item : null);
      if (!parsed) {
        return apiError('invalid_uuid', 'Terdapat ID produk dengan format tidak valid.', 400);
      }
      validIds.push(parsed);
    }

    const { rowCount } = await tenantQuery(
      tenantCtx,
      `UPDATE warung.products
       SET is_active = false, updated_at = now()
       WHERE id = ANY($1::uuid[]) AND is_active = true`,
      [validIds],
      { lock: true }
    );

    void logAudit({
      tenant_id: tenantCtx.tenantId,
      user_id: req.headers.get('x-user-id') ?? undefined,
      action: 'product_delete',
      resource_type: 'products_bulk',
      ip_address: getClientIp(req),
      user_agent: getUserAgent(req),
      status: 'success',
      metadata: { requested_count: validIds.length, affected_count: rowCount },
    });

    return NextResponse.json({
      success: true,
      affected: rowCount ?? 0,
      message: `${rowCount ?? 0} produk berhasil dinonaktifkan secara massal.`,
    });
  } catch (err) {
    console.error('Error in bulk-delete products:', err);
    return apiError('internal_error', 'Gagal memproses penonaktifan produk.', 500);
  }
}
