//! Port of `app/app/api/health/route.ts` (`GET /api/health`).

use crate::headers::apply_route_vary;
use crate::state::AppState;
use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use pos_db::ops::assert_schema;
use serde_json::json;

/// Handler for `GET /api/health`.
pub async fn get_health(State(state): State<AppState>) -> Response {
    let mut res = match assert_schema(&state.db).await {
        Ok(()) => (
            StatusCode::OK,
            Json(json!({
                "status": "ok",
                "uptime_seconds": state.started_at.elapsed().as_secs_f64(),
            })),
        )
            .into_response(),
        Err(_) => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(json!({ "status": "not_ready" })),
        )
            .into_response(),
    };
    apply_route_vary(res.headers_mut());
    res
}
