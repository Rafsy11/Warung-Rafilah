use crate::config::DesktopConfig;
use serde::{Deserialize, Serialize};
use url::{Host, Url};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateCheckResult {
    pub configured: bool,
    pub update_available: bool,
    pub current_version: String,
    pub latest_version: Option<String>,
    pub release_notes: Option<String>,
    pub pub_date: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateInstallResult {
    pub installed: bool,
    pub version: String,
    pub restart_required: bool,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResolvedUpdaterConfig {
    pub endpoints: Vec<Url>,
    pub pubkey: String,
}

/// Validates an updater manifest endpoint URL.
///
/// Release builds strictly require `https://`. Local loopback `http://` (`localhost`,
/// `127.0.0.1`, `::1`) is allowed only when `allow_local_http` is `true` (debug builds).
/// URLs embedding `user:pass@` credentials are always rejected.
pub fn validate_updater_endpoint_with_mode(
    raw: &str,
    allow_local_http: bool,
) -> Result<Url, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("URL endpoint updater tidak boleh kosong.".to_string());
    }

    let parsed = Url::parse(trimmed)
        .map_err(|err| format!("Format URL endpoint updater tidak valid: {err}"))?;

    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("URL endpoint updater tidak boleh menyertakan kredensial login.".to_string());
    }

    let host = parsed
        .host()
        .ok_or_else(|| "URL endpoint updater harus menyertakan nama host.".to_string())?;

    match parsed.scheme() {
        "https" => Ok(parsed),
        "http" if allow_local_http => {
            let is_loopback = match host {
                Host::Domain(domain) => domain.eq_ignore_ascii_case("localhost"),
                Host::Ipv4(ip) => ip.is_loopback(),
                Host::Ipv6(ip) => ip.is_loopback(),
            };
            if is_loopback {
                Ok(parsed)
            } else {
                Err(
                    "Endpoint updater HTTP hanya diizinkan untuk loopback lokal pada build debug; gunakan HTTPS."
                        .to_string(),
                )
            }
        }
        "http" => Err("Endpoint updater pada build rilis wajib menggunakan HTTPS.".to_string()),
        other => Err(format!(
            "Protokol endpoint updater '{other}' tidak didukung. Gunakan https://."
        )),
    }
}

/// Validates an updater endpoint using the current build mode (`cfg!(debug_assertions)`).
pub fn validate_updater_endpoint(raw: &str) -> Result<Url, String> {
    validate_updater_endpoint_with_mode(raw, cfg!(debug_assertions))
}

/// Resolves non-secret updater endpoints and public key from `DesktopConfig` with
/// build-time/runtime environment fallbacks (`FAHINEX_UPDATER_ENDPOINTS`,
/// `TAURI_SIGNING_PUBLIC_KEY`, `FAHINEX_UPDATER_PUBKEY`).
pub fn resolve_updater_config_with_env(
    config: &DesktopConfig,
    env_endpoints: Option<&str>,
    build_pubkey: Option<&str>,
    env_pubkey: Option<&str>,
    allow_local_http: bool,
) -> Result<Option<ResolvedUpdaterConfig>, String> {
    let raw_endpoints: Vec<String> = if !config.updater_endpoints.is_empty() {
        config
            .updater_endpoints
            .iter()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect()
    } else {
        env_endpoints
            .unwrap_or("")
            .split(',')
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect()
    };

    let pubkey = if !config.updater_pubkey.trim().is_empty() {
        config.updater_pubkey.trim().to_string()
    } else if let Some(pk) = build_pubkey.map(str::trim).filter(|s| !s.is_empty()) {
        pk.to_string()
    } else if let Some(pk) = env_pubkey.map(str::trim).filter(|s| !s.is_empty()) {
        pk.to_string()
    } else {
        String::new()
    };

    if raw_endpoints.is_empty() || pubkey.is_empty() {
        return Ok(None);
    }

    let mut validated_urls = Vec::with_capacity(raw_endpoints.len());
    for raw in raw_endpoints {
        validated_urls.push(validate_updater_endpoint_with_mode(&raw, allow_local_http)?);
    }

    Ok(Some(ResolvedUpdaterConfig {
        endpoints: validated_urls,
        pubkey,
    }))
}

