import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireAuth, requireRole } from '@/lib/rbac';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { validateStaffCreateInput } from '@/lib/staff-validation';
import { getClientIp, getUserAgent, logAudit } from '@/lib/audit-logger';

/**
 * GET /api/staff
 * Lists all staff accounts (excluding password hashes) for owners.
 */
export async function GET(req: NextRequest) {
  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const rateLimited = enforceRateLimit(req, 'API_GENERAL', '/api/staff');
  if (rateLimited) return rateLimited;

  try {
    const { rows } = await db.query(
      `SELECT id, username, full_name, role, is_active, created_at, updated_at
       FROM core.users
       ORDER BY is_active DESC, role DESC, created_at ASC`
    );
    return NextResponse.json({ items: rows, total: rows.length });
  } catch (err) {
    console.error('staff GET error:', err);
    return NextResponse.json({ error: 'Gagal memuat daftar karyawan.' }, { status: 500 });
  }
}

/**
 * POST /api/staff
 * Creates a new owner or cashier staff account with bcrypt-hashed PIN.
 */
export async function POST(req: NextRequest) {
  const { errorResponse, userId } = requireAuth(req);
  if (errorResponse) return errorResponse;

  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/staff');
  if (rateLimited) return rateLimited;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Format JSON tidak valid.' }, { status: 400 });
  }

  const validation = validateStaffCreateInput(body);
  if (!validation.valid || !validation.data) {
    return NextResponse.json({ error: validation.error || 'Input tidak valid.' }, { status: 400 });
  }

  const { username, full_name, role, pin } = validation.data;

  try {
    const existing = await db.query('SELECT id FROM core.users WHERE LOWER(username) = LOWER($1)', [username]);
    if (existing.rows.length > 0) {
      return NextResponse.json({ error: `Username "${username}" sudah digunakan.` }, { status: 409 });
    }

    const { rows } = await db.query(
      `INSERT INTO core.users (username, pin_hash, full_name, role, is_active)
       VALUES ($1, crypt($2, gen_salt('bf', 10)), $3, $4, true)
       RETURNING id, username, full_name, role, is_active, created_at, updated_at`,
      [username, pin, full_name, role]
    );

    const created = rows[0];
    await logAudit({
      user_id: userId || undefined,
      action: 'staff_create',
      resource_type: 'user',
      resource_id: String(created.id),
      ip_address: getClientIp(req),
      user_agent: getUserAgent(req),
      metadata: { username, role },
      status: 'success',
    });

    return NextResponse.json({ staff: created }, { status: 201 });
  } catch (err) {
    console.error('staff POST error:', err);
    return NextResponse.json({ error: 'Gagal membuat akun karyawan.' }, { status: 500 });
  }
}
