import { beginTransaction, tenantQuery } from '@/lib/transaction';
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireRole, resolveTenantContext } from '@/lib/rbac';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { apiError, parseUuidParam } from '@/lib/api/response';

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const forbidden = requireRole(req, ['owner', 'cashier']);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

  const { id: rawId } = await params;
  const id = parseUuidParam(rawId);
  if (!id) {
    return apiError('invalid_uuid', 'Format ID produk tidak valid.', 400);
  }

  try {
    const { rows } = await tenantQuery(
      tenantCtx,
      `SELECT id, product_id, min_qty::float as min_qty, tier_price::float as tier_price, name
       FROM warung.product_pricing_tiers
       WHERE product_id = $1
       ORDER BY min_qty ASC`,
      [id],
      { readOnly: true }
    );

    return NextResponse.json({ tiers: rows });
  } catch (err) {
    console.error('Error fetching tiers:', err);
    return apiError('internal_error', 'Gagal memuat tingkatan harga.', 500);
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/products/[id]/tiers');
  if (rateLimited) return rateLimited;

  const { id: rawId } = await params;
  const id = parseUuidParam(rawId);
  if (!id) {
    return apiError('invalid_uuid', 'Format ID produk tidak valid.', 400);
  }

  let tiers: Array<{ min_qty: unknown; tier_price: unknown; name: unknown }>;
  try {
    const body = await req.json();
    if (!Array.isArray(body?.tiers) || body.tiers.length > 50) {
      return apiError('bad_request', 'Format data tidak valid. Tiers harus berupa array (maks. 50).', 400);
    }
    tiers = body.tiers;
  } catch {
    return apiError('bad_request', 'Format JSON tidak valid.', 400);
  }

  const normalized: Array<{ min_qty: number; tier_price: number; name: string }> = [];
  for (const t of tiers) {
    const minQty = Number(t.min_qty);
    const tierPrice = Number(t.tier_price);
    const name = typeof t.name === 'string' ? t.name.trim() : '';
    if (!Number.isFinite(minQty) || minQty <= 0) {
      return apiError('validation_error', 'Kuantitas minimum harus berupa angka positif.', 400);
    }
    if (!Number.isFinite(tierPrice) || tierPrice < 0) {
      return apiError('validation_error', 'Harga tingkatan harus berupa angka non-negatif.', 400);
    }
    if (!name || name.length > 100) {
      return apiError('validation_error', 'Nama tingkatan harga wajib diisi (maks. 100 karakter).', 400);
    }
    normalized.push({ min_qty: minQty, tier_price: tierPrice, name });
  }

  const client = await db.connect();
  let inTx = false;
  try {
    await beginTransaction(client, tenantCtx);
    inTx = true;

    const ownerCheck = await client.query('SELECT id FROM warung.products WHERE id = $1', [id]);
    if (ownerCheck.rows.length === 0) {
      await client.query('ROLLBACK');
      inTx = false;
      return apiError('not_found', 'Produk tidak ditemukan.', 404);
    }

    await client.query('DELETE FROM warung.product_pricing_tiers WHERE product_id = $1', [id]);

    if (normalized.length > 0) {
      await client.query(
        `INSERT INTO warung.product_pricing_tiers (product_id, min_qty, tier_price, name)
         SELECT $1, unnest($2::numeric[]), unnest($3::numeric[]), unnest($4::text[])`,
        [
          id,
          normalized.map(t => t.min_qty),
          normalized.map(t => t.tier_price),
          normalized.map(t => t.name),
        ]
      );
    }

    await client.query('COMMIT');
    inTx = false;
    return NextResponse.json({ success: true, message: 'Pricing tiers successfully saved.' });
  } catch (err) {
    if (inTx) {
      await client.query('ROLLBACK').catch(() => {});
    }
    console.error('Error saving tiers:', err);
    return apiError('internal_error', 'Gagal menyimpan tingkatan harga.', 500);
  } finally {
    client.release();
  }
}
