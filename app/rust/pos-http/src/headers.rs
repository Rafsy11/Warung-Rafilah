//! Exact HTTP security header, `Vary`, cookie parsing, and `Set-Cookie` formatting matching
//! `app/next.config.ts`, `app/proxy.ts`, and `app/app/api/auth/{login,logout}/route.ts`.

use axum::http::{HeaderMap, HeaderName, HeaderValue, header};
use chrono::{DateTime, Utc};

pub const CSP_HEADER: &str = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data: blob:; font-src 'self' https://fonts.gstatic.com data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";
pub const NEXT_CONFIG_PERMISSIONS_POLICY: &str =
    "camera=(self), microphone=(), geolocation=(), interest-cohort=(), payment=()";
pub const PROXY_PERMISSIONS_POLICY: &str = "camera=(self), microphone=(), geolocation=()";
pub const NEXT_CONFIG_HSTS: &str = "max-age=63072000; includeSubDomains; preload";
pub const PROXY_HSTS: &str = "max-age=31536000; includeSubDomains; preload";
pub const NEXT_ROUTE_VARY: &str =
    "rsc, next-router-state-tree, next-router-prefetch, next-router-segment-prefetch";
pub const SESSION_MAX_AGE_SECS: i64 = 60 * 60 * 24;

static X_DNS_PREFETCH_CONTROL: HeaderName = HeaderName::from_static("x-dns-prefetch-control");
static X_FRAME_OPTIONS: HeaderName = HeaderName::from_static("x-frame-options");
static X_CONTENT_TYPE_OPTIONS: HeaderName = HeaderName::from_static("x-content-type-options");
static X_XSS_PROTECTION: HeaderName = HeaderName::from_static("x-xss-protection");
static REFERRER_POLICY: HeaderName = HeaderName::from_static("referrer-policy");
static PERMISSIONS_POLICY: HeaderName = HeaderName::from_static("permissions-policy");
static STRICT_TRANSPORT_SECURITY: HeaderName = HeaderName::from_static("strict-transport-security");
static CONTENT_SECURITY_POLICY: HeaderName = HeaderName::from_static("content-security-policy");

/// Apply base headers from `app/next.config.ts` (`source: '/(.*)'`).
pub fn apply_next_config_headers(headers: &mut HeaderMap) {
    headers.insert(
        X_DNS_PREFETCH_CONTROL.clone(),
        HeaderValue::from_static("on"),
    );
    headers.insert(
        STRICT_TRANSPORT_SECURITY.clone(),
        HeaderValue::from_static(NEXT_CONFIG_HSTS),
    );
    headers.insert(X_FRAME_OPTIONS.clone(), HeaderValue::from_static("DENY"));
    headers.insert(
        X_CONTENT_TYPE_OPTIONS.clone(),
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(
        X_XSS_PROTECTION.clone(),
        HeaderValue::from_static("1; mode=block"),
    );
    headers.insert(
        REFERRER_POLICY.clone(),
        HeaderValue::from_static("strict-origin-when-cross-origin"),
    );
    headers.insert(
        PERMISSIONS_POLICY.clone(),
        HeaderValue::from_static(NEXT_CONFIG_PERMISSIONS_POLICY),
    );
    headers.insert(
        CONTENT_SECURITY_POLICY.clone(),
        HeaderValue::from_static(CSP_HEADER),
    );
}

/// Apply `applySecurityHeaders` overrides from `app/proxy.ts:54-62` on top of `next.config.ts`.
pub fn apply_proxy_security_headers(headers: &mut HeaderMap) {
    apply_next_config_headers(headers);
    headers.insert(
        PERMISSIONS_POLICY.clone(),
        HeaderValue::from_static(PROXY_PERMISSIONS_POLICY),
    );
    headers.insert(
        STRICT_TRANSPORT_SECURITY.clone(),
        HeaderValue::from_static(PROXY_HSTS),
    );
}

/// Set `Vary` header emitted by Next.js App Router route handlers.
pub fn apply_route_vary(headers: &mut HeaderMap) {
    headers.insert(header::VARY, HeaderValue::from_static(NEXT_ROUTE_VARY));
}

/// Set `Vary: Accept-Encoding` emitted by Next.js middleware short-circuit responses.
pub fn apply_middleware_vary(headers: &mut HeaderMap) {
    headers.insert(header::VARY, HeaderValue::from_static("Accept-Encoding"));
}

/// Extract a named cookie value from `Cookie` request headers (`app/proxy.ts:75`).
pub fn extract_cookie(headers: &HeaderMap, name: &str) -> Option<String> {
    for value in headers.get_all(header::COOKIE) {
        let Ok(raw) = value.to_str() else {
            continue;
        };
        for pair in raw.split(';') {
            let trimmed = pair.trim();
            if let Some((k, v)) = trimmed.split_once('=')
                && k.trim() == name
            {
                return Some(v.trim().to_string());
            }
        }
    }
    None
}

/// Match `isHttps` check from `login/route.ts:161-163` and `logout/route.ts:8-10`.
pub fn is_https_request(headers: &HeaderMap, uri_scheme: Option<&str>) -> bool {
    let forwarded_proto = headers
        .get("x-forwarded-proto")
        .and_then(|v| v.to_str().ok());
    if forwarded_proto == Some("https") {
        return true;
    }
    let cf_visitor = headers.get("cf-visitor").and_then(|v| v.to_str().ok());
    if cf_visitor.is_some_and(|v| v.contains("https")) {
        return true;
    }
    uri_scheme == Some("https")
}

/// Format `Set-Cookie` matching Next.js `res.cookies.set` in `login/route.ts:165-171`.
pub fn format_session_cookie(
    cookie_name: &str,
    token: &str,
    expires_unix_secs: i64,
    secure: bool,
) -> String {
    let expires = DateTime::<Utc>::from_timestamp(expires_unix_secs, 0)
        .unwrap_or(DateTime::<Utc>::UNIX_EPOCH)
        .format("%a, %d %b %Y %H:%M:%S GMT");
    let secure_part = if secure { "; Secure" } else { "" };
    format!(
        "{cookie_name}={token}; Path=/; Expires={expires}; Max-Age={SESSION_MAX_AGE_SECS}{secure_part}; HttpOnly; SameSite=lax"
    )
}

/// Format clearing `Set-Cookie` matching Next.js `res.cookies.set` in `logout/route.ts:31-38`.
pub fn format_clear_cookie(cookie_name: &str, secure: bool) -> String {
    let secure_part = if secure { "; Secure" } else { "" };
    format!(
        "{cookie_name}=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0{secure_part}; HttpOnly; SameSite=lax"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_cookies_and_formats_set_cookie_matching_nextjs() {
        let mut h = HeaderMap::new();
        h.insert(
            header::COOKIE,
            HeaderValue::from_static("foo=1; pos_session=abc.def.ghi; bar=2"),
        );
        assert_eq!(
            extract_cookie(&h, "pos_session").as_deref(),
            Some("abc.def.ghi")
        );
        assert_eq!(extract_cookie(&h, "missing"), None);

        let set = format_session_cookie("pos_session", "tok", 1_797_292_854, true);
        assert_eq!(
            set,
            "pos_session=tok; Path=/; Expires=Tue, 15 Dec 2026 00:00:54 GMT; Max-Age=86400; Secure; HttpOnly; SameSite=lax"
        );

        let cleared = format_clear_cookie("pos_session", true);
        assert_eq!(
            cleared,
            "pos_session=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; Secure; HttpOnly; SameSite=lax"
        );
    }
}
