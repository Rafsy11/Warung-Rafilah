//! Port of `lib/db.ts` (`PgPool` with `Asia/Jakarta`, `statement_timeout=10000`, `min=2`, `max=8`).

use pos_core::runtime_env::require_production_env_with;
use sqlx::Executor;
use sqlx::PgPool;
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use std::time::Duration;

pub const DEFAULT_PGHOST: &str = "localhost";
pub const DEFAULT_PGPORT: u16 = 5432;
pub const DEFAULT_PGUSER: &str = "pos_admin";
pub const DEFAULT_PGPASSWORD_DEV: &str = "pos_password_123";
pub const DEFAULT_PGDB: &str = "pos_production";

pub const POOL_MIN_CONNECTIONS: u32 = 2;
pub const POOL_MAX_CONNECTIONS: u32 = 8;
pub const POOL_IDLE_TIMEOUT_SECS: u64 = 30;
pub const POOL_ACQUIRE_TIMEOUT_SECS: u64 = 5;
pub const STATEMENT_TIMEOUT_MS: u32 = 10_000;

/// Database connection configuration mirroring `app/lib/db.ts`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DbConfig {
    pub host: String,
    pub port: u16,
    pub user: String,
    pub password: String,
    pub database: String,
}

impl DbConfig {
    /// Load configuration from environment lookup function (testable without mutating global env).
    pub fn from_env_with<F>(mut get_env: F) -> Result<Self, String>
    where
        F: FnMut(&str) -> Option<String>,
    {
        let host = get_env("PGHOST")
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| DEFAULT_PGHOST.to_string());
        let port = get_env("PGPORT")
            .and_then(|v| v.parse::<u16>().ok())
            .unwrap_or(DEFAULT_PGPORT);
        let user = get_env("POSTGRES_USER")
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| DEFAULT_PGUSER.to_string());
        let is_prod = get_env("NODE_ENV").as_deref() == Some("production");
        let password = if is_prod {
            require_production_env_with("POSTGRES_PASSWORD", &mut get_env)?
        } else {
            get_env("POSTGRES_PASSWORD")
                .filter(|v| !v.is_empty())
                .unwrap_or_else(|| DEFAULT_PGPASSWORD_DEV.to_string())
        };
        let database = get_env("POSTGRES_DB")
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| DEFAULT_PGDB.to_string());

        Ok(Self {
            host,
            port,
            user,
            password,
            database,
        })
    }

    /// Load configuration from process environment variables.
    pub fn from_env() -> Result<Self, String> {
        Self::from_env_with(|k| std::env::var(k).ok())
    }

    /// Convert to `sqlx::postgres::PgConnectOptions`.
    pub fn connect_options(&self) -> PgConnectOptions {
        PgConnectOptions::new()
            .host(&self.host)
            .port(self.port)
            .username(&self.user)
            .password(&self.password)
            .database(&self.database)
    }
}

/// Build a `PgPool` enforcing `Asia/Jakarta`, `statement_timeout = 10000`, `min = 2`, `max = 8`.
pub async fn create_pool(config: &DbConfig) -> Result<PgPool, sqlx::Error> {
    PgPoolOptions::new()
        .min_connections(POOL_MIN_CONNECTIONS)
        .max_connections(POOL_MAX_CONNECTIONS)
        .idle_timeout(Duration::from_secs(POOL_IDLE_TIMEOUT_SECS))
        .acquire_timeout(Duration::from_secs(POOL_ACQUIRE_TIMEOUT_SECS))
        .after_connect(|conn, _meta| {
            Box::pin(async move {
                conn.execute("SET timezone = 'Asia/Jakarta'; SET statement_timeout = 10000;")
                    .await?;
                Ok(())
            })
        })
        .connect_with(config.connect_options())
        .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_dev_defaults_and_enforces_prod_password() {
        let dev = DbConfig::from_env_with(|_| None).unwrap();
        assert_eq!(dev.host, "localhost");
        assert_eq!(dev.port, 5432);
        assert_eq!(dev.user, "pos_admin");
        assert_eq!(dev.password, "pos_password_123");
        assert_eq!(dev.database, "pos_production");

        let prod_err = DbConfig::from_env_with(|k| match k {
            "NODE_ENV" => Some("production".into()),
            _ => None,
        })
        .unwrap_err();
        assert_eq!(prod_err, "POSTGRES_PASSWORD is required in production");
    }
}
