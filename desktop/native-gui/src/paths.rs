use pos_core::config::CONFIG_FILE_NAME;
use std::path::PathBuf;

pub const APP_IDENTIFIER: &str = "com.fahinex.pos";
pub const SQLITE_DB_FILE_NAME: &str = "fahinex-pos.db";
pub const SYNC_SESSION_FILE_NAME: &str = "sync-session.dat";

#[derive(Debug, Clone)]
pub struct AppPaths {
    pub config_path: PathBuf,
    pub db_path: PathBuf,
    pub legacy_session_path: PathBuf,
    pub log_dir: PathBuf,
}

impl AppPaths {
    /// Resolves OS-native config, data, and log directories matching `com.fahinex.pos`.
    pub fn resolve() -> Self {
        let base_data_dir = resolve_os_data_dir().join(APP_IDENTIFIER);
        let base_log_dir = resolve_os_log_dir().join(APP_IDENTIFIER);

        #[cfg(target_os = "linux")]
        let config_path = pos_core::config::early_linux_config_path()
            .unwrap_or_else(|| base_data_dir.join(CONFIG_FILE_NAME));

        #[cfg(not(target_os = "linux"))]
        let config_path = base_data_dir.join(CONFIG_FILE_NAME);

        #[cfg(target_os = "windows")]
        let log_dir = base_log_dir.join("logs");

        #[cfg(not(target_os = "windows"))]
        let log_dir = base_log_dir;

        Self {
            config_path,
            db_path: base_data_dir.join(SQLITE_DB_FILE_NAME),
            legacy_session_path: base_data_dir.join(SYNC_SESSION_FILE_NAME),
            log_dir,
        }
    }

    #[cfg(test)]
    pub fn in_temp_dir(root: PathBuf) -> Self {
        Self {
            config_path: root.join(CONFIG_FILE_NAME),
            db_path: root.join(SQLITE_DB_FILE_NAME),
            legacy_session_path: root.join(SYNC_SESSION_FILE_NAME),
            log_dir: root.join("logs"),
        }
    }
}

fn resolve_os_data_dir() -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        if let Some(appdata) = std::env::var_os("APPDATA").filter(|v| !v.is_empty()) {
            return PathBuf::from(appdata);
        }
        if let Some(profile) = std::env::var_os("USERPROFILE").filter(|v| !v.is_empty()) {
            return PathBuf::from(profile).join("AppData").join("Roaming");
        }
    }

    #[cfg(target_os = "macos")]
    {
        if let Some(home) = std::env::var_os("HOME").filter(|v| !v.is_empty()) {
            return PathBuf::from(home)
                .join("Library")
                .join("Application Support");
        }
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        if let Some(xdg) = std::env::var_os("XDG_DATA_HOME").filter(|v| !v.is_empty()) {
            return PathBuf::from(xdg);
        }
        if let Some(home) = std::env::var_os("HOME").filter(|v| !v.is_empty()) {
            return PathBuf::from(home).join(".local").join("share");
        }
    }

    std::env::temp_dir()
}

fn resolve_os_log_dir() -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        if let Some(local_appdata) = std::env::var_os("LOCALAPPDATA").filter(|v| !v.is_empty()) {
            return PathBuf::from(local_appdata);
        }
    }

    #[cfg(target_os = "macos")]
    {
        if let Some(home) = std::env::var_os("HOME").filter(|v| !v.is_empty()) {
            return PathBuf::from(home).join("Library").join("Logs");
        }
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        if let Some(xdg) = std::env::var_os("XDG_STATE_HOME").filter(|v| !v.is_empty()) {
            return PathBuf::from(xdg);
        }
        if let Some(home) = std::env::var_os("HOME").filter(|v| !v.is_empty()) {
            return PathBuf::from(home).join(".local").join("state");
        }
    }

    resolve_os_data_dir()
}
