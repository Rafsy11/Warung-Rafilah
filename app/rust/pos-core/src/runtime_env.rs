//! Port of `lib/runtime-env.ts`.

const DEV_FALLBACK_JWT_SECRET: &str = "fallback_dev_secret";

/// Internal testable helper for `requireProductionEnv`.
pub fn require_production_env_with<F>(name: &str, mut get_env: F) -> Result<String, String>
where
    F: FnMut(&str) -> Option<String>,
{
    if let Some(value) = get_env(name) {
        let trimmed = value.trim();
        if !trimmed.is_empty() {
            return Ok(trimmed.to_string());
        }
    }
    if get_env("NODE_ENV").as_deref() == Some("production") {
        return Err(format!("{name} is required in production"));
    }
    Ok(String::new())
}

/// Port of `requireProductionEnv` (`lib/runtime-env.ts:1`).
pub fn require_production_env(name: &str) -> Result<String, String> {
    require_production_env_with(name, |k| std::env::var(k).ok())
}

/// Internal testable helper for `getJwtSecret`.
pub fn get_jwt_secret_with<F>(mut get_env: F) -> Result<String, String>
where
    F: FnMut(&str) -> Option<String>,
{
    if let Some(value) = get_env("JWT_SECRET") {
        let trimmed = value.trim();
        if !trimmed.is_empty() {
            return Ok(trimmed.to_string());
        }
    }
    if get_env("NODE_ENV").as_deref() == Some("production") {
        return Err("JWT_SECRET is required in production".to_string());
    }
    Ok(DEV_FALLBACK_JWT_SECRET.to_string())
}

/// Port of `getJwtSecret` (`lib/runtime-env.ts:14`).
pub fn get_jwt_secret() -> Result<String, String> {
    get_jwt_secret_with(|k| std::env::var(k).ok())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn requires_env_in_production_and_falls_back_in_dev() {
        let prod_missing = require_production_env_with("POSTGRES_PASSWORD", |k| match k {
            "NODE_ENV" => Some("production".into()),
            _ => None,
        });
        assert_eq!(
            prod_missing,
            Err("POSTGRES_PASSWORD is required in production".into())
        );

        let dev_missing = require_production_env_with("POSTGRES_PASSWORD", |_| None);
        assert_eq!(dev_missing, Ok(String::new()));

        let jwt_dev = get_jwt_secret_with(|_| Some("   ".into()));
        assert_eq!(jwt_dev, Ok("fallback_dev_secret".into()));

        let jwt_prod = get_jwt_secret_with(|k| match k {
            "NODE_ENV" => Some("production".into()),
            "JWT_SECRET" => Some("  secret-123  ".into()),
            _ => None,
        });
        assert_eq!(jwt_prod, Ok("secret-123".into()));

        let jwt_prod_missing = get_jwt_secret_with(|k| match k {
            "NODE_ENV" => Some("production".into()),
            _ => None,
        });
        assert_eq!(
            jwt_prod_missing,
            Err("JWT_SECRET is required in production".into())
        );
    }
}
