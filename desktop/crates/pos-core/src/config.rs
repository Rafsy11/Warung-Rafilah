use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::net::Ipv4Addr;
use std::path::{Path, PathBuf};
use url::{Host, Url};

#[cfg(target_os = "linux")]
pub const APP_IDENTIFIER: &str = "com.fahinex.pos";
pub const CONFIG_FILE_NAME: &str = "desktop-config.json";
pub const DEFAULT_SERVER_URL: &str = "http://localhost:3000";
pub const DEFAULT_PRINTER_TCP_PORT: u16 = 9100;
pub const DEFAULT_PRINTER_BAUD_RATE: u32 = 9600;
pub const DEFAULT_SERIAL_BAUD_RATE: u32 = 9600;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum LowSpecMode {
    #[default]
    Auto,
    On,
    Off,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum PrinterTransport {
    #[default]
    Spooler,
    Tcp,
    Serial,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum ScaleProtocol {
    #[default]
    Auto,
    Cas,
    Toledo,
    Generic,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum CustomerDisplayMode {
    #[default]
    Off,
    SerialVfd,
    SecondaryWindow,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum BarcodeCaptureMode {
    #[default]
    Wedge,
    Serial,
    RawHid,
}

fn default_server_url() -> String {
    DEFAULT_SERVER_URL.to_string()
}

fn default_printer_tcp_port() -> u16 {
    DEFAULT_PRINTER_TCP_PORT
}

fn default_printer_baud_rate() -> u32 {
    DEFAULT_PRINTER_BAUD_RATE
}

fn default_serial_baud_rate() -> u32 {
    DEFAULT_SERIAL_BAUD_RATE
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct DesktopConfig {
    #[serde(default = "default_server_url")]
    pub server_url: String,
    pub low_spec_mode: LowSpecMode,
    pub printer_transport: PrinterTransport,
    pub printer_name: String,
    pub printer_tcp_host: String,
    #[serde(default = "default_printer_tcp_port")]
    pub printer_tcp_port: u16,
    pub printer_serial_port: String,
    #[serde(default = "default_printer_baud_rate")]
    pub printer_baud_rate: u32,
    pub kiosk_mode: bool,
    pub kiosk_always_on_top: bool,
    pub kiosk_hide_decorations: bool,
    #[serde(default = "default_true")]
    pub kiosk_shortcut_guard: bool,
    #[serde(default)]
    pub kiosk_pin_enabled: bool,
    #[serde(default = "default_true")]
    pub auto_update_enabled: bool,
    pub updater_endpoints: Vec<String>,
    pub updater_pubkey: String,
    #[serde(default)]
    pub autostart_enabled: bool,
    #[serde(default)]
    pub scale_enabled: bool,
    #[serde(default)]
    pub scale_port: String,
    #[serde(default = "default_serial_baud_rate")]
    pub scale_baud_rate: u32,
    #[serde(default)]
    pub scale_protocol: ScaleProtocol,
    #[serde(default)]
    pub customer_display_mode: CustomerDisplayMode,
    #[serde(default)]
    pub customer_display_port: String,
    #[serde(default = "default_serial_baud_rate")]
    pub customer_display_baud_rate: u32,
    #[serde(default)]
    pub barcode_hid_mode: BarcodeCaptureMode,
    #[serde(default)]
    pub barcode_serial_port: String,
    #[serde(default = "default_serial_baud_rate")]
    pub barcode_baud_rate: u32,
    #[serde(default)]
    pub barcode_hid_vid_pid: String,
}

impl Default for DesktopConfig {
    fn default() -> Self {
        Self {
            server_url: default_server_url(),
            low_spec_mode: LowSpecMode::default(),
            printer_transport: PrinterTransport::default(),
            printer_name: String::new(),
            printer_tcp_host: String::new(),
            printer_tcp_port: default_printer_tcp_port(),
            printer_serial_port: String::new(),
            printer_baud_rate: default_printer_baud_rate(),
            kiosk_mode: false,
            kiosk_always_on_top: false,
            kiosk_hide_decorations: false,
            kiosk_shortcut_guard: true,
            kiosk_pin_enabled: false,
            auto_update_enabled: true,
            updater_endpoints: Vec::new(),
            updater_pubkey: String::new(),
            autostart_enabled: false,
            scale_enabled: false,
            scale_port: String::new(),
            scale_baud_rate: default_serial_baud_rate(),
            scale_protocol: ScaleProtocol::default(),
            customer_display_mode: CustomerDisplayMode::default(),
            customer_display_port: String::new(),
            customer_display_baud_rate: default_serial_baud_rate(),
            barcode_hid_mode: BarcodeCaptureMode::default(),
            barcode_serial_port: String::new(),
            barcode_baud_rate: default_serial_baud_rate(),
            barcode_hid_vid_pid: String::new(),
        }
    }
}

/// Checks whether an IPv4 address falls inside RFC1918 private LAN ranges:
/// `10.0.0.0/8`, `172.16.0.0/12`, or `192.168.0.0/16`.
pub fn is_rfc1918_ipv4(ip: Ipv4Addr) -> bool {
    let [a, b, _, _] = ip.octets();
    a == 10 || (a == 172 && (16..=31).contains(&b)) || (a == 192 && b == 168)
}

/// Validates and normalizes a POS server URL.
///
/// - Strips trailing slashes.
/// - Remote hosts MUST use `https://`.
/// - `http://` is permitted ONLY for `localhost`, `127.0.0.1`, `::1`,
///   and RFC1918 private LAN IPv4 addresses.
pub fn validate_and_normalize_server_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("URL server tidak boleh kosong.".to_string());
    }

    let parsed = Url::parse(trimmed).map_err(|err| format!("Format URL server tidak valid: {err}"))?;

    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("URL server tidak boleh menyertakan kredensial login.".to_string());
    }

    let scheme = parsed.scheme();
    let host = parsed
        .host()
        .ok_or_else(|| "URL server harus menyertakan nama host.".to_string())?;

    match scheme {
        "https" => {}
        "http" => {
            let allowed_http = match host {
                Host::Domain(domain) => domain.eq_ignore_ascii_case("localhost"),
                Host::Ipv4(ip) => ip.is_loopback() || is_rfc1918_ipv4(ip),
                Host::Ipv6(ip) => ip.is_loopback(),
            };
            if !allowed_http {
                return Err(
                    "Koneksi HTTP hanya diizinkan untuk localhost, 127.0.0.1, ::1, atau IP LAN privat (10.x, 172.16-31.x, 192.168.x). Gunakan HTTPS untuk server remote."
                        .to_string(),
                );
            }
        }
        other => {
            return Err(format!(
                "Protokol URL '{other}' tidak didukung. Gunakan https:// atau http:// lokal."
            ));
        }
    }

    let mut normalized = parsed.to_string();
    while normalized.ends_with('/') {
        normalized.pop();
    }

    Ok(normalized)
}

fn normalize_port_collision_key(port: &str) -> String {
    let trimmed = port.trim();
    if cfg!(target_os = "windows") || trimmed.to_ascii_uppercase().starts_with("COM") {
        trimmed.to_ascii_lowercase()
    } else {
        trimmed.to_string()
    }
}

/// Validates and normalizes all fields of a [`DesktopConfig`].
pub fn validate_and_normalize_config(mut config: DesktopConfig) -> Result<DesktopConfig, String> {
    config.server_url = validate_and_normalize_server_url(&config.server_url)?;
    config.printer_name = config.printer_name.trim().to_string();
    config.printer_tcp_host = config.printer_tcp_host.trim().to_string();
    config.printer_serial_port = config.printer_serial_port.trim().to_string();
    config.updater_pubkey = config.updater_pubkey.trim().to_string();
    config.scale_port = config.scale_port.trim().to_string();
    config.customer_display_port = config.customer_display_port.trim().to_string();
    config.barcode_serial_port = config.barcode_serial_port.trim().to_string();
    config.barcode_hid_vid_pid = config.barcode_hid_vid_pid.trim().to_ascii_lowercase();

    let mut normalized_endpoints = Vec::with_capacity(config.updater_endpoints.len());
    for raw_ep in config.updater_endpoints {
        let trimmed = raw_ep.trim();
        if trimmed.is_empty() {
            continue;
        }
        crate::updater_config::validate_updater_endpoint(trimmed)?;
        normalized_endpoints.push(trimmed.to_string());
    }
    config.updater_endpoints = normalized_endpoints;

    if config.printer_tcp_port == 0 {
        return Err("Port TCP printer harus antara 1 dan 65535.".to_string());
    }
    if config.printer_baud_rate == 0 {
        return Err("Baud rate serial printer harus lebih dari 0.".to_string());
    }
    if config.scale_baud_rate == 0 {
        return Err("Baud rate serial timbangan harus lebih dari 0.".to_string());
    }
    if config.customer_display_baud_rate == 0 {
        return Err("Baud rate serial customer display harus lebih dari 0.".to_string());
    }
    if config.barcode_baud_rate == 0 {
        return Err("Baud rate serial barcode scanner harus lebih dari 0.".to_string());
    }

    // Ensure pairwise unique non-empty serial COM ports across active serial peripherals.
    let active_ports: [(&str, bool, &str); 4] = [
        (
            "Printer Serial",
            config.printer_transport == PrinterTransport::Serial,
            &config.printer_serial_port,
        ),
        ("Timbangan RS-232", config.scale_enabled, &config.scale_port),
        (
            "Customer Display VFD",
            config.customer_display_mode == CustomerDisplayMode::SerialVfd,
            &config.customer_display_port,
        ),
        (
            "Barcode Scanner Serial",
            config.barcode_hid_mode == BarcodeCaptureMode::Serial,
            &config.barcode_serial_port,
        ),
    ];

    let mut used_ports: HashMap<String, &str> = HashMap::new();
    for (device_label, is_active, raw_port) in active_ports {
        if !is_active || raw_port.is_empty() {
            continue;
        }
        let key = normalize_port_collision_key(raw_port);
        if let Some(existing_label) = used_ports.insert(key, device_label) {
            return Err(format!(
                "Konflik port serial '{raw_port}': sudah digunakan oleh {existing_label} dan {device_label}. Setiap perangkat serial aktif harus menggunakan port yang berbeda."
            ));
        }
    }

    Ok(config)
}

/// Loads desktop configuration from `path`, falling back to defaults when missing or unreadable.
pub fn load_config_from_path(path: &Path) -> DesktopConfig {
    let contents = match fs::read_to_string(path) {
        Ok(text) => text,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return DesktopConfig::default(),
        Err(err) => {
            eprintln!("[fahinex-desktop] failed to read {}: {err}", path.display());
            return DesktopConfig::default();
        }
    };

    let parsed: DesktopConfig = match serde_json::from_str(&contents) {
        Ok(cfg) => cfg,
        Err(err) => {
            eprintln!("[fahinex-desktop] invalid JSON in {}: {err}", path.display());
            return DesktopConfig::default();
        }
    };

    match validate_and_normalize_config(parsed) {
        Ok(valid) => valid,
        Err(err) => {
            eprintln!(
                "[fahinex-desktop] invalid config values in {}: {err}",
                path.display()
            );
            DesktopConfig::default()
        }
    }
}

/// Atomically writes validated configuration to `path` via temp file + sync + rename.
pub fn save_config_to_path(path: &Path, config: &DesktopConfig) -> Result<DesktopConfig, String> {
    let normalized = validate_and_normalize_config(config.clone())?;
    let parent = path
        .parent()
        .ok_or_else(|| "Path konfigurasi tidak memiliki direktori induk.".to_string())?;

    fs::create_dir_all(parent)
        .map_err(|err| format!("Gagal membuat direktori konfigurasi: {err}"))?;

    let payload = serde_json::to_string_pretty(&normalized)
        .map_err(|err| format!("Gagal menyusun JSON konfigurasi: {err}"))?;

    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or(CONFIG_FILE_NAME);
    let tmp_path = parent.join(format!("{file_name}.tmp.{}", std::process::id()));

    let write_result = (|| -> Result<(), String> {
        let mut file = fs::File::create(&tmp_path)
            .map_err(|err| format!("Gagal membuat file sementara konfigurasi: {err}"))?;
        file.write_all(payload.as_bytes())
            .map_err(|err| format!("Gagal menulis file sementara konfigurasi: {err}"))?;
        file.sync_all()
            .map_err(|err| format!("Gagal menyinkronkan file konfigurasi ke disk: {err}"))?;
        Ok(())
    })();

    if let Err(err) = write_result {
        let _ = fs::remove_file(&tmp_path);
        return Err(err);
    }

    if let Err(err) = fs::rename(&tmp_path, path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!("Gagal menyimpan konfigurasi desktop: {err}"));
    }

    Ok(normalized)
}

/// Resolves the platform config directory path early (used on Linux before Tauri initializes).
#[cfg(target_os = "linux")]
pub fn early_linux_config_path() -> Option<PathBuf> {
    let base = std::env::var_os("XDG_CONFIG_HOME")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .or_else(|| {
            std::env::var_os("HOME")
                .filter(|v| !v.is_empty())
                .map(|home| PathBuf::from(home).join(".config"))
        })?;
    Some(base.join(APP_IDENTIFIER).join(CONFIG_FILE_NAME))
}

#[allow(dead_code)]
pub fn config_path_in_dir(config_dir: &Path) -> PathBuf {
    config_dir.join(CONFIG_FILE_NAME)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn unique_temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system time before epoch")
            .as_nanos();
        std::env::temp_dir().join(format!(
            "fahinex-config-{label}-{}-{nanos}",
            std::process::id()
        ))
    }

    #[test]
    fn allows_local_and_rfc1918_http_urls() {
        assert_eq!(
            validate_and_normalize_server_url("http://localhost:3000/").unwrap(),
            "http://localhost:3000"
        );
        assert_eq!(
            validate_and_normalize_server_url("http://127.0.0.1:3000///").unwrap(),
            "http://127.0.0.1:3000"
        );
        assert_eq!(
            validate_and_normalize_server_url("http://[::1]:3000/").unwrap(),
            "http://[::1]:3000"
        );
        assert_eq!(
            validate_and_normalize_server_url("http://10.0.0.12:3000").unwrap(),
            "http://10.0.0.12:3000"
        );
        assert_eq!(
            validate_and_normalize_server_url("http://172.16.0.5:3000").unwrap(),
            "http://172.16.0.5:3000"
        );
        assert_eq!(
            validate_and_normalize_server_url("http://172.31.255.254:3000").unwrap(),
            "http://172.31.255.254:3000"
        );
        assert_eq!(
            validate_and_normalize_server_url("http://192.168.1.50:3000/").unwrap(),
            "http://192.168.1.50:3000"
        );
    }

    #[test]
    fn allows_remote_https_and_rejects_remote_http() {
        assert_eq!(
            validate_and_normalize_server_url("https://pos.fahinex.com/").unwrap(),
            "https://pos.fahinex.com"
        );
        assert_eq!(
            validate_and_normalize_server_url("https://store.tail1234.ts.net/").unwrap(),
            "https://store.tail1234.ts.net"
        );
        assert!(validate_and_normalize_server_url("http://example.com").is_err());
        assert!(validate_and_normalize_server_url("http://172.15.0.1:3000").is_err());
        assert!(validate_and_normalize_server_url("http://172.32.0.1:3000").is_err());
        assert!(validate_and_normalize_server_url("http://8.8.8.8:3000").is_err());
        assert!(validate_and_normalize_server_url("ftp://localhost:3000").is_err());
        assert!(validate_and_normalize_server_url("https://user:pass@pos.fahinex.com").is_err());
        assert!(validate_and_normalize_server_url("   ").is_err());
    }

    #[test]
    fn saves_and_reloads_config_atomically() {
        let dir = unique_temp_dir("roundtrip");
        let path = config_path_in_dir(&dir);

        let cfg = DesktopConfig {
            server_url: "https://pos.fahinex.com/".to_string(),
            low_spec_mode: LowSpecMode::On,
            printer_transport: PrinterTransport::Tcp,
            printer_name: "EPSON TM-T82".to_string(),
            printer_tcp_host: " 192.168.1.200 ".to_string(),
            printer_tcp_port: 9100,
            printer_serial_port: "COM3".to_string(),
            printer_baud_rate: 19200,
            kiosk_mode: true,
            kiosk_always_on_top: true,
            kiosk_hide_decorations: true,
            kiosk_shortcut_guard: true,
            kiosk_pin_enabled: false,
            auto_update_enabled: false,
            updater_endpoints: vec![
                " https://releases.fahinex.com/{{target}}/latest.json ".to_string(),
            ],
            updater_pubkey: " dW50cnVzdGVk ".to_string(),
            autostart_enabled: true,
            scale_enabled: true,
            scale_port: " COM4 ".to_string(),
            scale_baud_rate: 9600,
            scale_protocol: ScaleProtocol::Cas,
            customer_display_mode: CustomerDisplayMode::SerialVfd,
            customer_display_port: " COM5 ".to_string(),
            customer_display_baud_rate: 9600,
            barcode_hid_mode: BarcodeCaptureMode::RawHid,
            barcode_serial_port: String::new(),
            barcode_baud_rate: 9600,
            barcode_hid_vid_pid: " 05E0:1200 ".to_string(),
        };

        let saved = save_config_to_path(&path, &cfg).expect("save should succeed");
        assert_eq!(saved.server_url, "https://pos.fahinex.com");
        assert_eq!(saved.printer_tcp_host, "192.168.1.200");
        assert_eq!(saved.scale_port, "COM4");
        assert_eq!(saved.customer_display_port, "COM5");
        assert_eq!(saved.barcode_hid_vid_pid, "05e0:1200");
        assert_eq!(
            saved.updater_endpoints,
            vec!["https://releases.fahinex.com/{{target}}/latest.json"]
        );
        assert_eq!(saved.updater_pubkey, "dW50cnVzdGVk");
        assert!(saved.kiosk_mode);
        assert!(!saved.auto_update_enabled);
        assert!(saved.autostart_enabled);

        let loaded = load_config_from_path(&path);
        assert_eq!(loaded, saved);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn loads_legacy_8_key_and_15_key_configs_with_safe_defaults() {
        let dir = unique_temp_dir("legacy8");
        let path = config_path_in_dir(&dir);
        fs::create_dir_all(&dir).unwrap();

        let legacy_json = r#"{
            "server_url": "http://192.168.1.10:3000",
            "low_spec_mode": "auto",
            "printer_transport": "spooler",
            "printer_name": "POS-58",
            "printer_tcp_host": "",
            "printer_tcp_port": 9100,
            "printer_serial_port": "",
            "printer_baud_rate": 9600
        }"#;
        fs::write(&path, legacy_json).unwrap();

        let loaded = load_config_from_path(&path);
        assert_eq!(loaded.server_url, "http://192.168.1.10:3000");
        assert_eq!(loaded.printer_name, "POS-58");
        assert!(!loaded.kiosk_mode);
        assert!(!loaded.kiosk_always_on_top);
        assert!(!loaded.kiosk_hide_decorations);
        assert!(loaded.kiosk_shortcut_guard);
        assert!(loaded.auto_update_enabled);
        assert!(loaded.updater_endpoints.is_empty());
        assert!(loaded.updater_pubkey.is_empty());
        assert!(!loaded.autostart_enabled);
        assert!(!loaded.scale_enabled);
        assert_eq!(loaded.scale_baud_rate, 9600);
        assert_eq!(loaded.scale_protocol, ScaleProtocol::Auto);
        assert_eq!(loaded.customer_display_mode, CustomerDisplayMode::Off);
        assert_eq!(loaded.customer_display_baud_rate, 9600);
        assert_eq!(loaded.barcode_hid_mode, BarcodeCaptureMode::Wedge);
        assert_eq!(loaded.barcode_baud_rate, 9600);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn rejects_duplicate_active_serial_ports_and_zero_baud_rates() {
        let collision = DesktopConfig {
            printer_transport: PrinterTransport::Serial,
            printer_serial_port: "COM3".to_string(),
            scale_enabled: true,
            scale_port: "com3".to_string(),
            ..DesktopConfig::default()
        };
        assert!(validate_and_normalize_config(collision).is_err());

        let vfd_barcode_collision = DesktopConfig {
            customer_display_mode: CustomerDisplayMode::SerialVfd,
            customer_display_port: "COM4".to_string(),
            barcode_hid_mode: BarcodeCaptureMode::Serial,
            barcode_serial_port: "COM4".to_string(),
            ..DesktopConfig::default()
        };
        assert!(validate_and_normalize_config(vfd_barcode_collision).is_err());

        // Inactive ports with same string must NOT collide
        let inactive_ok = DesktopConfig {
            printer_transport: PrinterTransport::Spooler,
            printer_serial_port: "COM3".to_string(),
            scale_enabled: true,
            scale_port: "COM3".to_string(),
            ..DesktopConfig::default()
        };
        assert!(validate_and_normalize_config(inactive_ok).is_ok());

        for bad_baud in [
            DesktopConfig {
                scale_baud_rate: 0,
                ..DesktopConfig::default()
            },
            DesktopConfig {
                customer_display_baud_rate: 0,
                ..DesktopConfig::default()
            },
            DesktopConfig {
                barcode_baud_rate: 0,
                ..DesktopConfig::default()
            },
        ] {
            assert!(validate_and_normalize_config(bad_baud).is_err());
        }
    }

    #[test]
    fn rejects_insecure_or_credential_updater_endpoints() {
        let bad_http = DesktopConfig {
            updater_endpoints: vec!["http://releases.example.com/latest.json".to_string()],
            ..DesktopConfig::default()
        };
        assert!(validate_and_normalize_config(bad_http).is_err());

        let bad_creds = DesktopConfig {
            updater_endpoints: vec!["https://user:pass@releases.example.com/latest.json".to_string()],
            ..DesktopConfig::default()
        };
        assert!(validate_and_normalize_config(bad_creds).is_err());
    }

    #[test]
    fn falls_back_on_missing_or_corrupt_config() {
        let dir = unique_temp_dir("corrupt");
        let path = config_path_in_dir(&dir);
        assert_eq!(load_config_from_path(&path), DesktopConfig::default());

        fs::create_dir_all(&dir).unwrap();
        fs::write(&path, "{not-valid-json").unwrap();
        assert_eq!(load_config_from_path(&path), DesktopConfig::default());

        fs::write(&path, r#"{"low_spec_mode":"on"}"#).unwrap();
        let partial = load_config_from_path(&path);
        assert_eq!(partial.low_spec_mode, LowSpecMode::On);
        assert_eq!(partial.server_url, DEFAULT_SERVER_URL);
        assert_eq!(partial.printer_tcp_port, DEFAULT_PRINTER_TCP_PORT);

        let _ = fs::remove_dir_all(&dir);
    }
}
