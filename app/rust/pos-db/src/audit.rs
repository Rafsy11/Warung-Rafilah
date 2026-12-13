//! Port of `lib/audit-logger.ts`.

use pos_core::types::{AuditAction, AuditStatus};
use serde_json::Value;
use sqlx::PgPool;
use uuid::Uuid;

/// Audit log insert payload (`lib/audit-logger.ts:18`).
#[derive(Clone, Debug)]
pub struct AuditLogEntry {
    pub user_id: Option<Uuid>,
    pub action: AuditAction,
    pub resource_type: Option<String>,
    pub resource_id: Option<String>,
    pub ip_address: Option<String>,
    pub user_agent: Option<String>,
    pub metadata: Option<Value>,
    pub status: AuditStatus,
    pub error_message: Option<String>,
}

/// Insert an audit log row; swallows database errors so auditing never breaks primary requests (`lib/audit-logger.ts:33`).
pub async fn log_audit(pool: &PgPool, entry: &AuditLogEntry) {
    let metadata_json = entry
        .metadata
        .as_ref()
        .and_then(|v| serde_json::to_string(v).ok());

    let res = sqlx::query(
        "INSERT INTO core.audit_logs \
         (user_id, action, resource_type, resource_id, ip_address, user_agent, metadata, status, error_message, created_at) \
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, now())",
    )
    .bind(entry.user_id)
    .bind(entry.action.as_str())
    .bind(entry.resource_type.as_deref())
    .bind(entry.resource_id.as_deref())
    .bind(entry.ip_address.as_deref())
    .bind(entry.user_agent.as_deref())
    .bind(metadata_json.as_deref())
    .bind(entry.status.as_str())
    .bind(entry.error_message.as_deref())
    .execute(pool)
    .await;

    if let Err(err) = res {
        eprintln!("Failed to write audit log: {err}");
    }
}

/// Port of `getClientIp` (`lib/audit-logger.ts:61`).
/// Only trusts proxy headers when `trust_proxy_headers` (`TRUST_PROXY_HEADERS === 'true'`) is set.
pub fn get_client_ip_with(
    trust_proxy_headers: bool,
    cf_connecting_ip: Option<&str>,
    real_ip: Option<&str>,
    forwarded_for: Option<&str>,
) -> String {
    if !trust_proxy_headers {
        return "unknown".to_string();
    }
    cf_connecting_ip
        .filter(|s| !s.is_empty())
        .or_else(|| real_ip.filter(|s| !s.is_empty()))
        .or_else(|| {
            forwarded_for
                .and_then(|v| v.split(',').next())
                .filter(|s| !s.is_empty())
        })
        .unwrap_or("unknown")
        .to_string()
}

/// Extract client IP honoring `TRUST_PROXY_HEADERS=true`.
pub fn get_client_ip(
    cf_connecting_ip: Option<&str>,
    real_ip: Option<&str>,
    forwarded_for: Option<&str>,
) -> String {
    let trusted = std::env::var("TRUST_PROXY_HEADERS").as_deref() == Ok("true");
    get_client_ip_with(trusted, cf_connecting_ip, real_ip, forwarded_for)
}

/// Port of `getUserAgent` (`lib/audit-logger.ts:73`).
pub fn get_user_agent(user_agent_header: Option<&str>) -> String {
    user_agent_header
        .filter(|s| !s.is_empty())
        .unwrap_or("unknown")
        .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn honors_trust_proxy_headers_flag() {
        assert_eq!(
            get_client_ip_with(false, Some("1.2.3.4"), None, None),
            "unknown"
        );
        assert_eq!(
            get_client_ip_with(true, Some("1.2.3.4"), Some("5.6.7.8"), None),
            "1.2.3.4"
        );
        assert_eq!(
            get_client_ip_with(true, None, None, Some("10.0.0.1, 10.0.0.2")),
            "10.0.0.1"
        );
        assert_eq!(get_user_agent(None), "unknown");
        assert_eq!(get_user_agent(Some("POS-Browser/1.0")), "POS-Browser/1.0");
    }
}
