use crate::config::validate_and_normalize_server_url;
use crate::offline_catalog::{
    LocalProductInput, LocalScopeInput, OfflineCatalogStore, PricingTierDto, ProductDiscountDto,
    DEFAULT_SCOPE_KEY,
};
use crate::outbox::{
    OutboxEntryRecord, SYNCED_MAX_ROWS_PER_SCOPE, SYNCED_RETENTION_DAYS,
};
use crate::thumbnails::{
    detect_image_format, is_safe_product_id, is_valid_image_hash, ThumbnailStore,
    MAX_THUMBNAIL_BYTES,
};
use crate::vault::{
    OsKeyringVault, SessionVault, VAULT_KEY_POS_SESSION, VAULT_KEY_POS_SESSION_META,
};
use chrono::Utc;
use serde::{Deserialize, Deserializer, Serialize};
use std::collections::HashSet;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

const SESSION_COOKIE_NAME: &str = "pos_session";
const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const IO_TIMEOUT: Duration = Duration::from_secs(15);
const OVERALL_TIMEOUT: Duration = Duration::from_secs(20);
const THUMB_TIMEOUT: Duration = Duration::from_secs(4);
const LOGOUT_TIMEOUT: Duration = Duration::from_secs(2);
pub const BACKGROUND_SYNC_INTERVAL_SECS: u64 = 45;
const CATALOG_SYNC_PAGE_SIZE: usize = 500;
const MAX_CATALOG_SYNC_PAGES: usize = 100;
const ERR_PREFIX_AUTH: &str = "AUTH:";
const ERR_PREFIX_FORBIDDEN: &str = "FORBIDDEN:";
const ERR_PREFIX_SUBSCRIPTION_EXPIRED: &str = "SUBSCRIPTION_EXPIRED:";
const ERR_PREFIX_TENANT_SUSPENDED: &str = "TENANT_SUSPENDED:";
const ERR_PREFIX_OFFLINE: &str = "OFFLINE:";
const ERR_PREFIX_SERVER_ERROR: &str = "SERVER_ERROR:";
const INTERNAL_ERROR_PREFIXES: &[&str] = &[
    ERR_PREFIX_AUTH,
    ERR_PREFIX_FORBIDDEN,
    ERR_PREFIX_SUBSCRIPTION_EXPIRED,
    ERR_PREFIX_TENANT_SUSPENDED,
    ERR_PREFIX_OFFLINE,
    ERR_PREFIX_SERVER_ERROR,
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OfflineSyncStatus {
    Idle,
    Synced,
    Partial,
    ShiftRequired,
    AuthRequired,
    Forbidden,
    TenantSuspended,
    SubscriptionExpired,
    Offline,
    Error,
}

/// Bound scope metadata stored alongside `pos_session` in the OS keyring vault
/// to prevent cross-server or cross-outlet token replay.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VaultSessionMetadata {
    pub server_url: String,
    pub tenant_id: String,
    pub outlet_id: String,
    pub user_id: String,
}

impl VaultSessionMetadata {
    pub fn has_complete_scope(&self) -> bool {
        !self.server_url.trim().is_empty()
            && !self.tenant_id.trim().is_empty()
            && !self.outlet_id.trim().is_empty()
            && !self.user_id.trim().is_empty()
    }
}

