import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  PLATFORM_ADMIN_TTL_SEC,
  clearPlatformAdminCookie,
  createPlatformAdminCookieValue,
  isPlatformAdminConfigured,
  isPlatformAdminCookieAuthenticated,
  platformAdminDisabledResponse,
  setPlatformAdminCookie,
  verifyPlatformAdminSecret,
} from '@/lib/auth/platform-admin';
import { getClientIp } from '@/lib/audit-logger';
import { rateLimiter } from '@/lib/rate-limiter';

const LOGIN_RATE_LIMIT_MAX = 5;
const LOGIN_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const MAX_SECRET_INPUT_LENGTH = 512;

const platformAuthSchema = z.object({
  secret: z.string().min(1).max(MAX_SECRET_INPUT_LENGTH),
});

function resolvePlatformAuthActor(req: Request): string {
  const ip = getClientIp(req);
  if (ip !== 'unknown') {
    return `ip:${ip}`;
  }
  const fingerprintSeed = `${req.headers.get('user-agent') || 'ua'}|${req.headers.get('accept-language') || 'lang'}`;
  const hash = createHash('sha256').update(fingerprintSeed).digest('hex').slice(0, 12);
  return `client:${hash}`;
}

export async function GET(req: Request) {
  if (!isPlatformAdminConfigured()) {
    return platformAdminDisabledResponse();
  }
  const authenticated = isPlatformAdminCookieAuthenticated(req);
  return NextResponse.json(
    { configured: true, authenticated },
    { headers: { 'Cache-Control': 'private, no-store' } }
  );
}

export async function POST(req: Request) {
  if (!isPlatformAdminConfigured()) {
    return platformAdminDisabledResponse();
  }

  const rateLimitKey = `platform_auth:${resolvePlatformAuthActor(req)}`;
  if (rateLimiter.isRateLimited(rateLimitKey, LOGIN_RATE_LIMIT_MAX, LOGIN_RATE_LIMIT_WINDOW_MS)) {
    const retryAfter = rateLimiter.getTimeUntilReset(rateLimitKey, LOGIN_RATE_LIMIT_WINDOW_MS);
    return NextResponse.json(
      {
        error: {
          code: 'rate_limited',
          message: `Terlalu banyak percobaan login admin. Coba lagi dalam ${retryAfter} detik.`,
        },
      },
      {
        status: 429,
        headers: { 'Retry-After': retryAfter.toString() },
      }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { error: { code: 'invalid_json', message: 'Body permintaan harus berupa JSON valid.' } },
      { status: 400 }
    );
  }

  const parsed = platformAuthSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: 'validation_error', message: 'Kunci admin platform wajib diisi.' } },
      { status: 400 }
    );
  }

  if (!verifyPlatformAdminSecret(parsed.data.secret)) {
    return NextResponse.json(
      { error: { code: 'invalid_secret', message: 'Kunci admin platform salah.' } },
      { status: 401 }
    );
  }

  rateLimiter.reset(rateLimitKey);
  const cookieValue = createPlatformAdminCookieValue();
  const res = NextResponse.json(
    { ok: true, authenticated: true, expires_in: PLATFORM_ADMIN_TTL_SEC },
    { headers: { 'Cache-Control': 'private, no-store' } }
  );
  setPlatformAdminCookie(res, req, cookieValue);
  return res;
}

export async function DELETE(req: Request) {
  if (!isPlatformAdminConfigured()) {
    return platformAdminDisabledResponse();
  }
  const res = NextResponse.json(
    { ok: true, authenticated: false },
    { headers: { 'Cache-Control': 'private, no-store' } }
  );
  clearPlatformAdminCookie(res, req);
  return res;
}
