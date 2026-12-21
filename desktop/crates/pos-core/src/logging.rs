use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

pub const LOG_FILE_NAME: &str = "fahinex-pos.log";
pub const MAX_LOG_FILE_BYTES: u64 = 2 * 1024 * 1024; // 2 MB
pub const MAX_ROTATED_FILES: usize = 5;
const DEFAULT_DIAGNOSTICS_LINES: usize = 120;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LogDiagnostics {
    pub log_dir: String,
    pub active_log_path: String,
    pub active_log_bytes: u64,
    pub recent_lines: Vec<String>,
    pub crash_files: Vec<String>,
}

#[derive(Debug)]
struct LoggerInner {
    log_dir: PathBuf,
    max_bytes: u64,
    max_files: usize,
}

/// Thread-safe rotating file logger (`2 MB x 5` by default) with panic crash-dump writer.
#[derive(Debug, Clone)]
pub struct RotatingFileLogger {
    inner: Arc<Mutex<LoggerInner>>,
}

impl RotatingFileLogger {
    pub fn with_defaults(log_dir: PathBuf) -> Result<Self, String> {
        Self::new(log_dir, MAX_LOG_FILE_BYTES, MAX_ROTATED_FILES)
    }

    pub fn new(log_dir: PathBuf, max_bytes: u64, max_files: usize) -> Result<Self, String> {
        if max_bytes == 0 {
            return Err("Ukuran maksimum file log harus lebih dari 0 byte.".to_string());
        }
        fs::create_dir_all(&log_dir).map_err(|err| {
            format!(
                "Gagal membuat direktori log '{}': {err}",
                log_dir.display()
            )
        })?;
        Ok(Self {
            inner: Arc::new(Mutex::new(LoggerInner {
                log_dir,
                max_bytes,
                max_files,
            })),
        })
    }

    pub fn active_log_path(&self) -> PathBuf {
        let guard = self.inner.lock().expect("logger mutex poisoned");
        guard.log_dir.join(LOG_FILE_NAME)
    }

    pub fn log(&self, level: &str, target: &str, message: &str) {
        let timestamp = Utc::now().to_rfc3339();
        let clean_msg = message.replace(['\r', '\n'], " ");
        let line = format!("[{timestamp}] [{level}] [{target}] {clean_msg}\n");

        if let Ok(guard) = self.inner.lock() {
            let _ = append_with_rotation(&guard, line.as_bytes());
        }
    }

    pub fn info(&self, target: &str, message: &str) {
        self.log("INFO", target, message);
    }

    pub fn warn(&self, target: &str, message: &str) {
        self.log("WARN", target, message);
    }

    pub fn error(&self, target: &str, message: &str) {
        self.log("ERROR", target, message);
    }

    pub fn write_crash_dump(&self, panic_details: &str) -> Result<PathBuf, String> {
        let crash_body = format_crash_dump(panic_details);
        let stamp = Utc::now().format("%Y%m%d-%H%M%S-%3f");
        let file_name = format!("crash-{stamp}-{}.log", std::process::id());

        let guard = self
            .inner
            .lock()
            .map_err(|_| "Gagal mengunci logger untuk menulis crash dump.".to_string())?;
        fs::create_dir_all(&guard.log_dir)
            .map_err(|err| format!("Gagal membuat direktori crash dump: {err}"))?;

        let crash_path = guard.log_dir.join(file_name);
        fs::write(&crash_path, crash_body.as_bytes())
            .map_err(|err| format!("Gagal menulis file crash dump: {err}"))?;

        let summary_line = format!(
            "[{}] [ERROR] [panic] Crash dump ditulis ke {} ({})\n",
            Utc::now().to_rfc3339(),
            crash_path.display(),
            panic_details.lines().next().unwrap_or("panic")
        );
        let _ = append_with_rotation(&guard, summary_line.as_bytes());
        Ok(crash_path)
    }

    /// Installs a process-wide `std::panic::set_hook` that writes crash dumps to `log_dir`
    /// while forwarding to the previously installed panic hook.
    pub fn install_panic_hook(&self) {
        let logger = self.clone();
        let prev_hook = std::panic::take_hook();
        std::panic::set_hook(Box::new(move |info| {
            let location = info
                .location()
                .map(|loc| format!("{}:{}:{}", loc.file(), loc.line(), loc.column()))
                .unwrap_or_else(|| "unknown".to_string());
            let payload = if let Some(s) = info.payload().downcast_ref::<&str>() {
                (*s).to_string()
            } else if let Some(s) = info.payload().downcast_ref::<String>() {
                s.clone()
            } else {
                "non-string panic payload".to_string()
            };
            let details = format!("location={location}\npayload={payload}");
            let _ = logger.write_crash_dump(&details);
            prev_hook(info);
        }));
    }

    pub fn get_diagnostics(&self, max_lines: Option<usize>) -> Result<LogDiagnostics, String> {
        let guard = self
            .inner
            .lock()
            .map_err(|_| "Gagal mengunci logger untuk diagnostik.".to_string())?;
        get_log_diagnostics(&guard.log_dir, max_lines.unwrap_or(DEFAULT_DIAGNOSTICS_LINES))
    }
}

