mod config;
mod kiosk;
mod offline_catalog;
mod offline_sync;
mod outbox;
mod printer;
mod sqlite_wal;
mod system;
mod updater;

use config::{
    BarcodeCaptureMode, CustomerDisplayMode, DesktopConfig, ScaleProtocol, CONFIG_FILE_NAME,
};
use kiosk::KioskState;
use offline_catalog::{
    LocalDailyReportSummary, LocalDiscountInput, LocalProductInput, LocalProductRecord,
    LocalScopeInput, OfflineBootstrapPayload, OfflineCashCheckoutInput, OfflineCashCheckoutResult,
    OfflineCatalogStore,
};
use offline_sync::{
    OfflineLogoutResult, OfflineSyncEngine, OfflineSyncLoginResult, OfflineSyncReport,
};
use outbox::{
    OutboxEnqueueInput, OutboxEntryRecord, OutboxStore, OutboxSummary, SYNCED_MAX_ROWS_PER_SCOPE,
    SYNCED_RETENTION_DAYS,
};
use pos_core::kiosk_pin::{KioskPinManager, KioskPinStatus};
use pos_core::logging::{LogDiagnostics, RotatingFileLogger};
use pos_core::thumbnails::ThumbnailStore;
use pos_hardware::{
    BarcodeDeviceInfo, BarcodeListenerHandle, CustomerDisplayPayload, ScaleReading,
};
use printer::{NativePrintResult, NativePrinterOverride, NativePrintersResponse};
use serde::{Deserialize, Serialize};
use sqlite_wal::SqliteWalDb;
use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use system::SystemProfile;
use tauri::ipc::CapabilityBuilder;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::utils::config::BackgroundThrottlingPolicy;
use tauri::webview::PageLoadEvent;
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, State, Url, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use updater::{UpdateCheckResult, UpdateInstallResult};

const DYNAMIC_REMOTE_OPERATIONAL_PERMISSIONS: &[&str] = &[
    "core:default",
    "window-state:default",
    "allow-get-system-profile",
    "allow-get-desktop-config",
    "allow-check-server-health",
    "allow-list-system-printers",
    "allow-print-raw-escpos",
    "allow-open-cash-drawer",
    "allow-open-desktop-launcher",
    "allow-open-offline-pos",
    "allow-offline-stage-cart-handoff",
    "allow-offline-take-cart-handoff",
    "allow-outbox-enqueue-sale",
    "allow-outbox-list-sales",
    "allow-outbox-mark-syncing",
    "allow-outbox-mark-synced",
    "allow-outbox-mark-retry",
    "allow-outbox-mark-conflict",
    "allow-outbox-requeue-entry",
    "allow-outbox-delete-sale",
    "allow-outbox-summary",
    "allow-get-kiosk-state",
    "allow-set-kiosk-mode",
    "allow-exit-app-with-pin",
    "allow-get-autostart-status",
    "allow-offline-get-bootstrap",
    "allow-offline-cache-snapshot",
    "allow-offline-search-products",
    "allow-offline-lookup-barcode",
    "allow-offline-get-products-by-ids",
    "allow-offline-get-product-thumbnails",
    "allow-offline-checkout-cash",
    "allow-offline-get-local-daily-report",
    "allow-offline-sync-login",
    "allow-offline-sync-exchange-grant",
    "allow-offline-sync-logout",
    "allow-offline-sync-now",
    "allow-read-scale-weight",
    "allow-tare-scale",
    "allow-update-customer-display",
    "allow-clear-customer-display",
    "allow-list-monitors",
    "allow-get-secondary-display-open",
    "allow-toggle-secondary-display",
    "allow-list-barcode-devices",
    "allow-start-barcode-listener",
];
const MAIN_WINDOW_LABEL: &str = "main";
const CUSTOMER_DISPLAY_LABEL: &str = "customer-display";
const SQLITE_DB_FILE_NAME: &str = "fahinex-pos.db";
const SYNC_SESSION_FILE_NAME: &str = "sync-session.dat";
const WINDOW_WIDTH: f64 = 1280.0;
const WINDOW_HEIGHT: f64 = 800.0;
const WINDOW_MIN_WIDTH: f64 = 960.0;
const WINDOW_MIN_HEIGHT: f64 = 640.0;
const CUSTOMER_DISPLAY_DEFAULT_W: f64 = 800.0;
const CUSTOMER_DISPLAY_DEFAULT_H: f64 = 600.0;
const HEALTH_TIMEOUT: Duration = Duration::from_secs(4);
const WATCHDOG_INTERVAL_SECS: u64 = 4;
const WATCHDOG_HEALTH_TIMEOUT: Duration = Duration::from_millis(2500);
const WATCHDOG_FAIL_THRESHOLD: u32 = 2;
const CART_HANDOFF_MAX_ITEMS: usize = 200;
const CART_HANDOFF_TTL_MS: i64 = 600 * 1000;
const TRAY_OPEN_ID: &str = "open";
const TRAY_OFFLINE_ID: &str = "open_offline_pos";
const TRAY_KIOSK_ID: &str = "toggle_kiosk";
const TRAY_SETTINGS_ID: &str = "settings";
const TRAY_QUIT_ID: &str = "quit";

#[cfg(target_os = "windows")]
const LOW_SPEC_WEBVIEW2_ARGS: &str =
    "--disable-gpu --enable-aggressive-domstorage-flushing";

pub(crate) struct AppState {
    pub(crate) config_path: PathBuf,
    pub(crate) config: Mutex<DesktopConfig>,
    pub(crate) profile: Mutex<SystemProfile>,
    pub(crate) db: SqliteWalDb,
    pub(crate) outbox: OutboxStore,
    pub(crate) catalog: OfflineCatalogStore,
    pub(crate) sync: OfflineSyncEngine,
    pub(crate) thumbnails: ThumbnailStore,
    pub(crate) kiosk_pin: KioskPinManager,
    pub(crate) logger: RotatingFileLogger,
    pub(crate) barcode_listener: Mutex<Option<BarcodeListenerHandle>>,
    pub(crate) registered_origins: Mutex<HashSet<String>>,
    pub(crate) app_exiting: AtomicBool,
    pub(crate) cart_handoff: Mutex<Option<OfflineCartHandoff>>,
    pub(crate) online_checkout_busy: AtomicBool,
    pub(crate) online_checkout_busy_since_ms: AtomicI64,
    pub(crate) quit_request_at_ms: AtomicI64,
}

const CHECKOUT_BUSY_TTL_MS: i64 = 30_000;
const QUIT_REQUEST_TTL_MS: i64 = 120_000;
const WATCHDOG_EMIT_YIELD_MS: u64 = 180;

fn is_remote_quit_authorized(requested_at_ms: i64, now_ms: i64) -> bool {
    requested_at_ms > 0 && now_ms.saturating_sub(requested_at_ms) <= QUIT_REQUEST_TTL_MS
}

fn is_online_checkout_busy_effective(busy: bool, since_ms: i64, now_ms: i64) -> bool {
    busy && since_ms > 0 && now_ms.saturating_sub(since_ms) <= CHECKOUT_BUSY_TTL_MS
}

