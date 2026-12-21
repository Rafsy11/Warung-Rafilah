mod config;
mod kiosk;
mod offline_catalog;
mod offline_sync;
mod outbox;
mod printer;
mod sqlite_wal;
mod system;
mod updater;

use config::{DesktopConfig, CONFIG_FILE_NAME};
use kiosk::KioskState;
use offline_catalog::{
    LocalDiscountInput, LocalDiscountRecord, LocalProductInput, LocalProductRecord,
    LocalScopeInput, OfflineBootstrapPayload, OfflineCashCheckoutInput, OfflineCashCheckoutResult,
    OfflineCatalogStore,
};
use offline_sync::{OfflineSyncEngine, OfflineSyncLoginResult, OfflineSyncReport};
use outbox::{
    OutboxEnqueueInput, OutboxEntryRecord, OutboxStore, OutboxSummary, SYNCED_MAX_ROWS_PER_SCOPE,
    SYNCED_RETENTION_DAYS,
};
use printer::{NativePrintResult, NativePrinterOverride, NativePrintersResponse};
use serde::Serialize;
use sqlite_wal::SqliteWalDb;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use system::SystemProfile;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::utils::config::BackgroundThrottlingPolicy;
use tauri::{
    AppHandle, Manager, State, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};
use updater::{UpdateCheckResult, UpdateInstallResult};

const MAIN_WINDOW_LABEL: &str = "main";
const SQLITE_DB_FILE_NAME: &str = "fahinex-pos.db";
const SYNC_SESSION_FILE_NAME: &str = "sync-session.dat";
const WINDOW_WIDTH: f64 = 1280.0;
const WINDOW_HEIGHT: f64 = 800.0;
const WINDOW_MIN_WIDTH: f64 = 960.0;
const WINDOW_MIN_HEIGHT: f64 = 640.0;
const HEALTH_TIMEOUT: Duration = Duration::from_secs(4);
const TRAY_OPEN_ID: &str = "open";
const TRAY_KIOSK_ID: &str = "toggle_kiosk";
const TRAY_SETTINGS_ID: &str = "settings";
const TRAY_QUIT_ID: &str = "quit";

#[cfg(target_os = "windows")]
const LOW_SPEC_WEBVIEW2_ARGS: &str =
    "--disable-gpu --disable-site-isolation-trials --enable-aggressive-domstorage-flushing";

pub(crate) struct AppState {
    pub(crate) config_path: PathBuf,
    pub(crate) config: Mutex<DesktopConfig>,
    pub(crate) profile: Mutex<SystemProfile>,
    #[allow(dead_code)]
    pub(crate) db: SqliteWalDb,
    pub(crate) outbox: OutboxStore,
    pub(crate) catalog: OfflineCatalogStore,
    pub(crate) sync: OfflineSyncEngine,
    pub(crate) app_exiting: AtomicBool,
}

#[derive(Debug, Clone, Serialize)]
struct ServerHealthResult {
    ok: bool,
    status: u16,
    message: String,
}

fn launcher_setup_url() -> Result<Url, String> {
    #[cfg(target_os = "windows")]
    let raw = "http://tauri.localhost/index.html?setup=1";

    #[cfg(not(target_os = "windows"))]
    let raw = "tauri://localhost/index.html?setup=1";

    Url::parse(raw).map_err(|err| format!("Gagal menyusun URL launcher desktop: {err}"))
}

