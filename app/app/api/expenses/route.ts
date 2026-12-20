import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuth, requireRole } from '@/lib/rbac';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { withTenantRead, withTenantTransaction } from '@/lib/transaction';
import { apiError, parseIsoDateParam, rejectFutureIsoDate, schemaNotReadyResponse } from '@/lib/api/response';
import { jakartaDate } from '@/lib/date';
import { logAudit, getClientIp, getUserAgent } from '@/lib/audit-logger';

const VALID_OPEX_CATEGORIES = [
  'listrik_air',
  'sewa',
  'gaji',
  'kemasan',
  'internet_telekom',
  'transportasi',
  'perawatan',
  'lainnya',
] as const;

const createExpenseSchema = z.object({
  expense_date: z.string().trim().optional(),
  category: z.enum(VALID_OPEX_CATEGORIES),
  description: z.string().trim().min(2, 'Keterangan biaya minimal 2 karakter.').max(200),
  amount: z.number().finite().positive('Nominal pengeluaran harus lebih dari 0.').max(1_000_000_000),
  payment_source: z.enum(['cash', 'transfer', 'qris']).optional().default('cash'),
});

/**
 * GET /api/expenses?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD
 * Lists operational expenses (OPEX) for the active outlet and computes total + category breakdown.
 */
export async function GET(req: NextRequest) {
  const { errorResponse, tenantContext } = requireAuth(req);
  if (errorResponse) return errorResponse;

  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const searchParams = req.nextUrl.searchParams;
  const rawStart = searchParams.get('startDate') || searchParams.get('date');
  const rawEnd = searchParams.get('endDate');
  const today = jakartaDate();
  const defaultStart = `${today.slice(0, 8)}01`;

  const startDate = rawStart ? parseIsoDateParam(rawStart) : defaultStart;
  if (!startDate) {
    return apiError('bad_request', 'Format parameter startDate harus YYYY-MM-DD.', 400);
  }
  const endDate = rawEnd ? parseIsoDateParam(rawEnd) : today;
  if (!endDate) {
    return apiError('bad_request', 'Format parameter endDate harus YYYY-MM-DD.', 400);
  }
  if (endDate < startDate) {
    return apiError('bad_request', 'endDate tidak boleh lebih awal dari startDate.', 400);
  }
  const futureStartErr = rejectFutureIsoDate(startDate, 'mulai');
  if (futureStartErr) return futureStartErr;
  const futureEndErr = rejectFutureIsoDate(endDate, 'akhir');
  if (futureEndErr) return futureEndErr;

  try {
    const rows = await withTenantRead(tenantContext, async client => {
      const res = await client.query(
        `SELECT e.id,
                TO_CHAR(e.expense_date, 'YYYY-MM-DD') AS expense_date,
                e.category,
                e.description,
                e.amount::float AS amount,
                e.payment_source,
                e.created_at,
                COALESCE(u.full_name, u.username, 'Pemilik') AS created_by_name
         FROM warung.operational_expenses e
         LEFT JOIN core.users u ON u.id = e.created_by
         WHERE e.expense_date >= $1::date
           AND e.expense_date <= $2::date
         ORDER BY e.expense_date DESC, e.created_at DESC`,
        [startDate, endDate]
      );
      return res.rows;
    });

    const totalAmount = rows.reduce((acc, r) => acc + Number(r.amount || 0), 0);
    const byCategoryMap = new Map<string, { category: string; total_amount: number; count: number }>();
    for (const r of rows) {
      const cat = String(r.category);
      const entry = byCategoryMap.get(cat) ?? { category: cat, total_amount: 0, count: 0 };
      entry.total_amount += Number(r.amount || 0);
      entry.count += 1;
      byCategoryMap.set(cat, entry);
    }

    return NextResponse.json({
      startDate,
      endDate,
      total_amount: Math.round(totalAmount * 100) / 100,
      by_category: Array.from(byCategoryMap.values()).sort((a, b) => b.total_amount - a.total_amount),
      items: rows,
    });
  } catch (err) {
    const schemaErr = schemaNotReadyResponse(err);
    if (schemaErr) return schemaErr;
    console.error('GET /api/expenses error:', err);
    return apiError('internal_error', 'Gagal memuat daftar pengeluaran operasional.', 500);
  }
}

/**
 * POST /api/expenses
 * Records a new operational expense (OPEX) entry for the active outlet (owner-only).
 */
export async function POST(req: NextRequest) {
  const { errorResponse, userId, tenantContext } = requireAuth(req);
  if (errorResponse) return errorResponse;

  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/expenses');
  if (rateLimited) return rateLimited;

  try {
    const body = await req.json();
    const parsed = createExpenseSchema.safeParse(body);
    if (!parsed.success) {
      return apiError('validation_error', parsed.error.issues[0]?.message || 'Data pengeluaran tidak valid.', 400);
    }

    const expenseDate = parsed.data.expense_date
      ? parseIsoDateParam(parsed.data.expense_date)
      : jakartaDate();
    if (!expenseDate) {
      return apiError('bad_request', 'Format tanggal pengeluaran harus YYYY-MM-DD.', 400);
    }
    const futureErr = rejectFutureIsoDate(expenseDate, 'pengeluaran');
    if (futureErr) return futureErr;

    const amount = Math.round(parsed.data.amount * 100) / 100;

    const created = await withTenantTransaction(tenantContext, async client => {
      const res = await client.query(
        `INSERT INTO warung.operational_expenses
           (expense_date, category, description, amount, payment_source, created_by)
         VALUES ($1::date, $2, $3, $4, $5, $6)
         RETURNING id, TO_CHAR(expense_date, 'YYYY-MM-DD') AS expense_date, category, description, amount::float AS amount, payment_source, created_at`,
        [expenseDate, parsed.data.category, parsed.data.description, amount, parsed.data.payment_source, userId || null]
      );
      return res.rows[0];
    });

    void logAudit({
      tenant_id: tenantContext.tenantId,
      user_id: userId,
      action: 'opex_create',
      resource_type: 'operational_expense',
      resource_id: created.id,
      ip_address: getClientIp(req),
      user_agent: getUserAgent(req),
      status: 'success',
      metadata: { expense_date: expenseDate, category: created.category, amount },
    });

    return NextResponse.json({ expense: created }, { status: 201 });
  } catch (err) {
    const schemaErr = schemaNotReadyResponse(err);
    if (schemaErr) return schemaErr;
    console.error('POST /api/expenses error:', err);
    return apiError('internal_error', 'Gagal menyimpan pengeluaran operasional.', 500);
  }
}
