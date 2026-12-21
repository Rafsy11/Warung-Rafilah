import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { isSecureRequest } from '@/lib/auth/session-token';

export const PLATFORM_ADMIN_COOKIE = 'fahinex_platform_admin';
export const MIN_PLATFORM_SECRET_LENGTH = 24;
export const PLATFORM_ADMIN_TTL_SEC = 8 * 60 * 60;
const CLOCK_SKEW_TOLERANCE_SEC = 60;

interface PlatformCookiePayload {
  role: 'platform_admin';
  iat: number;
  exp: number;
  jti: string;
}

function getConfiguredSecret(): string | null {
  const raw = process.env.PLATFORM_ADMIN_SECRET;
  if (typeof raw !== 'string') return null;
  if (raw.trim().length < MIN_PLATFORM_SECRET_LENGTH) return null;
  return raw;
}

function sha256Buffer(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

function signPayload(encodedPayload: string, secret: string): string {
  return createHmac('sha256', secret).update(encodedPayload, 'utf8').digest('base64url');
}

function parseCookieHeader(cookieHeader: string | null, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  const segments = cookieHeader.split(';');
  for (const segment of segments) {
    const eqIndex = segment.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = segment.slice(0, eqIndex).trim();
    if (key === name) {
      const rawValue = segment.slice(eqIndex + 1).trim();
      try {
        return decodeURIComponent(rawValue);
      } catch {
        return rawValue;
      }
    }
  }
  return undefined;
}

/**
 * Checks whether `PLATFORM_ADMIN_SECRET` is configured and meets the minimum length requirement.
 *
 * @returns `true` if platform admin access is enabled.
 * @example
 * if (!isPlatformAdminConfigured()) return platformAdminDisabledResponse();
 */
export function isPlatformAdminConfigured(): boolean {
  return getConfiguredSecret() !== null;
}

/**
 * Returns the canonical fail-closed HTTP 503 response when platform admin is disabled.
 *
 * @returns `NextResponse` with status 503 and code `platform_admin_disabled`.
 * @example
 * if (!isPlatformAdminConfigured()) return platformAdminDisabledResponse();
 */
export function platformAdminDisabledResponse(): NextResponse {
  return NextResponse.json(
    {
      error: {
        code: 'platform_admin_disabled',
        message: 'PLATFORM_ADMIN_SECRET belum dikonfigurasi (minimal 24 karakter).',
      },
    },
    { status: 503 }
  );
}

/**
 * Constant-time verification of a candidate platform admin secret against `process.env.PLATFORM_ADMIN_SECRET`.
 * Always hashes both values with SHA-256 before `timingSafeEqual` so buffer lengths are identical.
 *
 * @param candidate - Raw secret submitted via login body or Bearer header.
 * @returns `true` when configured and matching.
 * @example
 * const valid = verifyPlatformAdminSecret(headerSecret);
 */
export function verifyPlatformAdminSecret(candidate: string): boolean {
  const configured = getConfiguredSecret();
  if (!configured || typeof candidate !== 'string' || !candidate) {
    return false;
  }
  const expectedDigest = sha256Buffer(configured);
  const candidateDigest = sha256Buffer(candidate);
  return timingSafeEqual(expectedDigest, candidateDigest);
}

/**
 * Creates an HMAC-SHA256 signed session cookie value for the founder platform admin console.
 *
 * @param nowSec - Optional Unix epoch seconds override (for deterministic tests).
 * @returns Signed `<base64url-payload>.<base64url-signature>` string.
 * @throws {Error} If `PLATFORM_ADMIN_SECRET` is unset or shorter than 24 characters.
 * @example
 * const cookieValue = createPlatformAdminCookieValue();
 */
export function createPlatformAdminCookieValue(nowSec = Math.floor(Date.now() / 1000)): string {
  const secret = getConfiguredSecret();
  if (!secret) {
    throw new Error('PLATFORM_ADMIN_SECRET belum dikonfigurasi (minimal 24 karakter).');
  }
  const payload: PlatformCookiePayload = {
    role: 'platform_admin',
    iat: nowSec,
    exp: nowSec + PLATFORM_ADMIN_TTL_SEC,
    jti: randomUUID(),
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = signPayload(encodedPayload, secret);
  return `${encodedPayload}.${signature}`;
}

/**
 * Verifies an HMAC-SHA256 signed platform admin cookie value and its TTL window.
 *
 * @param token - Cookie value extracted from `fahinex_platform_admin`.
 * @param nowSec - Optional Unix epoch seconds override (for deterministic tests).
 * @returns `true` if signature, role, and expiry are valid.
 * @example
 * const isValid = verifyPlatformAdminCookieValue(cookieVal);
 */
export function verifyPlatformAdminCookieValue(
  token: string | undefined,
  nowSec = Math.floor(Date.now() / 1000)
): boolean {
  const secret = getConfiguredSecret();
  if (!secret || typeof token !== 'string') return false;

  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [encodedPayload, providedSig] = parts;
  if (!encodedPayload || !providedSig) return false;

  const expectedSig = signPayload(encodedPayload, secret);
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  const providedBuf = Buffer.from(providedSig, 'utf8');
  if (expectedBuf.length !== providedBuf.length || !timingSafeEqual(expectedBuf, providedBuf)) {
    return false;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8')) as Partial<PlatformCookiePayload>;
    if (parsed.role !== 'platform_admin') return false;
    if (typeof parsed.iat !== 'number' || !Number.isFinite(parsed.iat)) return false;
    if (typeof parsed.exp !== 'number' || !Number.isFinite(parsed.exp)) return false;
    if (parsed.iat > nowSec + CLOCK_SKEW_TOLERANCE_SEC) return false;
    if (parsed.exp <= nowSec) return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * Extracts and validates the platform admin cookie from an incoming `Request`.
 *
 * @param req - Incoming HTTP request.
 * @returns `true` if a valid platform admin cookie is attached.
 * @example
 * const authenticated = isPlatformAdminCookieAuthenticated(req);
 */
export function isPlatformAdminCookieAuthenticated(req: Request): boolean {
  const token = parseCookieHeader(req.headers.get('cookie'), PLATFORM_ADMIN_COOKIE);
  return verifyPlatformAdminCookieValue(token);
}

/**
 * Attaches the HttpOnly signed platform admin cookie to a `NextResponse`.
 *
 * @param res - Outgoing NextResponse.
 * @param req - Incoming request (used for HTTPS detection).
 * @param token - Signed value returned by `createPlatformAdminCookieValue`.
 * @example
 * setPlatformAdminCookie(res, req, createPlatformAdminCookieValue());
 */
export function setPlatformAdminCookie(res: NextResponse, req: Request, token: string): void {
  res.cookies.set(PLATFORM_ADMIN_COOKIE, token, {
    httpOnly: true,
    secure: isSecureRequest(req) || process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: PLATFORM_ADMIN_TTL_SEC,
  });
}

/**
 * Clears the platform admin cookie on logout.
 *
 * @param res - Outgoing NextResponse.
 * @param req - Incoming request (used for HTTPS detection).
 * @example
 * clearPlatformAdminCookie(res, req);
 */
export function clearPlatformAdminCookie(res: NextResponse, req: Request): void {
  res.cookies.set(PLATFORM_ADMIN_COOKIE, '', {
    httpOnly: true,
    secure: isSecureRequest(req) || process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
    expires: new Date(0),
  });
}

/**
 * Enforces fail-closed platform admin authentication via `Authorization: Bearer <secret>`
 * or the signed `fahinex_platform_admin` cookie.
 *
 * @param req - Incoming HTTP request to `/api/platform/*`.
 * @returns `null` when authorized, or a `503` / `401` `NextResponse` to return immediately.
 * @example
 * const denied = requirePlatformAdmin(req);
 * if (denied) return denied;
 */
export function requirePlatformAdmin(req: Request): NextResponse | null {
  if (!isPlatformAdminConfigured()) {
    return platformAdminDisabledResponse();
  }

  const authHeader = req.headers.get('authorization');
  if (authHeader) {
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    if (match?.[1] && verifyPlatformAdminSecret(match[1].trim())) {
      return null;
    }
  }

  if (isPlatformAdminCookieAuthenticated(req)) {
    return null;
  }

  return NextResponse.json(
    {
      error: {
        code: 'platform_unauthorized',
        message: 'Akses admin platform diperlukan.',
      },
    },
    { status: 401 }
  );
}
