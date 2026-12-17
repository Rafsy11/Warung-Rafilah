import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { z } from 'zod';
import { requireRole } from '@/lib/rbac';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { apiError } from '@/lib/api/response';

const quickAddCustomerSchema = z.object({
  name: z.string().trim().min(1).max(100),
  phone: z.string().trim().max(20).optional(),
  credit_limit: z.number().finite().nonnegative().max(1_000_000_000).optional(),
});

const DEFAULT_CREDIT_LIMIT = 500_000;

export async function POST(request: NextRequest) {
  const forbidden = requireRole(request, ['owner', 'cashier']);
  if (forbidden) return forbidden;

  const rateLimited = enforceRateLimit(request, 'API_WRITE', '/api/customers/quick-add');
  if (rateLimited) return rateLimited;

  try {
    const body = await request.json();
    const parsed = quickAddCustomerSchema.safeParse(body);

    if (!parsed.success) {
      return apiError('validation_error', parsed.error.issues[0]?.message || 'Data pelanggan tidak valid.', 400, {
        issues: parsed.error.issues,
      });
    }

    const { name, phone, credit_limit } = parsed.data;
    const limit = credit_limit ?? DEFAULT_CREDIT_LIMIT;

    const { rows: existing } = await db.query(
      `SELECT id, name, phone, address, credit_limit, current_debt
       FROM warung.customers
       WHERE LOWER(name) = LOWER($1) AND is_active = true`,
      [name]
    );

    if (existing.length > 0) {
      return NextResponse.json({ customer: existing[0], existing: true }, { status: 200 });
    }

    const { rows } = await db.query(
      `INSERT INTO warung.customers (name, phone, credit_limit)
       VALUES ($1, $2, $3)
       RETURNING id, name, phone, address, credit_limit, current_debt`,
      [name, phone || null, limit]
    );

    return NextResponse.json({ customer: rows[0], existing: false }, { status: 201 });
  } catch (err) {
    console.error('Quick-add customer error:', err);
    return apiError('internal_error', 'Gagal menyimpan pelanggan.', 500);
  }
}