/// Structured outcome returned by [`OfflineSyncEngine::logout`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OfflineLogoutResult {
    pub remote_revoked: bool,
    pub vault_cleared: bool,
    pub pii_cleared: bool,
    pub pending_outbox_remaining: i64,
    pub warning: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OfflineSyncLoginResult {
    pub ok: bool,
    pub scope: LocalScopeInput,
    pub products_synced: usize,
    pub discounts_synced: usize,
    #[serde(default)]
    pub catalog_expected_total: Option<usize>,
    #[serde(default)]
    pub catalog_incomplete: bool,
    #[serde(default)]
    pub subscription_blocked: bool,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OfflineSyncReport {
    pub status: OfflineSyncStatus,
    pub synced_count: usize,
    pub conflict_count: usize,
    pub retried_count: usize,
    pub catalog_refreshed: bool,
    #[serde(default)]
    pub catalog_synced_count: usize,
    #[serde(default)]
    pub catalog_expected_total: Option<usize>,
    #[serde(default)]
    pub catalog_incomplete: bool,
    pub message: String,
}

impl OfflineSyncReport {
    fn early(
        status: OfflineSyncStatus,
        synced_count: usize,
        conflict_count: usize,
        retried_count: usize,
        message: String,
    ) -> Self {
        Self {
            status,
            synced_count,
            conflict_count,
            retried_count,
            catalog_refreshed: false,
            catalog_synced_count: 0,
            catalog_expected_total: None,
            catalog_incomplete: false,
            message,
        }
    }
}

struct PullSnapshotOutcome {
    products_synced: usize,
    discounts_synced: usize,
    expected_total: Option<usize>,
    incomplete: bool,
}

/// Authoritative Rust offline sync engine backed by `ureq`, OS Credential Vault (`SessionVault`),
/// and a single-flight lock shared between manual `offline_sync_now` and the 45s background loop.
#[derive(Clone)]
pub struct OfflineSyncEngine {
    catalog: OfflineCatalogStore,
    legacy_session_path: PathBuf,
    vault: Arc<dyn SessionVault>,
    thumbnails: Option<ThumbnailStore>,
    single_flight: Arc<Mutex<()>>,
}

impl OfflineSyncEngine {
    /// Constructs the sync engine backed by the native OS Credential Vault (`OsKeyringVault`)
    /// and automatically migrates any legacy plaintext `sync-session.dat` token into the vault.
    pub fn new(catalog: OfflineCatalogStore, legacy_session_path: PathBuf) -> Self {
        let vault: Arc<dyn SessionVault> = Arc::new(OsKeyringVault::new());
        Self::with_vault(catalog, legacy_session_path, vault)
    }

    /// Constructs the sync engine with an explicit [`SessionVault`] implementation (for tests).
    pub fn with_vault(
        catalog: OfflineCatalogStore,
        legacy_session_path: PathBuf,
        vault: Arc<dyn SessionVault>,
    ) -> Self {
        if let Err(err) = migrate_legacy_session_file(&legacy_session_path, vault.as_ref()) {
            eprintln!("[fahinex-desktop] legacy sync-session migration warning: {err}");
        }
        Self {
            catalog,
            legacy_session_path,
            vault,
            thumbnails: None,
            single_flight: Arc::new(Mutex::new(())),
        }
    }

    /// Attaches a scoped [`ThumbnailStore`] for delta thumbnail syncing and logout cleanup.
    pub fn with_thumbnails(mut self, store: ThumbnailStore) -> Self {
        self.thumbnails = Some(store);
        self
    }

    pub fn has_sync_session(&self) -> bool {
        matches!(
            self.vault.get_secret(VAULT_KEY_POS_SESSION),
            Ok(Some(token)) if !token.trim().is_empty()
        )
    }

    #[allow(dead_code)]
    pub fn session_file_path(&self) -> &Path {
        &self.legacy_session_path
    }

    pub fn vault(&self) -> &Arc<dyn SessionVault> {
        &self.vault
    }

    /// Reads bound scope metadata stored alongside `pos_session`, returning `Ok(None)`
    /// for legacy tokens saved before metadata binding existed.
    pub fn get_session_metadata(&self) -> Result<Option<VaultSessionMetadata>, String> {
        let Some(raw) = self.vault.get_secret(VAULT_KEY_POS_SESSION_META)? else {
            return Ok(None);
        };
        let parsed = serde_json::from_str::<VaultSessionMetadata>(&raw).map_err(|err| {
            format!("Metadata sesi vault tidak valid: {err}")
        })?;
        Ok(Some(parsed))
    }

    /// Persists both the session token and its bound scope metadata in the OS keyring vault.
    pub fn store_session(
        &self,
        token: &str,
        server_url: &str,
        scope: &LocalScopeInput,
    ) -> Result<(), String> {
        let normalized_url = validate_and_normalize_server_url(server_url)?;
        let meta = VaultSessionMetadata {
            server_url: normalized_url,
            tenant_id: scope.tenant_id.trim().to_string(),
            outlet_id: scope.outlet_id.trim().to_string(),
            user_id: scope.user_id.trim().to_string(),
        };
        let meta_json = serde_json::to_string(&meta)
            .map_err(|err| format!("Gagal menyusun metadata sesi vault: {err}"))?;
        self.vault.set_secret(VAULT_KEY_POS_SESSION, token)?;
        self.vault.set_secret(VAULT_KEY_POS_SESSION_META, &meta_json)?;
        Ok(())
    }

    /// Authenticates against `POST /api/auth/login`, saves `pos_session` and bound scope metadata
    /// inside the OS Credential Vault (never inside SQLite or plaintext disk files), upserts
    /// `local_scopes` as active, and pulls initial catalog/discounts/loyalty/store-settings into SQLite WAL.
    pub fn login(
        &self,
        server_url: &str,
        username: &str,
        pin: &str,
    ) -> Result<OfflineSyncLoginResult, String> {
        let _guard = self
            .single_flight
            .lock()
            .map_err(|_| "Gagal mengunci engine sinkronisasi.".to_string())?;

        let base_url = validate_and_normalize_server_url(server_url)?;
        let trimmed_user = username.trim();
        if trimmed_user.is_empty() || pin.is_empty() {
            return Err("Username dan PIN wajib diisi.".to_string());
        }

        let agent = build_http_agent();
        let login_url = format!("{base_url}/api/auth/login");
        let payload = serde_json::json!({
            "username": trimmed_user,
            "pin": pin,
            "rememberMe": true,
        });

        let body_str = serde_json::to_string(&payload)
            .map_err(|err| format!("Gagal menyusun JSON login: {err}"))?;

        let resp = agent
            .post(&login_url)
            .set("Content-Type", "application/json")
            .set("Accept", "application/json")
            .send_string(&body_str)
            .map_err(format_clean_ureq_error)?;

        let set_cookies: Vec<String> = resp
            .all("set-cookie")
            .into_iter()
            .map(str::to_string)
            .collect();
        let token = extract_cookie_from_headers(&set_cookies, SESSION_COOKIE_NAME)
            .ok_or_else(|| "Server tidak mengirimkan cookie sesi pos_session.".to_string())?;

        let login_body: LoginApiResponse = parse_json_response(resp, "Respons login server")
            .map_err(|err| clean_auth_error(&err))?;

        let mut scope = login_body.user.and_then(|u| {
            user_info_to_scope(u, login_body.subscription.as_ref())
        });
        if scope.is_none() {
            scope = Some(
                fetch_me_scope(&agent, &base_url, &token).map_err(|err| clean_auth_error(&err))?,
            );
        }
        let mut scope =
            scope.ok_or_else(|| "Metadata tenant/outlet tidak tersedia.".to_string())?;
        scope.is_active = true;

        self.store_session(&token, &base_url, &scope)?;
        let _ = secure_delete_legacy_file(&self.legacy_session_path);

        let pull = match self.pull_snapshot_with_token(&agent, &base_url, &token, &scope) {
            Ok(p) => p,
            Err(err)
                if err.starts_with(ERR_PREFIX_SUBSCRIPTION_EXPIRED)
                    || err.starts_with(ERR_PREFIX_TENANT_SUSPENDED) =>
            {
                apply_restricted_subscription_state(&mut scope, &err);
                let _ = self.catalog.cache_snapshot(scope.clone(), vec![], vec![], None);
                return Ok(OfflineSyncLoginResult {
                    ok: true,
                    scope,
                    products_synced: 0,
                    discounts_synced: 0,
                    catalog_expected_total: None,
                    catalog_incomplete: false,
                    subscription_blocked: true,
                    message: clean_auth_error(&err),
                });
            }
            Err(err) => return Err(clean_auth_error(&err)),
        };
        scope.catalog_expected_total = pull.expected_total.map(|v| v as i64);
        scope.catalog_incomplete = pull.incomplete;
        let subscription_blocked = is_blocked_subscription_state(scope.subscription_state.as_deref());

        let message = if pull.incomplete {
            match pull.expected_total {
                Some(total) => format!(
                    "Login berhasil, namun katalog offline belum lengkap ({}/{total} produk). Sinkronkan ulang.",
                    pull.products_synced
                ),
                None => format!(
                    "Login berhasil, namun katalog offline belum lengkap ({} produk). Sinkronkan ulang.",
                    pull.products_synced
                ),
            }
        } else {
            format!(
                "Login berhasil. {} produk dan {} diskon disinkronkan.",
                pull.products_synced, pull.discounts_synced
            )
        };

        Ok(OfflineSyncLoginResult {
            ok: true,
            scope,
            products_synced: pull.products_synced,
            discounts_synced: pull.discounts_synced,
            catalog_expected_total: pull.expected_total,
            catalog_incomplete: pull.incomplete,
            subscription_blocked,
            message,
        })
    }

    /// Exchanges a short-lived single-use desktop auth grant via `POST /api/auth/desktop-exchange`,
    /// stores the returned `pos_session` cookie and bound scope metadata in the OS keyring vault,
    /// activates the scope locally (adopting any `"default"` outbox rows atomically), and pulls
    /// the latest snapshot.
    pub fn exchange_desktop_grant(
        &self,
        server_url: &str,
        code: &str,
    ) -> Result<OfflineSyncLoginResult, String> {
        let _guard = self
            .single_flight
            .lock()
            .map_err(|_| "Gagal mengunci engine sinkronisasi.".to_string())?;

        let base_url = validate_and_normalize_server_url(server_url)?;
        let trimmed_code = code.trim();
        if trimmed_code.is_empty() {
            return Err("Kode grant autentikasi desktop tidak boleh kosong.".to_string());
        }

        let agent = build_http_agent();
        let exchange_url = format!("{base_url}/api/auth/desktop-exchange");
        let body_str = serde_json::to_string(&serde_json::json!({ "code": trimmed_code }))
            .map_err(|err| format!("Gagal menyusun JSON desktop-exchange: {err}"))?;

        let resp = agent
            .post(&exchange_url)
            .set("Content-Type", "application/json")
            .set("Accept", "application/json")
            .send_string(&body_str)
            .map_err(format_clean_ureq_error)?;

        let set_cookies: Vec<String> = resp
            .all("set-cookie")
            .into_iter()
            .map(str::to_string)
            .collect();
        let token = extract_cookie_from_headers(&set_cookies, SESSION_COOKIE_NAME)
            .ok_or_else(|| "Server tidak mengirimkan cookie sesi pos_session.".to_string())?;

        let exchange_body: DesktopExchangeApiResponse =
            parse_json_response(resp, "Respons desktop-exchange server")
                .map_err(|err| clean_auth_error(&err))?;

        let mut scope = exchange_body.into_scope();
        if scope.is_none() {
            scope = Some(
                fetch_me_scope(&agent, &base_url, &token).map_err(|err| clean_auth_error(&err))?,
            );
        }
        let mut scope =
            scope.ok_or_else(|| "Metadata tenant/outlet tidak tersedia.".to_string())?;
        scope.is_active = true;

        self.store_session(&token, &base_url, &scope)?;
        let _ = secure_delete_legacy_file(&self.legacy_session_path);

        match self.pull_snapshot_with_token(&agent, &base_url, &token, &scope) {
            Ok(pull) => {
                scope.catalog_expected_total = pull.expected_total.map(|v| v as i64);
                scope.catalog_incomplete = pull.incomplete;
                let subscription_blocked =
                    is_blocked_subscription_state(scope.subscription_state.as_deref());
                let message = if pull.incomplete {
                    match pull.expected_total {
                        Some(total) => format!(
                            "Sesi desktop tersambung, namun katalog offline belum lengkap ({}/{total} produk). Sinkronkan ulang.",
                            pull.products_synced
                        ),
                        None => format!(
                            "Sesi desktop tersambung, namun katalog offline belum lengkap ({} produk). Sinkronkan ulang.",
                            pull.products_synced
                        ),
                    }
                } else {
                    format!(
                        "Sesi desktop tersambung. {} produk dan {} diskon disinkronkan.",
                        pull.products_synced, pull.discounts_synced
                    )
                };
                Ok(OfflineSyncLoginResult {
                    ok: true,
                    scope,
                    products_synced: pull.products_synced,
                    discounts_synced: pull.discounts_synced,
                    catalog_expected_total: pull.expected_total,
                    catalog_incomplete: pull.incomplete,
                    subscription_blocked,
                    message,
                })
            }
            Err(err)
                if err.starts_with(ERR_PREFIX_SUBSCRIPTION_EXPIRED)
                    || err.starts_with(ERR_PREFIX_TENANT_SUSPENDED) =>
            {
                // Restricted owner login when tenant subscription has expired or is suspended
                apply_restricted_subscription_state(&mut scope, &err);
                let _ = self.catalog.cache_snapshot(scope.clone(), vec![], vec![], None);
                Ok(OfflineSyncLoginResult {
                    ok: true,
                    scope,
                    products_synced: 0,
                    discounts_synced: 0,
                    catalog_expected_total: None,
                    catalog_incomplete: false,
                    subscription_blocked: true,
                    message: clean_auth_error(&err),
                })
            }
            Err(err) => Err(clean_auth_error(&err)),
        }
    }

    /// Performs best-effort remote logout (`POST /api/auth/logout`, 2s timeout),
    /// unconditionally deletes `pos_session` + bound metadata from the OS Credential Vault
    /// (plus any legacy `sync-session.dat`), and clears cached PII/catalog/settings while
    /// strictly preserving all `offline_outbox` rows.
    pub fn logout(&self, server_url: Option<&str>) -> Result<OfflineLogoutResult, String> {
        let _guard = self
            .single_flight
            .lock()
            .map_err(|_| "Gagal mengunci engine sinkronisasi.".to_string())?;

        let mut warnings: Vec<String> = Vec::new();
        let token = self.vault.get_secret(VAULT_KEY_POS_SESSION).ok().flatten();
        let saved_meta = self.get_session_metadata().ok().flatten();

        let mut remote_revoked = false;
        let saved_url = saved_meta
            .as_ref()
            .map(|m| m.server_url.trim())
            .filter(|s| !s.is_empty());

        if let Some(tok) = token.as_deref().filter(|t| !t.trim().is_empty()) {
            match saved_url {
                None => {
                    warnings.push(
                        "Metadata origin sesi tidak tersedia; pencabutan sesi server dilewati untuk mencegah kebocoran cookie (logout lokal tetap dijalankan)."
                            .to_string(),
                    );
                }
                Some(meta_raw_url) => {
                    let meta_base = validate_and_normalize_server_url(meta_raw_url);
                    let meta_origin = meta_base
                        .as_ref()
                        .ok()
                        .and_then(|u| url::Url::parse(u).ok())
                        .map(|u| u.origin().ascii_serialization());

                    let caller_mismatch = match server_url.map(str::trim).filter(|s| !s.is_empty())
                    {
                        Some(passed) => {
                            let passed_origin = validate_and_normalize_server_url(passed)
                                .ok()
                                .and_then(|u| url::Url::parse(&u).ok())
                                .map(|u| u.origin().ascii_serialization());
                            passed_origin.is_none() || passed_origin != meta_origin
                        }
                        None => false,
                    };

                    if caller_mismatch {
                        warnings.push(
                            "URL server logout tidak cocok dengan origin sesi tersimpan; pencabutan sesi server dilewati (logout lokal tetap dijalankan)."
                                .to_string(),
                        );
                    } else {
                        match meta_base {
                            Ok(base_url) => {
                                let logout_agent = build_logout_http_agent();
                                let logout_url = format!("{base_url}/api/auth/logout");
                                match logout_agent
                                    .post(&logout_url)
                                    .set("Cookie", &format!("{SESSION_COOKIE_NAME}={tok}"))
                                    .set("Accept", "application/json")
                                    .call()
                                {
                                    Ok(_) => {
                                        remote_revoked = true;
                                    }
                                    Err(err) => {
                                        warnings.push(format_ureq_error(
                                            "Gagal mencabut sesi di server (logout lokal tetap dijalankan)",
                                            err,
                                        ));
                                    }
                                }
                            }
                            Err(err) => {
                                warnings.push(format!(
                                    "URL server logout tidak valid (logout lokal tetap dijalankan): {err}"
                                ));
                            }
                        }
                    }
                }
            }
        }

        let vault_token_res = self.vault.delete_secret(VAULT_KEY_POS_SESSION);
        let vault_meta_res = self.vault.delete_secret(VAULT_KEY_POS_SESSION_META);
        let file_res = secure_delete_legacy_file(&self.legacy_session_path);
        let catalog_res = self.catalog.clear_active_scope_and_pii();
        if let Some(ref thumbs) = self.thumbnails {
            if let Err(err) = thumbs.clear_all() {
                warnings.push(err);
            }
        }

        let vault_cleared = match (&vault_token_res, &vault_meta_res) {
            (Ok(()), Ok(())) => true,
            _ => {
                if let Err(err) = vault_token_res {
                    warnings.push(err);
                }
                if let Err(err) = vault_meta_res {
                    warnings.push(err);
                }
                false
            }
        };

        if let Err(err) = file_res {
            warnings.push(err);
        }

        let pii_cleared = match catalog_res {
            Ok(()) => true,
            Err(err) => {
                warnings.push(err);
                false
            }
        };

        let pending_outbox_remaining = self
            .catalog
            .outbox()
            .count_pending_all_scopes()
            .unwrap_or(0);

        let warning = if warnings.is_empty() {
            None
        } else {
            Some(warnings.join(" | "))
        };

        Ok(OfflineLogoutResult {
            remote_revoked,
            vault_cleared,
            pii_cleared,
            pending_outbox_remaining,
            warning,
        })
    }

    /// Opens an active cashier shift on the server via `POST /api/cashier-sessions/open`
    /// with exact camelCase body `{"startingCash": starting_cash}`.
    pub fn open_shift(
        &self,
        server_url: &str,
        starting_cash: f64,
    ) -> Result<serde_json::Value, String> {
        if !starting_cash.is_finite() || starting_cash < 0.0 {
            return Err("Modal awal shift harus berupa angka >= 0.".to_string());
        }
        let base_url = validate_and_normalize_server_url(server_url)?;
        let token = self
            .vault
            .get_secret(VAULT_KEY_POS_SESSION)?
            .ok_or_else(|| {
                "Sesi sinkronisasi tidak aktif. Silakan login terlebih dahulu.".to_string()
            })?;

        let agent = build_http_agent();
        let url = format!("{base_url}/api/cashier-sessions/open");
        let body = serde_json::json!({
            "startingCash": starting_cash,
        });
        let body_str = serde_json::to_string(&body)
            .map_err(|err| format!("Gagal menyusun JSON buka shift: {err}"))?;

        let resp = agent
            .post(&url)
            .set("Cookie", &format!("{SESSION_COOKIE_NAME}={token}"))
            .set("Content-Type", "application/json")
            .set("Accept", "application/json")
            .send_string(&body_str)
            .map_err(|err| format_ureq_error("Gagal membuka shift kasir", err))?;

        parse_json_response::<serde_json::Value>(resp, "Respons buka shift server")
            .map_err(|err| strip_internal_prefix(&err).to_string())
    }

    /// Executes the authoritative single-flight FIFO outbox push followed by catalog pull.
    pub fn sync_now(
        &self,
        server_url: &str,
        scope_key: Option<&str>,
    ) -> Result<OfflineSyncReport, String> {
        self.sync_now_with_options(server_url, scope_key, false)
    }

    /// Executes single-flight FIFO outbox push followed by catalog pull.
    /// When `force_retry` is `true`, manual online sync bypasses `next_retry_at` backoff on the head row.
    pub fn sync_now_with_options(
        &self,
        server_url: &str,
        scope_key: Option<&str>,
        force_retry: bool,
    ) -> Result<OfflineSyncReport, String> {
        let _guard = self
            .single_flight
            .lock()
            .map_err(|_| "Gagal mengunci engine sinkronisasi.".to_string())?;
        self.sync_locked(server_url, scope_key, force_retry)
    }

    /// Non-blocking single-flight sync used by the 45s background loop.
    /// Returns `Ok(None)` when another sync is already in flight or nothing is pending.
    pub fn try_sync_background(&self, server_url: &str) -> Result<Option<OfflineSyncReport>, String> {
        let Some(_guard) = self.single_flight.try_lock().ok() else {
            return Ok(None);
        };
        if !self.has_sync_session() {
            return Ok(None);
        }
        if !self.has_pending_queued_work()? {
            return Ok(None);
        }
        let report = self.sync_locked(server_url, None, false)?;
        Ok(Some(report))
    }

    fn has_pending_queued_work(&self) -> Result<bool, String> {
        let now_iso = Utc::now().to_rfc3339();
        if let Some(active) = self.catalog.get_active_scope()? {
            if self
                .catalog
                .outbox()
                .next_fifo_candidate(&active.scope_key, &now_iso)?
                .is_some()
            {
                return Ok(true);
            }
        }
        let default_candidate = self
            .catalog
            .outbox()
            .next_fifo_candidate(DEFAULT_SCOPE_KEY, &now_iso)?;
        Ok(default_candidate.is_some())
    }

    fn sync_locked(
        &self,
        server_url: &str,
        requested_scope_key: Option<&str>,
        force_retry: bool,
    ) -> Result<OfflineSyncReport, String> {
        let base_url = validate_and_normalize_server_url(server_url)?;
        let token = match self.vault.get_secret(VAULT_KEY_POS_SESSION) {
            Ok(Some(t)) if !t.trim().is_empty() => t,
            Ok(_) => {
                return Ok(OfflineSyncReport::early(
                    OfflineSyncStatus::AuthRequired,
                    0,
                    0,
                    0,
                    "Sesi sinkronisasi belum login.".to_string(),
                ));
            }
            Err(err) => {
                return Ok(OfflineSyncReport::early(
                    OfflineSyncStatus::Error,
                    0,
                    0,
                    0,
                    err,
                ));
            }
        };

        let vault_meta = match self.get_session_metadata() {
            Ok(Some(meta)) if meta.has_complete_scope() => meta,
            Ok(_) => {
                return Ok(OfflineSyncReport::early(
                    OfflineSyncStatus::AuthRequired,
                    0,
                    0,
                    0,
                    "Metadata sesi vault tidak lengkap. Silakan login ulang.".to_string(),
                ));
            }
            Err(err) => {
                return Ok(OfflineSyncReport::early(
                    OfflineSyncStatus::AuthRequired,
                    0,
                    0,
                    0,
                    err,
                ));
            }
        };

        let meta_base_url = validate_and_normalize_server_url(&vault_meta.server_url).unwrap_or_default();
        if meta_base_url != base_url {
            return Ok(OfflineSyncReport::early(
                OfflineSyncStatus::AuthRequired,
                0,
                0,
                0,
                "URL server tidak cocok dengan sesi vault tersimpan. Silakan login ulang."
                    .to_string(),
            ));
        }

        let agent = build_http_agent();

        // Always verify token against /api/auth/me (never skip when local_scopes matches)
        let mut active_scope = match fetch_me_scope(&agent, &base_url, &token) {
            Ok(s) => s,
            Err(err) => {
                let (status, message) = classify_prefixed_error(&err, OfflineSyncStatus::Offline);
                return Ok(OfflineSyncReport::early(status, 0, 0, 0, message));
            }
        };

        let meta_scope_key = format!("{}:{}", vault_meta.tenant_id.trim(), vault_meta.outlet_id.trim());
        if active_scope.scope_key != meta_scope_key
            || (!active_scope.user_id.trim().is_empty()
                && active_scope.user_id.trim() != vault_meta.user_id.trim())
        {
            return Ok(OfflineSyncReport::early(
                OfflineSyncStatus::AuthRequired,
                0,
                0,
                0,
                "Sesi server tidak cocok dengan scope vault (cross-outlet/akun). Silakan login ulang."
                    .to_string(),
            ));
        }

        let requested = requested_scope_key
            .map(str::trim)
            .filter(|s| !s.is_empty() && *s != DEFAULT_SCOPE_KEY);
        if let Some(req_key) = requested {
            if active_scope.scope_key != req_key {
                return Ok(OfflineSyncReport::early(
                    OfflineSyncStatus::AuthRequired,
                    0,
                    0,
                    0,
                    "Scope sesi server berbeda dengan outlet yang diminta. Silakan login ulang."
                        .to_string(),
                ));
            }
        } else if let Some(local_active) = self.catalog.get_active_scope()? {
            if active_scope.scope_key != local_active.scope_key {
                return Ok(OfflineSyncReport::early(
                    OfflineSyncStatus::AuthRequired,
                    0,
                    0,
                    0,
                    "Scope sesi server berbeda dengan outlet aktif lokal. Silakan login ulang."
                        .to_string(),
                ));
            }
        }

        active_scope.is_active = true;
        let scope_key = active_scope.scope_key.clone();
        self.catalog.adopt_default_outbox_to_scope(&scope_key)?;
        let outbox = self.catalog.outbox();

        let mut synced_count = 0usize;
        let mut conflict_count = 0usize;
        let mut retried_count = 0usize;
        let mut sale_server_error = false;
        let mut last_retry_error: Option<String> = None;

        let first_candidate =
            outbox.next_fifo_candidate_with_options(&scope_key, &Utc::now().to_rfc3339(), force_retry)?;
        if first_candidate.is_some() {
            match check_active_shift(&agent, &base_url, &token) {
                ShiftCheckOutcome::Open => {}
                ShiftCheckOutcome::ShiftRequired => {
                    let pull = self
                        .pull_snapshot_with_token(&agent, &base_url, &token, &active_scope)
                        .ok();
                    let (catalog_refreshed, catalog_synced_count, catalog_expected_total, catalog_incomplete) =
                        match pull {
                            Some(p) => (true, p.products_synced, p.expected_total, p.incomplete),
                            None => (false, 0, None, false),
                        };
                    return Ok(OfflineSyncReport {
                        status: OfflineSyncStatus::ShiftRequired,
                        synced_count: 0,
                        conflict_count: 0,
                        retried_count: 0,
                        catalog_refreshed,
                        catalog_synced_count,
                        catalog_expected_total,
                        catalog_incomplete,
                        message: "Kasir wajib membuka shift aktif di server sebelum sinkronisasi penjualan."
                            .to_string(),
                    });
                }
                ShiftCheckOutcome::SubscriptionExpired(msg) => {
                    return Ok(OfflineSyncReport::early(
                        OfflineSyncStatus::SubscriptionExpired,
                        0,
                        0,
                        0,
                        msg,
                    ));
                }
                ShiftCheckOutcome::TenantSuspended(msg) => {
                    return Ok(OfflineSyncReport::early(
                        OfflineSyncStatus::TenantSuspended,
                        0,
                        0,
                        0,
                        msg,
                    ));
                }
                ShiftCheckOutcome::Forbidden(msg) => {
                    return Ok(OfflineSyncReport::early(
                        OfflineSyncStatus::Forbidden,
                        0,
                        0,
                        0,
                        msg,
                    ));
                }
                ShiftCheckOutcome::AuthRequired(msg) => {
                    return Ok(OfflineSyncReport::early(
                        OfflineSyncStatus::AuthRequired,
                        0,
                        0,
                        0,
                        msg,
                    ));
                }
                ShiftCheckOutcome::ServerError(msg) => {
                    return Ok(OfflineSyncReport::early(OfflineSyncStatus::Error, 0, 0, 0, msg));
                }
                ShiftCheckOutcome::Offline(msg) => {
                    return Ok(OfflineSyncReport::early(OfflineSyncStatus::Offline, 0, 0, 0, msg));
                }
            }

            while let Some(candidate) =
                outbox.next_fifo_candidate_with_options(&scope_key, &Utc::now().to_rfc3339(), force_retry)?
            {
                outbox.mark_syncing(&candidate.checkout_key)?;

                match post_sale_entry(&agent, &base_url, &token, &candidate) {
                    SalePushOutcome::Synced { sale_id, tx_code } => {
                        outbox.mark_synced(
                            &candidate.checkout_key,
                            sale_id.as_deref(),
                            tx_code.as_deref(),
                        )?;
                        synced_count += 1;
                    }
                    SalePushOutcome::SubscriptionExpired(msg) => {
                        outbox.pause_without_penalty(&candidate.checkout_key, &msg)?;
                        return Ok(OfflineSyncReport::early(
                            OfflineSyncStatus::SubscriptionExpired,
                            synced_count,
                            conflict_count,
                            retried_count,
                            msg,
                        ));
                    }
                    SalePushOutcome::TenantSuspended(msg) => {
                        outbox.pause_without_penalty(&candidate.checkout_key, &msg)?;
                        return Ok(OfflineSyncReport::early(
                            OfflineSyncStatus::TenantSuspended,
                            synced_count,
                            conflict_count,
                            retried_count,
                            msg,
                        ));
                    }
                    SalePushOutcome::Forbidden(msg) => {
                        outbox.pause_without_penalty(&candidate.checkout_key, &msg)?;
                        return Ok(OfflineSyncReport::early(
                            OfflineSyncStatus::Forbidden,
                            synced_count,
                            conflict_count,
                            retried_count,
                            msg,
                        ));
                    }
                    SalePushOutcome::AuthRequired(msg) => {
                        outbox.pause_without_penalty(&candidate.checkout_key, &msg)?;
                        return Ok(OfflineSyncReport::early(
                            OfflineSyncStatus::AuthRequired,
                            synced_count,
                            conflict_count,
                            retried_count,
                            msg,
                        ));
                    }
                    SalePushOutcome::ShiftRequired(msg) => {
                        outbox.pause_without_penalty(&candidate.checkout_key, &msg)?;
                        let pull = self
                            .pull_snapshot_with_token(&agent, &base_url, &token, &active_scope)
                            .ok();
                        let (catalog_refreshed, catalog_synced_count, catalog_expected_total, catalog_incomplete) =
                            match pull {
                                Some(p) => (true, p.products_synced, p.expected_total, p.incomplete),
                                None => (false, 0, None, false),
                            };
                        return Ok(OfflineSyncReport {
                            status: OfflineSyncStatus::ShiftRequired,
                            synced_count,
                            conflict_count,
                            retried_count,
                            catalog_refreshed,
                            catalog_synced_count,
                            catalog_expected_total,
                            catalog_incomplete,
                            message: msg,
                        });
                    }
                    SalePushOutcome::Retry {
                        message,
                        is_server_error,
                    } => {
                        outbox.mark_retry(&candidate.checkout_key, &message)?;
                        retried_count += 1;
                        sale_server_error |= is_server_error;
                        last_retry_error = Some(message);
                        break;
                    }
                    SalePushOutcome::Conflict { code, message } => {
                        outbox.mark_conflict(&candidate.checkout_key, &code, &message)?;
                        conflict_count += 1;
                    }
                }
            }

            let _ = outbox.prune_synced(SYNCED_RETENTION_DAYS, SYNCED_MAX_ROWS_PER_SCOPE);
            let _ = self.catalog.db().checkpoint_truncate();
        }

        let pull_res = self.pull_snapshot_with_token(&agent, &base_url, &token, &active_scope);
        let mut pull_is_server_error = false;
        let (catalog_refreshed, catalog_synced_count, catalog_expected_total, catalog_incomplete, pull_error) =
            match pull_res {
                Ok(pull) => (
                    true,
                    pull.products_synced,
                    pull.expected_total,
                    pull.incomplete,
                    None,
                ),
                Err(err)
                    if err.starts_with(ERR_PREFIX_SUBSCRIPTION_EXPIRED)
                        || err.starts_with(ERR_PREFIX_TENANT_SUSPENDED)
                        || err.starts_with(ERR_PREFIX_FORBIDDEN)
                        || err.starts_with(ERR_PREFIX_AUTH) =>
                {
                    let (status, message) =
                        classify_prefixed_error(&err, OfflineSyncStatus::Error);
                    return Ok(OfflineSyncReport::early(
                        status,
                        synced_count,
                        conflict_count,
                        retried_count,
                        message,
                    ));
                }
                Err(err) => {
                    pull_is_server_error = err.starts_with(ERR_PREFIX_SERVER_ERROR);
                    (
                        false,
                        0,
                        None,
                        false,
                        Some(strip_internal_prefix(&err).to_string()),
                    )
                }
            };

        let status = if retried_count > 0 || (!catalog_refreshed && pull_error.is_some()) {
            if synced_count > 0 {
                OfflineSyncStatus::Partial
            } else if sale_server_error || pull_is_server_error {
                OfflineSyncStatus::Error
            } else {
                OfflineSyncStatus::Offline
            }
        } else if conflict_count > 0 || catalog_incomplete {
            OfflineSyncStatus::Partial
        } else if synced_count > 0 || catalog_refreshed {
            OfflineSyncStatus::Synced
        } else {
            OfflineSyncStatus::Idle
        };

        let message = if let Some(err) = pull_error {
            if synced_count > 0 {
                format!("{synced_count} transaksi tersinkron, namun gagal memperbarui katalog: {err}")
            } else {
                err
            }
        } else if catalog_incomplete {
            match catalog_expected_total {
                Some(total) => format!(
                    "Katalog offline belum lengkap ({catalog_synced_count}/{total} produk). Sinkronkan ulang."
                ),
                None => format!(
                    "Katalog offline belum lengkap ({catalog_synced_count} produk). Sinkronkan ulang."
                ),
            }
        } else if synced_count > 0 || conflict_count > 0 || retried_count > 0 {
            if synced_count == 0 && conflict_count == 0 && retried_count > 0 {
                if let Some(ref retry_msg) = last_retry_error {
                    format!("Sinkronisasi ditunda ({retried_count} dijadwalkan ulang): {retry_msg}")
                } else {
                    format!("Sinkronisasi ditunda: {retried_count} transaksi dijadwalkan ulang.")
                }
            } else {
                format!(
                    "Sinkronisasi selesai: {synced_count} berhasil, {conflict_count} konflik, {retried_count} dijadwalkan ulang."
                )
            }
        } else if catalog_refreshed {
            "Katalog dan pengaturan toko lokal berhasil diperbarui.".to_string()
        } else {
            "Tidak ada antrean transaksi yang perlu disinkronkan.".to_string()
        };

        Ok(OfflineSyncReport {
            status,
            synced_count,
            conflict_count,
            retried_count,
            catalog_refreshed,
            catalog_synced_count,
            catalog_expected_total,
            catalog_incomplete,
            message,
        })
    }

    fn pull_snapshot_with_token(
        &self,
        agent: &ureq::Agent,
        base_url: &str,
        token: &str,
        scope: &LocalScopeInput,
    ) -> Result<PullSnapshotOutcome, String> {
        let cookie_hdr = format!("{SESSION_COOKIE_NAME}={token}");

        let mut local_products: Vec<LocalProductInput> = Vec::new();
        let mut seen_ids: std::collections::HashSet<String> = std::collections::HashSet::new();
        let mut cursor: Option<String> = None;
        let mut expected_total: Option<usize> = None;
        let mut catalog_incomplete = false;

        for page in 0..MAX_CATALOG_SYNC_PAGES {
            let products_url = match cursor.as_deref() {
                Some(after_id) => format!(
                    "{base_url}/api/products?sort=id&limit={CATALOG_SYNC_PAGE_SIZE}&after_id={}",
                    url::form_urlencoded::byte_serialize(after_id.as_bytes()).collect::<String>()
                ),
                None => format!("{base_url}/api/products?sort=id&limit={CATALOG_SYNC_PAGE_SIZE}"),
            };

            let prod_resp = agent
                .get(&products_url)
                .set("Cookie", &cookie_hdr)
                .set("Accept", "application/json")
                .call()
                .map_err(|err| {
                    classify_pull_error(
                        if page == 0 {
                            "Gagal mengunduh katalog produk"
                        } else {
                            "Gagal mengunduh halaman katalog lanjutan (snapshot lama dipertahankan)"
                        },
                        err,
                    )
                })?;

            let prod_payload: ProductsApiResponse =
                parse_json_response(prod_resp, "Format respons katalog produk")?;
            if expected_total.is_none() {
                expected_total = prod_payload.total;
            }

            let page_len = prod_payload.items.len();
            let last_page_item_id = prod_payload.items.last().map(|it| it.id.clone());
            let mut newly_added = 0usize;
            for item in prod_payload.items {
                if seen_ids.insert(item.id.clone()) {
                    local_products.push(item.into_local());
                    newly_added += 1;
                }
            }

            let has_more = prod_payload.has_more;
            if !has_more || page_len == 0 {
                break;
            }

            let next_cursor = prod_payload
                .next_cursor
                .filter(|s| !s.trim().is_empty())
                .or(last_page_item_id);

            // Detect legacy server ignoring `after_id` or stuck cursor to avoid infinite loops
            if next_cursor.is_none() || next_cursor == cursor || newly_added == 0 {
                catalog_incomplete = true;
                break;
            }
            cursor = next_cursor;
            if page == MAX_CATALOG_SYNC_PAGES - 1 {
                catalog_incomplete = true;
            }
        }

        if expected_total.is_some_and(|total| local_products.len() < total) {
            catalog_incomplete = true;
        }

        // Emergency cash register mode: never mirror customer PII, loyalty rules, or auto-promos
        // into local SQLite. Passing empty vectors clears any stale legacy rows atomically.
        let settings_json = match agent
            .get(&format!("{base_url}/api/store-settings"))
            .set("Cookie", &cookie_hdr)
            .set("Accept", "application/json")
            .call()
        {
            Ok(resp) => parse_json_response::<serde_json::Value>(resp, "store-settings")
                .ok()
                .and_then(|val| serde_json::to_string(&val).ok()),
            Err(_) => None,
        };

        let mut scope_with_ts = scope.clone();
        scope_with_ts.last_synced_at = Some(Utc::now().to_rfc3339());
        scope_with_ts.catalog_expected_total = expected_total.map(|v| v as i64);
        scope_with_ts.catalog_incomplete = catalog_incomplete;

        let thumb_targets: Vec<(String, String)> = local_products
            .iter()
            .filter_map(|p| {
                let hash = p.image_version.as_deref()?.trim();
                if is_safe_product_id(&p.id) && is_valid_image_hash(hash) {
                    Some((p.id.trim().to_string(), hash.to_string()))
                } else {
                    None
                }
            })
            .collect();

        let products_len = self.catalog.cache_snapshot_with_loyalty(
            scope_with_ts,
            local_products,
            Vec::new(),
            Some(Vec::new()),
            None,
            settings_json,
        )?;

        if let Some(ref thumbs) = self.thumbnails {
            sync_delta_thumbnails(
                thumbs,
                base_url,
                token,
                scope.scope_key.trim(),
                &thumb_targets,
                !catalog_incomplete,
            );
        }

        Ok(PullSnapshotOutcome {
            products_synced: products_len,
            discounts_synced: 0,
            expected_total,
            incomplete: catalog_incomplete,
        })
    }
}

/// One-time migration from legacy plaintext `sync-session.dat` into [`SessionVault`]:
/// writes the token to the vault, reads back to verify, overwrites the legacy file with zeros,
/// and unlinks `sync-session.dat`.
pub fn migrate_legacy_session_file(
    legacy_path: &Path,
    vault: &dyn SessionVault,
) -> Result<bool, String> {
    if !legacy_path.exists() {
        return Ok(false);
    }

    let raw = match fs::read_to_string(legacy_path) {
        Ok(content) => content,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(err) => {
            return Err(format!(
                "Gagal membaca file sesi lama '{}': {err}",
                legacy_path.display()
            ));
        }
    };

    let trimmed = raw.trim();
    if trimmed.is_empty() {
        secure_delete_legacy_file(legacy_path)?;
        return Ok(false);
    }

    vault.set_secret(VAULT_KEY_POS_SESSION, trimmed)?;
    let verified = vault.get_secret(VAULT_KEY_POS_SESSION)?;
    if verified.as_deref() != Some(trimmed) {
        return Err("Verifikasi pembacaan ulang token sesi dari vault OS gagal.".to_string());
    }

    secure_delete_legacy_file(legacy_path)?;
    Ok(true)
}

fn secure_delete_legacy_file(path: &Path) -> Result<(), String> {
    if !path.exists() {
        return Ok(());
    }
    if let Ok(meta) = fs::metadata(path) {
        let len = meta.len() as usize;
        if len > 0 {
            if let Ok(mut file) = fs::OpenOptions::new().write(true).open(path) {
                let zeros = vec![0u8; len.min(64 * 1024)];
                let _ = file.write_all(&zeros);
                let _ = file.sync_all();
            }
        }
    }
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(err) => Err(format!(
            "Gagal menghapus file sesi lama '{}': {err}",
            path.display()
        )),
    }
}

