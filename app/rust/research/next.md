# Research: Next.js 16 (`next/server`, `proxy.ts`) -> Axum 0.8 + Tower-HTTP

## Primary Sources
- Original codebase: `app/proxy.ts`, `app/lib/rbac.ts`, `app/lib/rate-limiter.ts`, `app/next.config.ts` (`next@^16.3.5`).
- Axum 0.8 docs (`docs.rs/axum/0.8`): `Router`, `middleware::from_fn_with_state`, `Router::layer` vs `Router::route_layer`, `Router::fallback`, path parameter syntax (`{id}`, replacing Axum 0.7 `:id`).
- `tower-http` docs (`docs.rs/tower-http`): `services::ServeDir`, `services::ServeFile`.
- `axum-extra` docs (`docs.rs/axum-extra`): `extract::cookie::CookieJar`.
- `hmac` + `sha2` + `base64` docs (`docs.rs`): constant-time HMAC-SHA256 verification and SHA-256 hex digest.

## Architecture Mapping
1. **File-Based App Router -> Explicit Axum 0.8 Router**:
   - Next.js routes `app/app/api/<segments>/route.ts` map 1:1 to Axum `.route("/api/<segments>", ...)` using Axum 0.8 brace syntax `{id}` (e.g., `/api/products/{id}`, `/api/customers/{id}/pay-debt`).
   - All 53 route files expose 71 HTTP method handlers (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`).
2. **Global Middleware (`app/proxy.ts`) -> `axum::middleware::from_fn_with_state`**:
   - In Axum 0.8, `.layer(...)` wraps all declared `.route(...)`, `.nest_service(...)`, AND `.fallback(...)` handlers (whereas `.route_layer(...)` excludes fallbacks). Apply the `proxy` middleware with `.layer(...)` after registering routes and fallback, before `.with_state(...)`.
   - Matcher parity (`proxy.ts:150`): skip auth/CSRF on static image/Next assets (`/_next/static`, `/_next/image`, `/favicon.ico`, `*.png`, `*.svg`, `*.jpg`, `*.jpeg`) and apply security headers only on `PUBLIC_PATHS`: `['/login', '/api/auth/login', '/api/health', '/manifest.json', '/sw.js', '/offline.html', '/offline.js']` plus `/_next*` and `/favicon*`.
3. **JWT + DB Session Verification (`proxy.ts:10-87`)**:
   - Cookie name: `SESSION_COOKIE_NAME` env var or `'pos_session'`.
   - Token format: `header.payload.sig` (base64url without padding).
   - Signature check: HMAC-SHA256 over UTF-8 bytes of `"{header}.{payload}"` using `getJwtSecret()`, constant-time verify against decoded `sig` bytes (`hmac::Mac::verify_slice`).
   - Payload check: decode `payload` base64url JSON; valid iff `decoded.exp > floor(now_secs)`.
   - DB check: `SELECT u.role FROM core.sessions s JOIN core.users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.user_id=$2 AND s.expires_at>now() AND u.is_active=true` with `sha256_hex(token)` and `decoded.sub`. DB failure returns `503 { "error": "Database belum siap. Coba kembali." }` (note: flat string `error`, NOT nested `{ code, message }`!).
4. **Header Stripping, CSRF & Security Headers (`proxy.ts:54-145`)**:
   - ALWAYS strip client-supplied `x-user-id` and `x-user-role` before checking CSRF or setting authenticated headers.
   - CSRF check on `POST|PUT|PATCH|DELETE` under `/api/`: if both `origin || referer` and `host` exist, parse `origin` via WHATWG `url::Url` and compare `host[:port]` (`origin.host_str()` + optional `:port`) against `Host` header. Mismatch -> `403 { "error": { "code": "csrf_forbidden", "message": "Permintaan ditolak karena ketidaksesuaian asal (CSRF Protection)." } }` with security headers. Unparseable URL -> `403 { "error": "Origin tidak valid." }` (flat string, no security headers in original!).
   - Unauthenticated `/api/*` -> `401 { "error": { "code": "unauthorized", "message": "Sesi tidak valid atau telah berakhir." } }` with security headers.
   - Unauthenticated page route -> `307` redirect to `/login?next=<pathname><search>` with security headers.
   - Authenticated response -> set `Cache-Control: private, no-store` plus the 6 security headers.

## Semantic Traps
- **Flat vs Envelope Error Bodies in `proxy.ts`**: Line 85 (`503`) and line 111 (`403` invalid origin URL) return `{ "error": "..." }` (string) instead of `{ "error": { "code", "message" } }`. Must preserve verbatim per `ADR-002`.
- **URL `host` vs `hostname`**: JS `new URL(origin).host` includes non-default port (e.g. `localhost:3000`); Rust `url::Url::host_str()` omits port! Must format with `port()` when present (`match url.port() { Some(p) => format!("{h}:{p}"), None => h.to_string() }`).
- **Base64url Padding**: `proxy.ts` normalizes `-`/`_` and pads to multiple of 4 before `atob`. Use `base64::engine::general_purpose::URL_SAFE_NO_PAD` (or tolerate optional `=`).
- **Cookie Parsing**: Read only the exact cookie named `SESSION_COOKIE_NAME`; never fail the whole request if unrelated cookies contain non-UTF-8 or weird values.