fn focus_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn navigate_window_to_launcher(window: &WebviewWindow) -> Result<(), String> {
    let url = launcher_setup_url()?;
    window
        .navigate(url)
        .map_err(|err| format!("Gagal membuka pengaturan server desktop: {err}"))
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

#[tauri::command]
fn get_desktop_config(state: State<'_, AppState>) -> Result<DesktopConfig, String> {
    state
        .config
        .lock()
        .map(|cfg| cfg.clone())
        .map_err(|_| "Gagal mengunci state konfigurasi desktop.".to_string())
}

#[tauri::command]
fn save_desktop_config(
    config: DesktopConfig,
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<DesktopConfig, String> {
    let saved = config::save_config_to_path(&state.config_path, &config)?;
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

    let _ = kiosk::apply_kiosk_to_window(&window, &saved);

    Ok(saved)
}

#[tauri::command]
async fn check_server_health(server_url: String) -> Result<ServerHealthResult, String> {
    let normalized = config::validate_and_normalize_server_url(&server_url)?;
    let health_url = format!("{normalized}/api/health");

    tauri::async_runtime::spawn_blocking(move || {
        let agent = ureq::AgentBuilder::new()
            .timeout_connect(HEALTH_TIMEOUT)
            .timeout_read(HEALTH_TIMEOUT)
            .timeout_write(HEALTH_TIMEOUT)
            .timeout(HEALTH_TIMEOUT)
            .build();

        match agent.get(&health_url).call() {
            Ok(resp) => {
                let status = resp.status();
                Ok(ServerHealthResult {
                    ok: (200..300).contains(&status),
                    status,
                    message: format!("Server aktif (HTTP {status})."),
                })
            }
            Err(ureq::Error::Status(status, _)) => Ok(ServerHealthResult {
                ok: false,
                status,
                message: format!("Server merespons HTTP {status}."),
            }),
            Err(ureq::Error::Transport(err)) => Ok(ServerHealthResult {
                ok: false,
                status: 0,
                message: format!("Tidak dapat terhubung ke server: {err}"),
            }),
        }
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
fn open_desktop_launcher(window: WebviewWindow) -> Result<(), String> {
    navigate_window_to_launcher(&window)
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
    Ok(kiosk::state_from_config(&cfg, is_fullscreen))
}

#[tauri::command]
fn set_kiosk_mode(
    enabled: bool,
    always_on_top: Option<bool>,
    hide_decorations: Option<bool>,
    shortcut_guard: Option<bool>,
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

    kiosk::apply_kiosk_to_window(&window, &saved)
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

#[tauri::command]
async fn offline_list_discounts(
    scope_key: String,
    state: State<'_, AppState>,
) -> Result<Vec<LocalDiscountRecord>, String> {
    let catalog = state.catalog.clone();
    tauri::async_runtime::spawn_blocking(move || catalog.list_discounts(&scope_key))
        .await
        .map_err(|err| format!("Task offline_list_discounts gagal: {err}"))?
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
async fn offline_sync_logout(state: State<'_, AppState>) -> Result<(), String> {
    let sync = state.sync.clone();
    tauri::async_runtime::spawn_blocking(move || sync.logout())
        .await
        .map_err(|err| format!("Task offline_sync_logout gagal: {err}"))?
}

#[tauri::command]
async fn offline_sync_now(
    scope_key: Option<String>,
    state: State<'_, AppState>,
) -> Result<OfflineSyncReport, String> {
    let server_url = state
        .config
        .lock()
        .map(|cfg| cfg.server_url.clone())
        .map_err(|_| "Gagal membaca konfigurasi server desktop.".to_string())?;
    let sync = state.sync.clone();
    tauri::async_runtime::spawn_blocking(move || {
        sync.sync_now(&server_url, scope_key.as_deref())
    })
    .await
    .map_err(|err| format!("Task offline_sync_now gagal: {err}"))?
}

#[tauri::command]
async fn offline_open_shift(
    starting_cash: f64,
    state: State<'_, AppState>,
) -> Result<serde_json::Value, String> {
    let server_url = state
        .config
        .lock()
        .map(|cfg| cfg.server_url.clone())
        .map_err(|_| "Gagal membaca konfigurasi server desktop.".to_string())?;
    let sync = state.sync.clone();
    tauri::async_runtime::spawn_blocking(move || sync.open_shift(&server_url, starting_cash))
        .await
        .map_err(|err| format!("Task offline_open_shift gagal: {err}"))?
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
    let kiosk_item = MenuItem::with_id(
        app,
        TRAY_KIOSK_ID,
        "Toggle Mode Kiosk / Layar Penuh",
        true,
        None::<&str>,
    )?;
    let settings_item = MenuItem::with_id(
        app,
        TRAY_SETTINGS_ID,
        "Pengaturan Server Desktop",
        true,
        None::<&str>,
    )?;
    let quit_item = MenuItem::with_id(app, TRAY_QUIT_ID, "Keluar", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open_item, &kiosk_item, &settings_item, &quit_item])?;

    let mut tray_builder = TrayIconBuilder::new()
        .menu(&menu)
        .tooltip("Fahinex POS")
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            TRAY_OPEN_ID => focus_main_window(app),
            TRAY_KIOSK_ID => {
                if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
                    let state = app.state::<AppState>();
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
                            let _ = kiosk::apply_kiosk_to_window(&window, &saved);
                        }
                    }
                    let _ = window.unminimize();
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
            TRAY_SETTINGS_ID => {
                if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
                    let _ = navigate_window_to_launcher(&window);
                    let _ = window.unminimize();
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
            TRAY_QUIT_ID => {
                let state = app.state::<AppState>();
                state.app_exiting.store(true, Ordering::SeqCst);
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
            if let WindowEvent::CloseRequested { api, .. } = event {
                let state = window.app_handle().state::<AppState>();
                let exiting = state.app_exiting.load(Ordering::SeqCst);
                let should_block = state
                    .config
                    .lock()
                    .map(|cfg| kiosk::should_block_close(&cfg, exiting))
                    .unwrap_or(false);
                if should_block {
                    api.prevent_close();
                }
            }
        })
        .setup(|app| {
            let config_dir = app.path().app_config_dir()?;
            let config_path = config_dir.join(CONFIG_FILE_NAME);
            let initial_config = config::load_config_from_path(&config_path);
            let initial_profile = system::collect_system_profile(initial_config.low_spec_mode);
            let low_spec_active = initial_profile.low_spec_mode_active;
            let initial_guard = kiosk::is_guard_active(&initial_config);

            let data_dir = app.path().app_data_dir()?;
            let db_path = data_dir.join(SQLITE_DB_FILE_NAME);
            let session_path = data_dir.join(SYNC_SESSION_FILE_NAME);
            let db = SqliteWalDb::open(&db_path)
                .map_err(|err| std::io::Error::new(std::io::ErrorKind::Other, err))?;
            let outbox = OutboxStore::new(db.clone());
            if let Err(err) = outbox.recover_interrupted_syncing() {
                eprintln!("[fahinex-desktop] outbox syncing recovery warning: {err}");
            }
            if let Err(err) = outbox.prune_synced(SYNCED_RETENTION_DAYS, SYNCED_MAX_ROWS_PER_SCOPE)
            {
                eprintln!("[fahinex-desktop] outbox prune warning: {err}");
            }
            if let Err(err) = db.checkpoint_truncate() {
                eprintln!("[fahinex-desktop] sqlite checkpoint warning: {err}");
            }

            let catalog = OfflineCatalogStore::new(db.clone(), outbox.clone());
            let sync = OfflineSyncEngine::new(catalog.clone(), session_path);
            let sync_for_bg = sync.clone();

            let config_for_window = initial_config.clone();
            app.manage(AppState {
                config_path,
                config: Mutex::new(initial_config),
                profile: Mutex::new(initial_profile),
                db,
                outbox,
                catalog,
                sync,
                app_exiting: AtomicBool::new(false),
            });

            let app_handle_url = app.handle().clone();
            let app_handle_exit = app.handle().clone();
            offline_sync::spawn_background_sync_thread(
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

            let builder = WebviewWindowBuilder::new(
                app,
                MAIN_WINDOW_LABEL,
                WebviewUrl::App("index.html".into()),
            )
            .title("Fahinex POS")
            .inner_size(WINDOW_WIDTH, WINDOW_HEIGHT)
            .min_inner_size(WINDOW_MIN_WIDTH, WINDOW_MIN_HEIGHT)
            .background_throttling(BackgroundThrottlingPolicy::Throttle)
            .initialization_script(&kiosk::kiosk_initialization_script(initial_guard));

            #[cfg(target_os = "windows")]
            let builder = if low_spec_active {
                builder.additional_browser_args(LOW_SPEC_WEBVIEW2_ARGS)
            } else {
                builder
            };

            #[cfg(not(target_os = "windows"))]
            let _ = low_spec_active;

            let window = builder.build()?;
            if let Err(err) = kiosk::apply_kiosk_to_window(&window, &config_for_window) {
                eprintln!("[fahinex-desktop] kiosk startup apply warning: {err}");
            }
            setup_tray(app)?;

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
            offline_get_bootstrap,
            offline_cache_snapshot,
            offline_search_products,
            offline_lookup_barcode,
            offline_list_discounts,
            offline_checkout_cash,
            offline_sync_login,
            offline_sync_logout,
            offline_sync_now,
            offline_open_shift,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Fahinex POS desktop application");
}