/// Spawns the low-spec-friendly 45-second background sync thread.
/// Only acquires the lock or hits the network when a vault session and pending outbox work exist.
pub fn spawn_background_sync_thread(
    sync_engine: OfflineSyncEngine,
    get_server_url: impl Fn() -> Option<String> + Send + 'static,
    is_exiting: impl Fn() -> bool + Send + 'static,
) {
    let _ = std::thread::Builder::new()
        .name("fahinex-bg-sync".to_string())
        .spawn(move || loop {
            std::thread::sleep(Duration::from_secs(BACKGROUND_SYNC_INTERVAL_SECS));
            if is_exiting() {
                break;
            }
            if !sync_engine.has_sync_session() {
                continue;
            }
            let Some(server_url) = get_server_url() else {
                continue;
            };
            if let Err(err) = sync_engine.try_sync_background(&server_url) {
                eprintln!("[fahinex-desktop] background sync warning: {err}");
            }
        });
}

fn build_http_agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .redirects(0)
        .timeout_connect(CONNECT_TIMEOUT)
        .timeout_read(IO_TIMEOUT)
        .timeout_write(IO_TIMEOUT)
        .timeout(OVERALL_TIMEOUT)
        .build()
}

fn build_thumb_http_agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .redirects(0)
        .timeout_connect(THUMB_TIMEOUT)
        .timeout_read(THUMB_TIMEOUT)
        .timeout_write(THUMB_TIMEOUT)
        .timeout(THUMB_TIMEOUT)
        .build()
}

fn sync_delta_thumbnails(
    store: &ThumbnailStore,
    base_url: &str,
    token: &str,
    scope_key: &str,
    targets: &[(String, String)],
    allow_prune: bool,
) {
    let agent = build_thumb_http_agent();
    let cookie_hdr = format!("{SESSION_COOKIE_NAME}={token}");
    let mut active_pairs: HashSet<(String, String)> = HashSet::with_capacity(targets.len());

    for (product_id, hash) in targets {
        active_pairs.insert((product_id.clone(), hash.clone()));
        if store.has_thumbnail(scope_key, product_id, hash) {
            continue;
        }
        let url = format!("{base_url}/api/products/{product_id}/image?v={hash}");
        let Ok(resp) = agent
            .get(&url)
            .set("Cookie", &cookie_hdr)
            .set("Accept", "image/webp,image/jpeg,image/png")
            .call()
        else {
            continue;
        };
        let mut buf: Vec<u8> = Vec::new();
        let mut reader = resp.into_reader().take((MAX_THUMBNAIL_BYTES + 1) as u64);
        if reader.read_to_end(&mut buf).is_err() {
            continue;
        }
        if buf.is_empty() || buf.len() > MAX_THUMBNAIL_BYTES {
            continue;
        }
        if detect_image_format(&buf).is_none() {
            continue;
        }
        let _ = store.save_thumbnail(scope_key, product_id, hash, &buf);
    }

    if allow_prune {
        let _ = store.prune_scope(scope_key, &active_pairs);
    }
}

fn build_logout_http_agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .redirects(0)
        .timeout_connect(LOGOUT_TIMEOUT)
        .timeout_read(LOGOUT_TIMEOUT)
        .timeout_write(LOGOUT_TIMEOUT)
        .timeout(LOGOUT_TIMEOUT)
        .build()
}

pub fn extract_cookie_from_headers(headers: &[String], cookie_name: &str) -> Option<String> {
    for raw in headers {
        let first_part = raw.split(';').next().unwrap_or("").trim();
        if let Some((name, val)) = first_part.split_once('=') {
            if name.trim() == cookie_name {
                let token = val.trim();
                if !token.is_empty() {
                    return Some(token.to_string());
                }
            }
        }
    }
    None
}

fn fetch_me_scope(
    agent: &ureq::Agent,
    base_url: &str,
    token: &str,
) -> Result<LocalScopeInput, String> {
    let url = format!("{base_url}/api/auth/me");
    let resp = agent
        .get(&url)
        .set("Cookie", &format!("{SESSION_COOKIE_NAME}={token}"))
        .set("Accept", "application/json")
        .call()
        .map_err(|err| classify_pull_error("Gagal mengambil profil sesi pengguna", err))?;

    let me: AuthMeApiResponse = parse_json_response(resp, "Respons /api/auth/me")?;

    let tenant_id = me.tenant_id.trim().to_string();
    let outlet_id = me.outlet_id.trim().to_string();
    if tenant_id.is_empty() || outlet_id.is_empty() {
        return Err("Respons /api/auth/me tidak memiliki tenant_id/outlet_id.".to_string());
    }

    let plan_tier = me
        .plan_tier
        .or_else(|| me.subscription.as_ref().and_then(|s| s.plan_tier.clone()));
    let plan_label = me
        .subscription
        .as_ref()
        .and_then(|s| s.plan_label.clone());
    let subscription_state = me
        .subscription
        .as_ref()
        .and_then(|s| s.state.clone());

    Ok(LocalScopeInput {
        scope_key: format!("{tenant_id}:{outlet_id}"),
        tenant_id,
        outlet_id,
        tenant_name: me.tenant_name.unwrap_or_default(),
        outlet_name: me.outlet_name.unwrap_or_default(),
        user_id: me.id.unwrap_or_default(),
        username: me.username.unwrap_or_default(),
        full_name: me.full_name.unwrap_or_default(),
        user_role: me.role.unwrap_or_else(|| "cashier".to_string()),
        last_synced_at: None,
        is_active: true,
        user_email: me.email,
        plan_tier,
        plan_label,
        subscription_state,
        catalog_expected_total: None,
        catalog_incomplete: false,
    })
}

enum ShiftCheckOutcome {
    Open,
    ShiftRequired,
    SubscriptionExpired(String),
    TenantSuspended(String),
    Forbidden(String),
    AuthRequired(String),
    ServerError(String),
    Offline(String),
}

fn check_active_shift(agent: &ureq::Agent, base_url: &str, token: &str) -> ShiftCheckOutcome {
    let url = format!("{base_url}/api/cashier-sessions/active");
    match agent
        .get(&url)
        .set("Cookie", &format!("{SESSION_COOKIE_NAME}={token}"))
        .set("Accept", "application/json")
        .call()
    {
        Ok(resp) => match parse_json_response::<ActiveSessionApiResponse>(resp, "Respons sesi aktif")
        {
            Ok(data) if data.session.is_some() => ShiftCheckOutcome::Open,
            Ok(_) => ShiftCheckOutcome::ShiftRequired,
            Err(err) => ShiftCheckOutcome::ServerError(strip_internal_prefix(&err).to_string()),
        },
        Err(ureq::Error::Status(status, resp)) => {
            let (code, msg) = extract_api_error_message(resp, status);
            classify_shift_http_error(status, &code, msg)
        }
        Err(ureq::Error::Transport(_)) => ShiftCheckOutcome::Offline(friendly_transport_message()),
    }
}

fn classify_shift_http_error(status: u16, code: &str, msg: String) -> ShiftCheckOutcome {
    let lower_code = code.trim().to_ascii_lowercase();
    if status == 402 || lower_code == "subscription_expired" {
        ShiftCheckOutcome::SubscriptionExpired(msg)
    } else if status == 401 {
        ShiftCheckOutcome::AuthRequired(msg)
    } else if status == 403 && lower_code == "tenant_suspended" {
        ShiftCheckOutcome::TenantSuspended(msg)
    } else if status == 403 {
        ShiftCheckOutcome::Forbidden(msg)
    } else {
        ShiftCheckOutcome::ServerError(msg)
    }
}

enum SalePushOutcome {
    Synced {
        sale_id: Option<String>,
        tx_code: Option<String>,
    },
    SubscriptionExpired(String),
    TenantSuspended(String),
    Forbidden(String),
    AuthRequired(String),
    ShiftRequired(String),
    Retry {
        message: String,
        is_server_error: bool,
    },
    Conflict {
        code: String,
        message: String,
    },
}

fn post_sale_entry(
    agent: &ureq::Agent,
    base_url: &str,
    token: &str,
    entry: &OutboxEntryRecord,
) -> SalePushOutcome {
    let url = format!("{base_url}/api/sales");
    let body = ApiSaleRequest::from_payload(&entry.payload);
    let body_str = match serde_json::to_string(&body) {
        Ok(s) => s,
        Err(err) => {
            return SalePushOutcome::Retry {
                message: format!("Gagal serialisasi payload sale: {err}"),
                is_server_error: true,
            };
        }
    };

    match agent
        .post(&url)
        .set("Cookie", &format!("{SESSION_COOKIE_NAME}={token}"))
        .set("Content-Type", "application/json")
        .set("Accept", "application/json")
        .send_string(&body_str)
    {
        Ok(resp) => {
            let parsed: Option<SaleCreatedApiResponse> =
                parse_json_response(resp, "Respons /api/sales").ok();
            let sale_id = parsed.as_ref().and_then(|p| p.sale_id.clone());
            let tx_code = parsed.as_ref().and_then(|p| {
                p.transaction_code.clone().or_else(|| {
                    p.receipt
                        .as_ref()
                        .and_then(|r| r.transaction_code.clone())
                })
            });
            SalePushOutcome::Synced { sale_id, tx_code }
        }
        Err(ureq::Error::Status(status, resp)) => {
            let (code, message) = extract_api_error_message(resp, status);
            classify_sale_http_error(status, &code, message)
        }
        Err(ureq::Error::Transport(_)) => SalePushOutcome::Retry {
            message: friendly_transport_message(),
            is_server_error: false,
        },
    }
}

fn classify_sale_http_error(status: u16, code: &str, message: String) -> SalePushOutcome {
    let lower_code = code.trim().to_ascii_lowercase();
    if status == 402 || lower_code == "subscription_expired" {
        return SalePushOutcome::SubscriptionExpired(message);
    }
    if status == 401 {
        return SalePushOutcome::AuthRequired(message);
    }
    if status == 403 {
        if lower_code == "tenant_suspended" {
            return SalePushOutcome::TenantSuspended(message);
        }
        if matches!(
            lower_code.as_str(),
            "unauthorized" | "session_expired" | "invalid_token" | "auth_required"
        ) {
            return SalePushOutcome::AuthRequired(message);
        }
        if matches!(
            lower_code.as_str(),
            "discount_limit_exceeded" | "feature_disabled"
        ) {
            return SalePushOutcome::Conflict {
                code: lower_code,
                message,
            };
        }
        return SalePushOutcome::Forbidden(message);
    }
    if status == 400 || status == 409 || status == 422 {
        if lower_code == "checkout_in_progress" {
            return SalePushOutcome::Retry {
                message,
                is_server_error: true,
            };
        }
        if lower_code == "shift_required"
            || message.to_lowercase().contains("membuka sesi kasir")
        {
            return SalePushOutcome::ShiftRequired(message);
        }
        return SalePushOutcome::Conflict {
            code: if code.is_empty() {
                format!("http_{status}")
            } else {
                code.to_string()
            },
            message,
        };
    }
    SalePushOutcome::Retry {
        message,
        is_server_error: true,
    }
}

fn friendly_transport_message() -> String {
    "Tidak dapat terhubung ke server. Periksa koneksi jaringan atau alamat server.".to_string()
}

fn is_blocked_subscription_state(state: Option<&str>) -> bool {
    matches!(
        state.map(|s| s.trim().to_ascii_lowercase()).as_deref(),
        Some("expired" | "suspended")
    )
}

fn apply_restricted_subscription_state(scope: &mut LocalScopeInput, err: &str) {
    if err.starts_with(ERR_PREFIX_TENANT_SUSPENDED) {
        scope.subscription_state = Some("suspended".to_string());
        return;
    }
    let current = scope
        .subscription_state
        .as_deref()
        .map(|s| s.trim().to_ascii_lowercase());
    if current.as_deref() != Some("suspended") {
        scope.subscription_state = Some("expired".to_string());
    }
}

fn strip_internal_prefix(msg: &str) -> &str {
    let trimmed = msg.trim();
    for prefix in INTERNAL_ERROR_PREFIXES {
        if let Some(rest) = trimmed.strip_prefix(prefix) {
            return rest.trim();
        }
    }
    trimmed
}

fn clean_auth_error(err: &str) -> String {
    let mut text = strip_internal_prefix(err).trim();
    loop {
        if let Some(rest) = text.strip_prefix("Login gagal:") {
            text = rest.trim();
        } else if let Some(rest) = text.strip_prefix("Pertukaran grant desktop gagal:") {
            text = rest.trim();
        } else {
            break;
        }
    }
    strip_internal_prefix(text).to_string()
}

fn classify_prefixed_error(err: &str, fallback: OfflineSyncStatus) -> (OfflineSyncStatus, String) {
    let trimmed = err.trim();
    if let Some(rest) = trimmed.strip_prefix(ERR_PREFIX_SUBSCRIPTION_EXPIRED) {
        (OfflineSyncStatus::SubscriptionExpired, rest.trim().to_string())
    } else if let Some(rest) = trimmed.strip_prefix(ERR_PREFIX_TENANT_SUSPENDED) {
        (OfflineSyncStatus::TenantSuspended, rest.trim().to_string())
    } else if let Some(rest) = trimmed.strip_prefix(ERR_PREFIX_FORBIDDEN) {
        (OfflineSyncStatus::Forbidden, rest.trim().to_string())
    } else if let Some(rest) = trimmed.strip_prefix(ERR_PREFIX_AUTH) {
        (OfflineSyncStatus::AuthRequired, rest.trim().to_string())
    } else if let Some(rest) = trimmed.strip_prefix(ERR_PREFIX_SERVER_ERROR) {
        (OfflineSyncStatus::Error, rest.trim().to_string())
    } else if let Some(rest) = trimmed.strip_prefix(ERR_PREFIX_OFFLINE) {
        (OfflineSyncStatus::Offline, rest.trim().to_string())
    } else {
        (fallback, trimmed.to_string())
    }
}