pub fn format_crash_dump(panic_details: &str) -> String {
    let now = Utc::now().to_rfc3339();
    format!(
        "=== FAHINEX POS CRASH DUMP ===\nTimestamp: {now}\nOS: {} ({})\nPID: {}\n{}\n",
        std::env::consts::OS,
        std::env::consts::ARCH,
        std::process::id(),
        panic_details.trim()
    )
}

pub fn get_log_diagnostics(log_dir: &Path, max_lines: usize) -> Result<LogDiagnostics, String> {
    let active_path = log_dir.join(LOG_FILE_NAME);
    let active_log_bytes = fs::metadata(&active_path).map(|m| m.len()).unwrap_or(0);

    let recent_lines = match fs::read_to_string(&active_path) {
        Ok(content) => {
            let lines: Vec<String> = content.lines().map(str::to_string).collect();
            let cap = max_lines.max(1);
            if lines.len() > cap {
                lines[lines.len() - cap..].to_vec()
            } else {
                lines
            }
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Vec::new(),
        Err(err) => return Err(format!("Gagal membaca file log diagnostik: {err}")),
    };

    let mut crash_files = Vec::new();
    if let Ok(entries) = fs::read_dir(log_dir) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with("crash-") && name.ends_with(".log") {
                crash_files.push(name);
            }
        }
    }
    crash_files.sort();
    crash_files.reverse();

    Ok(LogDiagnostics {
        log_dir: log_dir.display().to_string(),
        active_log_path: active_path.display().to_string(),
        active_log_bytes,
        recent_lines,
        crash_files,
    })
}

fn append_with_rotation(inner: &LoggerInner, bytes: &[u8]) -> Result<(), String> {
    let active_path = inner.log_dir.join(LOG_FILE_NAME);
    let current_size = fs::metadata(&active_path).map(|m| m.len()).unwrap_or(0);

    if current_size > 0 && current_size.saturating_add(bytes.len() as u64) > inner.max_bytes {
        rotate_files(&inner.log_dir, inner.max_files)?;
    }

    let mut file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&active_path)
        .map_err(|err| format!("Gagal membuka file log '{}': {err}", active_path.display()))?;
    file.write_all(bytes)
        .map_err(|err| format!("Gagal menulis file log: {err}"))?;
    file.flush()
        .map_err(|err| format!("Gagal flush file log: {err}"))?;
    Ok(())
}

fn rotate_files(log_dir: &Path, max_files: usize) -> Result<(), String> {
    let active = log_dir.join(LOG_FILE_NAME);
    if !active.exists() {
        return Ok(());
    }

    if max_files == 0 {
        fs::remove_file(&active)
            .map_err(|err| format!("Gagal memotong file log aktif: {err}"))?;
        return Ok(());
    }

    let oldest = log_dir.join(format!("{LOG_FILE_NAME}.{max_files}"));
    if oldest.exists() {
        let _ = fs::remove_file(&oldest);
    }

    for idx in (1..max_files).rev() {
        let src = log_dir.join(format!("{LOG_FILE_NAME}.{idx}"));
        let dst = log_dir.join(format!("{LOG_FILE_NAME}.{}", idx + 1));
        if src.exists() {
            fs::rename(&src, &dst)
                .map_err(|err| format!("Gagal merotasi log .{idx} -> .{}: {err}", idx + 1))?;
        }
    }

    let first_rotated = log_dir.join(format!("{LOG_FILE_NAME}.1"));
    fs::rename(&active, &first_rotated)
        .map_err(|err| format!("Gagal merotasi file log aktif: {err}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn unique_temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("time")
            .as_nanos();
        std::env::temp_dir().join(format!("fahinex-log-{label}-{}-{nanos}", std::process::id()))
    }

    #[test]
    fn rotates_logs_and_bounds_rotated_file_count() {
        let dir = unique_temp_dir("rotate");
        let logger = RotatingFileLogger::new(dir.clone(), 550, 3).unwrap();

        for i in 0..40 {
            logger.info("test", &format!("log entry number {i:03} padding-data-1234567890"));
        }

        assert!(dir.join(LOG_FILE_NAME).exists());
        assert!(dir.join(format!("{LOG_FILE_NAME}.1")).exists());
        assert!(dir.join(format!("{LOG_FILE_NAME}.2")).exists());
        assert!(dir.join(format!("{LOG_FILE_NAME}.3")).exists());
        assert!(!dir.join(format!("{LOG_FILE_NAME}.4")).exists());

        let diag = logger.get_diagnostics(Some(3)).unwrap();
        assert_eq!(diag.recent_lines.len(), 3);
        assert!(diag.active_log_bytes <= 550);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn writes_crash_dump_and_lists_in_diagnostics() {
        let dir = unique_temp_dir("crash");
        let logger = RotatingFileLogger::with_defaults(dir.clone()).unwrap();

        let crash_path = logger
            .write_crash_dump("location=src/main.rs:42:5\npayload=index out of bounds")
            .unwrap();
        assert!(crash_path.exists());
        let body = fs::read_to_string(&crash_path).unwrap();
        assert!(body.contains("FAHINEX POS CRASH DUMP"));
        assert!(body.contains("index out of bounds"));

        let diag = logger.get_diagnostics(None).unwrap();
        assert_eq!(diag.crash_files.len(), 1);
        assert!(diag.recent_lines.iter().any(|l| l.contains("[panic]")));

        let _ = fs::remove_dir_all(&dir);
    }
}
