//! Port of `app/app/api/auth/{login,logout,me}/route.ts`.

use crate::headers::{
    SESSION_MAX_AGE_SECS, apply_route_vary, extract_cookie, format_clear_cookie,
    format_session_cookie, is_https_request,
};
use crate::state::AppState;
use axum::Json;
use axum::body::Bytes;
use axum::extract::State;
use axum::http::{HeaderMap, HeaderName, HeaderValue, StatusCode, Uri, header};
use axum::response::{IntoResponse, Response};
use chrono::Utc;
use pos_core::jwt::{SessionClaims, sha256_hex, sign_jwt};
use pos_core::rate_limiter::RateLimitBucket;
use pos_core::types::{ApiErrorEnvelope, AuditAction, AuditStatus};
use pos_core::validation::{ValidationResult, validate_login};
use pos_db::audit::{AuditLogEntry, get_client_ip, get_user_agent, log_audit};
use serde::Serialize;
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

#[derive(Serialize)]
struct LoginUserBody {
    id: String,
    username: String,
    full_name: String,
    role: String,
}

#[derive(Serialize)]
struct LoginSuccessBody {
    user: LoginUserBody,
}

const IP_LOGIN_LIMIT: usize = 15;
const DUMMY_HASH: &str = "$2a$12$e8Y5lqfQvM1wS5YgC6eIquP9lC6dC0x7.hEaL1lG6qJ2bC8kL4e2G";
static X_RATELIMIT_REMAINING: HeaderName = HeaderName::from_static("x-ratelimit-remaining");

fn header_str<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers.get(name).and_then(|v| v.to_str().ok())
}

fn json_with_vary(status: StatusCode, body: Value) -> Response {
    let mut res = (status, Json(body)).into_response();
    apply_route_vary(res.headers_mut());
    res
}

fn internal_error_response() -> Response {
    json_with_vary(
        StatusCode::INTERNAL_SERVER_ERROR,
        serde_json::to_value(ApiErrorEnvelope::new(
            "internal_error",
            "Terjadi kesalahan server.",
        ))
        .unwrap_or_else(
            |_| json!({"error":{"code":"internal_error","message":"Terjadi kesalahan server."}}),
        ),
    )
}

