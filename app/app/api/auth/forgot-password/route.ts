import { NextResponse } from 'next/server';
import { z } from 'zod';
import { db as pool } from '@/lib/db';
import { rateLimiter, getRateLimitActor } from '@/lib/rate-limiter';
import { logAudit, getClientIp, getUserAgent } from '@/lib/audit-logger';
import { scrubIdentifierForLog } from '@/lib/auth/session-token';
import {
  issuePasswordResetToken,
  resolvePublicAppUrl,
  sendResetEmailIfConfigured,
} from '@/lib/auth/password-reset';

const FORGOT_PASSWORD_WINDOW_MS = 15 * 60 * 1000;
const FORGOT_PASSWORD_ACTOR_LIMIT = 5;
const FORGOT_PASSWORD_ACCOUNT_LIMIT = 5;
const IDENTIFIER_PATTERN = /^[a-zA-Z0-9._@+-]+$/;
const NEUTRAL_MESSAGE =
  'Jika email atau akun terdaftar dan aktif, tautan reset telah dikirim.';

const forgotPasswordSchema = z
  .object({
    identifier: z.string().optional(),
    email: z.string().optional(),
    username: z.string().optional(),
  })
  .transform(data => (data.identifier ?? data.email ?? data.username ?? '').trim().toLowerCase())
  .pipe(
    z
      .string()
      .min(3, 'Username atau email minimal 3 karakter.')
      .max(254, 'Username atau email maksimal 254 karakter.')
      .regex(IDENTIFIER_PATTERN, 'Format username atau email tidak valid.')
  );

/**
 * Initiates a self-service password reset without disclosing whether an account exists.
 * Rate-limited to 5 requests per 15 minutes per IP/actor and per account identifier.
 *
 * @param req - Incoming POST request with `{ identifier }`, `{ email }`, or `{ username }`.
 * @returns Neutral HTTP 200 JSON confirmation for valid identifiers, or 400/429 on bad input/rate limit.
 */
export async function POST(req: Request) {
  const ip = getClientIp(req);
  const userAgent = getUserAgent(req);
  const actorBucket = ip !== 'unknown' ? `ip:${ip}` : getRateLimitActor(req);
  const actorKey = `forgot-password:actor:${actorBucket}`;

  if (rateLimiter.isRateLimited(actorKey, FORGOT_PASSWORD_ACTOR_LIMIT, FORGOT_PASSWORD_WINDOW_MS)) {
    const retryAfter = rateLimiter.getTimeUntilReset(actorKey, FORGOT_PASSWORD_WINDOW_MS);
    return NextResponse.json(
      {
        error: {
          code: 'rate_limited',
          message: `Terlalu banyak permintaan reset password. Coba lagi dalam ${retryAfter} detik.`,
        },
      },
      {
        status: 429,
        headers: { 'Retry-After': retryAfter.toString() },
      }
    );
  }

  try {
    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json(
        { error: { code: 'validation_error', message: 'Format permintaan tidak valid.' } },
        { status: 400 }
      );
    }

    const parsed = forgotPasswordSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: {
            code: 'validation_error',
            message: parsed.error.issues[0]?.message || 'Masukkan email atau username yang valid.',
          },
        },
        { status: 400 }
      );
    }

    const normalizedIdentifier = parsed.data;
    const accountKey = `forgot-password:account:${normalizedIdentifier}`;
    if (
      rateLimiter.isRateLimited(accountKey, FORGOT_PASSWORD_ACCOUNT_LIMIT, FORGOT_PASSWORD_WINDOW_MS)
    ) {
      const retryAfter = rateLimiter.getTimeUntilReset(accountKey, FORGOT_PASSWORD_WINDOW_MS);
      return NextResponse.json(
        {
          error: {
            code: 'rate_limited',
            message: `Terlalu banyak permintaan untuk akun ini. Coba lagi dalam ${retryAfter} detik.`,
          },
        },
        {
          status: 429,
          headers: { 'Retry-After': retryAfter.toString() },
        }
      );
    }

    const lookup = await pool.query(
      `SELECT
         u.id,
         u.email,
         u.username,
         u.full_name,
         m.tenant_id
       FROM core.users u
       JOIN core.tenant_memberships m
         ON m.user_id = u.id AND m.is_active = true
       JOIN core.tenants t
         ON t.id = m.tenant_id AND t.status IN ('active', 'trial')
       WHERE (LOWER(u.email) = $1 OR LOWER(u.username) = $1)
         AND u.is_active = true
       ORDER BY m.created_at ASC
       LIMIT 1`,
      [normalizedIdentifier]
    );

    const user = lookup.rows[0] as
      | {
          id: string;
          email: string | null;
          username: string;
          full_name: string;
          tenant_id: string;
        }
      | undefined;

    if (user) {
      const client = await pool.connect();
      let rawToken = '';
      try {
        await client.query('BEGIN');
        const issued = await issuePasswordResetToken(client, {
          userId: user.id,
          tenantId: user.tenant_id,
          requestedBy: 'self',
        });
        rawToken = issued.rawToken;
        await client.query('COMMIT');
      } catch (txErr) {
        await client.query('ROLLBACK').catch(() => {});
        throw txErr;
      } finally {
        client.release();
      }

      const baseUrl = resolvePublicAppUrl(req);
      const resetUrl = `${baseUrl}/reset-password?token=${encodeURIComponent(rawToken)}`;
      const emailResult = user.email
        ? await sendResetEmailIfConfigured({
            to: user.email,
            fullName: user.full_name || user.username,
            resetUrl,
          })
        : { sent: false, provider: 'none' as const };

      await logAudit({
        tenant_id: user.tenant_id,
        user_id: user.id,
        action: 'password_reset_request',
        resource_type: 'password_reset_token',
        ip_address: ip,
        user_agent: userAgent,
        status: 'success',
        metadata: {
          identifier: scrubIdentifierForLog(normalizedIdentifier),
          email_provider: emailResult.provider,
          email_sent: emailResult.sent,
        },
      });
    }

    return NextResponse.json({
      ok: true,
      message: NEUTRAL_MESSAGE,
    });
  } catch (caught) {
    const err = caught instanceof Error ? caught : new Error(String(caught));
    console.error('Forgot Password API Error:', err.message);
    return NextResponse.json(
      { error: { code: 'internal_error', message: 'Terjadi kesalahan server.' } },
      { status: 500 }
    );
  }
}