pub fn resolve_updater_config(config: &DesktopConfig) -> Result<Option<ResolvedUpdaterConfig>, String> {
    let runtime_endpoints = std::env::var("FAHINEX_UPDATER_ENDPOINTS")
        .ok()
        .filter(|s| !s.trim().is_empty());
    let build_endpoints = option_env!("FAHINEX_UPDATER_ENDPOINTS")
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let effective_endpoints = runtime_endpoints.as_deref().or(build_endpoints);

    let env_pubkey = std::env::var("FAHINEX_UPDATER_PUBKEY").ok();
    let build_pubkey = option_env!("TAURI_SIGNING_PUBLIC_KEY");

    resolve_updater_config_with_env(
        config,
        effective_endpoints,
        build_pubkey,
        env_pubkey.as_deref(),
        cfg!(debug_assertions),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_https_and_rejects_credentials_or_insecure_urls() {
        assert!(
            validate_updater_endpoint_with_mode("https://releases.fahinex.com/latest.json", false)
                .is_ok()
        );
        assert!(validate_updater_endpoint_with_mode(
            "https://user:secret@releases.fahinex.com/latest.json",
            false
        )
        .is_err());
        assert!(validate_updater_endpoint_with_mode(
            "http://releases.fahinex.com/latest.json",
            false
        )
        .is_err());
        assert!(validate_updater_endpoint_with_mode(
            "http://releases.fahinex.com/latest.json",
            true
        )
        .is_err());
        assert!(
            validate_updater_endpoint_with_mode("http://localhost:8080/latest.json", false).is_err()
        );
        assert!(
            validate_updater_endpoint_with_mode("http://localhost:8080/latest.json", true).is_ok()
        );
        assert!(
            validate_updater_endpoint_with_mode("http://127.0.0.1:8080/latest.json", true).is_ok()
        );
        assert!(validate_updater_endpoint_with_mode("ftp://releases.fahinex.com/a", true).is_err());
    }

    #[test]
    fn resolves_unconfigured_as_none_without_error() {
        let cfg = DesktopConfig::default();
        let resolved =
            resolve_updater_config_with_env(&cfg, None, None, None, false).expect("no error");
        assert!(resolved.is_none());

        let partial = DesktopConfig {
            updater_endpoints: vec!["https://releases.fahinex.com/latest.json".to_string()],
            ..DesktopConfig::default()
        };
        assert!(
            resolve_updater_config_with_env(&partial, None, None, None, false)
                .unwrap()
                .is_none()
        );
    }

    #[test]
    fn resolves_env_fallback_and_config_override() {
        let empty_cfg = DesktopConfig::default();
        let from_env = resolve_updater_config_with_env(
            &empty_cfg,
            Some("https://releases.fahinex.com/latest.json, https://cdn.fahinex.com/latest.json"),
            Some("dW50cnVzdGVkIGNvbW1lbnQ6IGZhaGluZXg="),
            None,
            false,
        )
        .expect("valid env config")
        .expect("configured");

        assert_eq!(from_env.endpoints.len(), 2);
        assert_eq!(from_env.pubkey, "dW50cnVzdGVkIGNvbW1lbnQ6IGZhaGluZXg=");

        let custom_cfg = DesktopConfig {
            updater_endpoints: vec!["https://mirror.fahinex.com/latest.json".to_string()],
            updater_pubkey: "Y3VzdG9tLXB1YmtleQ==".to_string(),
            ..DesktopConfig::default()
        };
        let from_cfg = resolve_updater_config_with_env(
            &custom_cfg,
            Some("https://releases.fahinex.com/latest.json"),
            Some("dW50cnVzdGVk"),
            None,
            false,
        )
        .expect("valid cfg override")
        .expect("configured");

        assert_eq!(
            from_cfg.endpoints[0].as_str(),
            "https://mirror.fahinex.com/latest.json"
        );
        assert_eq!(from_cfg.pubkey, "Y3VzdG9tLXB1YmtleQ==");
    }
}
