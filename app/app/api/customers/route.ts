import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuth, requireRole } from '@/lib/rbac';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { withTenantRead, withTenantTransaction } from '@/lib/transaction';
import { apiError, parseIntQueryParam, schemaNotReadyResponse } from '@/lib/api/response';
import { formatPhoneDisplay, normalizeIndonesianPhone } from '@/lib/loyalty/whatsapp-receipt';
import { logAudit, getClientIp, getUserAgent } from '@/lib/audit-logger';

const MAX_CUSTOMER_LIMIT = 200;

const createCustomerSchema = z.object({
  name: z.string().trim().max(100).optional(),
  phone: z.string().trim().min(7, 'Nomor HP minimal 7 karakter.').max(25, 'Nomor HP maksimal 25 karakter.'),
});

/**
 * GET /api/customers?search=...&limit=50
 * Searches active Loyalty Stamp members by name, full phone, or trailing phone digits.
 */
export async function GET(req: NextRequest) {
  const { errorResponse, tenantContext } = requireAuth(req);
  if (errorResponse) return errorResponse;

  const forbidden = requireRole(req, ['owner', 'cashier']);
  if (forbidden) return forbidden;

  const searchParams = req.nextUrl.searchParams;
  const rawSearch = (searchParams.get('search') || '').trim();
  const limitParsed = parseIntQueryParam(searchParams.get('limit'), {
    min: 1,
    max: MAX_CUSTOMER_LIMIT,
    fallback: 50,
  });
  if ('error' in limitParsed) {
    return apiError('bad_request', `Limit tidak valid: ${limitParsed.error}`, 400);
  }

  try {
    const digitsOnly = rawSearch.replace(/\D+/g, '');
    const normalizedPrefix = digitsOnly ? normalizeIndonesianPhone(rawSearch) : null;

    const rows = await withTenantRead(tenantContext, async client => {
      if (!rawSearch) {
        const res = await client.query(
          `SELECT id, name, phone, phone_normalized, stamp_balance, lifetime_stamps, total_visits, last_visit_at, created_at
           FROM warung.customers
           WHERE is_active = true
           ORDER BY last_visit_at DESC NULLS LAST, updated_at DESC
           LIMIT $1`,
          [limitParsed.value]
        );
        return res.rows;
      }

      const likePattern = `%${rawSearch}%`;
      const digitPattern = digitsOnly ? `%${digitsOnly}%` : null;
      const normPattern = normalizedPrefix ? `%${normalizedPrefix}%` : null;

      const res = await client.query(
        `SELECT id, name, phone, phone_normalized, stamp_balance, lifetime_stamps, total_visits, last_visit_at, created_at
         FROM warung.customers
         WHERE is_active = true
           AND (
             name ILIKE $1
             OR COALESCE(phone, '') ILIKE $1
             OR ($2::text IS NOT NULL AND COALESCE(phone_normalized, '') LIKE $2)
             OR ($3::text IS NOT NULL AND COALESCE(phone_normalized, '') LIKE $3)
           )
         ORDER BY
           CASE
             WHEN $3::text IS NOT NULL AND phone_normalized = $4 THEN 0
             WHEN $2::text IS NOT NULL AND phone_normalized LIKE $2 THEN 1
             ELSE 2
           END,
           last_visit_at DESC NULLS LAST,
           name ASC
         LIMIT $5`,
        [likePattern, digitPattern, normPattern, normalizedPrefix, limitParsed.value]
      );
      return res.rows;
    });

    return NextResponse.json({
      items: rows.map(r => ({
        id: r.id,
        name: r.name,
        phone: r.phone,
        phone_normalized: r.phone_normalized,
        stamp_balance: Number(r.stamp_balance || 0),
        lifetime_stamps: Number(r.lifetime_stamps || 0),
        total_visits: Number(r.total_visits || 0),
        last_visit_at: r.last_visit_at,
        created_at: r.created_at,
      })),
      total: rows.length,
    });
  } catch (err) {
    const schemaErr = schemaNotReadyResponse(err);
    if (schemaErr) return schemaErr;
    console.error('GET /api/customers error:', err);
    return apiError('internal_error', 'Gagal memuat daftar member.', 500);
  }
}

