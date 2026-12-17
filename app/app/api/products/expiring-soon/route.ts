import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireRole } from '@/lib/rbac';
import { apiError, parseIntQueryParam } from '@/lib/api/response';

export async function GET(req: NextRequest) {
  const forbidden = requireRole(req, ['owner', 'cashier']);
  if (forbidden) return forbidden;

  const daysParsed = parseIntQueryParam(req.nextUrl.searchParams.get('days'), {
    min: 1,
    max: 365,
    fallback: 7,
  });
  if ('error' in daysParsed) {
    return apiError('bad_request', `Parameter days tidak valid: ${daysParsed.error}`, 400);
  }
  const days = daysParsed.value;

  try {
    const { rows } = await db.query(
      `SELECT id, barcode, name, category, unit, stock_qty, nearest_expiry_date,
              (nearest_expiry_date - CURRENT_DATE) as days_until_expiry
       FROM warung.products
       WHERE is_active = true
         AND nearest_expiry_date IS NOT NULL
         AND nearest_expiry_date <= CURRENT_DATE + $1::int
       ORDER BY nearest_expiry_date ASC`,
      [days]
    );

    return NextResponse.json({ items: rows, count: rows.length });
  } catch (err) {
    console.error('Error fetching expiring products:', err);
    return apiError('internal_error', 'Gagal memuat daftar produk mendekati kadaluarsa.', 500);
  }
}
