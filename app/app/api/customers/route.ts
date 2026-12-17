import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireRole } from '@/lib/rbac';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { apiError, escapeLikePattern } from '@/lib/api/response';

const DEFAULT_CREDIT_LIMIT = 500_000;
const MAX_CREDIT_LIMIT = 1_000_000_000;

export async function GET(req: NextRequest) {
  const forbidden = requireRole(req, ['owner', 'cashier']);
  if (forbidden) return forbidden;

  try {
    const { searchParams } = req.nextUrl;
    const search = (searchParams.get('search') ?? '').trim();
    const query = search
      ? `SELECT id, name, phone, address, credit_limit, current_debt
         FROM warung.customers
         WHERE is_active = true AND name ILIKE $1 ESCAPE '\\'
         ORDER BY name ASC LIMIT 200`
      : `SELECT id, name, phone, address, credit_limit, current_debt
         FROM warung.customers
         WHERE is_active = true
         ORDER BY name ASC LIMIT 200`;
    const params = search ? [`%${escapeLikePattern(search)}%`] : [];
    const { rows } = await db.query(query, params);
    return NextResponse.json({ items: rows });
  } catch (err) {
    console.error('customers GET error:', err);
    return apiError('internal_error', 'Gagal memuat daftar pelanggan.', 500);
  }
}

export async function POST(req: NextRequest) {
  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/customers');
  if (rateLimited) return rateLimited;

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

    const { rows } = await db.query(
      `INSERT INTO warung.customers (name, phone, address, credit_limit)
       VALUES ($1, $2, $3, $4) RETURNING id, name, phone, address, credit_limit, current_debt`,
      [name, phone || null, address || null, limit]
    );
    return NextResponse.json({ success: true, customer: rows[0] }, { status: 201 });
  } catch (err) {
    console.error('customers POST error:', err);
    return apiError('internal_error', 'Gagal menyimpan pelanggan baru.', 500);
  }
}
