//! Exact Axum 0.8 middleware port of `app/proxy.ts`.

use crate::headers::{
    apply_middleware_vary, apply_next_config_headers, apply_proxy_security_headers, extract_cookie,
};
use crate::state::AppState;
use axum::Json;
use axum::extract::{Request, State};
use axum::http::{HeaderName, HeaderValue, Method, StatusCode, header};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use chrono::Utc;
use pos_core::jwt::{SessionClaims, sha256_hex, verify_jwt};
use pos_core::types::ApiErrorEnvelope;
use serde_json::json;
use sqlx::Row;
use url::Url;
use uuid::Uuid;

const PUBLIC_PATHS: [&str; 7] = [
    "/login",
    "/api/auth/login",
    "/api/health",
    "/manifest.json",
    "/sw.js",
    "/offline.html",
    "/offline.js",
];

static X_USER_ID: HeaderName = HeaderName::from_static("x-user-id");
static X_USER_ROLE: HeaderName = HeaderName::from_static("x-user-role");

fn is_public_path(pathname: &str) -> bool {
    if PUBLIC_PATHS.contains(&pathname)
        || pathname.starts_with("/_next")
        || pathname.starts_with("/favicon")
    {
        return true;
    }
    !pathname.starts_with("/api/")
        && (pathname.ends_with(".png")
            || pathname.ends_with(".svg")
            || pathname.ends_with(".jpg")
            || pathname.ends_with(".jpeg"))
}

/// Extract WHATWG `URL.host` (`hostname` + optional `:port`), matching JS `new URL(origin).host`.
pub fn parse_origin_host(origin: &str) -> Option<String> {
    let parsed = Url::parse(origin).ok()?;
    let host = parsed.host_str()?;
    Some(match parsed.port() {
        Some(port) => format!("{host}:{port}"),
        None => host.to_string(),
    })
}

fn is_state_modifying(method: &Method) -> bool {
    matches!(
        *method,
        Method::POST | Method::PUT | Method::PATCH | Method::DELETE
    )
}

/// Verify CSRF Origin/Referer host against `Host` header (`app/proxy.ts:95-114`).
pub fn check_csrf(
    pathname: &str,
    method: &Method,
    origin_or_referer: Option<&str>,
    host: Option<&str>,
) -> Option<Response> {
    if !pathname.starts_with("/api/") || !is_state_modifying(method) {
        return None;
    }
    let (Some(origin), Some(host)) = (origin_or_referer, host) else {
        return None;
    };
    let Some(origin_host) = parse_origin_host(origin) else {
        // proxy.ts:111 returns flat `{ error: 'Origin tidak valid.' }` WITHOUT applySecurityHeaders.
        let mut res = (
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "Origin tidak valid." })),
        )
            .into_response();
        apply_next_config_headers(res.headers_mut());
        apply_middleware_vary(res.headers_mut());
        return Some(res);
    };
    if origin_host != host {
        let mut res = (
            StatusCode::FORBIDDEN,
            Json(ApiErrorEnvelope::new(
                "csrf_forbidden",
                "Permintaan ditolak karena ketidaksesuaian asal (CSRF Protection).",
            )),
        )
            .into_response();
        apply_proxy_security_headers(res.headers_mut());
        apply_middleware_vary(res.headers_mut());
        return Some(res);
    }
    None
}

async fn verify_session_with_db(
    state: &AppState,
    token: &str,
    claims: SessionClaims,
) -> Result<Option<SessionClaims>, ()> {
    let Ok(user_uuid) = Uuid::parse_str(&claims.sub) else {
        return Ok(None);
    };
    let token_hash = sha256_hex(token);
    let row = sqlx::query(
        "SELECT u.role FROM core.sessions s JOIN core.users u ON u.id = s.user_id \
         WHERE s.token_hash = $1 AND s.user_id = $2 AND s.expires_at > now() AND u.is_active = true",
    )
    .bind(token_hash)
    .bind(user_uuid)
    .fetch_optional(&state.db)
    .await
    .map_err(|_| ())?;

    let Some(row) = row else {
        return Ok(None);
    };
    let db_role: String = row.try_get("role").map_err(|_| ())?;
    if db_role != claims.role {
        return Ok(None);
    }
    Ok(Some(claims))
}

