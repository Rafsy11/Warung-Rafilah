import * as crypto from 'node:crypto';
import type { NextResponse } from 'next/server';
import { getJwtSecret } from '@/lib/runtime-env';

export const MIN_SESSION_DURATION_HOURS = 1;
export const MAX_SESSION_DURATION_HOURS = 72;
export const DEFAULT_SESSION_DURATION_HOURS = 24;
export const SECONDS_PER_HOUR = 60 * 60;
export const SESSION_DURATION_DEFAULT_SEC = SECONDS_PER_HOUR * DEFAULT_SESSION_DURATION_HOURS;
export const SESSION_DURATION_REMEMBER_SEC = SECONDS_PER_HOUR * 24 * 30;
export const SIGNUP_TRIAL_DAYS = 14;

/**
 * Resolves the effective login session lifetime in seconds based on the outlet's
 * security policy and the user's remember-me preference.
 * Clamps configured hours strictly to `[1, 72]` and ignores `rememberMe` when disabled.
 *
 * @param opts - Outlet session policy and user remember-me choice.
 * @returns Effective session duration in seconds.
 * @example
 * resolveLoginSessionDurationSec({ sessionDurationHours: 8, rememberMeEnabled: false, rememberMe: true }); // 28800
 */
export function resolveLoginSessionDurationSec(opts: {
  sessionDurationHours?: number | null;
  rememberMeEnabled?: boolean | null;
  rememberMe?: boolean;
}): number {
  const allowRemember = opts.rememberMeEnabled !== false;
  if (opts.rememberMe && allowRemember) {
    return SESSION_DURATION_REMEMBER_SEC;
  }
  const rawHours = Number(opts.sessionDurationHours);
  const clampedHours = Number.isFinite(rawHours)
    ? Math.min(MAX_SESSION_DURATION_HOURS, Math.max(MIN_SESSION_DURATION_HOURS, Math.round(rawHours)))
    : DEFAULT_SESSION_DURATION_HOURS;
  return clampedHours * SECONDS_PER_HOUR;
}

export interface SessionJwtClaims {
  sub: string;
  username: string;
  full_name: string;
  role: string;
  tenant_id: string;
  outlet_id: string;
}

export interface SignedSessionToken {
  token: string;
  tokenHash: string;
  exp: number;
}

/**
 * Returns the configured authentication session cookie name.
 *
 * @returns Cookie name string (defaults to `'pos_session'`).
 * @example
 * const name = getSessionCookieName();
 */
export function getSessionCookieName(): string {
  return process.env.SESSION_COOKIE_NAME || 'pos_session';
}

/**
 * Detects whether an incoming request arrived over HTTPS (directly or behind a proxy).
 *
 * @param req - Incoming HTTP request.
 * @returns `true` if request transport is HTTPS.
 * @example
 * const secure = isSecureRequest(req);
 */
export function isSecureRequest(req: Request): boolean {
  const forwardedProto = req.headers.get('x-forwarded-proto');
  const cfVisitor = req.headers.get('cf-visitor');
  try {
    return (
      forwardedProto === 'https' ||
      Boolean(cfVisitor && cfVisitor.includes('https')) ||
      new URL(req.url).protocol === 'https:'
    );
  } catch {
    return forwardedProto === 'https';
  }
}

/**
 * Computes the SHA-256 hex digest persisted in `core.sessions.token_hash`.
 *
 * @param token - Raw JWT session token.
 * @returns Lowercase hex SHA-256 hash.
 * @example
 * const digest = hashSessionToken(token);
 */
export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/**
 * Signs an HS256 JWT containing user, role, tenant, and outlet claims.
 *
 * @param claims - Verified session identity and tenant/outlet context.
 * @param durationSec - Session lifetime in seconds.
 * @returns Signed JWT, its SHA-256 hash, and UNIX expiration timestamp.
 * @example
 * const signed = signSessionJwt(claims, SESSION_DURATION_DEFAULT_SEC);
 */
export function signSessionJwt(
  claims: SessionJwtClaims,
  durationSec = SESSION_DURATION_DEFAULT_SEC
): SignedSessionToken {
  const jwtSecret = getJwtSecret();
  const exp = Math.floor(Date.now() / 1000) + durationSec;
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payloadObj = {
    ...claims,
    jti: crypto.randomUUID(),
    exp,
  };
  const payload = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  const signature = crypto
    .createHmac('sha256', jwtSecret)
    .update(`${header}.${payload}`)
    .digest('base64url');
  const token = `${header}.${payload}.${signature}`;

  return {
    token,
    tokenHash: hashSessionToken(token),
    exp,
  };
}

/**
 * Attaches an `HttpOnly` signed session cookie onto a `NextResponse`.
 *
 * @param res - Outgoing response.
 * @param req - Incoming request (used for HTTPS detection).
 * @param token - Signed JWT value.
 * @param maxAgeSec - Cookie maxAge in seconds.
 * @example
 * setSessionCookie(res, req, signed.token, SESSION_DURATION_DEFAULT_SEC);
 */
export function setSessionCookie(
  res: NextResponse,
  req: Request,
  token: string,
  maxAgeSec: number
): void {
  res.cookies.set(getSessionCookieName(), token, {
    httpOnly: true,
    secure: isSecureRequest(req) || process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: maxAgeSec,
  });
}

/**
 * Clears the session cookie and instructs browsers to wipe cached auth/storage state.
 *
 * @param res - Outgoing response.
 * @param req - Incoming request.
 * @example
 * clearSessionCookie(res, req);
 */
export function clearSessionCookie(res: NextResponse, req: Request): void {
  res.headers.set('Clear-Site-Data', '"cookies", "storage", "cache"');
  res.cookies.set(getSessionCookieName(), '', {
    httpOnly: true,
    secure: isSecureRequest(req) || process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
    expires: new Date(0),
  });
}

/**
 * Generates a URL-safe lowercase tenant slug from a merchant's store name.
 *
 * @param storeName - Store display name.
 * @returns Normalized slug prefix (without collision suffix).
 * @example
 * slugifyTenantName('Kopi Senja Nusantara!') // 'kopi-senja-nusantara'
 */
export function slugifyTenantName(storeName: string): string {
  const base = storeName
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return base || 'toko-umkm';
}

/**
 * Derives a clean internal username candidate from an email address (max 50 chars).
 *
 * @param email - Normalized lowercase email address.
 * @returns Candidate username matching `[a-z0-9._-]`.
 * @example
 * deriveUsernameFromEmail('budi.santoso@example.com') // 'budi.santoso'
 */
export function deriveUsernameFromEmail(email: string): string {
  const local = (email.split('@')[0] || 'owner')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '.')
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 38);
  return local.length >= 3 ? local : `owner_${crypto.randomBytes(3).toString('hex')}`;
}

/**
 * Masks an email address or login identifier before writing to application or audit logs
 * to honor privacy data-minimization guidelines.
 *
 * @param identifier - Raw email or username string.
 * @returns Redacted identifier safe for logs.
 * @example
 * scrubIdentifierForLog('owner@kopisenja.id') // 'o***@kopisenja.id'
 */
export function scrubIdentifierForLog(identifier: string): string {
  const clean = identifier.trim();
  if (!clean) return '';
  const atIndex = clean.indexOf('@');
  if (atIndex > 0) {
    const domain = clean.slice(atIndex + 1);
    return `${clean[0]}***@${domain}`;
  }
  if (clean.length <= 2) return '***';
  return `${clean[0]}***${clean[clean.length - 1]}`;
}
