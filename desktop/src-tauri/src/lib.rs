mod config;
mod printer;
mod system;

use config::{DesktopConfig, CONFIG_FILE_NAME};
use printer::{NativePrintResult, NativePrinterOverride, NativePrintersResponse};
use serde::Serialize;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;
use system::SystemProfile;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::utils::config::BackgroundThrottlingPolicy;
use tauri::{AppHandle, Manager, State, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const MAIN_WINDOW_LABEL: &str = "main";
const WINDOW_WIDTH: f64 = 1280.0;
const WINDOW_HEIGHT: f64 = 800.0;
const WINDOW_MIN_WIDTH: f64 = 960.0;
const WINDOW_MIN_HEIGHT: f64 = 640.0;
const HEALTH_TIMEOUT: Duration = Duration::from_secs(4);
const TRAY_OPEN_ID: &str = "open";
const TRAY_SETTINGS_ID: &str = "settings";
const TRAY_QUIT_ID: &str = "quit";

#[cfg(target_os = "windows")]
const LOW_SPEC_WEBVIEW2_ARGS: &str =
    "--disable-gpu --disable-site-isolation-trials --enable-aggressive-domstorage-flushing";

struct AppState {
    config_path: PathBuf,
    config: Mutex<DesktopConfig>,
    profile: Mutex<SystemProfile>,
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

#[cfg(target_os = "linux")]
fn apply_linux_webkit_env() {
    if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }

    let initial_setting = config::early_linux_config_path()
        .map(|path| config::load_config_from_path(&path).low_spec_mode)
        .unwrap_or_default();
    let profile = system::collect_system_profile(initial_setting);

    if profile.low_spec_mode_active && std::env::var_os("WEBKIT_DISABLE_COMPOSITING_MODE").is_none() {
        std::env::set_var("WEBKIT_DISABLE_COMPOSITING_MODE", "1");
    }
}

fn setup_tray(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let open_item = MenuItem::with_id(app, TRAY_OPEN_ID, "Buka Fahinex POS", true, None::<&str>)?;
    let settings_item = MenuItem::with_id(
        app,
        TRAY_SETTINGS_ID,
        "Pengaturan Server Desktop",
        true,
        None::<&str>,
    )?;
    let quit_item = MenuItem::with_id(app, TRAY_QUIT_ID, "Keluar", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open_item, &settings_item, &quit_item])?;

    let mut tray_builder = TrayIconBuilder::new()
        .menu(&menu)
        .tooltip("Fahinex POS")
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            TRAY_OPEN_ID => focus_main_window(app),
            TRAY_SETTINGS_ID => {
                if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
                    let _ = navigate_window_to_launcher(&window);
                    let _ = window.unminimize();
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
            TRAY_QUIT_ID => app.exit(0),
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
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .setup(|app| {
            let config_dir = app.path().app_config_dir()?;
            let config_path = config_dir.join(CONFIG_FILE_NAME);
            let initial_config = config::load_config_from_path(&config_path);
            let initial_profile = system::collect_system_profile(initial_config.low_spec_mode);
            let low_spec_active = initial_profile.low_spec_mode_active;

            app.manage(AppState {
                config_path,
                config: Mutex::new(initial_config),
                profile: Mutex::new(initial_profile),
            });

            let builder = WebviewWindowBuilder::new(
                app,
                MAIN_WINDOW_LABEL,
                WebviewUrl::App("index.html".into()),
            )
            .title("Fahinex POS")
            .inner_size(WINDOW_WIDTH, WINDOW_HEIGHT)
            .min_inner_size(WINDOW_MIN_WIDTH, WINDOW_MIN_HEIGHT)
            .background_throttling(BackgroundThrottlingPolicy::Throttle);

            #[cfg(target_os = "windows")]
            let builder = if low_spec_active {
                builder.additional_browser_args(LOW_SPEC_WEBVIEW2_ARGS)
            } else {
                builder
            };

            #[cfg(not(target_os = "windows"))]
            let _ = low_spec_active;

            builder.build()?;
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
        ])
        .run(tauri::generate_context!())
        .expect("error while running Fahinex POS desktop application");
}