fn looks_like_html(raw: &str) -> bool {
    let lower = raw.trim().to_ascii_lowercase();
    lower.starts_with("<!doctype")
        || lower.starts_with("<html")
        || lower.starts_with("<head")
        || lower.starts_with("<body")
        || lower.starts_with("<?xml")
        || lower.starts_with("<title")
        || lower.contains("<html")
        || lower.contains("<body")
        || lower.contains("</html>")
        || lower.contains("</body>")
        || lower.contains("</head>")
        || lower.contains("</script>")
}

fn fallback_status_message(status: u16, code: &str) -> String {
    let lower_code = code.trim().to_ascii_lowercase();
    match status {
        401 => "Sesi telah berakhir atau belum terautentikasi. Silakan login ulang.".to_string(),
        402 => "Langganan toko telah berakhir. Perpanjang langganan untuk melanjutkan.".to_string(),
        403 if lower_code == "tenant_suspended" => {
            "Akun toko sedang ditangguhkan sementara. Hubungi administrator.".to_string()
        }
        403 => "Akses ditolak. Akun ini tidak memiliki izin untuk tindakan tersebut.".to_string(),
        404 => "Endpoint server tidak ditemukan (HTTP 404). Periksa konfigurasi URL server."
            .to_string(),
        429 => "Terlalu banyak permintaan ke server (HTTP 429). Coba lagi beberapa saat lagi."
            .to_string(),
        502 | 503 | 504 | 522 | 524 => format!(
            "Server sedang tidak tersedia atau gangguan gateway (HTTP {status}). Coba lagi beberapa saat lagi."
        ),
        500..=599 => format!(
            "Terjadi gangguan pada server (HTTP {status}). Coba lagi beberapa saat lagi."
        ),
        _ => format!("Server merespons HTTP {status}."),
    }
}

fn parse_json_response<T: serde::de::DeserializeOwned>(
    resp: ureq::Response,
    label: &str,
) -> Result<T, String> {
    let raw = resp
        .into_string()
        .map_err(|err| format!("{ERR_PREFIX_SERVER_ERROR} {label} gagal dibaca: {err}"))?;
    serde_json::from_str::<T>(&raw).map_err(|err| {
        if looks_like_html(&raw) {
            format!("{ERR_PREFIX_SERVER_ERROR} {label} mengembalikan halaman HTML, bukan JSON.")
        } else {
            format!("{ERR_PREFIX_SERVER_ERROR} {label} tidak valid: {err}")
        }
    })
}

fn classify_pull_http_error(prefix: &str, status: u16, code: &str, msg: String) -> String {
    let lower_code = code.trim().to_ascii_lowercase();
    if status == 402 || lower_code == "subscription_expired" {
        format!("{ERR_PREFIX_SUBSCRIPTION_EXPIRED} {msg}")
    } else if status == 401 {
        format!("{ERR_PREFIX_AUTH} {msg}")
    } else if status == 403 && lower_code == "tenant_suspended" {
        format!("{ERR_PREFIX_TENANT_SUSPENDED} {msg}")
    } else if status == 403 {
        format!("{ERR_PREFIX_FORBIDDEN} {msg}")
    } else {
        format!("{ERR_PREFIX_SERVER_ERROR} {prefix}: {msg}")
    }
}

fn classify_pull_error(prefix: &str, err: ureq::Error) -> String {
    match err {
        ureq::Error::Status(status, resp) => {
            let (code, msg) = extract_api_error_message(resp, status);
            classify_pull_http_error(prefix, status, &code, msg)
        }
        ureq::Error::Transport(_) => {
            format!("{ERR_PREFIX_OFFLINE} {prefix}: {}", friendly_transport_message())
        }
    }
}

fn format_clean_ureq_error(err: ureq::Error) -> String {
    match err {
        ureq::Error::Status(status, resp) => {
            let (_, msg) = extract_api_error_message(resp, status);
            clean_auth_error(&msg)
        }
        ureq::Error::Transport(_) => friendly_transport_message(),
    }
}

fn format_ureq_error(prefix: &str, err: ureq::Error) -> String {
    let msg = format_clean_ureq_error(err);
    let trimmed_prefix = prefix.trim();
    if trimmed_prefix.is_empty() {
        msg
    } else {
        format!("{trimmed_prefix}: {msg}")
    }
}

fn parse_api_error_body(raw_text: &str, status: u16) -> (String, String) {
    if let Ok(json) = serde_json::from_str::<serde_json::Value>(raw_text) {
        let code = json
            .get("error")
            .and_then(|e| e.get("code"))
            .and_then(|v| v.as_str())
            .or_else(|| json.get("code").and_then(|v| v.as_str()))
            .unwrap_or("")
            .trim()
            .to_string();

        let message = json
            .get("error")
            .and_then(|e| {
                e.as_str()
                    .or_else(|| e.get("message").and_then(|m| m.as_str()))
            })
            .or_else(|| json.get("message").and_then(|v| v.as_str()))
            .unwrap_or("")
            .trim()
            .to_string();

        let resolved_code = if code.is_empty() {
            format!("http_{status}")
        } else {
            code.clone()
        };

        if !message.is_empty() && !looks_like_html(&message) {
            return (resolved_code, message);
        }
        return (resolved_code, fallback_status_message(status, &code));
    }

    let trimmed = raw_text.trim();
    if trimmed.is_empty() || looks_like_html(trimmed) || status >= 500 || status == 429 {
        return (
            format!("http_{status}"),
            fallback_status_message(status, ""),
        );
    }
    if matches!(status, 401 | 402 | 403 | 404) {
        return (
            format!("http_{status}"),
            fallback_status_message(status, ""),
        );
    }

    (
        format!("http_{status}"),
        format!("HTTP {status}: {trimmed}"),
    )
}

fn extract_api_error_message(resp: ureq::Response, status: u16) -> (String, String) {
    let raw_text = resp.into_string().unwrap_or_default();
    parse_api_error_body(&raw_text, status)
}

fn user_info_to_scope(
    user: LoginUserDto,
    subscription: Option<&SubscriptionApiDto>,
) -> Option<LocalScopeInput> {
    let tenant_id = user.tenant_id?.trim().to_string();
    let outlet_id = user.outlet_id?.trim().to_string();
    if tenant_id.is_empty() || outlet_id.is_empty() {
        return None;
    }
    Some(LocalScopeInput {
        scope_key: format!("{tenant_id}:{outlet_id}"),
        tenant_id,
        outlet_id,
        tenant_name: user.tenant_name.unwrap_or_default(),
        outlet_name: user.outlet_name.unwrap_or_default(),
        user_id: user.id.unwrap_or_default(),
        username: user.username.unwrap_or_default(),
        full_name: user.full_name.unwrap_or_default(),
        user_role: user.role.unwrap_or_else(|| "cashier".to_string()),
        last_synced_at: None,
        is_active: true,
        user_email: user.email,
        plan_tier: user
            .plan_tier
            .or_else(|| subscription.and_then(|s| s.plan_tier.clone())),
        plan_label: user
            .plan_label
            .or_else(|| subscription.and_then(|s| s.plan_label.clone())),
        subscription_state: user
            .subscription_state
            .or_else(|| subscription.and_then(|s| s.state.clone())),
        catalog_expected_total: None,
        catalog_incomplete: false,
    })
}

#[derive(Debug, Deserialize)]
struct SubscriptionApiDto {
    plan_tier: Option<String>,
    plan_label: Option<String>,
    state: Option<String>,
}

#[derive(Debug, Deserialize)]
struct LoginApiResponse {
    user: Option<LoginUserDto>,
    subscription: Option<SubscriptionApiDto>,
}

#[derive(Debug, Deserialize)]
struct DesktopExchangeApiResponse {
    user: Option<LoginUserDto>,
    id: Option<String>,
    username: Option<String>,
    email: Option<String>,
    full_name: Option<String>,
    role: Option<String>,
    tenant_id: Option<String>,
    outlet_id: Option<String>,
    tenant_name: Option<String>,
    outlet_name: Option<String>,
    plan_tier: Option<String>,
    subscription: Option<SubscriptionApiDto>,
}

impl DesktopExchangeApiResponse {
    fn into_scope(self) -> Option<LocalScopeInput> {
        let sub_ref = self.subscription.as_ref();
        if let Some(user) = self.user {
            return user_info_to_scope(user, sub_ref);
        }
        user_info_to_scope(
            LoginUserDto {
                id: self.id,
                username: self.username,
                email: self.email,
                full_name: self.full_name,
                role: self.role,
                tenant_id: self.tenant_id,
                outlet_id: self.outlet_id,
                tenant_name: self.tenant_name,
                outlet_name: self.outlet_name,
                plan_tier: self.plan_tier,
                plan_label: None,
                subscription_state: None,
            },
            sub_ref,
        )
    }
}

#[derive(Debug, Deserialize)]
struct LoginUserDto {
    id: Option<String>,
    username: Option<String>,
    email: Option<String>,
    full_name: Option<String>,
    role: Option<String>,
    tenant_id: Option<String>,
    outlet_id: Option<String>,
    tenant_name: Option<String>,
    outlet_name: Option<String>,
    plan_tier: Option<String>,
    plan_label: Option<String>,
    subscription_state: Option<String>,
}

#[derive(Debug, Deserialize)]
struct AuthMeApiResponse {
    id: Option<String>,
    username: Option<String>,
    email: Option<String>,
    full_name: Option<String>,
    role: Option<String>,
    tenant_id: String,
    outlet_id: String,
    tenant_name: Option<String>,
    outlet_name: Option<String>,
    plan_tier: Option<String>,
    subscription: Option<SubscriptionApiDto>,
}

#[derive(Debug, Deserialize)]
struct ActiveSessionApiResponse {
    session: Option<serde_json::Value>,
}

#[derive(Debug, Deserialize)]
struct SaleCreatedApiResponse {
    #[serde(rename = "saleId")]
    sale_id: Option<String>,
    transaction_code: Option<String>,
    receipt: Option<SaleReceiptCodeOnly>,
}

#[derive(Debug, Deserialize)]
struct SaleReceiptCodeOnly {
    transaction_code: Option<String>,
}

#[derive(Debug, Serialize)]
struct ApiSaleRequest<'a> {
    checkout_key: &'a str,
    total_amount: f64,
    discount: f64,
    payment_method: &'a str,
    payment_received: f64,
    change_given: f64,
    items: Vec<ApiSaleItemRequest<'a>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    customer_id: Option<&'a str>,
    redeem_loyalty_reward: bool,
}

#[derive(Debug, Serialize)]
struct ApiSaleItemRequest<'a> {
    #[serde(skip_serializing_if = "Option::is_none")]
    product_id: Option<&'a str>,
    is_manual: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    custom_name: Option<&'a str>,
    quantity: f64,
    unit_price: f64,
    subtotal: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    barcode: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    name: Option<&'a str>,
}

impl<'a> ApiSaleRequest<'a> {
    fn from_payload(payload: &'a crate::outbox::OutboxSalePayload) -> Self {
        Self {
            checkout_key: &payload.checkout_key,
            total_amount: payload.total_amount,
            discount: payload.discount,
            payment_method: &payload.payment_method,
            payment_received: payload.payment_received,
            change_given: payload.change_given,
            items: payload
                .items
                .iter()
                .map(|it| ApiSaleItemRequest {
                    product_id: it.product_id.as_deref().filter(|s| !s.is_empty()),
                    is_manual: it.is_manual,
                    custom_name: it.custom_name.as_deref().filter(|s| !s.is_empty()),
                    quantity: it.quantity,
                    unit_price: it.unit_price,
                    subtotal: it.subtotal,
                    barcode: it.barcode.as_deref().filter(|s| !s.is_empty()),
                    name: it.name.as_deref().filter(|s| !s.is_empty()),
                })
                .collect(),
            customer_id: payload.customer_id.as_deref().filter(|s| !s.is_empty()),
            redeem_loyalty_reward: false,
        }
    }
}

#[derive(Debug, Deserialize)]
struct ProductsApiResponse {
    #[serde(default)]
    items: Vec<ApiProductItem>,
    #[serde(default)]
    total: Option<usize>,
    #[serde(default)]
    has_more: bool,
    #[serde(default)]
    next_cursor: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ApiProductItem {
    id: String,
    #[serde(default)]
    barcode: String,
    name: String,
    #[serde(default)]
    category: Option<String>,
    #[serde(default)]
    unit: Option<String>,
    #[serde(deserialize_with = "deserialize_string_or_number")]
    sell_price: String,
    #[serde(
        default = "default_zero_str",
        deserialize_with = "deserialize_string_or_number"
    )]
    stock_qty: String,
    #[serde(default, deserialize_with = "deserialize_i64_flexible")]
    auto_convert_stock: i64,
    #[serde(default)]
    effective_stock: Option<i64>,
    #[serde(default)]
    pricing_tiers: Vec<ApiPricingTier>,
    #[serde(default)]
    active_discount: Option<ApiProductDiscount>,
    #[serde(default)]
    image_version: Option<String>,
}

impl ApiProductItem {
    fn into_local(self) -> LocalProductInput {
        let direct_floor = self
            .stock_qty
            .trim()
            .parse::<f64>()
            .unwrap_or(0.0)
            .floor()
            .max(0.0) as i64;
        let auto_conv = self.auto_convert_stock.max(0);
        let eff = self
            .effective_stock
            .unwrap_or_else(|| direct_floor + auto_conv)
            .max(0);

        LocalProductInput {
            id: self.id,
            barcode: self.barcode,
            name: self.name,
            category: self.category.unwrap_or_default(),
            unit: self.unit.unwrap_or_default(),
            sell_price: self.sell_price,
            stock_qty: self.stock_qty,
            auto_convert_stock: auto_conv,
            effective_stock: eff,
            pricing_tiers: self
                .pricing_tiers
                .into_iter()
                .map(|t| PricingTierDto {
                    id: t.id,
                    product_id: t.product_id,
                    min_qty: t.min_qty,
                    tier_price: t.tier_price,
                    name: t.name.unwrap_or_default(),
                    starts_at: t.starts_at,
                    expires_at: t.expires_at,
                })
                .collect(),
            active_discount: self.active_discount.map(|d| ProductDiscountDto {
                id: d.id,
                name: d.name,
                discount_type: d.discount_type,
                value_type: d.value_type,
                discount_value: d.discount_value,
                starts_at: d.starts_at,
                expires_at: d.expires_at,
            }),
            image_version: self
                .image_version
                .map(|s| s.trim().to_string())
                .filter(|s| is_valid_image_hash(s)),
            updated_at: None,
        }
    }
}

#[derive(Debug, Deserialize)]
struct ApiPricingTier {
    #[serde(default)]
    id: Option<String>,
    #[serde(default)]
    product_id: Option<String>,
    #[serde(deserialize_with = "deserialize_f64_flexible")]
    min_qty: f64,
    #[serde(deserialize_with = "deserialize_f64_flexible")]
    tier_price: f64,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    starts_at: Option<String>,
    #[serde(default)]
    expires_at: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ApiProductDiscount {
    id: String,
    name: String,
    discount_type: String,
    value_type: String,
    #[serde(deserialize_with = "deserialize_f64_flexible")]
    discount_value: f64,
    #[serde(default)]
    starts_at: Option<String>,
    #[serde(default)]
    expires_at: Option<String>,
}

fn default_zero_str() -> String {
    "0".to_string()
}

fn deserialize_string_or_number<'de, D>(deserializer: D) -> Result<String, D::Error>
where
    D: Deserializer<'de>,
{
    let val = serde_json::Value::deserialize(deserializer)?;
    match val {
        serde_json::Value::String(s) => Ok(s),
        serde_json::Value::Number(n) => Ok(n.to_string()),
        serde_json::Value::Null => Ok("0".to_string()),
        other => Err(serde::de::Error::custom(format!(
            "nilai string/angka tidak valid: {other}"
        ))),
    }
}

fn deserialize_f64_flexible<'de, D>(deserializer: D) -> Result<f64, D::Error>
where
    D: Deserializer<'de>,
{
    let val = serde_json::Value::deserialize(deserializer)?;
    match val {
        serde_json::Value::Number(n) => n
            .as_f64()
            .ok_or_else(|| serde::de::Error::custom("angka f64 di luar jangkauan")),
        serde_json::Value::String(s) => s
            .trim()
            .parse::<f64>()
            .map_err(|_| serde::de::Error::custom(format!("string bukan angka f64: '{s}'"))),
        serde_json::Value::Null => Ok(0.0),
        other => Err(serde::de::Error::custom(format!(
            "nilai f64 tidak valid: {other}"
        ))),
    }
}

fn deserialize_i64_flexible<'de, D>(deserializer: D) -> Result<i64, D::Error>
where
    D: Deserializer<'de>,
{
    let val = serde_json::Value::deserialize(deserializer)?;
    match val {
        serde_json::Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                Ok(i)
            } else if let Some(f) = n.as_f64() {
                Ok(f.floor() as i64)
            } else {
                Err(serde::de::Error::custom("angka i64 di luar jangkauan"))
            }
        }
        serde_json::Value::String(s) => s
            .trim()
            .parse::<f64>()
            .map(|f| f.floor() as i64)
            .map_err(|_| serde::de::Error::custom(format!("string bukan angka i64: '{s}'"))),
        serde_json::Value::Null => Ok(0),
        other => Err(serde::de::Error::custom(format!(
            "nilai i64 tidak valid: {other}"
        ))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::offline_catalog::OfflineCashCheckoutInput;
    use crate::outbox::{OutboxSaleItemPayload, OutboxStatus, OutboxStore};
    use crate::sqlite_wal::SqliteWalDb;
    use crate::vault::MemorySessionVault;
    use std::io::{BufRead, BufReader, Read};
    use std::net::TcpListener;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};
    use uuid::Uuid;

