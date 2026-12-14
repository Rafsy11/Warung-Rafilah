//! Wave 1 Axum route handlers and middleware-wrapped dispatcher.

pub mod auth;
pub mod health;
pub mod webhooks;

use crate::proxy::proxy_middleware;
use crate::state::AppState;
use axum::Router;
use axum::extract::Request;
use axum::http::StatusCode;
use axum::middleware;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use tower::ServiceExt;

/// Build the Wave 1 Axum router wrapped with `proxy_middleware`.
pub fn wave1_router(state: AppState) -> Router {
    Router::new()
        .route("/api/health", get(health::get_health))
        .route("/api/auth/login", post(auth::post_login))
        .route("/api/auth/logout", post(auth::post_logout))
        .route("/api/auth/me", get(auth::get_me))
        .route("/api/webhooks/qris", post(webhooks::post_qris_webhook))
        .layer(middleware::from_fn_with_state(
            state.clone(),
            proxy_middleware,
        ))
        .with_state(state)
}

/// Dispatch a single Wave 1 HTTP request through `proxy_middleware` and its Rust handler.
pub async fn dispatch_wave1(state: AppState, req: Request) -> Response {
    match wave1_router(state).oneshot(req).await {
        Ok(res) => res,
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}