/**
 * POST /api/customers
 * Fast 1-step loyalty member enrollment (phone required, name optional).
 * Rejects duplicate active normalized phone numbers with HTTP 409 and existing member record.
 */
export async function POST(req: NextRequest) {
  const { errorResponse, userId, tenantContext } = requireAuth(req);
  if (errorResponse) return errorResponse;

  const forbidden = requireRole(req, ['owner', 'cashier']);
  if (forbidden) return forbidden;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/customers');
  if (rateLimited) return rateLimited;

  try {
    const body = await req.json();
    const parsed = createCustomerSchema.safeParse(body);
    if (!parsed.success) {
      return apiError('validation_error', parsed.error.issues[0]?.message || 'Data member tidak valid.', 400);
    }

    const phoneNormalized = normalizeIndonesianPhone(parsed.data.phone);
    if (!phoneNormalized) {
      return apiError(
        'invalid_phone',
        'Nomor HP tidak valid. Gunakan 9–15 digit nomor Indonesia (contoh: 081234567890).',
        400
      );
    }

    const displayPhone = formatPhoneDisplay(phoneNormalized);
    const finalName =
      parsed.data.name && parsed.data.name.trim().length > 0
        ? parsed.data.name.trim()
        : `Member ${phoneNormalized.slice(-4)}`;

    const outcome = await withTenantTransaction(tenantContext, async client => {
      const existing = await client.query(
        `SELECT id, name, phone, phone_normalized, stamp_balance, lifetime_stamps, total_visits, last_visit_at
         FROM warung.customers
         WHERE phone_normalized = $1 AND is_active = true
         LIMIT 1`,
        [phoneNormalized]
      );
      if (existing.rows.length > 0) {
        return { duplicate: true as const, customer: existing.rows[0] };
      }

      const inserted = await client.query(
        `INSERT INTO warung.customers (name, phone, phone_normalized, credit_limit, current_debt, is_active)
         VALUES ($1, $2, $3, 0, 0, true)
         RETURNING id, name, phone, phone_normalized, stamp_balance, lifetime_stamps, total_visits, last_visit_at, created_at`,
        [finalName, displayPhone, phoneNormalized]
      );
      return { duplicate: false as const, customer: inserted.rows[0] };
    });

    if (outcome.duplicate) {
      return NextResponse.json(
        {
          error: {
            code: 'duplicate_phone',
            message: `Nomor HP ini sudah terdaftar atas nama "${outcome.customer.name}".`,
          },
          customer: {
            ...outcome.customer,
            stamp_balance: Number(outcome.customer.stamp_balance || 0),
            lifetime_stamps: Number(outcome.customer.lifetime_stamps || 0),
            total_visits: Number(outcome.customer.total_visits || 0),
          },
        },
        { status: 409 }
      );
    }

    const c = outcome.customer;
    void logAudit({
      tenant_id: tenantContext.tenantId,
      user_id: userId,
      action: 'loyalty_customer_create',
      resource_type: 'customer',
      resource_id: c.id,
      ip_address: getClientIp(req),
      user_agent: getUserAgent(req),
      status: 'success',
      metadata: { name: c.name, phone_suffix: phoneNormalized.slice(-4) },
    });

    return NextResponse.json(
      {
        customer: {
          ...c,
          stamp_balance: Number(c.stamp_balance || 0),
          lifetime_stamps: Number(c.lifetime_stamps || 0),
          total_visits: Number(c.total_visits || 0),
        },
      },
      { status: 201 }
    );
  } catch (err) {
    const schemaErr = schemaNotReadyResponse(err);
    if (schemaErr) return schemaErr;
    console.error('POST /api/customers error:', err);
    return apiError('internal_error', 'Gagal mendaftarkan member baru.', 500);
  }
}