/// Port of `proxy(req)` (`app/proxy.ts:64-146`) for wired Rust routes.
pub async fn proxy_middleware(
    State(state): State<AppState>,
    mut req: Request,
    next: Next,
) -> Response {
    let pathname = req.uri().path().to_string();

    if is_public_path(&pathname) {
        let mut res = next.run(req).await;
        apply_proxy_security_headers(res.headers_mut());
        return res;
    }

    let token = extract_cookie(req.headers(), &state.session_cookie_name);
    let mut decoded: Option<SessionClaims> = None;
    if let Some(ref raw_token) = token
        && let Some(claims) = verify_jwt(raw_token, &state.jwt_secret, Utc::now().timestamp())
    {
        match verify_session_with_db(&state, raw_token, claims).await {
            Ok(valid) => decoded = valid,
            Err(()) => {
                // proxy.ts:85 returns flat `{ error: 'Database belum siap. Coba kembali.' }` WITHOUT applySecurityHeaders.
                let mut res = (
                    StatusCode::SERVICE_UNAVAILABLE,
                    Json(json!({ "error": "Database belum siap. Coba kembali." })),
                )
                    .into_response();
                apply_next_config_headers(res.headers_mut());
                apply_middleware_vary(res.headers_mut());
                return res;
            }
        }
    }

    // Always strip any client-supplied spoofed headers (`proxy.ts:91-92`).
    req.headers_mut().remove(&X_USER_ID);
    req.headers_mut().remove(&X_USER_ROLE);

    // CSRF Protection (`proxy.ts:95-114`).
    let origin_or_referer = req
        .headers()
        .get(header::ORIGIN)
        .and_then(|v| v.to_str().ok())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            req.headers()
                .get(header::REFERER)
                .and_then(|v| v.to_str().ok())
                .filter(|s| !s.is_empty())
        })
        .map(str::to_string);
    let host = req
        .headers()
        .get(header::HOST)
        .and_then(|v| v.to_str().ok())
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    if let Some(csrf_res) = check_csrf(
        &pathname,
        req.method(),
        origin_or_referer.as_deref(),
        host.as_deref(),
    ) {
        return csrf_res;
    }

    let Some(claims) = decoded else {
        if pathname.starts_with("/api/") {
            let mut res = (
                StatusCode::UNAUTHORIZED,
                Json(ApiErrorEnvelope::new(
                    "unauthorized",
                    "Sesi tidak valid atau telah berakhir.",
                )),
            )
                .into_response();
            apply_proxy_security_headers(res.headers_mut());
            apply_middleware_vary(res.headers_mut());
            return res;
        }
        let next_param = match req.uri().query() {
            Some(q) if !q.is_empty() => format!("{pathname}?{q}"),
            _ => pathname,
        };
        let encoded: String = url::form_urlencoded::Serializer::new(String::new())
            .append_pair("next", &next_param)
            .finish();
        let location = format!("/login?{encoded}");
        let mut res = Response::builder()
            .status(StatusCode::TEMPORARY_REDIRECT)
            .header(header::LOCATION, location)
            .body(axum::body::Body::empty())
            .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response());
        apply_proxy_security_headers(res.headers_mut());
        apply_middleware_vary(res.headers_mut());
        return res;
    };

    if let Ok(uid) = HeaderValue::from_str(&claims.sub) {
        req.headers_mut().insert(X_USER_ID.clone(), uid);
    }
    if let Ok(role) = HeaderValue::from_str(&claims.role) {
        req.headers_mut().insert(X_USER_ROLE.clone(), role);
    }

    let mut res = next.run(req).await;
    res.headers_mut().insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, no-store"),
    );
    apply_proxy_security_headers(res.headers_mut());
    res
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_origin_host_with_and_without_port() {
        assert_eq!(
            parse_origin_host("http://127.0.0.1:3000/login").as_deref(),
            Some("127.0.0.1:3000")
        );
        assert_eq!(
            parse_origin_host("https://evil.example").as_deref(),
            Some("evil.example")
        );
        assert_eq!(parse_origin_host("not-a-valid-url"), None);
    }

    #[test]
    fn enforces_csrf_with_exact_legacy_and_envelope_headers() {
        let ok = check_csrf(
            "/api/auth/logout",
            &Method::POST,
            Some("http://127.0.0.1:3000"),
            Some("127.0.0.1:3000"),
        );
        assert!(ok.is_none());

        let mismatch = check_csrf(
            "/api/auth/logout",
            &Method::POST,
            Some("https://evil.example"),
            Some("127.0.0.1:3000"),
        )
        .unwrap();
        assert_eq!(mismatch.status(), StatusCode::FORBIDDEN);
        assert_eq!(
            mismatch.headers().get("strict-transport-security").unwrap(),
            "max-age=31536000; includeSubDomains; preload"
        );

        let invalid = check_csrf(
            "/api/auth/logout",
            &Method::POST,
            Some("not-a-valid-url"),
            Some("127.0.0.1:3000"),
        )
        .unwrap();
        assert_eq!(invalid.status(), StatusCode::FORBIDDEN);
        assert_eq!(
            invalid.headers().get("strict-transport-security").unwrap(),
            "max-age=63072000; includeSubDomains; preload"
        );
    }
}
