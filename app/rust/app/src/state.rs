//! Shared process-wide `AppState` for wired Rust routes inside the front door.

use pos_http::state::AppState;
use tokio::sync::OnceCell;

static APP_STATE: OnceCell<AppState> = OnceCell::const_new();

/// Initialize or return the shared `AppState` (PostgreSQL pool + rate limiter + JWT config).
pub async fn shared() -> Result<AppState, String> {
    APP_STATE.get_or_try_init(AppState::from_env).await.cloned()
}
