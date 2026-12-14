//! Glue from the front door to `auth-rs` + `pos-http` Wave 1 auth & proxy middleware.

use std::collections::HashMap;

use axum::extract::Request;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};

/// `route` is the route as wired (`POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`).
pub async fn handle(_route: &str, _params: HashMap<String, String>, req: Request) -> Response {
    match crate::state::shared().await {
        Ok(state) => pos_http::routes::dispatch_wave1(state, req).await,
        Err(err) => {
            eprintln!("Auth unit state init error: {err}");
            StatusCode::SERVICE_UNAVAILABLE.into_response()
        }
    }
}