/// Handler for `POST /api/auth/login` (`app/app/api/auth/login/route.ts`).
pub async fn post_login(
    State(state): State<AppState>,
    uri: Uri,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let ip = get_client_ip(
        header_str(&headers, "cf-connecting-ip"),
        header_str(&headers, "x-real-ip"),
        header_str(&headers, "x-forwarded-for"),
    );
    let user_agent = get_user_agent(header_str(&headers, "user-agent"));

    let Ok(parsed_body) = serde_json::from_slice::<Value>(&body) else {
        return internal_error_response();
    };

    let input = match validate_login(&parsed_body) {
        ValidationResult::Success(v) => v,
        ValidationResult::Error(msg) => {
            log_audit(
                &state.db,
                &AuditLogEntry {
                    user_id: None,
                    action: AuditAction::LoginFailed,
                    resource_type: None,
                    resource_id: None,
                    ip_address: Some(ip),
                    user_agent: Some(user_agent),
                    metadata: None,
                    status: AuditStatus::Failed,
                    error_message: Some(msg.clone()),
                },
            )
            .await;
            return json_with_vary(
                StatusCode::BAD_REQUEST,
                json!({ "error": { "code": "validation_error", "message": msg } }),
            );
        }
    };

    let login_cfg = RateLimitBucket::Login.config();

    // 1. IP-wide rate limit (15 attempts / 5 min)
    let ip_key = format!("login:ip:{ip}");
    if state
        .rate_limiter
        .is_rate_limited(&ip_key, IP_LOGIN_LIMIT, login_cfg.window_ms)
    {
        let retry_after = state
            .rate_limiter
            .get_time_until_reset(&ip_key, login_cfg.window_ms);
        log_audit(
            &state.db,
            &AuditLogEntry {
                user_id: None,
                action: AuditAction::LoginFailed,
                resource_type: None,
                resource_id: None,
                ip_address: Some(ip),
                user_agent: Some(user_agent),
                metadata: Some(json!({ "username": input.username })),
                status: AuditStatus::Failed,
                error_message: Some("IP rate limit exceeded".into()),
            },
        )
        .await;
        let mut res = json_with_vary(
            StatusCode::TOO_MANY_REQUESTS,
            json!({
                "error": {
                    "code": "rate_limited",
                    "message": format!("Terlalu banyak percobaan dari IP ini. Tunggu {retry_after} detik.")
                }
            }),
        );
        if let Ok(val) = HeaderValue::from_str(&retry_after.to_string()) {
            res.headers_mut().insert(header::RETRY_AFTER, val);
        }
        return res;
    }

    // 2. Account-specific rate limit (5 attempts / 5 min)
    let account_key = format!("login:account:{}", input.username);
    if state
        .rate_limiter
        .is_rate_limited(&account_key, login_cfg.limit, login_cfg.window_ms)
    {
        let retry_after = state
            .rate_limiter
            .get_time_until_reset(&account_key, login_cfg.window_ms);
        log_audit(
            &state.db,
            &AuditLogEntry {
                user_id: None,
                action: AuditAction::LoginFailed,
                resource_type: None,
                resource_id: None,
                ip_address: Some(ip),
                user_agent: Some(user_agent),
                metadata: Some(json!({ "username": input.username })),
                status: AuditStatus::Failed,
                error_message: Some("User rate limit exceeded".into()),
            },
        )
        .await;
        let mut res = json_with_vary(
            StatusCode::TOO_MANY_REQUESTS,
            json!({
                "error": {
                    "code": "rate_limited",
                    "message": format!("Terlalu banyak percobaan untuk akun ini. Coba lagi dalam {retry_after} detik.")
                }
            }),
        );
        if let Ok(val) = HeaderValue::from_str(&retry_after.to_string()) {
            res.headers_mut().insert(header::RETRY_AFTER, val);
        }
        return res;
    }

    // Always execute exactly one bcrypt verification, even for unknown accounts.
    let lookup = match sqlx::query(
        "SELECT id, username, full_name, role, pin_hash, is_active \
         FROM core.users WHERE username = $1",
    )
    .bind(&input.username)
    .fetch_optional(&state.db)
    .await
    {
        Ok(row) => row,
        Err(_) => return internal_error_response(),
    };

    let (candidate_active, candidate_hash) = match &lookup {
        Some(row) => {
            let active: bool = row.try_get("is_active").unwrap_or(false);
            let hash: String = row
                .try_get::<String, _>("pin_hash")
                .ok()
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| DUMMY_HASH.to_string());
            (active, hash)
        }
        None => (false, DUMMY_HASH.to_string()),
    };

    let pin_valid = matches!(
        auth_rs::port::verify_pin(input.pin.clone(), candidate_hash).await,
        Ok(true)
    );

    let Some(user_row) = lookup.filter(|_| candidate_active && pin_valid) else {
        let remaining = state.rate_limiter.get_remaining_attempts(
            &account_key,
            login_cfg.limit,
            login_cfg.window_ms,
        );
        log_audit(
            &state.db,
            &AuditLogEntry {
                user_id: None,
                action: AuditAction::LoginFailed,
                resource_type: None,
                resource_id: None,
                ip_address: Some(ip),
                user_agent: Some(user_agent),
                metadata: Some(json!({
                    "username": input.username,
                    "remaining_attempts": remaining,
                })),
                status: AuditStatus::Failed,
                error_message: Some("Invalid credentials".into()),
            },
        )
        .await;
        let suffix = if remaining > 0 && remaining <= 2 {
            format!(" Sisa percobaan: {remaining} kali.")
        } else {
            String::new()
        };
        let mut res = json_with_vary(
            StatusCode::UNAUTHORIZED,
            json!({
                "error": {
                    "code": "invalid_credentials",
                    "message": format!("Username atau password salah.{suffix}")
                }
            }),
        );
        if let Ok(val) = HeaderValue::from_str(&remaining.to_string()) {
            res.headers_mut().insert(X_RATELIMIT_REMAINING.clone(), val);
        }
        return res;
    };

    let user_id: Uuid = match user_row.try_get("id") {
        Ok(v) => v,
        Err(_) => return internal_error_response(),
    };
    let username: String = match user_row.try_get("username") {
        Ok(v) => v,
        Err(_) => return internal_error_response(),
    };
    let full_name: String = match user_row.try_get("full_name") {
        Ok(v) => v,
        Err(_) => return internal_error_response(),
    };
    let role: String = match user_row.try_get("role") {
        Ok(v) => v,
        Err(_) => return internal_error_response(),
    };

    let exp = Utc::now().timestamp() + SESSION_MAX_AGE_SECS;
    let claims = SessionClaims {
        sub: user_id.to_string(),
        username: Some(username.clone()),
        full_name: Some(full_name.clone()),
        role: role.clone(),
        jti: Some(Uuid::new_v4().to_string()),
        exp,
    };
    let Ok(token) = sign_jwt(&claims, &state.jwt_secret) else {
        return internal_error_response();
    };

    let token_hash = sha256_hex(&token);
    if sqlx::query(
        "INSERT INTO core.sessions(token_hash, user_id, expires_at) \
         VALUES ($1, $2, to_timestamp($3::double precision))",
    )
    .bind(token_hash)
    .bind(user_id)
    .bind(exp as f64)
    .execute(&state.db)
    .await
    .is_err()
    {
        return internal_error_response();
    }
    if sqlx::query("DELETE FROM core.sessions WHERE expires_at < now()")
        .execute(&state.db)
        .await
        .is_err()
    {
        return internal_error_response();
    }

    state.rate_limiter.reset(&account_key);

    log_audit(
        &state.db,
        &AuditLogEntry {
            user_id: Some(user_id),
            action: AuditAction::LoginSuccess,
            resource_type: None,
            resource_id: None,
            ip_address: Some(ip),
            user_agent: Some(user_agent),
            metadata: Some(json!({ "username": username, "role": role })),
            status: AuditStatus::Success,
            error_message: None,
        },
    )
    .await;

    let secure = is_https_request(&headers, uri.scheme_str()) || state.force_secure_cookie;
    let cookie = format_session_cookie(&state.session_cookie_name, &token, exp, secure);

    let mut res = (
        StatusCode::OK,
        Json(LoginSuccessBody {
            user: LoginUserBody {
                id: user_id.to_string(),
                username,
                full_name,
                role,
            },
        }),
    )
        .into_response();
    apply_route_vary(res.headers_mut());
    if let Ok(val) = HeaderValue::from_str(&cookie) {
        res.headers_mut().insert(header::SET_COOKIE, val);
    }
    res
}

