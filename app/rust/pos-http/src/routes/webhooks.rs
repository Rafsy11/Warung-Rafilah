//! Port of `app/app/api/webhooks/qris/route.ts` (`POST /api/webhooks/qris`).

use crate::headers::apply_route_vary;
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};

/// Handler for `POST /api/webhooks/qris` — returns exact `404 Endpoint Disabled`.
pub async fn post_qris_webhook() -> Response {
    let mut res = (StatusCode::NOT_FOUND, "Endpoint Disabled").into_response();
    res.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/plain;charset=UTF-8"),
    );
    apply_route_vary(res.headers_mut());
    res
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::Router;
    use axum::body::to_bytes;
    use axum::http::Request;
    use axum::routing::post;
    use tower::ServiceExt;

    #[tokio::test]
    async fn returns_exact_404_plain_text_disabled() {
        let app = Router::new().route("/api/webhooks/qris", post(post_qris_webhook));
        let res = app
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/webhooks/qris")
                    .body(axum::body::Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::NOT_FOUND);
        assert_eq!(
            res.headers().get(header::CONTENT_TYPE).unwrap(),
            "text/plain;charset=UTF-8"
        );
        let bytes = to_bytes(res.into_body(), 1024).await.unwrap();
        assert_eq!(&bytes[..], b"Endpoint Disabled");
    }
}
