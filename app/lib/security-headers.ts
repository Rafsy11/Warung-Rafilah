/**
 * Shared HTTP security header definitions used by both Next.js config and proxy middleware
 * to prevent conflicting policy values across static and dynamic routes.
 */

export interface SecurityHeaderEntry {
  key: string;
  value: string;
}

/**
 * Returns the canonical Content-Security-Policy string for the current environment.
 *
 * @param isDev - Whether Next.js is running in development mode (allows eval for Fast Refresh).
 * @returns Serialized CSP header value.
 * @example
 * const csp = buildContentSecurityPolicy(process.env.NODE_ENV !== 'production');
 */
export function buildContentSecurityPolicy(isDev: boolean): string {
  return [
    "default-src 'self'",
    isDev ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'" : "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "img-src 'self' data: blob:",
    "font-src 'self' https://fonts.gstatic.com data:",
    "connect-src 'self' ipc: http://ipc.localhost https://ipc.localhost",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self'",
  ].join('; ');
}

/**
 * Returns the unified security headers applied to every response.
 *
 * @param isDev - Whether Next.js is running in development mode.
 * @returns Array of key/value HTTP header pairs.
 * @example
 * const headers = getSecurityHeaders(false);
 */
export function getSecurityHeaders(isDev: boolean): SecurityHeaderEntry[] {
  const headers: SecurityHeaderEntry[] = [
    { key: 'X-DNS-Prefetch-Control', value: 'on' },
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=(), payment=()' },
    { key: 'Cross-Origin-Opener-Policy', value: 'same-origin-allow-popups' },
    { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
    { key: 'Content-Security-Policy', value: buildContentSecurityPolicy(isDev) },
  ];
  // Never emit long-lived HSTS on local HTTP development servers
  if (!isDev) {
    headers.push({
      key: 'Strict-Transport-Security',
      value: 'max-age=63072000; includeSubDomains; preload',
    });
  }
  return headers;
}