    fn unique_temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("time")
            .as_nanos();
        std::env::temp_dir().join(format!(
            "fahinex-sync-{label}-{}-{nanos}",
            std::process::id()
        ))
    }

    struct MockResponse {
        status: u16,
        headers: Vec<(String, String)>,
        body: String,
        body_bytes: Option<Vec<u8>>,
    }

    impl MockResponse {
        fn json(status: u16, body: serde_json::Value) -> Self {
            Self {
                status,
                headers: vec![("Content-Type".to_string(), "application/json".to_string())],
                body: body.to_string(),
                body_bytes: None,
            }
        }

        fn bytes(status: u16, content_type: &str, bytes: Vec<u8>) -> Self {
            Self {
                status,
                headers: vec![("Content-Type".to_string(), content_type.to_string())],
                body: String::new(),
                body_bytes: Some(bytes),
            }
        }
    }

    struct MockServer {
        base_url: String,
        stop: Arc<AtomicBool>,
        handle: Option<std::thread::JoinHandle<()>>,
    }

    impl MockServer {
        fn start<F>(handler: F) -> Self
        where
            F: Fn(&str, &str, &[(String, String)], &str) -> MockResponse + Send + Sync + 'static,
        {
            let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback");
            let addr = listener.local_addr().unwrap();
            let base_url = format!("http://127.0.0.1:{}", addr.port());
            let stop = Arc::new(AtomicBool::new(false));

            let stop_clone = stop.clone();
            listener.set_nonblocking(true).unwrap();

            let handle = std::thread::spawn(move || {
                while !stop_clone.load(Ordering::SeqCst) {
                    match listener.accept() {
                        Ok((mut stream, _)) => {
                            stream.set_nonblocking(false).unwrap();
                            let mut reader = BufReader::new(stream.try_clone().unwrap());
                            let mut request_line = String::new();
                            if reader.read_line(&mut request_line).unwrap_or(0) == 0 {
                                continue;
                            }
                            let mut parts = request_line.trim().split_whitespace();
                            let method = parts.next().unwrap_or("GET").to_string();
                            let path = parts.next().unwrap_or("/").to_string();

                            let mut headers = Vec::new();
                            let mut content_length = 0usize;
                            loop {
                                let mut line = String::new();
                                if reader.read_line(&mut line).unwrap_or(0) == 0 {
                                    break;
                                }
                                let trimmed = line.trim_end_matches(&['\r', '\n'][..]);
                                if trimmed.is_empty() {
                                    break;
                                }
                                if let Some((k, v)) = trimmed.split_once(':') {
                                    let key_lower = k.trim().to_lowercase();
                                    let val = v.trim().to_string();
                                    if key_lower == "content-length" {
                                        content_length = val.parse::<usize>().unwrap_or(0);
                                    }
                                    headers.push((key_lower, val));
                                }
                            }

                            let mut body_buf = vec![0u8; content_length];
                            if content_length > 0 {
                                let _ = reader.read_exact(&mut body_buf);
                            }
                            let body_str = String::from_utf8_lossy(&body_buf).to_string();

                            let resp = handler(&method, &path, &headers, &body_str);
                            let status_text = match resp.status {
                                200 => "OK",
                                201 => "Created",
                                400 => "Bad Request",
                                401 => "Unauthorized",
                                402 => "Payment Required",
                                403 => "Forbidden",
                                409 => "Conflict",
                                503 => "Service Unavailable",
                                _ => "OK",
                            };
                            let payload_bytes = resp
                                .body_bytes
                                .as_deref()
                                .unwrap_or_else(|| resp.body.as_bytes());
                            let mut raw = format!(
                                "HTTP/1.1 {} {}\r\nContent-Length: {}\r\nConnection: close\r\n",
                                resp.status,
                                status_text,
                                payload_bytes.len()
                            );
                            for (k, v) in &resp.headers {
                                raw.push_str(&format!("{k}: {v}\r\n"));
                            }
                            raw.push_str("\r\n");
                            let _ = stream.write_all(raw.as_bytes());
                            let _ = stream.write_all(payload_bytes);
                            let _ = stream.flush();
                        }
                        Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                            std::thread::sleep(Duration::from_millis(10));
                        }
                        Err(_) => break,
                    }
                }
            });

            Self {
                base_url,
                stop,
                handle: Some(handle),
            }
        }
    }

    impl Drop for MockServer {
        fn drop(&mut self) {
            self.stop.store(true, Ordering::SeqCst);
            if let Some(h) = self.handle.take() {
                let _ = h.join();
            }
        }
    }

    fn setup_engine(dir: &Path) -> (OfflineCatalogStore, OfflineSyncEngine, Arc<MemorySessionVault>) {
        let db = SqliteWalDb::open(&dir.join("fahinex-pos.db")).unwrap();
        let outbox = OutboxStore::new(db.clone());
        let catalog = OfflineCatalogStore::new(db, outbox);
        let vault = Arc::new(MemorySessionVault::new());
        let engine = OfflineSyncEngine::with_vault(
            catalog.clone(),
            dir.join("sync-session.dat"),
            vault.clone(),
        );
        (catalog, engine, vault)
    }

    #[test]
    fn migrates_legacy_session_file_into_vault_and_deletes_plaintext_file() {
        let dir = unique_temp_dir("legacy-migrate");
        fs::create_dir_all(&dir).unwrap();
        let legacy_path = dir.join("sync-session.dat");
        fs::write(&legacy_path, "legacy-jwt-cookie-value\n").unwrap();

        let vault = Arc::new(MemorySessionVault::new());
        let db = SqliteWalDb::open(&dir.join("fahinex-pos.db")).unwrap();
        let outbox = OutboxStore::new(db.clone());
        let catalog = OfflineCatalogStore::new(db, outbox);

        let engine = OfflineSyncEngine::with_vault(catalog, legacy_path.clone(), vault.clone());
        assert!(engine.has_sync_session());
        assert_eq!(
            vault.get_secret(VAULT_KEY_POS_SESSION).unwrap().as_deref(),
            Some("legacy-jwt-cookie-value")
        );
        assert!(!legacy_path.exists());

        drop(engine);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn login_saves_cookie_in_vault_pulls_catalog_and_loyalty_and_logout_wipes_pii() {
        let dir = unique_temp_dir("login-logout");
        let (catalog, engine, vault) = setup_engine(&dir);
        let prod_id = Uuid::new_v4().to_string();
        let prod_id_clone = prod_id.clone();
        let cust_id = Uuid::new_v4().to_string();
        let cust_id_clone = cust_id.clone();

        let server = MockServer::start(move |method, path, headers, _body| {
            if method == "POST" && path == "/api/auth/login" {
                let mut resp = MockResponse::json(
                    200,
                    serde_json::json!({
                        "user": {
                            "id": "u-1",
                            "username": "kasir1",
                            "full_name": "Kasir Satu",
                            "role": "cashier",
                            "tenant_id": "t-1",
                            "outlet_id": "o-1",
                            "tenant_name": "Warung Rafilah",
                            "outlet_name": "Cabang Pusat"
                        }
                    }),
                );
                resp.headers.push((
                    "Set-Cookie".to_string(),
                    "pos_session=jwt-secret-token-123; Path=/; HttpOnly".to_string(),
                ));
                return resp;
            }

            let has_cookie = headers
                .iter()
                .any(|(k, v)| k == "cookie" && v.contains("pos_session=jwt-secret-token-123"));
            if !has_cookie {
                return MockResponse::json(
                    401,
                    serde_json::json!({"error":{"message":"Unauthorized"}}),
                );
            }

            if method == "GET" && path.starts_with("/api/products") {
                return MockResponse::json(
                    200,
                    serde_json::json!({
                        "items": [{
                            "id": prod_id_clone,
                            "barcode": "899123",
                            "name": "Teh Botol",
                            "category": "Minuman",
                            "unit": "btl",
                            "sell_price": "5000",
                            "stock_qty": "12",
                            "auto_convert_stock": 0,
                            "effective_stock": 12,
                            "pricing_tiers": [],
                            "active_discount": null
                        }],
                        "total": 1
                    }),
                );
            }
            if method == "GET" && path.starts_with("/api/discounts") {
                return MockResponse::json(
                    200,
                    serde_json::json!({
                        "items": [{
                            "id": "d-1",
                            "name": "Diskon Hemat",
                            "discount_type": "global",
                            "value_type": "percentage",
                            "discount_value": 10,
                            "min_purchase_amount": 20000,
                            "product_id": null,
                            "is_active": true
                        }]
                    }),
                );
            }
            if method == "GET" && path.starts_with("/api/customers") {
                return MockResponse::json(
                    200,
                    serde_json::json!({
                        "items": [{
                            "id": cust_id_clone,
                            "name": "Pak Budi",
                            "phone": "0812-0000-1111",
                            "phone_normalized": "6281200001111",
                            "stamp_balance": 4,
                            "lifetime_stamps": 14,
                            "total_visits": 5
                        }]
                    }),
                );
            }
            if method == "GET" && path == "/api/loyalty/settings" {
                return MockResponse::json(
                    200,
                    serde_json::json!({
                        "program": {
                            "enabled": true,
                            "program_name": "Stempel Rafilah",
                            "stamps_target": 10,
                            "min_spend_per_stamp": 10000,
                            "reward_discount_amount": 5000,
                            "earn_on_redemption": false
                        }
                    }),
                );
            }
            if method == "POST" && path == "/api/auth/logout" {
                return MockResponse::json(200, serde_json::json!({"ok": true}));
            }
            if method == "GET" && path == "/api/store-settings" {
                return MockResponse::json(
                    200,
                    serde_json::json!({"store_name":"Warung Rafilah","receipt_paper_width":58}),
                );
            }
            MockResponse::json(404, serde_json::json!({}))
        });

        let login_res = engine
            .login(&server.base_url, "kasir1", "123456")
            .expect("login should succeed");
        assert!(login_res.ok);
        assert_eq!(login_res.scope.scope_key, "t-1:o-1");
        assert_eq!(login_res.products_synced, 1);
        assert_eq!(login_res.discounts_synced, 0);
        assert!(engine.has_sync_session());
        assert_eq!(
            vault.get_secret(VAULT_KEY_POS_SESSION).unwrap().as_deref(),
            Some("jwt-secret-token-123")
        );
        let saved_meta = engine.get_session_metadata().unwrap().expect("meta saved");
        assert_eq!(saved_meta.server_url, server.base_url);
        assert_eq!(saved_meta.tenant_id, "t-1");
        assert_eq!(saved_meta.outlet_id, "o-1");
        assert_eq!(saved_meta.user_id, "u-1");
        // Never written to plaintext sync-session.dat
        assert!(!engine.session_file_path().exists());

        // Customer PII, loyalty rules, and auto-discounts are NOT mirrored offline
        assert_eq!(catalog.search_customers("t-1:o-1", "Budi", None).unwrap().len(), 0);
        assert_eq!(catalog.list_discounts("t-1:o-1").unwrap().len(), 0);
        assert!(catalog.get_loyalty_program("t-1:o-1").unwrap().is_none());

        // Perform an offline CASH checkout while paired (attach-to-earn customer_id)
        catalog
            .checkout_cash(OfflineCashCheckoutInput {
                scope_key: "t-1:o-1".to_string(),
                checkout_key: None,
                offline_receipt_code: None,
                cashier_name: "Kasir Satu".to_string(),
                total_amount: 10_000.0,
                discount: 0.0,
                payment_received: 10_000.0,
                change_given: 0.0,
                items: vec![OutboxSaleItemPayload {
                    product_id: Some(prod_id),
                    is_manual: false,
                    custom_name: None,
                    quantity: 2.0,
                    unit_price: 5_000.0,
                    subtotal: 10_000.0,
                    barcode: Some("899123".to_string()),
                    name: Some("Teh Botol".to_string()),
                }],
                customer_id: Some(cust_id),
                redeem_loyalty_reward: false,
            })
            .unwrap();

        // Logout MUST revoke remotely, delete vault secret & metadata, wipe PII, and preserve outbox!
        let logout_res = engine.logout(Some(&server.base_url)).unwrap();
        assert!(logout_res.remote_revoked);
        assert!(logout_res.vault_cleared);
        assert!(logout_res.pii_cleared);
        assert_eq!(logout_res.pending_outbox_remaining, 1);
        assert!(logout_res.warning.is_none());
        assert!(!engine.has_sync_session());
        assert_eq!(vault.get_secret(VAULT_KEY_POS_SESSION).unwrap(), None);
        assert_eq!(vault.get_secret(VAULT_KEY_POS_SESSION_META).unwrap(), None);
        let boot_after = catalog.get_bootstrap(None, false).unwrap();
        assert!(!boot_after.paired);
        assert!(boot_after.active_scope.is_none());
        assert_eq!(boot_after.total_pending_outbox_all_scopes, 1);
        assert_eq!(catalog.search_products("t-1:o-1", "", None).unwrap().len(), 0);
        assert_eq!(catalog.list_discounts("t-1:o-1").unwrap().len(), 0);
        assert_eq!(catalog.search_customers("t-1:o-1", "", None).unwrap().len(), 0);
        assert!(catalog.get_loyalty_program("t-1:o-1").unwrap().is_none());
        assert_eq!(catalog.outbox().summary("t-1:o-1").unwrap().queued_count, 1);

        drop(catalog);
        drop(engine);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn open_shift_sends_exact_camelcase_starting_cash_and_sync_handles_shift_auth_conflict_pull() {
        let dir = unique_temp_dir("sync-flow");
        let (catalog, engine, _) = setup_engine(&dir);
        let prod_id = Uuid::new_v4().to_string();
        let prod_id_srv = prod_id.clone();

        let shift_open = Arc::new(AtomicBool::new(false));
        let shift_open_srv = shift_open.clone();
        let auth_valid = Arc::new(AtomicBool::new(true));
        let auth_valid_srv = auth_valid.clone();
        let sale_call_count = Arc::new(Mutex::new(0usize));
        let sale_call_count_srv = sale_call_count.clone();

        let server = MockServer::start(move |method, path, _headers, body| {
            if !auth_valid_srv.load(Ordering::SeqCst) {
                return MockResponse::json(
                    401,
                    serde_json::json!({"error":{"code":"unauthorized","message":"Token kedaluwarsa"}}),
                );
            }

            if method == "GET" && path == "/api/auth/me" {
                return MockResponse::json(
                    200,
                    serde_json::json!({
                        "id": "u1",
                        "username": "kasir",
                        "full_name": "Kasir 1",
                        "role": "cashier",
                        "tenant_id": "t1",
                        "outlet_id": "o1",
                        "tenant_name": "Toko",
                        "outlet_name": "Utama"
                    }),
                );
            }

            if method == "POST" && path == "/api/cashier-sessions/open" {
                let parsed: serde_json::Value = serde_json::from_str(body).unwrap();
                assert_eq!(parsed["startingCash"], serde_json::json!(200_000.0));
                assert!(parsed.get("starting_cash").is_none());
                shift_open_srv.store(true, Ordering::SeqCst);
                return MockResponse::json(
                    201,
                    serde_json::json!({"success": true, "session": {"id":"sess-1"}}),
                );
            }

            if method == "GET" && path == "/api/cashier-sessions/active" {
                if shift_open_srv.load(Ordering::SeqCst) {
                    return MockResponse::json(200, serde_json::json!({"session":{"id":"sess-1"}}));
                }
                return MockResponse::json(200, serde_json::json!({"session": null}));
            }

            if method == "POST" && path == "/api/sales" {
                let parsed: serde_json::Value = serde_json::from_str(body).unwrap();
                assert!(parsed["items"][0].get("custom_name").is_none());
                assert_eq!(parsed["redeem_loyalty_reward"], serde_json::json!(false));

                let mut cnt = sale_call_count_srv.lock().unwrap();
                *cnt += 1;
                if *cnt == 1 {
                    return MockResponse::json(
                        201,
                        serde_json::json!({"saleId":"sale-1","transaction_code":"FX-261220-0001"}),
                    );
                }
                return MockResponse::json(
                    409,
                    serde_json::json!({
                        "error":{"code":"insufficient_stock","message":"Stok habis di server"}
                    }),
                );
            }

            if method == "GET" && path.starts_with("/api/products") {
                return MockResponse::json(
                    200,
                    serde_json::json!({
                        "items": [{
                            "id": prod_id_srv,
                            "barcode": "899001",
                            "name": "Kopi Hitam",
                            "sell_price": "8000",
                            "stock_qty": "7",
                            "auto_convert_stock": 0,
                            "effective_stock": 7,
                            "pricing_tiers": []
                        }]
                    }),
                );
            }

            if method == "GET" && path.starts_with("/api/discounts") {
                return MockResponse::json(200, serde_json::json!({"items":[]}));
            }
            if method == "GET" && path == "/api/store-settings" {
                return MockResponse::json(200, serde_json::json!({"store_name":"Rafilah"}));
            }
            MockResponse::json(404, serde_json::json!({}))
        });

        let sync_scope = LocalScopeInput {
            scope_key: "t1:o1".to_string(),
            tenant_id: "t1".to_string(),
            outlet_id: "o1".to_string(),
            tenant_name: "Toko".to_string(),
            outlet_name: "Utama".to_string(),
            user_id: "u1".to_string(),
            username: "kasir".to_string(),
            full_name: "Kasir 1".to_string(),
            user_role: "cashier".to_string(),
            last_synced_at: None,
            is_active: true,
            user_email: None,
            plan_tier: None,
            plan_label: None,
            subscription_state: None,
            catalog_expected_total: None,
            catalog_incomplete: false,
        };
        engine.store_session("tok-abc", &server.base_url, &sync_scope).unwrap();
        catalog
            .cache_snapshot(
                sync_scope,
                vec![LocalProductInput {
                    id: prod_id.clone(),
                    barcode: "899001".to_string(),
                    name: "Kopi Hitam".to_string(),
                    category: "Minuman".to_string(),
                    unit: "pcs".to_string(),
                    sell_price: "8000".to_string(),
                    stock_qty: "10".to_string(),
                    auto_convert_stock: 0,
                    effective_stock: 10,
                    pricing_tiers: vec![],
                    active_discount: None,
                    image_version: None,
                    updated_at: None,
                }],
                vec![],
                None,
            )
            .unwrap();

        for _ in 0..2 {
            catalog
                .checkout_cash(OfflineCashCheckoutInput {
                    scope_key: "t1:o1".to_string(),
                    checkout_key: None,
                    offline_receipt_code: None,
                    cashier_name: "Kasir 1".to_string(),
                    total_amount: 16_000.0,
                    discount: 0.0,
                    payment_received: 20_000.0,
                    change_given: 4_000.0,
                    items: vec![OutboxSaleItemPayload {
                        product_id: Some(prod_id.clone()),
                        is_manual: false,
                        custom_name: None,
                        quantity: 2.0,
                        unit_price: 8_000.0,
                        subtotal: 16_000.0,
                        barcode: Some("899001".to_string()),
                        name: Some("Kopi Hitam".to_string()),
                    }],
                    customer_id: None,
                    redeem_loyalty_reward: false,
                })
                .unwrap();
        }

        let r_shift = engine.sync_now(&server.base_url, Some("t1:o1")).unwrap();
        assert_eq!(r_shift.status, OfflineSyncStatus::ShiftRequired);
        let queued = catalog.outbox().list_sales("t1:o1", false).unwrap();
        assert_eq!(queued.len(), 2);
        assert_eq!(queued[0].attempts, 0);

        let open_res = engine.open_shift(&server.base_url, 200_000.0).unwrap();
        assert_eq!(open_res["success"], serde_json::json!(true));

        let r_sync = engine.sync_now(&server.base_url, Some("t1:o1")).unwrap();
        assert_eq!(r_sync.status, OfflineSyncStatus::Partial);
        assert_eq!(r_sync.synced_count, 1);
        assert_eq!(r_sync.conflict_count, 1);
        assert!(r_sync.catalog_refreshed);

        let after_prod = catalog.lookup_barcode("t1:o1", "899001").unwrap().unwrap();
        assert_eq!(after_prod.effective_stock, 5);
        assert_eq!(after_prod.stock_qty, "5");

        let remaining = catalog.outbox().list_sales("t1:o1", false).unwrap();
        assert_eq!(remaining.len(), 1);
        assert_eq!(remaining[0].status, OutboxStatus::Conflict);
        catalog.outbox().requeue_entry(&remaining[0].checkout_key).unwrap();
        auth_valid.store(false, Ordering::SeqCst);

        let r_auth = engine.sync_now(&server.base_url, Some("t1:o1")).unwrap();
        assert_eq!(r_auth.status, OfflineSyncStatus::AuthRequired);
        let still_queued = catalog.outbox().list_sales("t1:o1", false).unwrap();
        assert_eq!(still_queued[0].status, OutboxStatus::Queued);
        assert_eq!(still_queued[0].attempts, 0);

        drop(catalog);
        drop(engine);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn sync_handles_network_failure_without_dropping_outbox() {
        let dir = unique_temp_dir("network-fail");
        let (catalog, engine, _) = setup_engine(&dir);
        let dead_port = {
            let l = TcpListener::bind("127.0.0.1:0").unwrap();
            l.local_addr().unwrap().port()
        };
        let dead_url = format!("http://127.0.0.1:{dead_port}");
        let net_scope = LocalScopeInput {
            scope_key: "t1:o1".to_string(),
            tenant_id: "t1".to_string(),
            outlet_id: "o1".to_string(),
            tenant_name: "Toko".to_string(),
            outlet_name: "Utama".to_string(),
            user_id: "u1".to_string(),
            username: "kasir".to_string(),
            full_name: "Kasir".to_string(),
            user_role: "cashier".to_string(),
            last_synced_at: None,
            is_active: true,
            user_email: None,
            plan_tier: None,
            plan_label: None,
            subscription_state: None,
            catalog_expected_total: None,
            catalog_incomplete: false,
        };
        engine.store_session("tok-net", &dead_url, &net_scope).unwrap();

        catalog
            .checkout_cash(OfflineCashCheckoutInput {
                scope_key: "t1:o1".to_string(),
                checkout_key: None,
                offline_receipt_code: None,
                cashier_name: "Kasir".to_string(),
                total_amount: 5_000.0,
                discount: 0.0,
                payment_received: 5_000.0,
                change_given: 0.0,
                items: vec![OutboxSaleItemPayload {
                    product_id: None,
                    is_manual: true,
                    custom_name: Some("Kerupuk".to_string()),
                    quantity: 1.0,
                    unit_price: 5_000.0,
                    subtotal: 5_000.0,
                    barcode: None,
                    name: Some("Kerupuk".to_string()),
                }],
                customer_id: None,
                redeem_loyalty_reward: false,
            })
            .unwrap();

        let report = engine.sync_now(&dead_url, Some("t1:o1")).unwrap();
        assert_eq!(report.status, OfflineSyncStatus::Offline);
        assert_eq!(catalog.outbox().summary("t1:o1").unwrap().queued_count, 1);

        drop(catalog);
        drop(engine);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn login_adopts_unpaired_default_manual_sales_and_sync_now_pushes_them() {
        let dir = unique_temp_dir("adopt-default");
        let (catalog, engine, _) = setup_engine(&dir);

        let pre_pair = catalog
            .checkout_cash(OfflineCashCheckoutInput {
                scope_key: DEFAULT_SCOPE_KEY.to_string(),
                checkout_key: None,
                offline_receipt_code: None,
                cashier_name: "Kasir Cold Start".to_string(),
                total_amount: 12_000.0,
                discount: 0.0,
                payment_received: 15_000.0,
                change_given: 3_000.0,
                items: vec![OutboxSaleItemPayload {
                    product_id: None,
                    is_manual: true,
                    custom_name: Some("Gorengan Paket".to_string()),
                    quantity: 2.0,
                    unit_price: 6_000.0,
                    subtotal: 12_000.0,
                    barcode: None,
                    name: Some("Gorengan Paket".to_string()),
                }],
                customer_id: None,
                redeem_loyalty_reward: false,
            })
            .expect("unpaired manual sale should enqueue under default");
        assert_eq!(catalog.outbox().summary(DEFAULT_SCOPE_KEY).unwrap().queued_count, 1);

        let pushed_keys = Arc::new(Mutex::new(Vec::<String>::new()));
        let pushed_keys_srv = pushed_keys.clone();

        let server = MockServer::start(move |method, path, _headers, body| {
            if method == "POST" && path == "/api/auth/login" {
                let mut resp = MockResponse::json(
                    200,
                    serde_json::json!({
                        "user": {
                            "id": "u-1",
                            "username": "kasir1",
                            "full_name": "Kasir Satu",
                            "role": "cashier",
                            "tenant_id": "t-adopt",
                            "outlet_id": "o-adopt",
                            "tenant_name": "Toko Adopt",
                            "outlet_name": "Utama"
                        }
                    }),
                );
                resp.headers.push((
                    "Set-Cookie".to_string(),
                    "pos_session=adopt-token; Path=/; HttpOnly".to_string(),
                ));
                return resp;
            }
            if method == "GET" && path == "/api/auth/me" {
                return MockResponse::json(
                    200,
                    serde_json::json!({
                        "id": "u-1",
                        "username": "kasir1",
                        "full_name": "Kasir Satu",
                        "role": "cashier",
                        "tenant_id": "t-adopt",
                        "outlet_id": "o-adopt",
                        "tenant_name": "Toko Adopt",
                        "outlet_name": "Utama"
                    }),
                );
            }
            if method == "GET" && path.starts_with("/api/products") {
                return MockResponse::json(200, serde_json::json!({"items": [], "total": 0}));
            }
            if method == "GET" && path.starts_with("/api/discounts") {
                return MockResponse::json(200, serde_json::json!({"items": []}));
            }
            if method == "GET" && path == "/api/store-settings" {
                return MockResponse::json(200, serde_json::json!({"store_name": "Toko Adopt"}));
            }
            if method == "GET" && path == "/api/cashier-sessions/active" {
                return MockResponse::json(200, serde_json::json!({"session": {"id": "sess-1"}}));
            }
            if method == "POST" && path == "/api/sales" {
                let parsed: serde_json::Value = serde_json::from_str(body).unwrap();
                let key = parsed["checkout_key"].as_str().unwrap().to_string();
                pushed_keys_srv.lock().unwrap().push(key);
                return MockResponse::json(
                    201,
                    serde_json::json!({"saleId": "sale-adopt-1", "transaction_code": "FX-ADOPT-01"}),
                );
            }
            MockResponse::json(404, serde_json::json!({}))
        });

        let login_res = engine
            .login(&server.base_url, "kasir1", "123456")
            .expect("login should succeed");
        assert_eq!(login_res.scope.scope_key, "t-adopt:o-adopt");
        assert_eq!(catalog.outbox().summary(DEFAULT_SCOPE_KEY).unwrap().queued_count, 0);
        assert_eq!(catalog.outbox().summary("t-adopt:o-adopt").unwrap().queued_count, 1);

        let report = engine
            .sync_now(&server.base_url, Some("t-adopt:o-adopt"))
            .expect("sync should succeed");
        assert_eq!(report.status, OfflineSyncStatus::Synced);
        assert_eq!(report.synced_count, 1);
        assert_eq!(pushed_keys.lock().unwrap().as_slice(), &[pre_pair.entry.checkout_key]);
        assert_eq!(catalog.outbox().summary("t-adopt:o-adopt").unwrap().queued_count, 0);
        assert_eq!(catalog.outbox().summary("t-adopt:o-adopt").unwrap().synced_count, 1);

        drop(catalog);
        drop(engine);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn logout_never_leaks_cookie_to_mismatched_or_missing_saved_origin() {
        use std::io::Read;
        use std::net::TcpListener;
        use std::sync::atomic::{AtomicBool, Ordering};

        let listener = TcpListener::bind("127.0.0.1:0").expect("bind decoy server");
        let port = listener.local_addr().unwrap().port();
        listener.set_nonblocking(true).unwrap();
        let decoy_hit = Arc::new(AtomicBool::new(false));
        let decoy_hit_bg = Arc::clone(&decoy_hit);

        let stop = Arc::new(AtomicBool::new(false));
        let stop_bg = Arc::clone(&stop);
        let server = std::thread::spawn(move || {
            while !stop_bg.load(Ordering::Acquire) {
                match listener.accept() {
                    Ok((mut sock, _)) => {
                        let mut buf = [0u8; 512];
                        let _ = sock.read(&mut buf);
                        decoy_hit_bg.store(true, Ordering::Release);
                    }
                    Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        std::thread::sleep(std::time::Duration::from_millis(10));
                    }
                    Err(_) => break,
                }
            }
        });

        let decoy_url = format!("http://127.0.0.1:{port}");

        // Case A: mismatched caller server_url must skip remote call and still wipe vault.
        let dir_a = unique_temp_dir("logout-mismatch");
        fs::create_dir_all(&dir_a).unwrap();
        let db_a = SqliteWalDb::open(&dir_a.join("fahinex-pos.db")).unwrap();
        let catalog_a = OfflineCatalogStore::new(db_a.clone(), OutboxStore::new(db_a));
        let vault_a = Arc::new(MemorySessionVault::new());
        vault_a.set_secret(VAULT_KEY_POS_SESSION, "secret-tok-a").unwrap();
        vault_a
            .set_secret(
                VAULT_KEY_POS_SESSION_META,
                &serde_json::to_string(&VaultSessionMetadata {
                    server_url: "https://pos.fahinex.com".to_string(),
                    tenant_id: "t1".to_string(),
                    outlet_id: "o1".to_string(),
                    user_id: "u1".to_string(),
                })
                .unwrap(),
            )
            .unwrap();
        let engine_a = OfflineSyncEngine::with_vault(
            catalog_a,
            dir_a.join("sync-session.dat"),
            vault_a.clone(),
        );
        let res_a = engine_a.logout(Some(&decoy_url)).unwrap();
        assert!(!res_a.remote_revoked);
        assert!(res_a.vault_cleared);
        assert!(vault_a.get_secret(VAULT_KEY_POS_SESSION).unwrap().is_none());
        assert!(vault_a.get_secret(VAULT_KEY_POS_SESSION_META).unwrap().is_none());

        // Case B: missing saved_meta must never transmit cookie even when caller supplies a URL.
        let dir_b = unique_temp_dir("logout-missing-meta");
        fs::create_dir_all(&dir_b).unwrap();
        let db_b = SqliteWalDb::open(&dir_b.join("fahinex-pos.db")).unwrap();
        let catalog_b = OfflineCatalogStore::new(db_b.clone(), OutboxStore::new(db_b));
        let vault_b = Arc::new(MemorySessionVault::new());
        vault_b.set_secret(VAULT_KEY_POS_SESSION, "secret-tok-b").unwrap();
        let engine_b = OfflineSyncEngine::with_vault(
            catalog_b,
            dir_b.join("sync-session.dat"),
            vault_b.clone(),
        );
        let res_b = engine_b.logout(Some(&decoy_url)).unwrap();
        assert!(!res_b.remote_revoked);
        assert!(res_b.vault_cleared);
        assert!(vault_b.get_secret(VAULT_KEY_POS_SESSION).unwrap().is_none());

        stop.store(true, Ordering::Release);
        let _ = server.join();
        assert!(!decoy_hit.load(Ordering::Acquire), "decoy server must never receive pos_session cookie");

        let _ = fs::remove_dir_all(&dir_a);
        let _ = fs::remove_dir_all(&dir_b);
    }

    #[test]
    fn logout_wipes_pii_even_when_vault_delete_fails() {
        struct FailingDeleteVault(MemorySessionVault);

        impl SessionVault for FailingDeleteVault {
            fn get_secret(&self, key: &str) -> Result<Option<String>, String> {
                self.0.get_secret(key)
            }
            fn set_secret(&self, key: &str, value: &str) -> Result<(), String> {
                self.0.set_secret(key, value)
            }
            fn delete_secret(&self, _key: &str) -> Result<(), String> {
                Err("OS keyring daemon locked".to_string())
            }
        }

        let dir = unique_temp_dir("logout-vault-err");
        fs::create_dir_all(&dir).unwrap();
        let legacy_path = dir.join("sync-session.dat");

        let db = SqliteWalDb::open(&dir.join("fahinex-pos.db")).unwrap();
        let outbox = OutboxStore::new(db.clone());
        let catalog = OfflineCatalogStore::new(db, outbox);
        let vault = Arc::new(FailingDeleteVault(MemorySessionVault::new()));
        vault.set_secret(VAULT_KEY_POS_SESSION, "tok-locked").unwrap();

        let engine = OfflineSyncEngine::with_vault(catalog.clone(), legacy_path.clone(), vault);
        // Simulate leftover legacy file created externally
        fs::write(&legacy_path, "stale-session").unwrap();

        let cust_id = Uuid::new_v4().to_string();
        catalog
            .cache_full_snapshot(
                LocalScopeInput {
                    scope_key: "t1:o1".to_string(),
                    tenant_id: "t1".to_string(),
                    outlet_id: "o1".to_string(),
                    tenant_name: "Toko".to_string(),
                    outlet_name: "Utama".to_string(),
                    user_id: "u1".to_string(),
                    username: "kasir".to_string(),
                    full_name: "Kasir".to_string(),
                    user_role: "cashier".to_string(),
                    last_synced_at: None,
                    is_active: true,
                    user_email: Some("kasir@toko.test".to_string()),
                    plan_tier: Some("starter".to_string()),
                    plan_label: Some("Starter".to_string()),
                    subscription_state: Some("active".to_string()),
                    catalog_expected_total: None,
                    catalog_incomplete: false,
                },
                vec![],
                vec![],
                vec![crate::offline_catalog::LocalCustomerInput {
                    id: cust_id.clone(),
                    name: "Bu Ani".to_string(),
                    phone: "08123456789".to_string(),
                    phone_normalized: "628123456789".to_string(),
                    stamp_balance: 3,
                    lifetime_stamps: 3,
                    total_visits: 1,
                    updated_at: None,
                }],
                None,
                None,
            )
            .unwrap();

        catalog
            .checkout_cash(OfflineCashCheckoutInput {
                scope_key: "t1:o1".to_string(),
                checkout_key: None,
                offline_receipt_code: None,
                cashier_name: "Kasir".to_string(),
                total_amount: 5_000.0,
                discount: 0.0,
                payment_received: 5_000.0,
                change_given: 0.0,
                items: vec![OutboxSaleItemPayload {
                    product_id: None,
                    is_manual: true,
                    custom_name: Some("Air Mineral".to_string()),
                    quantity: 1.0,
                    unit_price: 5_000.0,
                    subtotal: 5_000.0,
                    barcode: None,
                    name: Some("Air Mineral".to_string()),
                }],
                customer_id: Some(cust_id),
                redeem_loyalty_reward: false,
            })
            .unwrap();

        let logout_res = engine.logout(None).unwrap();
        assert!(!logout_res.vault_cleared);
        assert!(logout_res.pii_cleared);
        assert_eq!(logout_res.pending_outbox_remaining, 1);
        assert!(logout_res
            .warning
            .as_deref()
            .unwrap_or("")
            .contains("keyring daemon locked"));
        // Even though vault.delete_secret errored, PII & legacy file MUST be wiped, outbox kept!
        assert!(catalog.search_customers("t1:o1", "", None).unwrap().is_empty());
        assert!(!legacy_path.exists());
        assert_eq!(catalog.outbox().summary("t1:o1").unwrap().queued_count, 1);

        drop(catalog);
        drop(engine);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn sync_clears_legacy_cached_customers_discounts_and_loyalty_on_pull() {
        let dir = unique_temp_dir("customers-cleared");
        let (catalog, engine, vault) = setup_engine(&dir);
        vault.set_secret(VAULT_KEY_POS_SESSION, "tok-cust").unwrap();

        let cust_id = Uuid::new_v4().to_string();
        let server = MockServer::start(move |method, path, _headers, _body| {
            if method == "GET" && path == "/api/auth/me" {
                return MockResponse::json(
                    200,
                    serde_json::json!({
                        "id": "u1",
                        "username": "kasir",
                        "full_name": "Kasir",
                        "role": "cashier",
                        "tenant_id": "t1",
                        "outlet_id": "o1",
                        "tenant_name": "Toko",
                        "outlet_name": "Utama"
                    }),
                );
            }
            if method == "GET" && path.starts_with("/api/products") {
                return MockResponse::json(200, serde_json::json!({"items": [], "total": 0}));
            }
            if method == "GET" && path == "/api/store-settings" {
                return MockResponse::json(200, serde_json::json!({"store_name": "Toko"}));
            }
            MockResponse::json(404, serde_json::json!({}))
        });

        let cust_scope = LocalScopeInput {
            scope_key: "t1:o1".to_string(),
            tenant_id: "t1".to_string(),
            outlet_id: "o1".to_string(),
            tenant_name: "Toko".to_string(),
            outlet_name: "Utama".to_string(),
            user_id: "u1".to_string(),
            username: "kasir".to_string(),
            full_name: "Kasir".to_string(),
            user_role: "cashier".to_string(),
            last_synced_at: None,
            is_active: true,
            user_email: None,
            plan_tier: None,
            plan_label: None,
            subscription_state: None,
            catalog_expected_total: None,
            catalog_incomplete: false,
        };
        engine
            .store_session("tok-cust", &server.base_url, &cust_scope)
            .unwrap();
        // Seed legacy PII/discount/loyalty rows
        catalog
            .cache_snapshot_with_loyalty(
                cust_scope,
                vec![],
                vec![crate::offline_catalog::LocalDiscountInput {
                    id: "d-legacy".to_string(),
                    name: "Promo Lama".to_string(),
                    discount_type: "global".to_string(),
                    value_type: "percentage".to_string(),
                    discount_value: 10.0,
                    min_purchase_amount: 0.0,
                    product_id: None,
                    target_category: None,
                    starts_at: None,
                    expires_at: None,
                    is_active: true,
                }],
                Some(vec![crate::offline_catalog::LocalCustomerInput {
                    id: cust_id,
                    name: "Pak Budi".to_string(),
                    phone: "0812-0000-1111".to_string(),
                    phone_normalized: "6281200001111".to_string(),
                    stamp_balance: 4,
                    lifetime_stamps: 14,
                    total_visits: 5,
                    updated_at: None,
                }]),
                Some(crate::offline_catalog::LocalLoyaltyProgramInput {
                    enabled: true,
                    program_name: "Stempel".to_string(),
                    stamps_target: 10,
                    min_spend_per_stamp: 10_000.0,
                    reward_discount_amount: 5_000.0,
                    earn_on_redemption: false,
                    updated_at: None,
                }),
                None,
            )
            .unwrap();
        assert_eq!(catalog.search_customers("t1:o1", "Budi", None).unwrap().len(), 1);
        assert_eq!(catalog.list_discounts("t1:o1").unwrap().len(), 1);
        assert!(catalog.get_loyalty_program("t1:o1").unwrap().is_some());

        // Sync pull MUST wipe legacy PII, promos, and loyalty rows
        let res = engine.sync_now(&server.base_url, Some("t1:o1")).unwrap();
        assert!(res.catalog_refreshed);
        assert_eq!(catalog.search_customers("t1:o1", "", None).unwrap().len(), 0);
        assert_eq!(catalog.list_discounts("t1:o1").unwrap().len(), 0);
        assert!(catalog.get_loyalty_program("t1:o1").unwrap().is_none());

        drop(catalog);
        drop(engine);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn http_402_returns_subscription_expired_without_dead_letter_or_attempt_increment() {
        let dir = unique_temp_dir("sub-expired-402");
        let (catalog, engine, _) = setup_engine(&dir);

        let server = MockServer::start(move |method, path, _headers, _body| {
            if method == "GET" && path == "/api/auth/me" {
                return MockResponse::json(
                    200,
                    serde_json::json!({
                        "id": "u1",
                        "username": "kasir",
                        "full_name": "Kasir",
                        "role": "cashier",
                        "tenant_id": "t1",
                        "outlet_id": "o1",
                        "tenant_name": "Toko",
                        "outlet_name": "Utama"
                    }),
                );
            }
            if method == "GET" && path == "/api/cashier-sessions/active" {
                return MockResponse::json(200, serde_json::json!({"session": {"id": "sess-1"}}));
            }
            if method == "POST" && path == "/api/sales" {
                return MockResponse::json(
                    402,
                    serde_json::json!({
                        "error": {
                            "code": "subscription_expired",
                            "message": "Langganan toko telah berakhir."
                        }
                    }),
                );
            }
            MockResponse::json(404, serde_json::json!({}))
        });

        let scope = LocalScopeInput {
            scope_key: "t1:o1".to_string(),
            tenant_id: "t1".to_string(),
            outlet_id: "o1".to_string(),
            tenant_name: "Toko".to_string(),
            outlet_name: "Utama".to_string(),
            user_id: "u1".to_string(),
            username: "kasir".to_string(),
            full_name: "Kasir".to_string(),
            user_role: "cashier".to_string(),
            last_synced_at: None,
            is_active: true,
            user_email: None,
            plan_tier: None,
            plan_label: None,
            subscription_state: None,
            catalog_expected_total: None,
            catalog_incomplete: false,
        };
        engine.store_session("tok-402", &server.base_url, &scope).unwrap();
        catalog.cache_snapshot(scope, vec![], vec![], None).unwrap();

        catalog
            .checkout_cash(OfflineCashCheckoutInput {
                scope_key: "t1:o1".to_string(),
                checkout_key: None,
                offline_receipt_code: None,
                cashier_name: "Kasir".to_string(),
                total_amount: 10_000.0,
                discount: 0.0,
                payment_received: 10_000.0,
                change_given: 0.0,
                items: vec![OutboxSaleItemPayload {
                    product_id: None,
                    is_manual: true,
                    custom_name: Some("Kopi".to_string()),
                    quantity: 1.0,
                    unit_price: 10_000.0,
                    subtotal: 10_000.0,
                    barcode: None,
                    name: Some("Kopi".to_string()),
                }],
                customer_id: None,
                redeem_loyalty_reward: false,
            })
            .unwrap();

        let report = engine.sync_now(&server.base_url, Some("t1:o1")).unwrap();
        assert_eq!(report.status, OfflineSyncStatus::SubscriptionExpired);
        assert_eq!(
            serde_json::to_string(&report.status).unwrap(),
            "\"subscription_expired\""
        );

        let entries = catalog.outbox().list_sales("t1:o1", false).unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].status, OutboxStatus::Queued);
        assert_eq!(entries[0].attempts, 0);
        assert!(entries[0].next_retry_at.is_none());

        drop(catalog);
        drop(engine);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn me_scope_mismatch_and_missing_vault_meta_return_auth_required() {
        let dir = unique_temp_dir("scope-mismatch");
        let (catalog, engine, vault) = setup_engine(&dir);

        let server = MockServer::start(move |method, path, _headers, _body| {
            if method == "GET" && path == "/api/auth/me" {
                return MockResponse::json(
                    200,
                    serde_json::json!({
                        "id": "u1",
                        "username": "kasir",
                        "full_name": "Kasir",
                        "role": "cashier",
                        "tenant_id": "t1",
                        "outlet_id": "o-other",
                        "tenant_name": "Toko",
                        "outlet_name": "Cabang Lain"
                    }),
                );
            }
            MockResponse::json(404, serde_json::json!({}))
        });

        // 1. Legacy token without vault metadata -> AuthRequired
        vault.set_secret(VAULT_KEY_POS_SESSION, "legacy-tok").unwrap();
        let missing_meta = engine.sync_now(&server.base_url, Some("t1:o1")).unwrap();
        assert_eq!(missing_meta.status, OfflineSyncStatus::AuthRequired);

        // 2. Token with metadata bound to o1, but /api/auth/me returns o-other -> AuthRequired
        let scope = LocalScopeInput {
            scope_key: "t1:o1".to_string(),
            tenant_id: "t1".to_string(),
            outlet_id: "o1".to_string(),
            tenant_name: "Toko".to_string(),
            outlet_name: "Utama".to_string(),
            user_id: "u1".to_string(),
            username: "kasir".to_string(),
            full_name: "Kasir".to_string(),
            user_role: "cashier".to_string(),
            last_synced_at: None,
            is_active: true,
            user_email: None,
            plan_tier: None,
            plan_label: None,
            subscription_state: None,
            catalog_expected_total: None,
            catalog_incomplete: false,
        };
        engine.store_session("tok-o1", &server.base_url, &scope).unwrap();
        catalog.cache_snapshot(scope, vec![], vec![], None).unwrap();

        let mismatch = engine.sync_now(&server.base_url, Some("t1:o1")).unwrap();
        assert_eq!(mismatch.status, OfflineSyncStatus::AuthRequired);

        drop(catalog);
        drop(engine);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn exchange_desktop_grant_stores_cookie_metadata_and_pulls_snapshot() {
        let dir = unique_temp_dir("desktop-exchange");
        let (catalog, engine, vault) = setup_engine(&dir);

        let server = MockServer::start(move |method, path, headers, body| {
            if method == "POST" && path == "/api/auth/desktop-exchange" {
                let parsed: serde_json::Value = serde_json::from_str(body).unwrap();
                assert_eq!(parsed["code"], serde_json::json!("opaque-grant-xyz"));
                let mut resp = MockResponse::json(
                    200,
                    serde_json::json!({
                        "user": {
                            "id": "u-ex",
                            "username": "owner1",
                            "email": "owner@rafi.test",
                            "full_name": "Owner Satu",
                            "role": "owner",
                            "tenant_id": "t-ex",
                            "outlet_id": "o-ex",
                            "tenant_name": "Warung Ex",
                            "outlet_name": "Pusat"
                        },
                        "subscription": {
                            "plan_tier": "pro",
                            "plan_label": "Pro",
                            "state": "active"
                        }
                    }),
                );
                resp.headers.push((
                    "Set-Cookie".to_string(),
                    "pos_session=exchanged-jwt-999; Path=/; HttpOnly".to_string(),
                ));
                return resp;
            }
            let has_cookie = headers
                .iter()
                .any(|(k, v)| k == "cookie" && v.contains("pos_session=exchanged-jwt-999"));
            if !has_cookie {
                return MockResponse::json(401, serde_json::json!({}));
            }
            if method == "GET" && path.starts_with("/api/products") {
                return MockResponse::json(200, serde_json::json!({"items": []}));
            }
            if method == "GET" && path.starts_with("/api/discounts") {
                return MockResponse::json(200, serde_json::json!({"items": []}));
            }
            if method == "GET" && path == "/api/store-settings" {
                return MockResponse::json(200, serde_json::json!({"store_name": "Warung Ex"}));
            }
            MockResponse::json(404, serde_json::json!({}))
        });

        let res = engine
            .exchange_desktop_grant(&server.base_url, "opaque-grant-xyz")
            .expect("exchange should succeed");
        assert!(res.ok);
        assert_eq!(res.scope.scope_key, "t-ex:o-ex");
        assert_eq!(res.scope.user_email.as_deref(), Some("owner@rafi.test"));
        assert_eq!(res.scope.plan_tier.as_deref(), Some("pro"));
        assert_eq!(res.scope.plan_label.as_deref(), Some("Pro"));
        assert_eq!(res.scope.subscription_state.as_deref(), Some("active"));
        assert_eq!(
            vault.get_secret(VAULT_KEY_POS_SESSION).unwrap().as_deref(),
            Some("exchanged-jwt-999")
        );
        let meta = engine.get_session_metadata().unwrap().expect("meta saved");
        assert_eq!(meta.tenant_id, "t-ex");
        assert_eq!(meta.outlet_id, "o-ex");
        assert_eq!(meta.user_id, "u-ex");

        let boot = catalog.get_bootstrap(None, true).unwrap();
        let active = boot.active_scope.expect("active scope");
        assert_eq!(active.scope_key, "t-ex:o-ex");
        assert!(active.is_active);
        assert_eq!(active.plan_label.as_deref(), Some("Pro"));

        drop(catalog);
        drop(engine);
        let _ = fs::remove_dir_all(&dir);
    }

    fn make_mock_product_json(idx: usize) -> serde_json::Value {
        let id = format!("00000000-0000-4000-8000-{idx:012}");
        serde_json::json!({
            "id": id,
            "barcode": format!("899{:09}", idx),
            "name": format!("Produk Uji {idx:04}"),
            "category": "Umum",
            "unit": "pcs",
            "sell_price": "5000",
            "stock_qty": "10",
            "auto_convert_stock": 0,
            "effective_stock": 10,
            "pricing_tiers": [],
            "active_discount": null
        })
    }

    #[test]
    fn pull_paginates_over_1000_products_completely() {
        let dir = unique_temp_dir("paginate-1250");
        let (catalog, engine, _vault) = setup_engine(&dir);

        let all_total = 1250usize;
        let server = MockServer::start(move |method, path, _headers, _body| {
            if method == "GET" && path == "/api/auth/me" {
                return MockResponse::json(
                    200,
                    serde_json::json!({
                        "id": "u-pg",
                        "username": "kasir_pg",
                        "full_name": "Kasir Paginasi",
                        "role": "cashier",
                        "tenant_id": "t-pg",
                        "outlet_id": "o-pg",
                        "tenant_name": "Swalayan Besar",
                        "outlet_name": "Pusat"
                    }),
                );
            }
            if method == "GET" && path.starts_with("/api/products") {
                let start = if let Some(pos) = path.find("after_id=") {
                    let raw = &path[pos + "after_id=".len()..];
                    let id_part = raw.split('&').next().unwrap_or("");
                    let tail = id_part.rsplit('-').next().unwrap_or("0");
                    tail.parse::<usize>().unwrap_or(0) + 1
                } else {
                    0
                };
                let end = (start + 500).min(all_total);
                let items: Vec<_> = (start..end).map(make_mock_product_json).collect();
                let has_more = end < all_total;
                let next_cursor = if has_more {
                    Some(format!("00000000-0000-4000-8000-{:012}", end - 1))
                } else {
                    None
                };
                return MockResponse::json(
                    200,
                    serde_json::json!({
                        "items": items,
                        "total": all_total,
                        "has_more": has_more,
                        "next_cursor": next_cursor
                    }),
                );
            }
            if method == "GET" && path == "/api/store-settings" {
                return MockResponse::json(200, serde_json::json!({"store_name": "Swalayan Besar"}));
            }
            MockResponse::json(404, serde_json::json!({}))
        });

        let scope = LocalScopeInput {
            scope_key: "t-pg:o-pg".to_string(),
            tenant_id: "t-pg".to_string(),
            outlet_id: "o-pg".to_string(),
            tenant_name: "Swalayan Besar".to_string(),
            outlet_name: "Pusat".to_string(),
            user_id: "u-pg".to_string(),
            username: "kasir_pg".to_string(),
            full_name: "Kasir Paginasi".to_string(),
            user_role: "cashier".to_string(),
            last_synced_at: None,
            is_active: true,
            user_email: None,
            plan_tier: None,
            plan_label: None,
            subscription_state: None,
            catalog_expected_total: None,
            catalog_incomplete: false,
        };
        engine.store_session("tok-pg", &server.base_url, &scope).unwrap();

        let report = engine
            .sync_now(&server.base_url, Some("t-pg:o-pg"))
            .expect("sync should succeed");
        assert_eq!(report.status, OfflineSyncStatus::Synced);
        assert!(report.catalog_refreshed);
        assert!(!report.catalog_incomplete);
        assert_eq!(report.catalog_synced_count, 1250);
        assert_eq!(report.catalog_expected_total, Some(1250));

        let last_item = catalog
            .lookup_barcode("t-pg:o-pg", "899000001249")
            .unwrap()
            .expect("SKU #1249 must exist locally");
        assert_eq!(last_item.name, "Produk Uji 1249");

        let boot = catalog.get_bootstrap(Some("t-pg:o-pg"), true).unwrap();
        assert_eq!(boot.products_count, 1250);
        assert!(!boot.active_scope.unwrap().catalog_incomplete);

        drop(catalog);
        drop(engine);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn mid_pagination_error_preserves_existing_catalog() {
        let dir = unique_temp_dir("paginate-fail");
        let (catalog, engine, _vault) = setup_engine(&dir);

        let scope = LocalScopeInput {
            scope_key: "t-pf:o-pf".to_string(),
            tenant_id: "t-pf".to_string(),
            outlet_id: "o-pf".to_string(),
            tenant_name: "Toko Lama".to_string(),
            outlet_name: "Utama".to_string(),
            user_id: "u-pf".to_string(),
            username: "kasir_pf".to_string(),
            full_name: "Kasir".to_string(),
            user_role: "cashier".to_string(),
            last_synced_at: None,
            is_active: true,
            user_email: None,
            plan_tier: None,
            plan_label: None,
            subscription_state: None,
            catalog_expected_total: Some(1),
            catalog_incomplete: false,
        };
        catalog
            .cache_snapshot(
                scope.clone(),
                vec![LocalProductInput {
                    id: "existing-1".to_string(),
                    barcode: "899EXISTING".to_string(),
                    name: "Produk Aman".to_string(),
                    category: "Umum".to_string(),
                    unit: "pcs".to_string(),
                    sell_price: "4000".to_string(),
                    stock_qty: "5".to_string(),
                    auto_convert_stock: 0,
                    effective_stock: 5,
                    pricing_tiers: vec![],
                    active_discount: None,
                    image_version: None,
                    updated_at: None,
                }],
                vec![],
                None,
            )
            .unwrap();

        let server = MockServer::start(move |method, path, _headers, _body| {
            if method == "GET" && path == "/api/auth/me" {
                return MockResponse::json(
                    200,
                    serde_json::json!({
                        "id": "u-pf",
                        "username": "kasir_pf",
                        "role": "cashier",
                        "tenant_id": "t-pf",
                        "outlet_id": "o-pf"
                    }),
                );
            }
            if method == "GET" && path.starts_with("/api/products") {
                if path.contains("after_id=") {
                    return MockResponse::json(
                        500,
                        serde_json::json!({"error": {"message": "DB busy"}}),
                    );
                }
                let items: Vec<_> = (0..500).map(make_mock_product_json).collect();
                return MockResponse::json(
                    200,
                    serde_json::json!({
                        "items": items,
                        "total": 1000,
                        "has_more": true,
                        "next_cursor": "00000000-0000-4000-8000-000000000499"
                    }),
                );
            }
            MockResponse::json(404, serde_json::json!({}))
        });

        engine.store_session("tok-pf", &server.base_url, &scope).unwrap();
        let report = engine
            .sync_now(&server.base_url, Some("t-pf:o-pf"))
            .expect("sync should return report");
        assert!(!report.catalog_refreshed);
        assert_eq!(report.status, OfflineSyncStatus::Error);

        let preserved = catalog
            .lookup_barcode("t-pf:o-pf", "899EXISTING")
            .unwrap()
            .expect("existing catalog must stay intact after mid-pagination failure");
        assert_eq!(preserved.name, "Produk Aman");

        drop(catalog);
        drop(engine);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn stuck_cursor_marks_catalog_incomplete_without_infinite_loop() {
        let dir = unique_temp_dir("paginate-stuck");
        let (catalog, engine, _vault) = setup_engine(&dir);

        let server = MockServer::start(move |method, path, _headers, _body| {
            if method == "GET" && path == "/api/auth/me" {
                return MockResponse::json(
                    200,
                    serde_json::json!({
                        "id": "u-st",
                        "username": "kasir_st",
                        "role": "cashier",
                        "tenant_id": "t-st",
                        "outlet_id": "o-st"
                    }),
                );
            }
            if method == "GET" && path.starts_with("/api/products") {
                // Legacy server ignores after_id and keeps returning same page + has_more=true
                let items: Vec<_> = (0..5).map(make_mock_product_json).collect();
                return MockResponse::json(
                    200,
                    serde_json::json!({
                        "items": items,
                        "total": 1200,
                        "has_more": true,
                        "next_cursor": "00000000-0000-4000-8000-000000000004"
                    }),
                );
            }
            if method == "GET" && path == "/api/store-settings" {
                return MockResponse::json(200, serde_json::json!({"store_name": "Legacy"}));
            }
            MockResponse::json(404, serde_json::json!({}))
        });

        let scope = LocalScopeInput {
            scope_key: "t-st:o-st".to_string(),
            tenant_id: "t-st".to_string(),
            outlet_id: "o-st".to_string(),
            tenant_name: "Legacy".to_string(),
            outlet_name: "Utama".to_string(),
            user_id: "u-st".to_string(),
            username: "kasir_st".to_string(),
            full_name: "Kasir".to_string(),
            user_role: "cashier".to_string(),
            last_synced_at: None,
            is_active: true,
            user_email: None,
            plan_tier: None,
            plan_label: None,
            subscription_state: None,
            catalog_expected_total: None,
            catalog_incomplete: false,
        };
        engine.store_session("tok-st", &server.base_url, &scope).unwrap();
        let report = engine
            .sync_now(&server.base_url, Some("t-st:o-st"))
            .expect("sync should terminate cleanly");

        assert_eq!(report.status, OfflineSyncStatus::Partial);
        assert!(report.catalog_incomplete);
        assert_eq!(report.catalog_synced_count, 5);
        assert_eq!(report.catalog_expected_total, Some(1200));
        assert!(report.message.contains("5/1200"));

        let boot = catalog.get_bootstrap(Some("t-st:o-st"), true).unwrap();
        let saved_scope = boot.active_scope.unwrap();
        assert!(saved_scope.catalog_incomplete);
        assert_eq!(saved_scope.catalog_expected_total, Some(1200));

        drop(catalog);
        drop(engine);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn classify_sale_http_error_separates_403_business_conflicts_from_auth() {
        let disc = classify_sale_http_error(
            403,
            "discount_limit_exceeded",
            "Diskon melebihi batas kasir".to_string(),
        );
        assert!(matches!(
            disc,
            SalePushOutcome::Conflict { code, .. } if code == "discount_limit_exceeded"
        ));

        let feature = classify_sale_http_error(
            403,
            "feature_disabled",
            "Fitur tidak aktif".to_string(),
        );
        assert!(matches!(
            feature,
            SalePushOutcome::Conflict { code, .. } if code == "feature_disabled"
        ));

        let unauth_401 = classify_sale_http_error(401, "", "Token kadaluarsa".to_string());
        assert!(matches!(unauth_401, SalePushOutcome::AuthRequired(_)));

        let unauth_403 = classify_sale_http_error(
            403,
            "session_expired",
            "Sesi berakhir".to_string(),
        );
        assert!(matches!(unauth_403, SalePushOutcome::AuthRequired(_)));
    }

    #[test]
    fn delta_thumbnail_sync_downloads_missing_and_prunes_stale_and_clears_on_logout() {
        let dir = unique_temp_dir("thumb-delta-sync");
        fs::create_dir_all(&dir).unwrap();
        let (catalog, mut engine, _vault) = setup_engine(&dir);
        let thumbs_dir = dir.join("thumbs");
        let thumb_store = ThumbnailStore::new(thumbs_dir.clone());
        engine = engine.with_thumbnails(thumb_store.clone());

        let stale_bytes: Vec<u8> = b"RIFF\x1a\x00\x00\x00WEBPVP8 \x0e\x00\x00\x00".to_vec();
        thumb_store
            .save_thumbnail("t-th:o-th", "old-prod", "111111111111", &stale_bytes)
            .expect("seed stale thumb");

        let hits = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let hits_clone = hits.clone();
        let server = MockServer::start(move |method, path, _headers, _body| {
            if method == "GET" && path == "/api/auth/me" {
                return MockResponse::json(
                    200,
                    serde_json::json!({
                        "id": "u-th",
                        "username": "kasir",
                        "role": "cashier",
                        "tenant_id": "t-th",
                        "outlet_id": "o-th",
                        "tenant_name": "Kopi",
                        "outlet_name": "Pusat"
                    }),
                );
            }
            if method == "GET" && path.starts_with("/api/products?") {
                return MockResponse::json(
                    200,
                    serde_json::json!({
                        "items": [{
                            "id": "p-img",
                            "barcode": "899IMG",
                            "name": "Es Kopi",
                            "category": "Minuman",
                            "unit": "cup",
                            "sell_price": "18000",
                            "stock_qty": "10",
                            "image_version": "abcdef123456"
                        }],
                        "total": 1,
                        "has_more": false
                    }),
                );
            }
            if method == "GET" && path == "/api/products/p-img/image?v=abcdef123456" {
                hits_clone.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                return MockResponse::bytes(
                    200,
                    "image/webp",
                    b"RIFF\x1a\x00\x00\x00WEBPVP8 \x0e\x00\x00\x00".to_vec(),
                );
            }
            if method == "GET" && path == "/api/store-settings" {
                return MockResponse::json(
                    200,
                    serde_json::json!({"store_name": "Kopi", "pos_layout_mode": "catalog"}),
                );
            }
            if method == "POST" && path == "/api/auth/logout" {
                return MockResponse::json(200, serde_json::json!({"ok": true}));
            }
            MockResponse::json(404, serde_json::json!({"error": "not_found"}))
        });

        let scope = LocalScopeInput {
            scope_key: "t-th:o-th".to_string(),
            tenant_id: "t-th".to_string(),
            outlet_id: "o-th".to_string(),
            tenant_name: "Kopi".to_string(),
            outlet_name: "Pusat".to_string(),
            user_id: "u-th".to_string(),
            username: "kasir".to_string(),
            full_name: "Kasir".to_string(),
            user_role: "cashier".to_string(),
            last_synced_at: None,
            is_active: true,
            user_email: None,
            plan_tier: None,
            plan_label: None,
            subscription_state: None,
            catalog_expected_total: None,
            catalog_incomplete: false,
        };
        engine.store_session("tok-th", &server.base_url, &scope).unwrap();

        let report1 = engine
            .sync_now(&server.base_url, Some("t-th:o-th"))
            .expect("first sync");
        assert_eq!(report1.status, OfflineSyncStatus::Synced);
        assert_eq!(hits.load(std::sync::atomic::Ordering::SeqCst), 1);
        assert!(thumb_store.has_thumbnail("t-th:o-th", "p-img", "abcdef123456"));
        assert!(!thumb_store.has_thumbnail("t-th:o-th", "old-prod", "111111111111"));

        // Second sync with unchanged hash must NOT re-download thumbnail
        let _ = engine
            .sync_now(&server.base_url, Some("t-th:o-th"))
            .expect("second sync");
        assert_eq!(hits.load(std::sync::atomic::Ordering::SeqCst), 1);

        // Logout wipes thumbnail cache directory completely
        let _ = engine.logout(Some(&server.base_url)).expect("logout");
        assert!(!thumbs_dir.exists());

        drop(catalog);
        drop(engine);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn extract_api_error_strips_html_for_502_503_522_and_returns_clean_status_messages() {
        for status in [502u16, 503, 522] {
            let html = format!("<!DOCTYPE html><html><head><title>{status} Bad Gateway</title></head><body><h1>Error {status}</h1></body></html>");
            let (code, msg) = parse_api_error_body(&html, status);
            assert_eq!(code, format!("http_{status}"));
            assert!(!msg.to_lowercase().contains("<html"));
            assert!(!msg.to_lowercase().contains("<body"));
            assert!(msg.contains(&status.to_string()));
        }

        let (_, m401) = parse_api_error_body("not-json", 401);
        assert!(!m401.contains("not-json"));
        let (_, m402) = parse_api_error_body("<html>pay</html>", 402);
        assert!(!m402.to_lowercase().contains("<html"));
        let (_, m403) = parse_api_error_body("<html>forbidden</html>", 403);
        assert!(!m403.to_lowercase().contains("<html"));
        let (_, m404) = parse_api_error_body("<html>missing</html>", 404);
        assert!(m404.contains("404"));
        let (_, m429) = parse_api_error_body("rate limit raw text", 429);
        assert!(m429.contains("429"));
    }

    #[test]
    fn http_status_classification_separates_403_rbac_suspended_401_402_5xx_429_and_transport() {
        let p401 = classify_pull_http_error("Pull", 401, "unauthorized", "Sesi habis".to_string());
        assert_eq!(
            classify_prefixed_error(&p401, OfflineSyncStatus::Offline).0,
            OfflineSyncStatus::AuthRequired
        );
        let p402 = classify_pull_http_error(
            "Pull",
            402,
            "subscription_expired",
            "Langganan berakhir".to_string(),
        );
        assert_eq!(
            classify_prefixed_error(&p402, OfflineSyncStatus::Offline).0,
            OfflineSyncStatus::SubscriptionExpired
        );
        let p403_susp = classify_pull_http_error(
            "Pull",
            403,
            "tenant_suspended",
            "Toko ditangguhkan".to_string(),
        );
        assert_eq!(
            classify_prefixed_error(&p403_susp, OfflineSyncStatus::Offline).0,
            OfflineSyncStatus::TenantSuspended
        );
        let p403_rbac = classify_pull_http_error(
            "Pull",
            403,
            "forbidden",
            "Tidak punya izin".to_string(),
        );
        assert_eq!(
            classify_prefixed_error(&p403_rbac, OfflineSyncStatus::Offline).0,
            OfflineSyncStatus::Forbidden
        );
        let p500 = classify_pull_http_error("Pull", 500, "http_500", "Server error".to_string());
        assert_eq!(
            classify_prefixed_error(&p500, OfflineSyncStatus::Offline).0,
            OfflineSyncStatus::Error
        );
        let p429 = classify_pull_http_error("Pull", 429, "http_429", "Terlalu cepat".to_string());
        assert_eq!(
            classify_prefixed_error(&p429, OfflineSyncStatus::Offline).0,
            OfflineSyncStatus::Error
        );

        assert!(matches!(
            classify_shift_http_error(403, "forbidden", "Ditolak".to_string()),
            ShiftCheckOutcome::Forbidden(_)
        ));
        assert!(matches!(
            classify_shift_http_error(403, "tenant_suspended", "Ditangguhkan".to_string()),
            ShiftCheckOutcome::TenantSuspended(_)
        ));
        assert!(matches!(
            classify_shift_http_error(401, "unauthorized", "Sesi habis".to_string()),
            ShiftCheckOutcome::AuthRequired(_)
        ));
        assert!(matches!(
            classify_shift_http_error(402, "subscription_expired", "Habis".to_string()),
            ShiftCheckOutcome::SubscriptionExpired(_)
        ));
        assert!(matches!(
            classify_shift_http_error(500, "http_500", "Err".to_string()),
            ShiftCheckOutcome::ServerError(_)
        ));
        assert!(matches!(
            classify_shift_http_error(429, "http_429", "Rate".to_string()),
            ShiftCheckOutcome::ServerError(_)
        ));

        assert!(matches!(
            classify_sale_http_error(403, "tenant_suspended", "Ditangguhkan".to_string()),
            SalePushOutcome::TenantSuspended(_)
        ));
        assert!(matches!(
            classify_sale_http_error(403, "forbidden", "Izin ditolak".to_string()),
            SalePushOutcome::Forbidden(_)
        ));
        assert!(matches!(
            classify_sale_http_error(500, "http_500", "Err".to_string()),
            SalePushOutcome::Retry {
                is_server_error: true,
                ..
            }
        ));
        assert!(matches!(
            classify_sale_http_error(429, "http_429", "Rate".to_string()),
            SalePushOutcome::Retry {
                is_server_error: true,
                ..
            }
        ));

        // Ensure real sync_now maps 403 RBAC to Forbidden, 403 tenant_suspended to TenantSuspended,
        // and 429 to Error (not Offline) while never leaking internal prefixes.
        let dir = unique_temp_dir("status-matrix");
        let (catalog, engine, _) = setup_engine(&dir);
        let mode = Arc::new(Mutex::new("rbac"));
        let mode_srv = mode.clone();
        let server = MockServer::start(move |method, path, _headers, _body| {
            if method == "GET" && path == "/api/auth/me" {
                let current = *mode_srv.lock().unwrap();
                return match current {
                    "rbac" => MockResponse::json(
                        403,
                        serde_json::json!({"error": {"code": "forbidden", "message": "Izin ditolak"}}),
                    ),
                    "suspended" => MockResponse::json(
                        403,
                        serde_json::json!({"error": {"code": "tenant_suspended", "message": "Toko ditangguhkan"}}),
                    ),
                    "rate_limit" => MockResponse::json(
                        429,
                        serde_json::json!({"error": {"code": "rate_limited", "message": "Terlalu banyak permintaan"}}),
                    ),
                    "html_502" => MockResponse {
                        status: 502,
                        headers: vec![("Content-Type".to_string(), "text/html".to_string())],
                        body: "<html><body>502 Bad Gateway</body></html>".to_string(),
                        body_bytes: None,
                    },
                    _ => MockResponse::json(404, serde_json::json!({})),
                };
            }
            MockResponse::json(404, serde_json::json!({}))
        });

        let scope = LocalScopeInput {
            scope_key: "t-sm:o-sm".to_string(),
            tenant_id: "t-sm".to_string(),
            outlet_id: "o-sm".to_string(),
            tenant_name: "Toko".to_string(),
            outlet_name: "Utama".to_string(),
            user_id: "u-sm".to_string(),
            username: "kasir".to_string(),
            full_name: "Kasir".to_string(),
            user_role: "cashier".to_string(),
            last_synced_at: None,
            is_active: true,
            user_email: None,
            plan_tier: None,
            plan_label: None,
            subscription_state: None,
            catalog_expected_total: None,
            catalog_incomplete: false,
        };
        engine.store_session("tok-sm", &server.base_url, &scope).unwrap();

        let r_rbac = engine.sync_now(&server.base_url, Some("t-sm:o-sm")).unwrap();
        assert_eq!(r_rbac.status, OfflineSyncStatus::Forbidden);
        assert_eq!(serde_json::to_string(&r_rbac.status).unwrap(), "\"forbidden\"");
        assert!(!r_rbac.message.contains("FORBIDDEN:"));

        *mode.lock().unwrap() = "suspended";
        let r_susp = engine.sync_now(&server.base_url, Some("t-sm:o-sm")).unwrap();
        assert_eq!(r_susp.status, OfflineSyncStatus::TenantSuspended);
        assert_eq!(
            serde_json::to_string(&r_susp.status).unwrap(),
            "\"tenant_suspended\""
        );
        assert!(!r_susp.message.contains("TENANT_SUSPENDED:"));

        *mode.lock().unwrap() = "rate_limit";
        let r_429 = engine.sync_now(&server.base_url, Some("t-sm:o-sm")).unwrap();
        assert_eq!(r_429.status, OfflineSyncStatus::Error);
        assert!(!r_429.message.contains("SERVER_ERROR:"));

        *mode.lock().unwrap() = "html_502";
        let r_502 = engine.sync_now(&server.base_url, Some("t-sm:o-sm")).unwrap();
        assert_eq!(r_502.status, OfflineSyncStatus::Error);
        assert!(!r_502.message.to_lowercase().contains("<html"));

        drop(catalog);
        drop(engine);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn owner_login_suspended_preserves_state_sets_blocked_and_never_leaks_prefixes() {
        let dir = unique_temp_dir("owner-suspended");
        let (catalog, engine, _) = setup_engine(&dir);

        let scenario = Arc::new(Mutex::new("login_suspended"));
        let scenario_srv = scenario.clone();
        let server = MockServer::start(move |method, path, _headers, _body| {
            let current = *scenario_srv.lock().unwrap();
            if method == "POST" && path == "/api/auth/login" {
                if current == "login_fail_401" {
                    return MockResponse::json(
                        401,
                        serde_json::json!({"error": {"code": "invalid_credentials", "message": "Login gagal: PIN salah"}}),
                    );
                }
                let mut resp = MockResponse::json(
                    200,
                    serde_json::json!({
                        "user": {
                            "id": "u-own",
                            "username": "owner",
                            "full_name": "Owner Toko",
                            "role": "owner",
                            "tenant_id": "t-own",
                            "outlet_id": "o-own",
                            "tenant_name": "Toko Owner",
                            "outlet_name": "Pusat"
                        },
                        "subscription": {
                            "plan_tier": "pro",
                            "plan_label": "Pro",
                            "state": "suspended"
                        }
                    }),
                );
                resp.headers.push((
                    "Set-Cookie".to_string(),
                    "pos_session=owner-susp-tok; Path=/; HttpOnly".to_string(),
                ));
                return resp;
            }
            if method == "GET" && path.starts_with("/api/products") {
                return if current == "login_suspended" {
                    MockResponse::json(
                        402,
                        serde_json::json!({"error": {"code": "subscription_expired", "message": "Akun toko ditangguhkan."}}),
                    )
                } else {
                    MockResponse::json(
                        403,
                        serde_json::json!({"error": {"code": "tenant_suspended", "message": "Tenant ditangguhkan."}}),
                    )
                };
            }
            MockResponse::json(404, serde_json::json!({}))
        });

        let res_402 = engine
            .login(&server.base_url, "owner", "123456")
            .expect("restricted owner login on 402 should succeed");
        assert!(res_402.ok);
        assert!(res_402.subscription_blocked);
        assert_eq!(res_402.scope.subscription_state.as_deref(), Some("suspended"));
        assert!(!res_402.message.contains("SUBSCRIPTION_EXPIRED:"));

        *scenario.lock().unwrap() = "login_suspended_403";
        let res_403 = engine
            .login(&server.base_url, "owner", "123456")
            .expect("restricted owner login on 403 tenant_suspended should succeed");
        assert!(res_403.ok);
        assert!(res_403.subscription_blocked);
        assert_eq!(res_403.scope.subscription_state.as_deref(), Some("suspended"));
        assert!(!res_403.message.contains("TENANT_SUSPENDED:"));

        *scenario.lock().unwrap() = "login_fail_401";
        let err = engine
            .login(&server.base_url, "owner", "wrong")
            .expect_err("invalid login should fail");
        assert!(!err.starts_with("Login gagal:"));
        assert!(!err.contains("AUTH:"));
        assert_eq!(err, "PIN salah");

        drop(catalog);
        drop(engine);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn manual_force_retry_bypasses_backoff_and_shift_required_still_refreshes_catalog() {
        let dir = unique_temp_dir("force-retry-and-shift-pull");
        let (catalog, engine, _) = setup_engine(&dir);
        let shift_open = Arc::new(AtomicBool::new(false));
        let shift_open_srv = shift_open.clone();
        let sale_calls = Arc::new(Mutex::new(0usize));
        let sale_calls_srv = sale_calls.clone();
        let prod_id = "prod-force-1";

        let server = MockServer::start(move |method, path, _headers, _body| {
            if method == "GET" && path == "/api/auth/me" {
                return MockResponse::json(
                    200,
                    serde_json::json!({
                        "id": "u1",
                        "username": "kasir",
                        "full_name": "Kasir Uji",
                        "role": "cashier",
                        "tenant_id": "t1",
                        "outlet_id": "o1",
                        "tenant_name": "Toko",
                        "outlet_name": "Utama"
                    }),
                );
            }
            if method == "GET" && path == "/api/cashier-sessions/active" {
                if shift_open_srv.load(Ordering::SeqCst) {
                    return MockResponse::json(200, serde_json::json!({"session":{"id":"sess-1"}}));
                }
                return MockResponse::json(200, serde_json::json!({"session": null}));
            }
            if method == "POST" && path == "/api/sales" {
                *sale_calls_srv.lock().unwrap() += 1;
                return MockResponse::json(
                    201,
                    serde_json::json!({"saleId":"sale-force-1","transaction_code":"FX-FORCE-1"}),
                );
            }
            if method == "GET" && path.starts_with("/api/products") {
                return MockResponse::json(
                    200,
                    serde_json::json!({
                        "items": [{
                            "id": prod_id,
                            "barcode": "899777",
                            "name": "Teh Tarik",
                            "sell_price": "5000",
                            "stock_qty": "12",
                            "auto_convert_stock": 0,
                            "effective_stock": 12,
                            "pricing_tiers": []
                        }]
                    }),
                );
            }
            if method == "GET" && path.starts_with("/api/discounts") {
                return MockResponse::json(200, serde_json::json!({"items":[]}));
            }
            if method == "GET" && path == "/api/store-settings" {
                return MockResponse::json(200, serde_json::json!({"store_name":"Rafilah"}));
            }
            MockResponse::json(404, serde_json::json!({}))
        });

        let scope = LocalScopeInput {
            scope_key: "t1:o1".to_string(),
            tenant_id: "t1".to_string(),
            outlet_id: "o1".to_string(),
            tenant_name: "Toko".to_string(),
            outlet_name: "Utama".to_string(),
            user_id: "u1".to_string(),
            username: "kasir".to_string(),
            full_name: "Kasir Uji".to_string(),
            user_role: "cashier".to_string(),
            last_synced_at: None,
            is_active: true,
            user_email: None,
            plan_tier: None,
            plan_label: None,
            subscription_state: None,
            catalog_expected_total: None,
            catalog_incomplete: false,
        };
        engine
            .store_session("tok-force", &server.base_url, &scope)
            .unwrap();
        catalog
            .cache_snapshot(
                scope,
                vec![LocalProductInput {
                    id: prod_id.to_string(),
                    barcode: "899777".to_string(),
                    name: "Teh Tarik".to_string(),
                    category: "Minuman".to_string(),
                    unit: "pcs".to_string(),
                    sell_price: "5000".to_string(),
                    stock_qty: "12".to_string(),
                    auto_convert_stock: 0,
                    effective_stock: 12,
                    pricing_tiers: vec![],
                    active_discount: None,
                    image_version: None,
                    updated_at: None,
                }],
                vec![],
                None,
            )
            .unwrap();

        let ck = "11111111-1111-4111-8111-111111111111";
        catalog
            .checkout_cash(OfflineCashCheckoutInput {
                scope_key: "t1:o1".to_string(),
                checkout_key: Some(ck.to_string()),
                offline_receipt_code: Some("OFF-F1".to_string()),
                cashier_name: "Kasir Uji".to_string(),
                total_amount: 5_000.0,
                discount: 0.0,
                payment_received: 5_000.0,
                change_given: 0.0,
                items: vec![OutboxSaleItemPayload {
                    product_id: Some(prod_id.to_string()),
                    is_manual: false,
                    custom_name: None,
                    quantity: 1.0,
                    unit_price: 5_000.0,
                    subtotal: 5_000.0,
                    barcode: Some("899777".to_string()),
                    name: Some("Teh Tarik".to_string()),
                }],
                customer_id: None,
                redeem_loyalty_reward: false,
            })
            .unwrap();
        // Put the head row into future backoff window
        catalog.outbox().mark_retry(ck, "timeout sementara").unwrap();

        // Non-forced sync skips due candidate (still pulls catalog)
        let r_normal = engine.sync_now(&server.base_url, Some("t1:o1")).unwrap();
        assert_eq!(*sale_calls.lock().unwrap(), 0);
        assert!(r_normal.catalog_refreshed);

        // Forced manual sync while shift is closed hits ShiftRequired AND still refreshes catalog
        let r_shift = engine
            .sync_now_with_options(&server.base_url, Some("t1:o1"), true)
            .unwrap();
        assert_eq!(r_shift.status, OfflineSyncStatus::ShiftRequired);
        assert!(r_shift.catalog_refreshed);
        assert_eq!(*sale_calls.lock().unwrap(), 0);

        // Forced manual sync once shift opens bypasses future next_retry_at backoff and pushes immediately
        shift_open.store(true, Ordering::SeqCst);
        let r_forced = engine
            .sync_now_with_options(&server.base_url, Some("t1:o1"), true)
            .unwrap();
        assert_eq!(r_forced.status, OfflineSyncStatus::Synced);
        assert_eq!(r_forced.synced_count, 1);
        assert_eq!(*sale_calls.lock().unwrap(), 1);

        drop(catalog);
        drop(engine);
        let _ = fs::remove_dir_all(&dir);
    }
}
