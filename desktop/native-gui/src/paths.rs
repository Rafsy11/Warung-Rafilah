use pos_core::config::CONFIG_FILE_NAME;
use std::fs::{self, File, OpenOptions};
use std::path::{Path, PathBuf};

pub const APP_IDENTIFIER: &str = "com.fahinex.pos";
pub const SQLITE_DB_FILE_NAME: &str = "fahinex-pos.db";
pub const SYNC_SESSION_FILE_NAME: &str = "sync-session.dat";
pub const SINGLE_INSTANCE_LOCK_FILE_NAME: &str = "fahinex-native.lock";
pub const RENDERER_SENTINEL_FILE_NAME: &str = "renderer-boot.sentinel";

#[derive(Debug, Clone)]
pub struct AppPaths {
    pub config_path: PathBuf,
    pub db_path: PathBuf,
    pub legacy_session_path: PathBuf,
    pub log_dir: PathBuf,
    pub lock_path: PathBuf,
    pub renderer_sentinel_path: PathBuf,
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
            lock_path: base_data_dir.join(SINGLE_INSTANCE_LOCK_FILE_NAME),
            renderer_sentinel_path: base_data_dir.join(RENDERER_SENTINEL_FILE_NAME),
        }
    }

    #[cfg(test)]
    pub fn in_temp_dir(root: PathBuf) -> Self {
        Self {
            config_path: root.join(CONFIG_FILE_NAME),
            db_path: root.join(SQLITE_DB_FILE_NAME),
            legacy_session_path: root.join(SYNC_SESSION_FILE_NAME),
            log_dir: root.join("logs"),
            lock_path: root.join(SINGLE_INSTANCE_LOCK_FILE_NAME),
            renderer_sentinel_path: root.join(RENDERER_SENTINEL_FILE_NAME),
        }
    }
}

/// Exclusive single-instance lock preventing two `fahinex-native` processes from
/// fighting over SQLite, serial ports, or HID barcode devices.
pub struct SingleInstanceGuard {
    _file: File,
    #[cfg(not(target_os = "windows"))]
    lock_path: PathBuf,
}

#[cfg(not(target_os = "windows"))]
impl Drop for SingleInstanceGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.lock_path);
    }
}

/// Acquires an OS-backed single-instance lock at `lock_path`.
/// On Windows, `share_mode(0)` is released atomically by the kernel on exit or crash.
pub fn acquire_single_instance_lock(lock_path: &Path) -> Result<SingleInstanceGuard, String> {
    if let Some(parent) = lock_path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|err| {
                format!(
                    "Gagal membuat direktori lock '{}': {err}",
                    parent.display()
                )
            })?;
        }
    }

    #[cfg(target_os = "windows")]
    {
        use std::io::Write;
        use std::os::windows::fs::OpenOptionsExt;

        let mut file = OpenOptions::new()
            .create(true)
            .read(true)
            .write(true)
            .share_mode(0)
            .open(lock_path)
            .map_err(|err| {
                if err.raw_os_error() == Some(32) || err.raw_os_error() == Some(33) {
                    "Fahinex POS Native sudah berjalan di jendela lain. Tutup instans lama sebelum membuka yang baru."
                        .to_string()
                } else {
                    format!(
                        "Gagal memperoleh lock single-instance '{}': {err}",
                        lock_path.display()
                    )
                }
            })?;
        let _ = file.set_len(0);
        let _ = write!(file, "{}", std::process::id());
        let _ = file.flush();
        Ok(SingleInstanceGuard { _file: file })
    }

    #[cfg(not(target_os = "windows"))]
    {
        use std::io::Write;

        let mut file = OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(lock_path)
            .map_err(|err| {
                if err.kind() == std::io::ErrorKind::AlreadyExists {
                    "Fahinex POS Native sudah berjalan di jendela lain. Hapus lock jika proses sebelumnya crash."
                        .to_string()
                } else {
                    format!(
                        "Gagal memperoleh lock single-instance '{}': {err}",
                        lock_path.display()
                    )
                }
            })?;
        let _ = write!(file, "{}", std::process::id());
        let _ = file.flush();
        Ok(SingleInstanceGuard {
            _file: file,
            lock_path: lock_path.to_path_buf(),
        })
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn single_instance_lock_blocks_second_holder_until_dropped() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("time")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "fahinex-native-lock-{}-{nanos}",
            std::process::id()
        ));
        let lock_path = dir.join(SINGLE_INSTANCE_LOCK_FILE_NAME);

        let guard1 = acquire_single_instance_lock(&lock_path).expect("first lock succeeds");
        assert!(
            acquire_single_instance_lock(&lock_path).is_err(),
            "second lock must fail while first guard is held"
        );
        drop(guard1);

        let guard2 = acquire_single_instance_lock(&lock_path)
            .expect("lock succeeds after previous guard is dropped");
        drop(guard2);
        let _ = fs::remove_dir_all(&dir);
    }
}
