//! Wave 1 non-napi routes (`GET /api/health`, `POST /api/webhooks/qris`) with per-unit kill switches.

use axum::Router;
use axum::extract::{Request, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};

use crate::original::{self, Original};

fn sent_to_original(unit: &str) -> bool {
    std::env::var(format!("RUST_ANYTHING_UNIT_{unit}")).is_ok_and(|v| v == "original")
}

/// Merge Wave 1 routes (`GET /api/health`, `POST /api/webhooks/qris`) without overwriting `units/mod.rs`.
pub fn router() -> Router<Original> {
    Router::new()
        .route("/api/health", get(health_route).fallback(original::proxy))
        .route(
            "/api/webhooks/qris",
            post(qris_webhook_route).fallback(original::proxy),
        )
}

async fn health_route(State(original): State<Original>, req: Request) -> Response {
    if sent_to_original("HEALTH") {
        return original::proxy(State(original), req).await;
    }
    dispatch_or_503(req).await
}

async fn qris_webhook_route(State(original): State<Original>, req: Request) -> Response {
    if sent_to_original("QRIS_WEBHOOK") {
        return original::proxy(State(original), req).await;
    }
    dispatch_or_503(req).await
}

async fn dispatch_or_503(req: Request) -> Response {
    match crate::state::shared().await {
        Ok(state) => pos_http::routes::dispatch_wave1(state, req).await,
        Err(err) => {
            eprintln!("Wave 1 state init error: {err}");
            StatusCode::SERVICE_UNAVAILABLE.into_response()
        }
    }
}
