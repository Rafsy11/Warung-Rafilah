import { NextRequest, NextResponse } from 'next/server';
import { requireRole, resolveTenantContext } from '@/lib/rbac';
import { tenantQuery } from '@/lib/transaction';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { apiError, parseUuidParam } from '@/lib/api/response';

const DEFAULT_CREDIT_LIMIT = 500_000;
const MAX_CREDIT_LIMIT = 1_000_000_000;

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/customers/[id]');
  if (rateLimited) return rateLimited;

  const { id: rawId } = await params;
  const id = parseUuidParam(rawId);
  if (!id) {
    return apiError('invalid_uuid', 'Format ID pelanggan tidak valid.', 400);
  }

  try {
    const body = await req.json();
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    const phone = typeof body?.phone === 'string' ? body.phone.trim() : '';
    const address = typeof body?.address === 'string' ? body.address.trim() : '';

    if (!name || name.length > 150) {
      return apiError('validation_error', 'Nama pelanggan wajib diisi (maks. 150 karakter).', 400);
    }

    const rawLimit = body?.credit_limit;
    const limit =
      rawLimit === undefined || rawLimit === null || rawLimit === ''
        ? DEFAULT_CREDIT_LIMIT
        : Number(rawLimit);

    if (!Number.isFinite(limit) || limit < 0 || limit > MAX_CREDIT_LIMIT) {
      return apiError('validation_error', 'Batas kredit harus bernilai 0 atau lebih.', 400);
    }

    const { rowCount } = await tenantQuery(
      tenantCtx,
      `UPDATE warung.customers
       SET name = $1, phone = $2, address = $3, credit_limit = $4, updated_at = NOW()
       WHERE id = $5 AND is_active = true`,
      [name, phone || null, address || null, limit, id],
      { lock: true }
    );
    if (rowCount === 0) {
      return apiError('not_found', 'Pelanggan tidak ditemukan atau tidak aktif.', 404);
    }
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('customer PATCH error:', err);
    return apiError('internal_error', 'Gagal memperbarui data pelanggan.', 500);
  }
}

export async function PUT(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  return PATCH(req, context);
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/customers/[id]');
  if (rateLimited) return rateLimited;

  const { id: rawId } = await params;
  const id = parseUuidParam(rawId);
  if (!id) {
    return apiError('invalid_uuid', 'Format ID pelanggan tidak valid.', 400);
  }

  try {
    const { rowCount } = await tenantQuery(
      tenantCtx,
      `UPDATE warung.customers SET is_active = false, updated_at = NOW() WHERE id = $1`,
      [id],
      { lock: true }
    );
    if (rowCount === 0) {
      return apiError('not_found', 'Pelanggan tidak ditemukan.', 404);
    }
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('customer DELETE error:', err);
    return apiError('internal_error', 'Gagal menonaktifkan pelanggan.', 500);
  }
}
