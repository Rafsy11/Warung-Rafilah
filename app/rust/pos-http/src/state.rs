//! Shared application state for Axum Wave 1+ routes and middleware.

use pos_core::rate_limiter::RateLimiter;
use pos_core::runtime_env::get_jwt_secret;
use pos_db::pool::{DbConfig, create_pool};
use sqlx::PgPool;
use std::sync::Arc;
use std::time::Instant;

const DEFAULT_SESSION_COOKIE: &str = "pos_session";

/// Shared state injected into Wave 1+ Axum handlers and `proxy_middleware`.
#[derive(Clone)]
pub struct AppState {
    pub db: PgPool,
    pub rate_limiter: Arc<RateLimiter>,
    pub jwt_secret: String,
    pub session_cookie_name: String,
    pub started_at: Instant,
    /// Mirrors Next.js production build where `process.env.NODE_ENV === 'production'` is true unless explicitly `development`.
    pub force_secure_cookie: bool,
}

impl AppState {
    /// Initialize `AppState` from process environment variables and connect `PgPool`.
    pub async fn from_env() -> Result<Self, String> {
        let cfg = DbConfig::from_env()?;
        let db = create_pool(&cfg)
            .await
            .map_err(|e| format!("Failed to initialize PostgreSQL pool: {e}"))?;
        let jwt_secret = get_jwt_secret()?;
        let session_cookie_name = std::env::var("SESSION_COOKIE_NAME")
            .ok()
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| DEFAULT_SESSION_COOKIE.to_string());
        let force_secure_cookie = std::env::var("NODE_ENV").as_deref() != Ok("development");

        let rate_limiter = Arc::new(RateLimiter::new());
        let cleanup_limiter = Arc::clone(&rate_limiter);
        tokio::spawn(async move {
            let mut interval = tokio::time::interval(std::time::Duration::from_secs(10 * 60));
            interval.tick().await;
            loop {
                interval.tick().await;
                cleanup_limiter.cleanup();
            }
        });

        Ok(Self {
            db,
            rate_limiter,
            jwt_secret,
            session_cookie_name,
            started_at: Instant::now(),
            force_secure_cookie,
        })
    }

    /// Construct `AppState` with an existing pool (for unit/integration tests).
    pub fn with_pool(db: PgPool, jwt_secret: impl Into<String>, force_secure_cookie: bool) -> Self {
        Self {
            db,
            rate_limiter: Arc::new(RateLimiter::new()),
            jwt_secret: jwt_secret.into(),
            session_cookie_name: DEFAULT_SESSION_COOKIE.to_string(),
            started_at: Instant::now(),
            force_secure_cookie,
        }
    }
}