fn is_watchdog_non_failover_route(url: &Url) -> bool {
    let path = url.path();
    path.starts_with("/login")
        || path.starts_with("/signup")
        || path.starts_with("/superadmin")
        || path.starts_with("/forgot-password")
        || path.starts_with("/reset-password")
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OfflineCartHandoffItem {
    pub id: String,
    pub is_manual: bool,
    #[serde(default)]
    pub barcode: String,
    pub name: String,
    pub qty: u32,
    pub price: f64,
    pub subtotal: f64,
    #[serde(default)]
    pub base_price: Option<f64>,
    #[serde(default)]
    pub max_stock: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OfflineCartHandoff {
    pub scope_key: String,
    #[serde(default)]
    pub discount: f64,
    pub items: Vec<OfflineCartHandoffItem>,
    #[serde(default)]
    pub updated_at_ms: i64,
}

#[derive(Debug, Clone, Serialize)]
struct ServerHealthEvent {
    reachable: bool,
    consecutive_failures: u32,
    switching_to_offline: bool,
    status: u16,
    message: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum WatchdogDecision {
    Noop,
    EmitUnhealthy { consecutive_failures: u32 },
    EmitRecovered,
    SwitchToOffline,
}

fn evaluate_watchdog_step(
    prev_failures: u32,
    is_error_page: bool,
    server_ok: bool,
    checkout_busy: bool,
) -> (u32, WatchdogDecision) {
    if is_error_page {
        return (0, WatchdogDecision::SwitchToOffline);
    }

    if server_ok {
        return if prev_failures > 0 {
            (0, WatchdogDecision::EmitRecovered)
        } else {
            (0, WatchdogDecision::Noop)
        };
    }

    let next_failures = prev_failures.saturating_add(1);
    if next_failures >= WATCHDOG_FAIL_THRESHOLD && !checkout_busy {
        (0, WatchdogDecision::SwitchToOffline)
    } else {
        (
            next_failures,
            WatchdogDecision::EmitUnhealthy {
                consecutive_failures: next_failures,
            },
        )
    }
}

fn is_browser_error_url(url: &Url) -> bool {
    matches!(url.scheme(), "chrome-error" | "edge-error")
}

fn take_matching_cart_handoff(
    slot: &mut Option<OfflineCartHandoff>,
    scope_key: &str,
    now_ms: i64,
) -> Option<OfflineCartHandoff> {
    let entry = slot.take()?;
    let age_ms = now_ms.saturating_sub(entry.updated_at_ms);
    if age_ms > CART_HANDOFF_TTL_MS || entry.items.is_empty() {
        return None;
    }
    let stored_scope = entry.scope_key.trim();
    let requested_scope = scope_key.trim();
    let matches = stored_scope.is_empty()
        || stored_scope == "default"
        || requested_scope.is_empty()
        || requested_scope == "default"
        || stored_scope == requested_scope;
    if matches {
        Some(entry)
    } else {
        None
    }
}

fn probe_server_health_sync(server_url: &str, timeout: Duration) -> ServerHealthResult {
    let normalized = match config::validate_and_normalize_server_url(server_url) {
        Ok(u) => u,
        Err(err) => {
            return ServerHealthResult {
                ok: false,
                status: 0,
                message: err,
            };
        }
    };
    let health_url = format!("{normalized}/api/health");
    let agent = ureq::AgentBuilder::new()
        .redirects(0)
        .timeout_connect(timeout)
        .timeout_read(timeout)
        .timeout_write(timeout)
        .timeout(timeout)
        .build();

    match agent.get(&health_url).call() {
        Ok(resp) => {
            let status = resp.status();
            ServerHealthResult {
                ok: (200..300).contains(&status),
                status,
                message: format!("Server aktif (HTTP {status})."),
            }
        }
        Err(ureq::Error::Status(status, _)) => ServerHealthResult {
            ok: false,
            status,
            message: format!("Server merespons HTTP {status}."),
        },
        Err(ureq::Error::Transport(err)) => ServerHealthResult {
            ok: false,
            status: 0,
            message: format!("Tidak dapat terhubung ke server: {err}"),
        },
    }
}

fn dynamic_origin_pattern(server_url: &str) -> Result<Option<String>, String> {
    let normalized = config::validate_and_normalize_server_url(server_url)?;
    let parsed = Url::parse(&normalized).map_err(|err| format!("URL server tidak valid: {err}"))?;
    let host = parsed
        .host_str()
        .ok_or_else(|| "URL server tidak memiliki host.".to_string())?;
    let scheme = parsed.scheme();
    let origin = match parsed.port() {
        Some(port) => format!("{scheme}://{host}:{port}"),
        None => format!("{scheme}://{host}"),
    };
    let lower = origin.to_ascii_lowercase();
    if lower == "http://localhost:3000" || lower == "http://127.0.0.1:3000" {
        return Ok(None);
    }
    if scheme == "https" && parsed.port().is_none() {
        let host_lower = host.to_ascii_lowercase();
        if host_lower.ends_with(".fahinex.com") {
            return Ok(None);
        }
    }
    Ok(Some(format!("{origin}/*")))
}

fn is_local_bundled_origin(url: &Url) -> bool {
    let scheme = url.scheme();
    let host = url.host_str().unwrap_or("");
    (scheme == "tauri" && host.eq_ignore_ascii_case("localhost"))
        || (scheme == "http" && host.eq_ignore_ascii_case("tauri.localhost"))
        || (scheme == "https" && host.eq_ignore_ascii_case("tauri.localhost"))
}

fn normalized_origin(raw: &str) -> Result<String, String> {
    let normalized = config::validate_and_normalize_server_url(raw)?;
    let parsed = Url::parse(&normalized).map_err(|err| format!("URL server tidak valid: {err}"))?;
    Ok(parsed.origin().ascii_serialization())
}

fn register_dynamic_server_capability(
    app: &AppHandle,
    server_url: &str,
    registered: &Mutex<HashSet<String>>,
    logger: &RotatingFileLogger,
) {
    let pattern = match dynamic_origin_pattern(server_url) {
        Ok(Some(pat)) => pat,
        Ok(None) => return,
        Err(err) => {
            logger.warn("capability", &format!("Origin server diabaikan: {err}"));
            return;
        }
    };

    let should_add = registered
        .lock()
        .map(|mut set| set.insert(pattern.clone()))
        .unwrap_or(false);
    if !should_add {
        return;
    }

    let sanitized_id: String = pattern
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    let cap_id = format!("dynamic-server-{sanitized_id}");
    let mut builder = CapabilityBuilder::new(cap_id)
        .window(MAIN_WINDOW_LABEL)
        .local(false)
        .remote(pattern.clone());
    for &perm in DYNAMIC_REMOTE_OPERATIONAL_PERMISSIONS {
        builder = builder.permission(perm);
    }

    if let Err(err) = app.add_capability(builder) {
        logger.warn(
            "capability",
            &format!("Gagal mendaftarkan dynamic capability untuk {pattern}: {err}"),
        );
    } else {
        logger.info(
            "capability",
            &format!("Dynamic capability terdaftar untuk {pattern}."),
        );
    }
}

fn spawn_bg_sync_with_events(
    app: AppHandle,
    sync_engine: OfflineSyncEngine,
    get_server_url: impl Fn() -> Option<String> + Send + 'static,
    is_exiting: impl Fn() -> bool + Send + 'static,
) {
    let interval = Duration::from_secs(offline_sync::BACKGROUND_SYNC_INTERVAL_SECS);
    let _ = std::thread::Builder::new()
        .name("fahinex-bg-sync".to_string())
        .spawn(move || loop {
            std::thread::sleep(interval);
            if is_exiting() {
                break;
            }
            if !sync_engine.has_sync_session() {
                continue;
            }
            let Some(server_url) = get_server_url() else {
                continue;
            };
            match sync_engine.try_sync_background(&server_url) {
                Ok(Some(report)) => {
                    let _ = app.emit("fahinex://outbox-updated", &report);
                }
                Ok(None) => {}
                Err(err) => {
                    eprintln!("[fahinex-desktop] background sync warning: {err}");
                }
            }
        });
}

#[derive(Debug, Clone, Serialize)]
struct ServerHealthResult {
    ok: bool,
    status: u16,
    message: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ScaleOverride {
    pub scale_port: Option<String>,
    pub scale_baud_rate: Option<u32>,
    pub scale_protocol: Option<ScaleProtocol>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct BarcodeOverride {
    pub barcode_hid_mode: Option<BarcodeCaptureMode>,
    pub barcode_serial_port: Option<String>,
    pub barcode_baud_rate: Option<u32>,
    pub barcode_hid_vid_pid: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct MonitorInfo {
    pub name: String,
    pub width: u32,
    pub height: u32,
    pub x: i32,
    pub y: i32,
    pub scale_factor: f64,
    pub is_primary: bool,
}

fn to_hw_scale_protocol(proto: ScaleProtocol) -> pos_hardware::ScaleProtocol {
    match proto {
        ScaleProtocol::Auto => pos_hardware::ScaleProtocol::Auto,
        ScaleProtocol::Cas => pos_hardware::ScaleProtocol::Cas,
        ScaleProtocol::Toledo => pos_hardware::ScaleProtocol::Toledo,
        ScaleProtocol::Generic => pos_hardware::ScaleProtocol::GenericAscii,
    }
}

/// Resolves whether a Kiosk Exit PIN is active for security-guard checks.
/// Fails closed if `expected_enabled` is `true` and the OS keyring vault errors;
/// falls back to `false` only when no PIN was previously enabled (fresh headless Linux).
fn resolve_pin_configured_for_guard(
    kiosk_pin: &KioskPinManager,
    expected_enabled: bool,
    logger: &RotatingFileLogger,
) -> Result<bool, String> {
    match kiosk_pin.is_configured() {
        Ok(configured) => Ok(configured),
        Err(err) => {
            if expected_enabled {
                logger.warn(
                    "kiosk_pin",
                    &format!("Vault PIN tidak tersedia saat PIN aktif (fail-closed): {err}"),
                );
                Err(
                    "Vault PIN kiosk tidak dapat diakses padahal proteksi PIN aktif. Pulihkan akses keyring OS sebelum keluar dari mode kiosk."
                        .to_string(),
                )
            } else {
                logger.warn(
                    "kiosk_pin",
                    &format!("Vault PIN tidak tersedia, fallback ke non-PIN agar operator tidak terkunci: {err}"),
                );
                Ok(false)
            }
        }
    }
}

fn is_pin_configured_safe(
    kiosk_pin: &KioskPinManager,
    expected_enabled: bool,
    logger: &RotatingFileLogger,
) -> bool {
    resolve_pin_configured_for_guard(kiosk_pin, expected_enabled, logger)
        .unwrap_or(expected_enabled)
}

fn verify_kiosk_exit_if_required(
    kiosk_active: bool,
    next_kiosk_enabled: bool,
    pin_expected_enabled: bool,
    pin: Option<&str>,
    kiosk_pin: &KioskPinManager,
    logger: &RotatingFileLogger,
) -> Result<(), String> {
    if kiosk_active && !next_kiosk_enabled {
        let configured = resolve_pin_configured_for_guard(kiosk_pin, pin_expected_enabled, logger)?;
        if configured {
            kiosk_pin.verify_against_stored_at(pin, Instant::now())?;
        }
    }
    Ok(())
}

fn is_kiosk_lock_weakened(prev: &DesktopConfig, next: &DesktopConfig) -> bool {
    prev.kiosk_mode
        && (!next.kiosk_mode
            || (prev.kiosk_shortcut_guard && !next.kiosk_shortcut_guard)
            || (prev.kiosk_hide_decorations && !next.kiosk_hide_decorations)
            || (prev.kiosk_always_on_top && !next.kiosk_always_on_top))
}

fn verify_kiosk_config_change_if_required(
    prev: &DesktopConfig,
    next: &DesktopConfig,
    pin: Option<&str>,
    kiosk_pin: &KioskPinManager,
    logger: &RotatingFileLogger,
) -> Result<(), String> {
    if is_kiosk_lock_weakened(prev, next) {
        let configured =
            resolve_pin_configured_for_guard(kiosk_pin, prev.kiosk_pin_enabled, logger)?;
        if configured {
            kiosk_pin.verify_against_stored_at(pin, Instant::now())?;
        }
    }
    Ok(())
}

fn launcher_setup_url() -> Result<Url, String> {
    #[cfg(target_os = "windows")]
    let raw = "http://tauri.localhost/index.html?setup=1";

    #[cfg(not(target_os = "windows"))]
    let raw = "tauri://localhost/index.html?setup=1";

    Url::parse(raw).map_err(|err| format!("Gagal menyusun URL launcher desktop: {err}"))
}

fn offline_pos_url(from_failover: bool) -> Result<Url, String> {
    #[cfg(target_os = "windows")]
    let base = "http://tauri.localhost/pos.html";

    #[cfg(not(target_os = "windows"))]
    let base = "tauri://localhost/pos.html";

    let raw = if from_failover {
        format!("{base}?from=failover")
    } else {
        base.to_string()
    };
    Url::parse(&raw).map_err(|err| format!("Gagal menyusun URL kasir offline: {err}"))
}

fn navigate_window_to_offline_pos(
    window: &WebviewWindow,
    from_failover: bool,
) -> Result<(), String> {
    let url = offline_pos_url(from_failover)?;
    window
        .navigate(url)
        .map_err(|err| format!("Gagal membuka Mode Kasir Offline: {err}"))
}

fn spawn_online_server_watchdog(app: AppHandle) {
    let interval = Duration::from_secs(WATCHDOG_INTERVAL_SECS);
    let _ = std::thread::Builder::new()
        .name("fahinex-server-watchdog".to_string())
        .spawn(move || {
            let mut consecutive_failures: u32 = 0;
            loop {
                std::thread::sleep(interval);
                let state = app.state::<AppState>();
                if state.app_exiting.load(Ordering::SeqCst) {
                    break;
                }
                let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) else {
                    consecutive_failures = 0;
                    continue;
                };
                let Ok(current_url) = window.url() else {
                    consecutive_failures = 0;
                    continue;
                };
                if is_local_bundled_origin(&current_url) {
                    consecutive_failures = 0;
                    continue;
                }

                let is_error_page = is_browser_error_url(&current_url);
                if !is_error_page
                    && !matches!(current_url.scheme(), "http" | "https")
                {
                    consecutive_failures = 0;
                    continue;
                }
                let now_ms = chrono::Utc::now().timestamp_millis();
                let raw_busy = state.online_checkout_busy.load(Ordering::SeqCst);
                let busy_since = state.online_checkout_busy_since_ms.load(Ordering::SeqCst);
                let checkout_busy = is_online_checkout_busy_effective(raw_busy, busy_since, now_ms);
                if raw_busy && !checkout_busy {
                    state.online_checkout_busy.store(false, Ordering::SeqCst);
                    state.online_checkout_busy_since_ms.store(0, Ordering::SeqCst);
                }

                let health = if is_error_page {
                    ServerHealthResult {
                        ok: false,
                        status: 0,
                        message: "Halaman error koneksi terdeteksi — mengalihkan ke Mode Offline."
                            .to_string(),
                    }
                } else {
                    let Some(server_url) = state
                        .config
                        .lock()
                        .ok()
                        .map(|cfg| cfg.server_url.clone())
                    else {
                        continue;
                    };
                    probe_server_health_sync(&server_url, WATCHDOG_HEALTH_TIMEOUT)
                };

                let (next_failures, decision) = evaluate_watchdog_step(
                    consecutive_failures,
                    is_error_page,
                    health.ok,
                    checkout_busy,
                );
                consecutive_failures = next_failures;

                match decision {
                    WatchdogDecision::Noop => {}
                    WatchdogDecision::EmitUnhealthy {
                        consecutive_failures: fail_count,
                    } => {
                        let _ = app.emit(
                            "fahinex://server-health",
                            ServerHealthEvent {
                                reachable: false,
                                consecutive_failures: fail_count,
                                switching_to_offline: false,
                                status: health.status,
                                message: health.message,
                            },
                        );
                    }
                    WatchdogDecision::EmitRecovered => {
                        let _ = app.emit(
                            "fahinex://server-health",
                            ServerHealthEvent {
                                reachable: true,
                                consecutive_failures: 0,
                                switching_to_offline: false,
                                status: health.status,
                                message: health.message,
                            },
                        );
                    }
                    WatchdogDecision::SwitchToOffline => {
                        if !is_error_page && is_watchdog_non_failover_route(&current_url) {
                            let _ = app.emit(
                                "fahinex://server-health",
                                ServerHealthEvent {
                                    reachable: false,
                                    consecutive_failures: WATCHDOG_FAIL_THRESHOLD,
                                    switching_to_offline: false,
                                    status: health.status,
                                    message: health.message,
                                },
                            );
                            continue;
                        }
                        let _ = app.emit(
                            "fahinex://server-health",
                            ServerHealthEvent {
                                reachable: false,
                                consecutive_failures: WATCHDOG_FAIL_THRESHOLD,
                                switching_to_offline: true,
                                status: health.status,
                                message: health.message.clone(),
                            },
                        );
                        state.logger.warn(
                            "watchdog",
                            &format!(
                                "Server tidak terjangkau (error_page={is_error_page}): {}. Mengalihkan ke Mode Kasir Offline.",
                                health.message
                            ),
                        );
                        if !is_error_page {
                            std::thread::sleep(Duration::from_millis(WATCHDOG_EMIT_YIELD_MS));
                        }
                        state.online_checkout_busy.store(false, Ordering::SeqCst);
                        state.online_checkout_busy_since_ms.store(0, Ordering::SeqCst);
                        if let Err(err) = navigate_window_to_offline_pos(&window, true) {
                            state.logger.warn(
                                "watchdog",
                                &format!("Gagal navigasi otomatis ke Kasir Offline: {err}"),
                            );
                        }
                    }
                }
            }
        });
}

fn focus_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn dispatch_kiosk_exit_request(app: &AppHandle, action: &str) {
    focus_main_window(app);
    if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        let safe_action = match action {
            "quit" => "quit",
            "settings" => "settings",
            _ => "kiosk",
        };
        if safe_action == "quit" {
            let state = app.state::<AppState>();
            state
                .quit_request_at_ms
                .store(chrono::Utc::now().timestamp_millis(), Ordering::SeqCst);
        }
        let _ = window.eval(&format!(
            "window.dispatchEvent(new CustomEvent('fahinex-kiosk-exit-request', {{ detail: {{ action: '{safe_action}' }} }}));"
        ));
    }
}

fn navigate_window_to_launcher(window: &WebviewWindow) -> Result<(), String> {
    let url = launcher_setup_url()?;
    window
        .navigate(url)
        .map_err(|err| format!("Gagal membuka pengaturan server desktop: {err}"))
}

fn apply_autostart_safely(app: &AppHandle, enabled: bool, logger: &RotatingFileLogger) {
    let autolaunch = app.autolaunch();
    let current = autolaunch.is_enabled().ok();
    if current == Some(enabled) {
        return;
    }
    let res = if enabled {
        autolaunch.enable()
    } else {
        autolaunch.disable()
    };
    if let Err(err) = res {
        logger.warn(
            "autostart",
            &format!("Gagal menyinkronkan status autostart ({enabled}): {err}"),
        );
    }
}

fn stop_active_barcode_listener(state: &AppState) {
    if let Ok(mut guard) = state.barcode_listener.lock() {
        if let Some(mut handle) = guard.take() {
            handle.stop();
        }
    }
}

fn close_secondary_display_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window(CUSTOMER_DISPLAY_LABEL) {
        let _ = win.close();
    }
}

fn cleanup_on_exit(app: &AppHandle, state: &AppState) {
    state.app_exiting.store(true, Ordering::SeqCst);
    stop_active_barcode_listener(state);
    close_secondary_display_window(app);
    if let Err(err) = state.db.checkpoint_truncate() {
        state
            .logger
            .warn("sqlite", &format!("Checkpoint SQLite saat keluar gagal: {err}"));
    }
    state.logger.info("shutdown", "Fahinex POS desktop berhenti.");
}

fn apply_barcode_listener_config(
    app: &AppHandle,
    state: &AppState,
    cfg: &DesktopConfig,
    override_cfg: Option<&BarcodeOverride>,
) -> Result<bool, String> {
    stop_active_barcode_listener(state);

    let mode = override_cfg
        .and_then(|o| o.barcode_hid_mode)
        .unwrap_or(cfg.barcode_hid_mode);
    let serial_port = override_cfg
        .and_then(|o| o.barcode_serial_port.clone())
        .unwrap_or_else(|| cfg.barcode_serial_port.clone());
    let baud_rate = override_cfg
        .and_then(|o| o.barcode_baud_rate)
        .unwrap_or(cfg.barcode_baud_rate);
    let vid_pid = override_cfg
        .and_then(|o| o.barcode_hid_vid_pid.clone())
        .unwrap_or_else(|| cfg.barcode_hid_vid_pid.clone());

    let main_win = app.get_webview_window(MAIN_WINDOW_LABEL);
    let raw_hid_pinned = mode == BarcodeCaptureMode::RawHid && !vid_pid.trim().is_empty();

    match mode {
        BarcodeCaptureMode::Wedge => {
            if let Some(ref w) = main_win {
                kiosk::sync_raw_hid_pinned_to_window(w, false);
            }
            Ok(false)
        }
        BarcodeCaptureMode::Serial => {
            let app_emit = app.clone();
            let handle =
                pos_hardware::start_serial_barcode_listener(&serial_port, baud_rate, move |ev| {
                    let _ = app_emit.emit("fahinex://barcode-scanned", &ev);
                })?;
            if let Ok(mut guard) = state.barcode_listener.lock() {
                *guard = Some(handle);
            }
            if let Some(ref w) = main_win {
                kiosk::sync_raw_hid_pinned_to_window(w, false);
            }
            Ok(true)
        }
        BarcodeCaptureMode::RawHid => {
            let filter = if vid_pid.trim().is_empty() {
                None
            } else {
                Some(vid_pid.trim().to_string())
            };
            let app_emit = app.clone();
            let handle = pos_hardware::start_raw_hid_listener(filter, move |ev| {
                let _ = app_emit.emit("fahinex://barcode-scanned", &ev);
            })?;
            if let Ok(mut guard) = state.barcode_listener.lock() {
                *guard = Some(handle);
            }
            if let Some(ref w) = main_win {
                kiosk::sync_raw_hid_pinned_to_window(w, raw_hid_pinned);
            }
            Ok(true)
        }
    }
}

#[tauri::command]
fn get_system_profile(state: State<'_, AppState>) -> Result<SystemProfile, String> {
    let config = state
        .config
        .lock()
        .map_err(|_| "Gagal mengunci state konfigurasi desktop.".to_string())?;
    let profile = system::collect_system_profile(config.low_spec_mode);
    drop(config);

    if let Ok(mut cached) = state.profile.lock() {
        *cached = profile.clone();
    }
    Ok(profile)
}

#[derive(Debug, Clone, Serialize)]
struct DesktopConfigResponse {
    #[serde(flatten)]
    config: DesktopConfig,
    server_url_locked: bool,
}

#[tauri::command]
fn get_desktop_config(state: State<'_, AppState>) -> Result<DesktopConfigResponse, String> {
    state
        .config
        .lock()
        .map(|cfg| DesktopConfigResponse {
            config: cfg.clone(),
            server_url_locked: config::is_server_url_locked(),
        })
        .map_err(|_| "Gagal mengunci state konfigurasi desktop.".to_string())
}

#[tauri::command]
fn save_desktop_config(
    config: DesktopConfig,
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<DesktopConfig, String> {
    let prev_cfg = state
        .config
        .lock()
        .map(|cfg| cfg.clone())
        .map_err(|_| "Gagal mengunci state konfigurasi desktop.".to_string())?;

    let mut sanitized = config;
    // CRIT-01: Never persist IPC-supplied updater endpoints or public keys.
    sanitized.updater_endpoints = Vec::new();
    sanitized.updater_pubkey = String::new();
    // Preserve kiosk_pin_enabled; only set_kiosk_pin / clear_kiosk_pin may mutate it.
    sanitized.kiosk_pin_enabled = prev_cfg.kiosk_pin_enabled;

    let is_local = window
        .url()
        .map(|u| is_local_bundled_origin(&u))
        .unwrap_or(false);
    if !is_local {
        // Only the bundled local launcher may repoint server_url or OS autostart.
        sanitized.server_url = prev_cfg.server_url.clone();
        sanitized.autostart_enabled = prev_cfg.autostart_enabled;
    }
    if let Some(locked) = config::compiled_saas_server_url() {
        sanitized.server_url = locked;
    }

    if is_kiosk_lock_weakened(&prev_cfg, &sanitized)
        && resolve_pin_configured_for_guard(
            &state.kiosk_pin,
            prev_cfg.kiosk_pin_enabled,
            &state.logger,
        )?
    {
        return Err(
            "Mode Kiosk aktif dan dilindungi PIN. Gunakan tombol Keluar Kiosk (Ctrl+Shift+K) dengan PIN sebelum menonaktifkan atau melemahkan proteksi kiosk."
                .to_string(),
        );
    }

    let saved = config::save_config_to_path(&state.config_path, &sanitized)?;
    let updated_profile = system::collect_system_profile(saved.low_spec_mode);

    {
        let mut current = state
            .config
            .lock()
            .map_err(|_| "Gagal memperbarui state konfigurasi desktop.".to_string())?;
        *current = saved.clone();
    }
    {
        let mut profile = state
            .profile
            .lock()
            .map_err(|_| "Gagal memperbarui state profil sistem.".to_string())?;
        *profile = updated_profile;
    }

    apply_autostart_safely(&app, saved.autostart_enabled, &state.logger);
    register_dynamic_server_capability(
        &app,
        &saved.server_url,
        &state.registered_origins,
        &state.logger,
    );

    let pin_configured = is_pin_configured_safe(
        &state.kiosk_pin,
        saved.kiosk_pin_enabled,
        &state.logger,
    );
    let _ = kiosk::apply_kiosk_to_window(&window, &saved, pin_configured);

    if saved.customer_display_mode != CustomerDisplayMode::SecondaryWindow {
        close_secondary_display_window(&app);
    } else if let Err(err) = toggle_secondary_display(true, app.clone()) {
        state.logger.warn(
            "customer_display",
            &format!("Gagal membuka layar pelanggan kedua saat simpan konfigurasi: {err}"),
        );
    }

    if let Err(err) = apply_barcode_listener_config(&app, &state, &saved, None) {
        state.logger.warn(
            "barcode_hid",
            &format!("Listener barcode gagal dimulai saat simpan konfigurasi: {err}"),
        );
    }

    Ok(saved)
}

#[tauri::command]
async fn check_server_health(server_url: String) -> Result<ServerHealthResult, String> {
    let normalized = config::validate_and_normalize_server_url(&server_url)?;

    tauri::async_runtime::spawn_blocking(move || {
        Ok(probe_server_health_sync(&normalized, HEALTH_TIMEOUT))
    })
    .await
    .map_err(|err| format!("Task cek kesehatan server gagal: {err}"))?
}

#[tauri::command]
async fn list_system_printers() -> Result<NativePrintersResponse, String> {
    tauri::async_runtime::spawn_blocking(printer::list_system_printers_sync)
        .await
        .map_err(|err| format!("Task daftar printer gagal: {err}"))
}

#[tauri::command]
async fn print_raw_escpos(
    payload_base64: String,
    override_config: Option<NativePrinterOverride>,
    state: State<'_, AppState>,
) -> Result<NativePrintResult, String> {
    let base_config = state
        .config
        .lock()
        .map(|cfg| cfg.clone())
        .map_err(|_| "Gagal membaca konfigurasi printer desktop.".to_string())?;
    let effective = printer::merge_printer_config(&base_config, override_config.as_ref());
    let bytes = printer::decode_escpos_payload(&payload_base64)?;

    tauri::async_runtime::spawn_blocking(move || printer::print_raw_bytes(&bytes, &effective))
        .await
        .map_err(|err| format!("Task cetak native gagal: {err}"))?
}

#[tauri::command]
async fn open_cash_drawer(
    override_config: Option<NativePrinterOverride>,
    state: State<'_, AppState>,
) -> Result<NativePrintResult, String> {
    let base_config = state
        .config
        .lock()
        .map(|cfg| cfg.clone())
        .map_err(|_| "Gagal membaca konfigurasi printer desktop.".to_string())?;
    let effective = printer::merge_printer_config(&base_config, override_config.as_ref());

    tauri::async_runtime::spawn_blocking(move || printer::open_cash_drawer_sync(&effective))
        .await
        .map_err(|err| format!("Task buka laci kasir gagal: {err}"))?
}

#[tauri::command]
fn open_desktop_launcher(
    pin: Option<String>,
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let (kiosk_active, pin_expected) = state
        .config
        .lock()
        .map(|cfg| (cfg.kiosk_mode, cfg.kiosk_pin_enabled))
        .map_err(|_| "Gagal membaca konfigurasi kiosk desktop.".to_string())?;
    verify_kiosk_exit_if_required(
        kiosk_active,
        false,
        pin_expected,
        pin.as_deref(),
        &state.kiosk_pin,
        &state.logger,
    )?;
    navigate_window_to_launcher(&window)
}

#[tauri::command]
fn open_offline_pos(
    reason: Option<String>,
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let from_failover = reason.as_deref() == Some("failover");
    state.online_checkout_busy.store(false, Ordering::SeqCst);
    state.online_checkout_busy_since_ms.store(0, Ordering::SeqCst);
    state.logger.info(
        "offline_switch",
        &format!(
            "Berpindah ke Mode Kasir Offline (reason={}).",
            reason.as_deref().unwrap_or("manual")
        ),
    );
    navigate_window_to_offline_pos(&window, from_failover)
}

#[tauri::command]
fn offline_stage_cart_handoff(
    handoff: Option<OfflineCartHandoff>,
    checkout_busy: Option<bool>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    if let Some(busy) = checkout_busy {
        state.online_checkout_busy.store(busy, Ordering::SeqCst);
        state.online_checkout_busy_since_ms.store(
            if busy {
                chrono::Utc::now().timestamp_millis()
            } else {
                0
            },
            Ordering::SeqCst,
        );
    }
    if let Some(mut payload) = handoff {
        if payload.items.len() > CART_HANDOFF_MAX_ITEMS {
            return Err(format!(
                "Draft keranjang melebihi batas maksimum {CART_HANDOFF_MAX_ITEMS} item."
            ));
        }
        let mut slot = state
            .cart_handoff
            .lock()
            .map_err(|_| "Gagal mengunci buffer handoff keranjang.".to_string())?;
        if payload.items.is_empty() {
            *slot = None;
        } else {
            payload.discount = if payload.discount.is_finite() && payload.discount > 0.0 {
                payload.discount
            } else {
                0.0
            };
            payload.updated_at_ms = chrono::Utc::now().timestamp_millis();
            *slot = Some(payload);
        }
    }
    Ok(())
}

#[tauri::command]
fn offline_take_cart_handoff(
    scope_key: String,
    state: State<'_, AppState>,
) -> Result<Option<OfflineCartHandoff>, String> {
    let mut slot = state
        .cart_handoff
        .lock()
        .map_err(|_| "Gagal mengunci buffer handoff keranjang.".to_string())?;
    Ok(take_matching_cart_handoff(
        &mut slot,
        &scope_key,
        chrono::Utc::now().timestamp_millis(),
    ))
}

#[tauri::command]
async fn outbox_enqueue_sale(
    entry: OutboxEnqueueInput,
    state: State<'_, AppState>,
) -> Result<OutboxEntryRecord, String> {
    let store = state.outbox.clone();
    tauri::async_runtime::spawn_blocking(move || store.enqueue(entry))
        .await
        .map_err(|err| format!("Task outbox enqueue gagal: {err}"))?
}

#[tauri::command]
async fn outbox_list_sales(
    scope_key: String,
    include_synced: Option<bool>,
    state: State<'_, AppState>,
) -> Result<Vec<OutboxEntryRecord>, String> {
    let store = state.outbox.clone();
    let include = include_synced.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || store.list_sales(&scope_key, include))
        .await
        .map_err(|err| format!("Task outbox list gagal: {err}"))?
}

#[tauri::command]
async fn outbox_mark_syncing(
    checkout_key: String,
    state: State<'_, AppState>,
) -> Result<OutboxEntryRecord, String> {
    let store = state.outbox.clone();
    tauri::async_runtime::spawn_blocking(move || store.mark_syncing(&checkout_key))
        .await
        .map_err(|err| format!("Task outbox mark_syncing gagal: {err}"))?
}

#[tauri::command]
async fn outbox_mark_synced(
    checkout_key: String,
    server_sale_id: Option<String>,
    server_tx_code: Option<String>,
    state: State<'_, AppState>,
) -> Result<OutboxEntryRecord, String> {
    let store = state.outbox.clone();
    tauri::async_runtime::spawn_blocking(move || {
        store.mark_synced(
            &checkout_key,
            server_sale_id.as_deref(),
            server_tx_code.as_deref(),
        )
    })
    .await
    .map_err(|err| format!("Task outbox mark_synced gagal: {err}"))?
}

#[tauri::command]
async fn outbox_mark_retry(
    checkout_key: String,
    error_message: String,
    state: State<'_, AppState>,
) -> Result<OutboxEntryRecord, String> {
    let store = state.outbox.clone();
    tauri::async_runtime::spawn_blocking(move || store.mark_retry(&checkout_key, &error_message))
        .await
        .map_err(|err| format!("Task outbox mark_retry gagal: {err}"))?
}

#[tauri::command]
async fn outbox_mark_conflict(
    checkout_key: String,
    conflict_code: String,
    error_message: String,
    state: State<'_, AppState>,
) -> Result<OutboxEntryRecord, String> {
    let store = state.outbox.clone();
    tauri::async_runtime::spawn_blocking(move || {
        store.mark_conflict(&checkout_key, &conflict_code, &error_message)
    })
    .await
    .map_err(|err| format!("Task outbox mark_conflict gagal: {err}"))?
}

#[tauri::command]
async fn outbox_requeue_entry(
    checkout_key: String,
    state: State<'_, AppState>,
) -> Result<OutboxEntryRecord, String> {
    let store = state.outbox.clone();
    tauri::async_runtime::spawn_blocking(move || store.requeue_entry(&checkout_key))
        .await
        .map_err(|err| format!("Task outbox requeue gagal: {err}"))?
}

#[tauri::command]
async fn outbox_delete_sale(
    checkout_key: String,
    state: State<'_, AppState>,
) -> Result<bool, String> {
    let store = state.outbox.clone();
    tauri::async_runtime::spawn_blocking(move || store.delete_sale(&checkout_key))
        .await
        .map_err(|err| format!("Task outbox delete gagal: {err}"))?
}

#[tauri::command]
async fn outbox_summary(
    scope_key: String,
    state: State<'_, AppState>,
) -> Result<OutboxSummary, String> {
    let store = state.outbox.clone();
    tauri::async_runtime::spawn_blocking(move || store.summary(&scope_key))
        .await
        .map_err(|err| format!("Task outbox summary gagal: {err}"))?
}

#[tauri::command]
async fn check_app_update(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<UpdateCheckResult, String> {
    let cfg = state
        .config
        .lock()
        .map(|c| c.clone())
        .map_err(|_| "Gagal membaca konfigurasi updater desktop.".to_string())?;
    updater::check_for_update(&app, &cfg).await
}

#[tauri::command]
async fn install_app_update(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<UpdateInstallResult, String> {
    let cfg = state
        .config
        .lock()
        .map(|c| c.clone())
        .map_err(|_| "Gagal membaca konfigurasi updater desktop.".to_string())?;
    updater::install_available_update(&app, &cfg).await
}

#[tauri::command]
fn get_kiosk_state(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<KioskState, String> {
    let cfg = state
        .config
        .lock()
        .map(|c| c.clone())
        .map_err(|_| "Gagal membaca konfigurasi kiosk desktop.".to_string())?;
    let is_fullscreen = window.is_fullscreen().unwrap_or(cfg.kiosk_mode);
    let pin_configured =
        is_pin_configured_safe(&state.kiosk_pin, cfg.kiosk_pin_enabled, &state.logger);
    Ok(kiosk::state_from_config(&cfg, is_fullscreen, pin_configured))
}

#[tauri::command]
fn set_kiosk_mode(
    enabled: bool,
    always_on_top: Option<bool>,
    hide_decorations: Option<bool>,
    shortcut_guard: Option<bool>,
    pin: Option<String>,
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<KioskState, String> {
    let next_cfg = {
        let current = state
            .config
            .lock()
            .map_err(|_| "Gagal membaca konfigurasi kiosk desktop.".to_string())?;
        let mut updated = current.clone();
        updated.kiosk_mode = enabled;
        if let Some(v) = always_on_top {
            updated.kiosk_always_on_top = v;
        }
        if let Some(v) = hide_decorations {
            updated.kiosk_hide_decorations = v;
        }
        if let Some(v) = shortcut_guard {
            updated.kiosk_shortcut_guard = v;
        }
        verify_kiosk_config_change_if_required(
            &current,
            &updated,
            pin.as_deref(),
            &state.kiosk_pin,
            &state.logger,
        )?;
        updated
    };

    let saved = config::save_config_to_path(&state.config_path, &next_cfg)?;
    {
        let mut current = state
            .config
            .lock()
            .map_err(|_| "Gagal memperbarui state konfigurasi kiosk.".to_string())?;
        *current = saved.clone();
    }

    let pin_configured =
        is_pin_configured_safe(&state.kiosk_pin, saved.kiosk_pin_enabled, &state.logger);
    kiosk::apply_kiosk_to_window(&window, &saved, pin_configured)
}

#[tauri::command]
fn set_kiosk_pin(
    current_pin: Option<String>,
    new_pin: String,
    state: State<'_, AppState>,
) -> Result<KioskPinStatus, String> {
    let kiosk_active = state
        .config
        .lock()
        .map(|cfg| cfg.kiosk_mode)
        .map_err(|_| "Gagal membaca state kiosk desktop.".to_string())?;
    let res = state
        .kiosk_pin
        .set_pin(current_pin.as_deref(), &new_pin, kiosk_active)?;
    if let Ok(mut guard) = state.config.lock() {
        let mut updated = guard.clone();
        updated.kiosk_pin_enabled = true;
        if let Ok(saved) = config::save_config_to_path(&state.config_path, &updated) {
            *guard = saved;
        }
    }
    state.logger.info("kiosk_pin", "PIN keluar kiosk diperbarui.");
    Ok(res)
}

#[tauri::command]
fn clear_kiosk_pin(current_pin: String, state: State<'_, AppState>) -> Result<KioskPinStatus, String> {
    let kiosk_active = state
        .config
        .lock()
        .map(|cfg| cfg.kiosk_mode)
        .map_err(|_| "Gagal membaca state kiosk desktop.".to_string())?;
    let res = state.kiosk_pin.clear_pin(&current_pin, kiosk_active)?;
    if let Ok(mut guard) = state.config.lock() {
        let mut updated = guard.clone();
        updated.kiosk_pin_enabled = false;
        if let Ok(saved) = config::save_config_to_path(&state.config_path, &updated) {
            *guard = saved;
        }
    }
    state.logger.info("kiosk_pin", "PIN keluar kiosk dihapus.");
    Ok(res)
}

#[tauri::command]
fn exit_app_with_pin(
    pin: Option<String>,
    window: WebviewWindow,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let (kiosk_active, pin_expected, shortcut_guard) = state
        .config
        .lock()
        .map(|cfg| (cfg.kiosk_mode, cfg.kiosk_pin_enabled, cfg.kiosk_shortcut_guard))
        .map_err(|_| "Gagal membaca state kiosk desktop.".to_string())?;
    let pin_configured = is_pin_configured_safe(&state.kiosk_pin, pin_expected, &state.logger);
    let is_local = window
        .url()
        .ok()
        .is_some_and(|u| is_local_bundled_origin(&u));
    if !is_local {
        let requested_at = state.quit_request_at_ms.load(Ordering::SeqCst);
        let now_ms = chrono::Utc::now().timestamp_millis();
        if !is_remote_quit_authorized(requested_at, now_ms) {
            return Err(
                "Permintaan keluar hanya dapat dipicu dari aplikasi desktop atau ikon Tray."
                    .to_string(),
            );
        }
    }
    if kiosk_active && shortcut_guard && !pin_configured && !is_local {
        return Err(
            "Mode Kiosk aktif tanpa PIN. Gunakan ikon Tray untuk keluar dari aplikasi."
                .to_string(),
        );
    }
    verify_kiosk_exit_if_required(
        kiosk_active,
        false,
        pin_expected,
        pin.as_deref(),
        &state.kiosk_pin,
        &state.logger,
    )?;
    state.quit_request_at_ms.store(0, Ordering::SeqCst);
    cleanup_on_exit(&app, &state);
    app.exit(0);
    Ok(())
}

#[tauri::command]
fn get_autostart_status(app: AppHandle, state: State<'_, AppState>) -> Result<bool, String> {
    match app.autolaunch().is_enabled() {
        Ok(enabled) => Ok(enabled),
        Err(err) => {
            state
                .logger
                .warn("autostart", &format!("Gagal membaca status autostart OS: {err}"));
            state
                .config
                .lock()
                .map(|cfg| cfg.autostart_enabled)
                .map_err(|_| "Gagal membaca konfigurasi autostart.".to_string())
        }
    }
}

#[tauri::command]
fn set_autostart_enabled(
    enabled: bool,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<bool, String> {
    let autolaunch = app.autolaunch();
    if enabled {
        autolaunch
            .enable()
            .map_err(|err| format!("Gagal mengaktifkan autostart sistem: {err}"))?;
    } else {
        autolaunch
            .disable()
            .map_err(|err| format!("Gagal menonaktifkan autostart sistem: {err}"))?;
    }

    let next_cfg = {
        let current = state
            .config
            .lock()
            .map_err(|_| "Gagal mengunci konfigurasi autostart.".to_string())?;
        let mut updated = current.clone();
        updated.autostart_enabled = enabled;
        updated
    };
    let saved = config::save_config_to_path(&state.config_path, &next_cfg)?;
    if let Ok(mut guard) = state.config.lock() {
        *guard = saved;
    }

    state
        .logger
        .info("autostart", &format!("Autostart diubah ke {enabled}."));
    Ok(enabled)
}

#[tauri::command]
fn get_log_diagnostics(
    max_lines: Option<usize>,
    state: State<'_, AppState>,
) -> Result<LogDiagnostics, String> {
    state.logger.get_diagnostics(max_lines)
}

#[tauri::command]
async fn offline_get_bootstrap(
    scope_key: Option<String>,
    state: State<'_, AppState>,
) -> Result<OfflineBootstrapPayload, String> {
    let catalog = state.catalog.clone();
    let has_session = state.sync.has_sync_session();
    tauri::async_runtime::spawn_blocking(move || {
        catalog.get_bootstrap(scope_key.as_deref(), has_session)
    })
    .await
    .map_err(|err| format!("Task offline_get_bootstrap gagal: {err}"))?
}

#[tauri::command]
async fn offline_cache_snapshot(
    scope: LocalScopeInput,
    products: Vec<LocalProductInput>,
    discounts: Vec<LocalDiscountInput>,
    store_settings_json: Option<String>,
    state: State<'_, AppState>,
) -> Result<usize, String> {
    let catalog = state.catalog.clone();
    tauri::async_runtime::spawn_blocking(move || {
        catalog.cache_snapshot(scope, products, discounts, store_settings_json)
    })
    .await
    .map_err(|err| format!("Task offline_cache_snapshot gagal: {err}"))?
}

#[tauri::command]
async fn offline_search_products(
    scope_key: String,
    query: String,
    limit: Option<usize>,
    state: State<'_, AppState>,
) -> Result<Vec<LocalProductRecord>, String> {
    let catalog = state.catalog.clone();
    tauri::async_runtime::spawn_blocking(move || catalog.search_products(&scope_key, &query, limit))
        .await
        .map_err(|err| format!("Task offline_search_products gagal: {err}"))?
}

#[tauri::command]
async fn offline_lookup_barcode(
    scope_key: String,
    barcode: String,
    state: State<'_, AppState>,
) -> Result<Option<LocalProductRecord>, String> {
    let catalog = state.catalog.clone();
    tauri::async_runtime::spawn_blocking(move || catalog.lookup_barcode(&scope_key, &barcode))
        .await
        .map_err(|err| format!("Task offline_lookup_barcode gagal: {err}"))?
}

#[derive(Debug, Clone, Deserialize)]
struct ThumbnailRequestItem {
    product_id: String,
    image_version: String,
}

#[tauri::command]
async fn offline_get_product_thumbnails(
    scope_key: String,
    items: Vec<ThumbnailRequestItem>,
    state: State<'_, AppState>,
) -> Result<std::collections::HashMap<String, String>, String> {
    let store = state.thumbnails.clone();
    let pairs: Vec<(String, String)> = items
        .into_iter()
        .map(|it| (it.product_id, it.image_version))
        .collect();
    tauri::async_runtime::spawn_blocking(move || store.get_data_urls(&scope_key, &pairs))
        .await
        .map_err(|err| format!("Task offline_get_product_thumbnails gagal: {err}"))?
}

#[tauri::command]
async fn offline_get_products_by_ids(
    scope_key: String,
    ids: Vec<String>,
    state: State<'_, AppState>,
) -> Result<Vec<LocalProductRecord>, String> {
    let catalog = state.catalog.clone();
    tauri::async_runtime::spawn_blocking(move || catalog.get_products_by_ids(&scope_key, &ids))
        .await
        .map_err(|err| format!("Task offline_get_products_by_ids gagal: {err}"))?
}

#[tauri::command]
async fn offline_checkout_cash(
    input: OfflineCashCheckoutInput,
    state: State<'_, AppState>,
) -> Result<OfflineCashCheckoutResult, String> {
    let catalog = state.catalog.clone();
    tauri::async_runtime::spawn_blocking(move || catalog.checkout_cash(input))
        .await
        .map_err(|err| format!("Task offline_checkout_cash gagal: {err}"))?
}

#[tauri::command]
async fn offline_get_local_daily_report(
    scope_key: String,
    state: State<'_, AppState>,
) -> Result<LocalDailyReportSummary, String> {
    let catalog = state.catalog.clone();
    tauri::async_runtime::spawn_blocking(move || catalog.get_local_daily_report(&scope_key))
        .await
        .map_err(|err| format!("Task offline_get_local_daily_report gagal: {err}"))?
}

#[tauri::command]
async fn offline_sync_login(
    username: String,
    pin: String,
    state: State<'_, AppState>,
) -> Result<OfflineSyncLoginResult, String> {
    let server_url = state
        .config
        .lock()
        .map(|cfg| cfg.server_url.clone())
        .map_err(|_| "Gagal membaca konfigurasi server desktop.".to_string())?;
    let sync = state.sync.clone();
    tauri::async_runtime::spawn_blocking(move || sync.login(&server_url, &username, &pin))
        .await
        .map_err(|err| format!("Task offline_sync_login gagal: {err}"))?
}

#[tauri::command]
async fn offline_sync_exchange_grant(
    server_url: String,
    code: String,
    state: State<'_, AppState>,
) -> Result<OfflineSyncLoginResult, String> {
    let configured_url = state
        .config
        .lock()
        .map(|cfg| cfg.server_url.clone())
        .map_err(|_| "Gagal membaca konfigurasi server desktop.".to_string())?;
    let expected_origin = normalized_origin(&configured_url)?;
    let supplied_origin = normalized_origin(&server_url)?;
    if expected_origin != supplied_origin {
        return Err(
            "Origin server penukaran grant tidak cocok dengan server desktop terkonfigurasi."
                .to_string(),
        );
    }
    let sync = state.sync.clone();
    tauri::async_runtime::spawn_blocking(move || sync.exchange_desktop_grant(&configured_url, &code))
        .await
        .map_err(|err| format!("Task offline_sync_exchange_grant gagal: {err}"))?
}

#[tauri::command]
async fn offline_sync_logout(
    server_url: Option<String>,
    state: State<'_, AppState>,
) -> Result<OfflineLogoutResult, String> {
    if let Ok(mut slot) = state.cart_handoff.lock() {
        *slot = None;
    }
    state.online_checkout_busy.store(false, Ordering::SeqCst);
    state.online_checkout_busy_since_ms.store(0, Ordering::SeqCst);
    let sync = state.sync.clone();
    tauri::async_runtime::spawn_blocking(move || sync.logout(server_url.as_deref()))
        .await
        .map_err(|err| format!("Task offline_sync_logout gagal: {err}"))?
}

#[tauri::command]
async fn offline_sync_now(
    scope_key: Option<String>,
    force_retry: Option<bool>,
    state: State<'_, AppState>,
) -> Result<OfflineSyncReport, String> {
    let server_url = state
        .config
        .lock()
        .map(|cfg| cfg.server_url.clone())
        .map_err(|_| "Gagal membaca konfigurasi server desktop.".to_string())?;
    let sync = state.sync.clone();
    let force = force_retry.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        sync.sync_now_with_options(&server_url, scope_key.as_deref(), force)
    })
    .await
    .map_err(|err| format!("Task offline_sync_now gagal: {err}"))?
}

#[tauri::command]
async fn read_scale_weight(
    override_config: Option<ScaleOverride>,
    state: State<'_, AppState>,
) -> Result<ScaleReading, String> {
    let cfg = state
        .config
        .lock()
        .map(|c| c.clone())
        .map_err(|_| "Gagal membaca konfigurasi timbangan desktop.".to_string())?;
    let port = override_config
        .as_ref()
        .and_then(|o| o.scale_port.clone())
        .unwrap_or(cfg.scale_port);
    let baud = override_config
        .as_ref()
        .and_then(|o| o.scale_baud_rate)
        .unwrap_or(cfg.scale_baud_rate);
    let protocol = to_hw_scale_protocol(
        override_config
            .as_ref()
            .and_then(|o| o.scale_protocol)
            .unwrap_or(cfg.scale_protocol),
    );

    tauri::async_runtime::spawn_blocking(move || {
        pos_hardware::read_scale_weight_serial(&port, baud, protocol)
    })
    .await
    .map_err(|err| format!("Task baca timbangan gagal: {err}"))?
}

#[tauri::command]
async fn tare_scale(
    override_config: Option<ScaleOverride>,
    state: State<'_, AppState>,
) -> Result<bool, String> {
    let cfg = state
        .config
        .lock()
        .map(|c| c.clone())
        .map_err(|_| "Gagal membaca konfigurasi timbangan desktop.".to_string())?;
    let port = override_config
        .as_ref()
        .and_then(|o| o.scale_port.clone())
        .unwrap_or(cfg.scale_port);
    let baud = override_config
        .as_ref()
        .and_then(|o| o.scale_baud_rate)
        .unwrap_or(cfg.scale_baud_rate);

    tauri::async_runtime::spawn_blocking(move || pos_hardware::tare_scale_serial(&port, baud))
        .await
        .map_err(|err| format!("Task tare timbangan gagal: {err}"))?
}

#[tauri::command]
async fn update_customer_display(
    payload: CustomerDisplayPayload,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<bool, String> {
    let cfg = state
        .config
        .lock()
        .map(|c| c.clone())
        .map_err(|_| "Gagal membaca konfigurasi customer display.".to_string())?;

    match cfg.customer_display_mode {
        CustomerDisplayMode::Off => Ok(false),
        CustomerDisplayMode::SerialVfd => {
            let port = cfg.customer_display_port;
            let baud = cfg.customer_display_baud_rate;
            tauri::async_runtime::spawn_blocking(move || {
                pos_hardware::write_pole_display_serial(&port, baud, &payload).map(|_| true)
            })
            .await
            .map_err(|err| format!("Task update pole display gagal: {err}"))?
        }
        CustomerDisplayMode::SecondaryWindow => {
            if let Some(win) = app.get_webview_window(CUSTOMER_DISPLAY_LABEL) {
                let mut val = serde_json::to_value(&payload)
                    .map_err(|err| format!("Gagal serialisasi payload layar pelanggan: {err}"))?;
                if let Some(obj) = val.as_object_mut() {
                    if let Ok(boot) = state.catalog.get_bootstrap(None, false) {
                        if let Some(name) = boot
                            .store_settings
                            .as_ref()
                            .and_then(|s| s.get("store_name"))
                            .and_then(|v| v.as_str())
                            .or_else(|| {
                                boot.active_scope
                                    .as_ref()
                                    .map(|s| s.tenant_name.as_str())
                                    .filter(|n| !n.trim().is_empty())
                            })
                        {
                            obj.entry("store_name".to_string())
                                .or_insert_with(|| serde_json::Value::String(name.to_string()));
                        }
                    }
                }
                let json = serde_json::to_string(&val)
                    .map_err(|err| format!("Gagal serialisasi payload layar pelanggan: {err}"))?;
                win.eval(&format!(
                    "if (typeof window.__FAHINEX_UPDATE_DISPLAY__ === 'function') window.__FAHINEX_UPDATE_DISPLAY__({json});"
                ))
                .map_err(|err| format!("Gagal memperbarui layar pelanggan: {err}"))?;
                Ok(true)
            } else {
                Ok(false)
            }
        }
    }
}

#[tauri::command]
async fn clear_customer_display(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<bool, String> {
    let cfg = state
        .config
        .lock()
        .map(|c| c.clone())
        .map_err(|_| "Gagal membaca konfigurasi customer display.".to_string())?;

    match cfg.customer_display_mode {
        CustomerDisplayMode::Off => Ok(false),
        CustomerDisplayMode::SerialVfd => {
            let port = cfg.customer_display_port;
            let baud = cfg.customer_display_baud_rate;
            tauri::async_runtime::spawn_blocking(move || {
                pos_hardware::clear_pole_display_serial(&port, baud).map(|_| true)
            })
            .await
            .map_err(|err| format!("Task bersihkan pole display gagal: {err}"))?
        }
        CustomerDisplayMode::SecondaryWindow => {
            if let Some(win) = app.get_webview_window(CUSTOMER_DISPLAY_LABEL) {
                win.eval(
                    "if (typeof window.__FAHINEX_CLEAR_DISPLAY__ === 'function') window.__FAHINEX_CLEAR_DISPLAY__();",
                )
                .map_err(|err| format!("Gagal membersihkan layar pelanggan: {err}"))?;
                Ok(true)
            } else {
                Ok(false)
            }
        }
    }
}

#[tauri::command]
fn list_monitors(app: AppHandle) -> Result<Vec<MonitorInfo>, String> {
    let monitors = app
        .available_monitors()
        .map_err(|err| format!("Gagal membaca daftar monitor: {err}"))?;
    let primary = app.primary_monitor().ok().flatten();

    Ok(monitors
        .into_iter()
        .enumerate()
        .map(|(idx, mon)| {
            let pos = mon.position();
            let size = mon.size();
            let name = mon
                .name()
                .cloned()
                .unwrap_or_else(|| format!("Monitor {}", idx + 1));
            let is_primary = primary
                .as_ref()
                .is_some_and(|p| p.position() == pos && p.size() == size);
            MonitorInfo {
                name,
                width: size.width,
                height: size.height,
                x: pos.x,
                y: pos.y,
                scale_factor: mon.scale_factor(),
                is_primary,
            }
        })
        .collect())
}

#[tauri::command]
fn get_secondary_display_open(app: AppHandle) -> bool {
    app.get_webview_window(CUSTOMER_DISPLAY_LABEL).is_some()
}

#[tauri::command]
fn toggle_secondary_display(open: bool, app: AppHandle) -> Result<bool, String> {
    if !open {
        close_secondary_display_window(&app);
        return Ok(false);
    }

    if let Some(existing) = app.get_webview_window(CUSTOMER_DISPLAY_LABEL) {
        let _ = existing.unminimize();
        let _ = existing.show();
        return Ok(true);
    }

    let primary = app.primary_monitor().ok().flatten();
    let secondary = app
        .available_monitors()
        .unwrap_or_default()
        .into_iter()
        .find(|m| {
            primary
                .as_ref()
                .is_none_or(|p| p.position() != m.position() || p.size() != m.size())
        });

    let mut builder = WebviewWindowBuilder::new(
        &app,
        CUSTOMER_DISPLAY_LABEL,
        WebviewUrl::App("customer-display.html".into()),
    )
    .title("Fahinex POS — Layar Pelanggan")
    .inner_size(CUSTOMER_DISPLAY_DEFAULT_W, CUSTOMER_DISPLAY_DEFAULT_H)
    .skip_taskbar(false);

    if let Some(mon) = secondary {
        let pos = mon.position();
        let size = mon.size();
        let sf = mon.scale_factor().max(1.0);
        let logical_w = (size.width as f64 / sf).max(640.0);
        let logical_h = (size.height as f64 / sf).max(480.0);
        builder = builder
            .position(pos.x as f64 / sf, pos.y as f64 / sf)
            .inner_size(logical_w, logical_h)
            .decorations(false);
    } else {
        builder = builder.decorations(true);
    }

    if let Some(icon) = app.default_window_icon() {
        builder = builder
            .icon(icon.clone())
            .map_err(|err| format!("Gagal mengatur ikon layar pelanggan: {err}"))?;
    }

    let win = builder
        .build()
        .map_err(|err| format!("Gagal membuka jendela layar pelanggan: {err}"))?;

    if let Some(mon) = app.available_monitors().ok().and_then(|list| {
        let p = app.primary_monitor().ok().flatten();
        list.into_iter().find(|m| {
            p.as_ref()
                .is_none_or(|pm| pm.position() != m.position() || pm.size() != m.size())
        })
    }) {
        let _ = win.set_position(PhysicalPosition::new(mon.position().x, mon.position().y));
    }

    Ok(true)
}

#[tauri::command]
async fn list_barcode_devices() -> Result<Vec<BarcodeDeviceInfo>, String> {
    tauri::async_runtime::spawn_blocking(pos_hardware::list_barcode_devices)
        .await
        .map_err(|err| format!("Task daftar perangkat barcode gagal: {err}"))
}

#[tauri::command]
fn start_barcode_listener(
    override_config: Option<BarcodeOverride>,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<bool, String> {
    let cfg = state
        .config
        .lock()
        .map(|c| c.clone())
        .map_err(|_| "Gagal membaca konfigurasi barcode scanner.".to_string())?;
    apply_barcode_listener_config(&app, &state, &cfg, override_config.as_ref())
}

#[cfg(target_os = "linux")]
fn apply_linux_webkit_env() {
    if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }

    let initial_setting = config::early_linux_config_path()
        .map(|path| config::load_config_from_path(&path).low_spec_mode)
        .unwrap_or_default();
    let profile = system::collect_system_profile(initial_setting);

    if profile.low_spec_mode_active && std::env::var_os("WEBKIT_DISABLE_COMPOSITING_MODE").is_none()
    {
        std::env::set_var("WEBKIT_DISABLE_COMPOSITING_MODE", "1");
    }
}

fn setup_tray(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let open_item = MenuItem::with_id(app, TRAY_OPEN_ID, "Buka Fahinex POS", true, None::<&str>)?;
    let offline_item = MenuItem::with_id(
        app,
        TRAY_OFFLINE_ID,
        "Buka Kasir Offline",
        true,
        None::<&str>,
    )?;
    let kiosk_item = MenuItem::with_id(
        app,
        TRAY_KIOSK_ID,
        "Layar Penuh Kasir",
        true,
        None::<&str>,
    )?;
    let settings_item = MenuItem::with_id(
        app,
        TRAY_SETTINGS_ID,
        "Pengaturan Perangkat",
        true,
        None::<&str>,
    )?;
    let quit_item = MenuItem::with_id(app, TRAY_QUIT_ID, "Keluar", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &open_item,
            &offline_item,
            &kiosk_item,
            &settings_item,
            &quit_item,
        ],
    )?;

    let mut tray_builder = TrayIconBuilder::new()
        .menu(&menu)
        .tooltip("Fahinex POS")
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            TRAY_OPEN_ID => focus_main_window(app),
            TRAY_OFFLINE_ID => {
                if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
                    let state = app.state::<AppState>();
                    state.online_checkout_busy.store(false, Ordering::SeqCst);
                    state.online_checkout_busy_since_ms.store(0, Ordering::SeqCst);
                    let _ = navigate_window_to_offline_pos(&window, false);
                    let _ = window.unminimize();
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
            TRAY_KIOSK_ID => {
                if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
                    let state = app.state::<AppState>();
                    let (currently_kiosk, pin_expected) = state
                        .config
                        .lock()
                        .map(|cfg| (cfg.kiosk_mode, cfg.kiosk_pin_enabled))
                        .unwrap_or((false, false));
                    let pin_configured =
                        is_pin_configured_safe(&state.kiosk_pin, pin_expected, &state.logger);

                    if currently_kiosk && pin_configured {
                        dispatch_kiosk_exit_request(app, "kiosk");
                        return;
                    }

                    let toggled = {
                        state.config.lock().ok().map(|cfg| {
                            let mut next = cfg.clone();
                            next.kiosk_mode = !cfg.kiosk_mode;
                            next
                        })
                    };
                    if let Some(next_cfg) = toggled {
                        if let Ok(saved) =
                            config::save_config_to_path(&state.config_path, &next_cfg)
                        {
                            if let Ok(mut guard) = state.config.lock() {
                                *guard = saved.clone();
                            }
                            let _ = kiosk::apply_kiosk_to_window(&window, &saved, pin_configured);
                        }
                    }
                    let _ = window.unminimize();
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
            TRAY_SETTINGS_ID => {
                if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
                    let state = app.state::<AppState>();
                    let (currently_kiosk, pin_expected) = state
                        .config
                        .lock()
                        .map(|cfg| (cfg.kiosk_mode, cfg.kiosk_pin_enabled))
                        .unwrap_or((false, false));
                    let pin_configured =
                        is_pin_configured_safe(&state.kiosk_pin, pin_expected, &state.logger);
                    if currently_kiosk && pin_configured {
                        dispatch_kiosk_exit_request(app, "settings");
                        return;
                    }
                    let _ = navigate_window_to_launcher(&window);
                    let _ = window.unminimize();
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
            TRAY_QUIT_ID => {
                let state = app.state::<AppState>();
                let (currently_kiosk, pin_expected) = state
                    .config
                    .lock()
                    .map(|cfg| (cfg.kiosk_mode, cfg.kiosk_pin_enabled))
                    .unwrap_or((false, false));
                let pin_configured =
                    is_pin_configured_safe(&state.kiosk_pin, pin_expected, &state.logger);

                if currently_kiosk && pin_configured {
                    dispatch_kiosk_exit_request(app, "quit");
                    return;
                }

                cleanup_on_exit(app, &state);
                app.exit(0);
            }
            _ => {}
        });

    if let Some(icon) = app.default_window_icon() {
        tray_builder = tray_builder.icon(icon.clone());
    }

    tray_builder.build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "linux")]
    apply_linux_webkit_env();

    tauri::Builder::default()
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            focus_main_window(app);
        }))
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(kiosk::window_state_flags())
                .build(),
        )
        .plugin(tauri_plugin_updater::Builder::new().build())
        .on_window_event(|window, event| {
            if window.label() != MAIN_WINDOW_LABEL {
                return;
            }
            match event {
                WindowEvent::CloseRequested { api, .. } => {
                    let app_handle = window.app_handle();
                    let state = app_handle.state::<AppState>();
                    let exiting = state.app_exiting.load(Ordering::SeqCst);
                    let (should_block, pin_configured) = state
                        .config
                        .lock()
                        .map(|cfg| {
                            let has_pin = is_pin_configured_safe(
                                &state.kiosk_pin,
                                cfg.kiosk_pin_enabled,
                                &state.logger,
                            );
                            (
                                kiosk::should_block_close(&cfg, has_pin, exiting),
                                has_pin,
                            )
                        })
                        .unwrap_or((false, false));
                    if should_block {
                        api.prevent_close();
                        if pin_configured {
                            dispatch_kiosk_exit_request(app_handle, "quit");
                        }
                    } else {
                        cleanup_on_exit(app_handle, &state);
                    }
                }
                WindowEvent::Destroyed => {
                    let app_handle = window.app_handle();
                    let state = app_handle.state::<AppState>();
                    cleanup_on_exit(app_handle, &state);
                }
                _ => {}
            }
        })
        .setup(|app| {
            let log_dir = app.path().app_log_dir()?;
            let logger = RotatingFileLogger::with_defaults(log_dir)
                .map_err(|err| std::io::Error::new(std::io::ErrorKind::Other, err))?;
            logger.install_panic_hook();
            logger.info(
                "startup",
                &format!("Fahinex POS v{} memulai...", env!("CARGO_PKG_VERSION")),
            );

            let config_dir = app.path().app_config_dir()?;
            let config_path = config_dir.join(CONFIG_FILE_NAME);
            let initial_config = config::load_config_from_path(&config_path);
            let initial_profile = system::collect_system_profile(initial_config.low_spec_mode);
            let low_spec_active = initial_profile.low_spec_mode_active;
            let initial_guard = kiosk::is_guard_active(&initial_config);
            let initial_raw_hid_pinned = initial_config.barcode_hid_mode
                == BarcodeCaptureMode::RawHid
                && !initial_config.barcode_hid_vid_pid.trim().is_empty();

            let data_dir = app.path().app_data_dir()?;
            let db_path = data_dir.join(SQLITE_DB_FILE_NAME);
            let session_path = data_dir.join(SYNC_SESSION_FILE_NAME);
            let db = SqliteWalDb::open(&db_path)
                .map_err(|err| std::io::Error::new(std::io::ErrorKind::Other, err))?;
            let outbox = OutboxStore::new(db.clone());
            if let Err(err) = outbox.recover_interrupted_syncing() {
                logger.warn("outbox", &format!("outbox syncing recovery warning: {err}"));
            }
            if let Err(err) = outbox.prune_synced(SYNCED_RETENTION_DAYS, SYNCED_MAX_ROWS_PER_SCOPE)
            {
                logger.warn("outbox", &format!("outbox prune warning: {err}"));
            }
            if let Err(err) = db.checkpoint_truncate() {
                logger.warn("sqlite", &format!("sqlite checkpoint warning: {err}"));
            }

            {
                let backup_db = db.clone();
                let backup_dir = data_dir.join("backups");
                let backup_logger = logger.clone();
                std::thread::Builder::new()
                    .name("fahinex-sqlite-backup".to_string())
                    .spawn(move || {
                        const BACKUP_MAX_AGE_SECS: u64 = 12 * 3600;
                        const BACKUP_MAX_KEEP: usize = 5;
                        match backup_db.backup_if_stale(
                            &backup_dir,
                            BACKUP_MAX_AGE_SECS,
                            BACKUP_MAX_KEEP,
                        ) {
                            Ok(Some(path)) => {
                                backup_logger.info(
                                    "sqlite-backup",
                                    &format!("backup lokal SQLite dibuat: {}", path.display()),
                                );
                            }
                            Ok(None) => {}
                            Err(err) => {
                                backup_logger.warn(
                                    "sqlite-backup",
                                    &format!("gagal membuat backup lokal SQLite: {err}"),
                                );
                            }
                        }
                    })
                    .ok();
            }

            let catalog = OfflineCatalogStore::new(db.clone(), outbox.clone());
            let thumbnails = ThumbnailStore::new(data_dir.join("thumbs"));
            let sync = OfflineSyncEngine::new(catalog.clone(), session_path)
                .with_thumbnails(thumbnails.clone());
            let kiosk_pin = KioskPinManager::new(sync.vault().clone());
            let pin_configured = is_pin_configured_safe(
                &kiosk_pin,
                initial_config.kiosk_pin_enabled,
                &logger,
            );
            let sync_for_bg = sync.clone();

            let config_for_window = initial_config.clone();
            app.manage(AppState {
                config_path,
                config: Mutex::new(initial_config.clone()),
                profile: Mutex::new(initial_profile),
                db,
                outbox,
                catalog,
                sync,
                thumbnails,
                kiosk_pin,
                logger: logger.clone(),
                barcode_listener: Mutex::new(None),
                registered_origins: Mutex::new(HashSet::new()),
                app_exiting: AtomicBool::new(false),
                cart_handoff: Mutex::new(None),
                online_checkout_busy: AtomicBool::new(false),
                online_checkout_busy_since_ms: AtomicI64::new(0),
                quit_request_at_ms: AtomicI64::new(0),
            });

            {
                let state = app.state::<AppState>();
                register_dynamic_server_capability(
                    app.handle(),
                    &initial_config.server_url,
                    &state.registered_origins,
                    &logger,
                );
            }

            if initial_config.autostart_enabled {
                apply_autostart_safely(app.handle(), true, &logger);
            }

            let app_handle_url = app.handle().clone();
            let app_handle_exit = app.handle().clone();
            spawn_bg_sync_with_events(
                app.handle().clone(),
                sync_for_bg,
                move || {
                    app_handle_url
                        .state::<AppState>()
                        .config
                        .lock()
                        .ok()
                        .map(|cfg| cfg.server_url.clone())
                },
                move || {
                    app_handle_exit
                        .state::<AppState>()
                        .app_exiting
                        .load(Ordering::SeqCst)
                },
            );

            let mut builder = WebviewWindowBuilder::new(
                app,
                MAIN_WINDOW_LABEL,
                WebviewUrl::App("index.html".into()),
            )
            .title("Fahinex POS")
            .inner_size(WINDOW_WIDTH, WINDOW_HEIGHT)
            .min_inner_size(WINDOW_MIN_WIDTH, WINDOW_MIN_HEIGHT)
            .background_throttling(BackgroundThrottlingPolicy::Throttle)
            .initialization_script(&kiosk::kiosk_initialization_script(
                initial_guard,
                initial_raw_hid_pinned,
            ))
            .on_page_load(|window, payload| {
                if payload.event() != PageLoadEvent::Finished {
                    return;
                }
                let state = window.app_handle().state::<AppState>();
                let (guard_active, raw_hid_pinned) = state
                    .config
                    .lock()
                    .map(|cfg| {
                        (
                            kiosk::is_guard_active(&cfg),
                            cfg.barcode_hid_mode == BarcodeCaptureMode::RawHid
                                && !cfg.barcode_hid_vid_pid.trim().is_empty(),
                        )
                    })
                    .unwrap_or((false, false));
                kiosk::sync_guard_to_window(&window, guard_active);
                kiosk::sync_raw_hid_pinned_to_window(&window, raw_hid_pinned);
            });

            if let Some(icon) = app.default_window_icon() {
                builder = builder.icon(icon.clone())?;
            }

            #[cfg(target_os = "windows")]
            let builder = if low_spec_active {
                builder.additional_browser_args(LOW_SPEC_WEBVIEW2_ARGS)
            } else {
                builder
            };

            #[cfg(not(target_os = "windows"))]
            let _ = low_spec_active;

            let window = builder.build()?;
            if let Err(err) =
                kiosk::apply_kiosk_to_window(&window, &config_for_window, pin_configured)
            {
                logger.warn("kiosk", &format!("kiosk startup apply warning: {err}"));
            }

            if config_for_window.barcode_hid_mode != BarcodeCaptureMode::Wedge {
                let state = app.state::<AppState>();
                if let Err(err) =
                    apply_barcode_listener_config(app.handle(), &state, &config_for_window, None)
                {
                    logger.warn(
                        "barcode_hid",
                        &format!("Listener barcode startup warning: {err}"),
                    );
                }
            }

            if config_for_window.customer_display_mode == CustomerDisplayMode::SecondaryWindow {
                if let Err(err) = toggle_secondary_display(true, app.handle().clone()) {
                    logger.warn(
                        "customer_display",
                        &format!("Gagal membuka layar pelanggan kedua saat startup: {err}"),
                    );
                }
            }

            setup_tray(app)?;
            spawn_online_server_watchdog(app.handle().clone());

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_system_profile,
            get_desktop_config,
            save_desktop_config,
            check_server_health,
            list_system_printers,
            print_raw_escpos,
            open_cash_drawer,
            open_desktop_launcher,
            open_offline_pos,
            offline_stage_cart_handoff,
            offline_take_cart_handoff,
            outbox_enqueue_sale,
            outbox_list_sales,
            outbox_mark_syncing,
            outbox_mark_synced,
            outbox_mark_retry,
            outbox_mark_conflict,
            outbox_requeue_entry,
            outbox_delete_sale,
            outbox_summary,
            check_app_update,
            install_app_update,
            get_kiosk_state,
            set_kiosk_mode,
            set_kiosk_pin,
            clear_kiosk_pin,
            exit_app_with_pin,
            get_autostart_status,
            set_autostart_enabled,
            get_log_diagnostics,
            offline_get_bootstrap,
            offline_cache_snapshot,
            offline_search_products,
            offline_lookup_barcode,
            offline_get_products_by_ids,
            offline_get_product_thumbnails,
            offline_checkout_cash,
            offline_get_local_daily_report,
            offline_sync_login,
            offline_sync_exchange_grant,
            offline_sync_logout,
            offline_sync_now,
            read_scale_weight,
            tare_scale,
            update_customer_display,
            clear_customer_display,
            list_monitors,
            get_secondary_display_open,
            toggle_secondary_display,
            list_barcode_devices,
            start_barcode_listener,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Fahinex POS desktop application");
}

#[cfg(test)]
mod tests {
    use super::*;
    use pos_core::vault::{MemorySessionVault, SessionVault};
    use std::collections::BTreeSet;
    use std::sync::Arc;

    struct FailingVault;
    impl SessionVault for FailingVault {
        fn get_secret(&self, _key: &str) -> Result<Option<String>, String> {
            Err("Secret Service D-Bus tidak aktif".to_string())
        }
        fn set_secret(&self, _key: &str, _value: &str) -> Result<(), String> {
            Err("Secret Service D-Bus tidak aktif".to_string())
        }
        fn delete_secret(&self, _key: &str) -> Result<(), String> {
            Err("Secret Service D-Bus tidak aktif".to_string())
        }
    }

    #[test]
    fn build_rs_capabilities_and_lib_commands_are_100_percent_synced() {
        let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let build_rs = std::fs::read_to_string(manifest_dir.join("build.rs")).unwrap();
        let cap_json =
            std::fs::read_to_string(manifest_dir.join("capabilities/desktop-pos.json")).unwrap();
        let local_cap_json =
            std::fs::read_to_string(manifest_dir.join("capabilities/desktop-pos-local.json"))
                .unwrap();
        let lib_rs = std::fs::read_to_string(manifest_dir.join("src/lib.rs")).unwrap();

        let cap_val: serde_json::Value = serde_json::from_str(&cap_json).unwrap();
        let local_cap_val: serde_json::Value = serde_json::from_str(&local_cap_json).unwrap();

        // Ensure wildcard Tailscale remote origin is removed and local-only commands are isolated.
        let remote_urls: Vec<&str> = cap_val["remote"]["urls"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|v| v.as_str())
            .collect();
        assert!(
            !remote_urls.contains(&"https://*.ts.net/*"),
            "wildcard https://*.ts.net/* must not be in remote.urls"
        );
        assert!(
            local_cap_val.get("remote").is_none(),
            "desktop-pos-local.json must not expose remote origins"
        );

        let extract_cmds = |val: &serde_json::Value| -> BTreeSet<String> {
            val["permissions"]
                .as_array()
                .unwrap()
                .iter()
                .filter_map(|v| v.as_str())
                .filter_map(|s| s.strip_prefix("allow-"))
                .map(|s| s.replace('-', "_"))
                .collect()
        };

        let remote_cmds = extract_cmds(&cap_val);
        let local_cmds = extract_cmds(&local_cap_val);
        for local_cmd in &local_cmds {
            assert!(
                !remote_cmds.contains(local_cmd),
                "local-only command '{local_cmd}' must not appear in desktop-pos.json"
            );
        }

        let mut cap_cmds = remote_cmds;
        cap_cmds.extend(local_cmds);

        let start = build_rs.find(".commands(&[").unwrap();
        let end = build_rs[start..].find("])").unwrap() + start;
        let build_cmds: BTreeSet<String> = build_rs[start..end]
            .split('"')
            .enumerate()
            .filter(|(idx, _)| idx % 2 == 1)
            .map(|(_, s)| s.to_string())
            .collect();

        assert_eq!(
            build_cmds, cap_cmds,
            "build.rs and union(desktop-pos.json, desktop-pos-local.json) must match"
        );

        let handler_start = lib_rs.find("tauri::generate_handler![").unwrap();
        let handler_end = lib_rs[handler_start..].find("])").unwrap() + handler_start;
        let handler_cmds: BTreeSet<String> = lib_rs[handler_start..handler_end]
            .lines()
            .skip(1)
            .map(|line| line.trim().trim_end_matches(',').to_string())
            .filter(|s| !s.is_empty())
            .collect();

        assert_eq!(
            handler_cmds, build_cmds,
            "lib.rs invoke_handler and build.rs commands must match"
        );
    }

    #[test]
    fn kiosk_exit_requires_valid_pin_when_configured_and_gracefully_falls_back_on_missing_vault() {
        let log_dir = std::env::temp_dir().join(format!("fahinex-lib-test-{}", std::process::id()));
        let logger = RotatingFileLogger::with_defaults(log_dir.clone()).unwrap();

        let mem_vault = Arc::new(MemorySessionVault::new());
        let mgr = KioskPinManager::new(mem_vault);
        mgr.set_pin(None, "2468", false).unwrap();

        // Rejects exit without PIN or with wrong PIN
        assert!(verify_kiosk_exit_if_required(true, false, true, None, &mgr, &logger).is_err());
        assert!(
            verify_kiosk_exit_if_required(true, false, true, Some("9999"), &mgr, &logger).is_err()
        );
        // Allows exit with valid PIN
        assert!(
            verify_kiosk_exit_if_required(true, false, true, Some("2468"), &mgr, &logger).is_ok()
        );

        // Fresh headless Linux without previously enabled PIN still degrades gracefully.
        let failing_mgr = KioskPinManager::new(Arc::new(FailingVault));
        assert!(!is_pin_configured_safe(&failing_mgr, false, &logger));
        assert!(
            verify_kiosk_exit_if_required(true, false, false, None, &failing_mgr, &logger).is_ok()
        );

        // Fail-closed when PIN was previously enabled and vault becomes unavailable.
        assert!(is_pin_configured_safe(&failing_mgr, true, &logger));
        assert!(
            verify_kiosk_exit_if_required(true, false, true, None, &failing_mgr, &logger).is_err()
        );

        let _ = std::fs::remove_dir_all(&log_dir);
    }

    #[test]
    fn kiosk_guard_and_decoration_downgrade_requires_pin_and_launcher_enforces_pin() {
        let log_dir = std::env::temp_dir().join(format!("fahinex-lib-downgrade-{}", std::process::id()));
        let logger = RotatingFileLogger::with_defaults(log_dir.clone()).unwrap();

        let mem_vault = Arc::new(MemorySessionVault::new());
        let mgr = KioskPinManager::new(mem_vault);
        mgr.set_pin(None, "2468", false).unwrap();

        let locked = DesktopConfig {
            kiosk_mode: true,
            kiosk_always_on_top: true,
            kiosk_hide_decorations: true,
            kiosk_shortcut_guard: true,
            ..DesktopConfig::default()
        };

        // Weakening shortcut_guard, hide_decorations, or always_on_top while kiosk_mode remains true
        for mut weakened in [locked.clone(), locked.clone(), locked.clone()] {
            weakened.kiosk_shortcut_guard = false;
            assert!(is_kiosk_lock_weakened(&locked, &weakened));
            assert!(
                verify_kiosk_config_change_if_required(&locked, &weakened, None, &mgr, &logger)
                    .is_err()
            );
            assert!(
                verify_kiosk_config_change_if_required(
                    &locked,
                    &weakened,
                    Some("0000"),
                    &mgr,
                    &logger
                )
                .is_err()
            );
            assert!(
                verify_kiosk_config_change_if_required(
                    &locked,
                    &weakened,
                    Some("2468"),
                    &mgr,
                    &logger
                )
                .is_ok()
            );
            break;
        }

        let mut no_decor = locked.clone();
        no_decor.kiosk_hide_decorations = false;
        assert!(is_kiosk_lock_weakened(&locked, &no_decor));
        assert!(verify_kiosk_config_change_if_required(&locked, &no_decor, None, &mgr, &logger).is_err());

        let mut no_top = locked.clone();
        no_top.kiosk_always_on_top = false;
        assert!(is_kiosk_lock_weakened(&locked, &no_top));
        assert!(verify_kiosk_config_change_if_required(&locked, &no_top, None, &mgr, &logger).is_err());

        // Non-kiosk config changes (e.g. server_url) without weakening kiosk are allowed without PIN
        let mut benign = locked.clone();
        benign.server_url = "https://pos.fahinex.com".to_string();
        assert!(!is_kiosk_lock_weakened(&locked, &benign));
        assert!(verify_kiosk_config_change_if_required(&locked, &benign, None, &mgr, &logger).is_ok());

        // Opening launcher while kiosk + PIN are active requires valid PIN
        assert!(verify_kiosk_exit_if_required(true, false, true, None, &mgr, &logger).is_err());
        assert!(
            verify_kiosk_exit_if_required(true, false, true, Some("1111"), &mgr, &logger).is_err()
        );
        assert!(
            verify_kiosk_exit_if_required(true, false, true, Some("2468"), &mgr, &logger).is_ok()
        );

        let _ = std::fs::remove_dir_all(&log_dir);
    }

    #[test]
    fn tauri_conf_updater_plugin_config_deserializes_cleanly() {
        let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let conf_raw = std::fs::read_to_string(manifest_dir.join("tauri.conf.json")).unwrap();
        let conf_val: serde_json::Value = serde_json::from_str(&conf_raw).unwrap();
        let updater_val = conf_val
            .get("plugins")
            .and_then(|p| p.get("updater"))
            .expect("tauri.conf.json must define plugins.updater object to prevent startup panic");
        let parsed: tauri_plugin_updater::Config = serde_json::from_value(updater_val.clone())
            .expect("plugins.updater must deserialize cleanly into tauri_plugin_updater::Config");
        assert!(parsed.endpoints.is_empty());
        assert!(parsed.pubkey.is_empty());
    }

    #[test]
    fn tauri_conf_nsis_branding_icons_exist() {
        let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let conf_raw = std::fs::read_to_string(manifest_dir.join("tauri.conf.json")).unwrap();
        let conf_val: serde_json::Value = serde_json::from_str(&conf_raw).unwrap();
        let nsis = conf_val
            .get("bundle")
            .and_then(|b| b.get("windows"))
            .and_then(|w| w.get("nsis"))
            .expect("tauri.conf.json must define bundle.windows.nsis");

        for key in [
            "installerIcon",
            "uninstallerIcon",
            "headerImage",
            "sidebarImage",
        ] {
            let rel_path = nsis
                .get(key)
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| panic!("bundle.windows.nsis.{key} must be a non-empty string"));
            let full_path = manifest_dir.join(rel_path);
            assert!(
                full_path.is_file(),
                "bundle.windows.nsis.{key} references missing file: {}",
                full_path.display()
            );
        }
    }

    #[test]
    fn dynamic_origin_pattern_handles_lan_custom_https_and_static_skips() {
        assert_eq!(dynamic_origin_pattern("http://localhost:3000").unwrap(), None);
        assert_eq!(dynamic_origin_pattern("http://127.0.0.1:3000/").unwrap(), None);
        assert_eq!(dynamic_origin_pattern("https://pos.fahinex.com").unwrap(), None);
        assert_eq!(
            dynamic_origin_pattern("https://warung.ts.net/app").unwrap(),
            Some("https://warung.ts.net/*".to_string())
        );

        assert_eq!(
            dynamic_origin_pattern("http://192.168.1.25:3000").unwrap(),
            Some("http://192.168.1.25:3000/*".to_string())
        );
        assert_eq!(
            dynamic_origin_pattern("http://10.0.0.5:8080/").unwrap(),
            Some("http://10.0.0.5:8080/*".to_string())
        );
        assert_eq!(
            dynamic_origin_pattern("https://kasir.example.com").unwrap(),
            Some("https://kasir.example.com/*".to_string())
        );
        assert_eq!(
            dynamic_origin_pattern("https://pos.fahinex.com:8443").unwrap(),
            Some("https://pos.fahinex.com:8443/*".to_string())
        );
        assert!(dynamic_origin_pattern("http://example.com").is_err());
    }

    #[test]
    fn offline_pos_url_matches_platform_and_failover_query() {
        let manual = offline_pos_url(false).unwrap();
        let failover = offline_pos_url(true).unwrap();
        #[cfg(target_os = "windows")]
        {
            assert_eq!(manual.as_str(), "http://tauri.localhost/pos.html");
            assert_eq!(
                failover.as_str(),
                "http://tauri.localhost/pos.html?from=failover"
            );
        }
        #[cfg(not(target_os = "windows"))]
        {
            assert_eq!(manual.as_str(), "tauri://localhost/pos.html");
            assert_eq!(
                failover.as_str(),
                "tauri://localhost/pos.html?from=failover"
            );
        }
    }

    #[test]
    fn browser_error_url_detection_catches_webview2_error_pages() {
        assert!(is_browser_error_url(&Url::parse("chrome-error://chromewebdata/").unwrap()));
        assert!(is_browser_error_url(&Url::parse("edge-error://neterror/").unwrap()));
        assert!(!is_browser_error_url(&Url::parse("http://localhost:3000/login").unwrap()));
        assert!(!is_browser_error_url(&Url::parse("http://tauri.localhost/pos.html").unwrap()));
    }

    #[test]
    fn watchdog_state_machine_enforces_anti_flapping_and_checkout_guard() {
        // Healthy stays silent
        assert_eq!(
            evaluate_watchdog_step(0, false, true, false),
            (0, WatchdogDecision::Noop)
        );
        // Single failure emits unhealthy warning without switching
        assert_eq!(
            evaluate_watchdog_step(0, false, false, false),
            (
                1,
                WatchdogDecision::EmitUnhealthy {
                    consecutive_failures: 1
                }
            )
        );
        // Recovery before threshold resets counter and emits recovered
        assert_eq!(
            evaluate_watchdog_step(1, false, true, false),
            (0, WatchdogDecision::EmitRecovered)
        );
        // Second consecutive failure while checkout is busy defers switch
        assert_eq!(
            evaluate_watchdog_step(1, false, false, true),
            (
                2,
                WatchdogDecision::EmitUnhealthy {
                    consecutive_failures: 2
                }
            )
        );
        // Second consecutive failure when idle switches to offline POS
        assert_eq!(
            evaluate_watchdog_step(1, false, false, false),
            (0, WatchdogDecision::SwitchToOffline)
        );
        // Error page always switches immediately even if checkout busy flag got orphaned
        assert_eq!(
            evaluate_watchdog_step(0, true, false, true),
            (0, WatchdogDecision::SwitchToOffline)
        );
        assert_eq!(
            evaluate_watchdog_step(0, true, false, false),
            (0, WatchdogDecision::SwitchToOffline)
        );
        // Checkout busy TTL expires after 30s
        assert!(is_online_checkout_busy_effective(true, 10_000, 35_000));
        assert!(!is_online_checkout_busy_effective(true, 10_000, 45_000));
        assert!(!is_online_checkout_busy_effective(false, 10_000, 12_000));
        // Non-POS auth/superadmin routes must not auto-failover to offline POS
        assert!(is_watchdog_non_failover_route(&Url::parse("http://localhost:3000/login").unwrap()));
        assert!(is_watchdog_non_failover_route(&Url::parse("http://localhost:3000/superadmin").unwrap()));
        assert!(!is_watchdog_non_failover_route(&Url::parse("http://localhost:3000/").unwrap()));
        // Remote quit requires active host-initiated quit request window
        assert!(!is_remote_quit_authorized(0, 50_000));
        assert!(is_remote_quit_authorized(50_000, 100_000));
        assert!(!is_remote_quit_authorized(50_000, 50_000 + QUIT_REQUEST_TTL_MS + 1));
    }

    #[test]
    fn cart_handoff_respects_scope_and_ttl() {
        let now_ms: i64 = 1_700_000_000_000;
        let sample = || OfflineCartHandoff {
            scope_key: "t1:o1".to_string(),
            discount: 1000.0,
            items: vec![OfflineCartHandoffItem {
                id: "p1".to_string(),
                is_manual: false,
                barcode: "8991".to_string(),
                name: "Kopi".to_string(),
                qty: 2,
                price: 5000.0,
                subtotal: 10000.0,
                base_price: Some(5000.0),
                max_stock: Some(10),
            }],
            updated_at_ms: now_ms,
        };

        // Matching scope takes once
        let mut slot = Some(sample());
        let taken = take_matching_cart_handoff(&mut slot, "t1:o1", now_ms + 5000);
        assert!(taken.is_some());
        assert_eq!(taken.unwrap().items.len(), 1);
        assert!(slot.is_none());

        // Mismatched scope discards and returns None
        let mut slot_mismatch = Some(sample());
        assert!(take_matching_cart_handoff(&mut slot_mismatch, "t2:o9", now_ms + 5000).is_none());
        assert!(slot_mismatch.is_none());

        // Expired handoff discards and returns None
        let mut slot_expired = Some(sample());
        assert!(
            take_matching_cart_handoff(&mut slot_expired, "t1:o1", now_ms + CART_HANDOFF_TTL_MS + 1)
                .is_none()
        );
        assert!(slot_expired.is_none());
    }

    #[test]
    fn dynamic_remote_permissions_include_kiosk_toggle_and_pin_exit() {
        assert!(DYNAMIC_REMOTE_OPERATIONAL_PERMISSIONS.contains(&"allow-set-kiosk-mode"));
        assert!(DYNAMIC_REMOTE_OPERATIONAL_PERMISSIONS.contains(&"allow-exit-app-with-pin"));
    }

    #[test]
    fn close_requested_blocks_without_pin_when_shortcut_guard_active() {
        let mut cfg = DesktopConfig::default();
        cfg.kiosk_mode = true;
        cfg.kiosk_shortcut_guard = true;
        // Close must be blocked even when PIN is not configured, and caller skips quit dispatch
        assert!(kiosk::should_block_close(&cfg, false, false));
        assert!(kiosk::should_block_close(&cfg, true, false));
        assert!(!kiosk::should_block_close(&cfg, false, true));
    }
}