/// Handler for `POST /api/auth/logout` (`app/app/api/auth/logout/route.ts`).
pub async fn post_logout(State(state): State<AppState>, uri: Uri, headers: HeaderMap) -> Response {
    if let Some(token) =
        extract_cookie(&headers, &state.session_cookie_name).filter(|s| !s.is_empty())
    {
        let token_hash = sha256_hex(&token);
        if sqlx::query("DELETE FROM core.sessions WHERE token_hash = $1")
            .bind(token_hash)
            .execute(&state.db)
            .await
            .is_err()
        {
            return internal_error_response();
        }
    }

    if let Some(user_id_str) = header_str(&headers, "x-user-id")
        && let Ok(user_id) = Uuid::parse_str(user_id_str)
    {
        log_audit(
            &state.db,
            &AuditLogEntry {
                user_id: Some(user_id),
                action: AuditAction::Logout,
                resource_type: None,
                resource_id: None,
                ip_address: Some(get_client_ip(
                    header_str(&headers, "cf-connecting-ip"),
                    header_str(&headers, "x-real-ip"),
                    header_str(&headers, "x-forwarded-for"),
                )),
                user_agent: Some(get_user_agent(header_str(&headers, "user-agent"))),
                metadata: None,
                status: AuditStatus::Success,
                error_message: None,
            },
        )
        .await;
    }

    let secure = is_https_request(&headers, uri.scheme_str()) || state.force_secure_cookie;
    let clear_cookie = format_clear_cookie(&state.session_cookie_name, secure);

    let mut res = json_with_vary(StatusCode::OK, json!({ "ok": true }));
    if let Ok(val) = HeaderValue::from_str(&clear_cookie) {
        res.headers_mut().insert(header::SET_COOKIE, val);
    }
    res
}

/// Handler for `GET /api/auth/me` (`app/app/api/auth/me/route.ts`).
pub async fn get_me(headers: HeaderMap) -> Response {
    let user_id = header_str(&headers, "x-user-id");
    let user_role = header_str(&headers, "x-user-role");

    let Some(id) = user_id.filter(|s| !s.is_empty()) else {
        return json_with_vary(
            StatusCode::UNAUTHORIZED,
            json!({ "error": { "code": "unauthorized", "message": "Not logged in" } }),
        );
    };
    json_with_vary(StatusCode::OK, json!({ "id": id, "role": user_role }))
}
