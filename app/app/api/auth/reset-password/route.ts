import { NextResponse } from 'next/server';
import { z } from 'zod';
import { db as pool } from '@/lib/db';
import { rateLimiter, getRateLimitActor } from '@/lib/rate-limiter';
import { logAudit, getClientIp, getUserAgent } from '@/lib/audit-logger';
import { hashResetToken } from '@/lib/auth/password-reset';

const RESET_PASSWORD_WINDOW_MS = 15 * 60 * 1000;
const RESET_PASSWORD_LIMIT = 10;
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 64;
const PASSWORD_COMPLEXITY_REGEX = /^(?=.*[A-Za-z])(?=.*\d).+$/;
const INVALID_TOKEN_MESSAGE = 'Tautan reset tidak valid atau sudah kedaluwarsa.';

const resetPasswordSchema = z.object({
  token: z
    .string()
    .trim()
    .min(16, INVALID_TOKEN_MESSAGE)
    .max(256, INVALID_TOKEN_MESSAGE),
  newPassword: z
    .string()
    .min(MIN_PASSWORD_LENGTH, `Password baru minimal ${MIN_PASSWORD_LENGTH} karakter.`)
    .max(MAX_PASSWORD_LENGTH, `Password baru maksimal ${MAX_PASSWORD_LENGTH} karakter.`)
    .regex(PASSWORD_COMPLEXITY_REGEX, 'Password baru harus mengandung minimal 1 huruf dan 1 angka.'),
});

/**
 * Completes a password reset inside a DB transaction using a single-use hashed token,
 * updates `core.users.pin_hash` via pgcrypto bcrypt, and revokes all active sessions.
 * Rate-limited to 10 requests per 15 minutes per IP/actor.
 *
 * @param req - Incoming POST request with `{ token, newPassword }`.
 * @returns HTTP 200 on success, 400 on invalid/expired token or weak password, 429 on rate limit.
 */
export async function POST(req: Request) {
  const ip = getClientIp(req);
  const userAgent = getUserAgent(req);
  const actorBucket = ip !== 'unknown' ? `ip:${ip}` : getRateLimitActor(req);
  const rateLimitKey = `reset-password:actor:${actorBucket}`;

  if (rateLimiter.isRateLimited(rateLimitKey, RESET_PASSWORD_LIMIT, RESET_PASSWORD_WINDOW_MS)) {
    const retryAfter = rateLimiter.getTimeUntilReset(rateLimitKey, RESET_PASSWORD_WINDOW_MS);
    return NextResponse.json(
      {
        error: {
          code: 'rate_limited',
          message: `Terlalu banyak percobaan reset password. Coba lagi dalam ${retryAfter} detik.`,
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

    const parsed = resetPasswordSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: {
            code: 'validation_error',
            message: parsed.error.issues[0]?.message || 'Data reset password tidak valid.',
          },
        },
        { status: 400 }
      );
    }

    const { token, newPassword } = parsed.data;
    const tokenHash = hashResetToken(token);
    const client = await pool.connect();

    let tokenRow:
      | {
          id: string;
          user_id: string;
          tenant_id: string;
          is_usable: boolean;
        }
      | undefined;
    let revokedSessions = 0;

    try {
      await client.query('BEGIN');

      const selectRes = await client.query(
        `SELECT
           t.id,
           t.user_id,
           t.tenant_id,
           (t.used_at IS NULL AND t.expires_at > now()) AS is_usable
         FROM core.password_reset_tokens t
         JOIN core.users u ON u.id = t.user_id
         WHERE t.token_hash = $1
           AND u.is_active = true
         FOR UPDATE OF t`,
        [tokenHash]
      );

      tokenRow = selectRes.rows[0] as typeof tokenRow;
      if (!tokenRow || !tokenRow.is_usable) {
        await client.query('ROLLBACK');
        await logAudit({
          tenant_id: tokenRow?.tenant_id ?? null,
          user_id: tokenRow?.user_id,
          action: 'password_reset_complete',
          resource_type: 'password_reset_token',
          resource_id: tokenRow?.id,
          ip_address: ip,
          user_agent: userAgent,
          status: 'failed',
          error_message: 'Invalid or expired reset token',
        });
        return NextResponse.json(
          { error: { code: 'invalid_reset_token', message: INVALID_TOKEN_MESSAGE } },
          { status: 400 }
        );
      }

      await client.query(
        `UPDATE core.password_reset_tokens
         SET used_at = now()
         WHERE user_id = $1 AND used_at IS NULL`,
        [tokenRow.user_id]
      );

      // Delete sessions before updating core.users so trg_revoke_user_sessions
      // does not zero out the returned count of revoked sessions.
      const revokeRes = await client.query(
        `DELETE FROM core.sessions
         WHERE user_id = $1
         RETURNING token_hash`,
        [tokenRow.user_id]
      );
      revokedSessions = revokeRes.rows.length;

      await client.query(
        `UPDATE core.users
         SET pin_hash = crypt($1, gen_salt('bf', 10))
         WHERE id = $2`,
        [newPassword, tokenRow.user_id]
      );

      await client.query('COMMIT');
    } catch (txErr) {
      await client.query('ROLLBACK').catch(() => {});
      throw txErr;
    } finally {
      client.release();
    }

    await logAudit({
      tenant_id: tokenRow.tenant_id,
      user_id: tokenRow.user_id,
      action: 'password_reset_complete',
      resource_type: 'password_reset_token',
      resource_id: tokenRow.id,
      ip_address: ip,
      user_agent: userAgent,
      status: 'success',
      metadata: { revoked_sessions: revokedSessions },
    });

    return NextResponse.json({
      ok: true,
      message: 'Password berhasil diperbarui. Silakan masuk dengan password baru Anda.',
    });
  } catch (caught) {
    const err = caught instanceof Error ? caught : new Error(String(caught));
    console.error('Reset Password API Error:', err.message);
    return NextResponse.json(
      { error: { code: 'internal_error', message: 'Terjadi kesalahan server.' } },
      { status: 500 }
    );
  }
}
