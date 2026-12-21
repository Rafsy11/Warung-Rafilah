use pos_core::config::LowSpecMode;
use pos_core::system::{collect_system_profile, SystemProfile};
use std::fs;
use std::path::Path;

pub const ENV_ICED_BACKEND: &str = "ICED_BACKEND";
pub const ENV_FAHINEX_RENDERER: &str = "FAHINEX_RENDERER";
pub const BACKEND_TINY_SKIA: &str = "tiny-skia";
pub const BACKEND_WGPU: &str = "wgpu";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RendererBackend {
    TinySkia,
    Wgpu,
}

impl RendererBackend {
    pub fn display_label(self) -> &'static str {
        match self {
            RendererBackend::TinySkia => "tiny-skia (CPU Software)",
            RendererBackend::Wgpu => "wgpu (GPU Hardware)",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RendererDecision {
    pub backend: RendererBackend,
    pub backend_env_value: String,
    pub reason: String,
    pub should_apply_env: bool,
    pub fallback_triggered: bool,
}

pub fn read_renderer_sentinel(path: &Path) -> Option<String> {
    fs::read_to_string(path)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

pub fn write_renderer_sentinel(path: &Path, backend_value: &str) {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            let _ = fs::create_dir_all(parent);
        }
    }
    let _ = fs::write(path, backend_value);
}

pub fn clear_renderer_sentinel(path: &Path) {
    let _ = fs::remove_file(path);
}

/// Evaluates whether to force `ICED_BACKEND=tiny-skia` on low-spec hardware,
/// `FAHINEX_RENDERER=software`, or after a previous GPU/`wgpu` startup crash sentinel,
/// while preserving any explicit user `ICED_BACKEND` override.
pub fn resolve_renderer_backend_with_sentinel(
    profile: &SystemProfile,
    fahinex_renderer_env: Option<&str>,
    existing_iced_backend: Option<&str>,
    previous_crash_backend: Option<&str>,
) -> RendererDecision {
    if let Some(explicit) = existing_iced_backend
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        let backend = if explicit.eq_ignore_ascii_case(BACKEND_TINY_SKIA)
            || explicit.eq_ignore_ascii_case("software")
        {
            RendererBackend::TinySkia
        } else {
            RendererBackend::Wgpu
        };
        return RendererDecision {
            backend,
            backend_env_value: explicit.to_string(),
            reason: format!("Override eksplisit ICED_BACKEND={explicit} dipertahankan."),
            should_apply_env: false,
            fallback_triggered: false,
        };
    }

    let forced_software_env = fahinex_renderer_env
        .map(str::trim)
        .is_some_and(|val| {
            val.eq_ignore_ascii_case("software") || val.eq_ignore_ascii_case(BACKEND_TINY_SKIA)
        });

    if forced_software_env {
        return RendererDecision {
            backend: RendererBackend::TinySkia,
            backend_env_value: BACKEND_TINY_SKIA.to_string(),
            reason: "FAHINEX_RENDERER=software aktif -> memilih tiny-skia CPU rasterizer."
                .to_string(),
            should_apply_env: true,
            fallback_triggered: false,
        };
    }

    let crashed_on_wgpu = previous_crash_backend
        .map(str::trim)
        .is_some_and(|val| val.eq_ignore_ascii_case(BACKEND_WGPU));

    if crashed_on_wgpu {
        return RendererDecision {
            backend: RendererBackend::TinySkia,
            backend_env_value: BACKEND_TINY_SKIA.to_string(),
            reason: "Crash startup GPU/wgpu terdeteksi sebelumnya -> otomatis fallback ke tiny-skia (CPU Software)."
                .to_string(),
            should_apply_env: true,
            fallback_triggered: true,
        };
    }

    if profile.low_spec_mode_active {
        return RendererDecision {
            backend: RendererBackend::TinySkia,
            backend_env_value: BACKEND_TINY_SKIA.to_string(),
            reason: format!(
                "Perangkat low-spec aktif (RAM {} MB, {} core, mode={:?}) -> tiny-skia CPU rasterizer.",
                profile.total_ram_mb, profile.cpu_cores, profile.low_spec_mode_setting
            ),
            should_apply_env: true,
            fallback_triggered: false,
        };
    }

    RendererDecision {
        backend: RendererBackend::Wgpu,
        backend_env_value: BACKEND_WGPU.to_string(),
        reason: format!(
            "Hardware memadai (RAM {} MB, {} core) -> wgpu hardware acceleration.",
            profile.total_ram_mb, profile.cpu_cores
        ),
        should_apply_env: false,
        fallback_triggered: false,
    }
}

#[cfg(test)]
pub fn resolve_renderer_backend(
    profile: &SystemProfile,
    fahinex_renderer_env: Option<&str>,
    existing_iced_backend: Option<&str>,
) -> RendererDecision {
    resolve_renderer_backend_with_sentinel(profile, fahinex_renderer_env, existing_iced_backend, None)
}

/// Probes host hardware BEFORE `iced::application` initializes, checks any leftover
/// GPU/`wgpu` crash sentinel, writes a new sentinel when booting `wgpu`, and applies
/// `ICED_BACKEND=tiny-skia` when needed.
pub fn configure_backend_before_boot_with_sentinel(
    low_spec_setting: LowSpecMode,
    app_version: &str,
    sentinel_path: &Path,
) -> (SystemProfile, RendererDecision) {
    let profile = collect_system_profile(low_spec_setting, app_version);
    let fahinex_renderer = std::env::var(ENV_FAHINEX_RENDERER).ok();
    let existing_iced = std::env::var(ENV_ICED_BACKEND).ok();
    let previous_crash = read_renderer_sentinel(sentinel_path);

    let decision = resolve_renderer_backend_with_sentinel(
        &profile,
        fahinex_renderer.as_deref(),
        existing_iced.as_deref(),
        previous_crash.as_deref(),
    );

    if decision.should_apply_env {
        // Must run on the single main thread before iced/winit spawns worker threads.
        std::env::set_var(ENV_ICED_BACKEND, &decision.backend_env_value);
    }

    if decision.backend == RendererBackend::Wgpu {
        write_renderer_sentinel(sentinel_path, BACKEND_WGPU);
    } else {
        clear_renderer_sentinel(sentinel_path);
    }

    (profile, decision)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_profile(ram_mb: u64, cores: usize, setting: LowSpecMode) -> SystemProfile {
        let hw_low = pos_core::system::is_low_spec_hardware(ram_mb, cores);
        let active = pos_core::system::resolve_low_spec_active(setting, hw_low);
        SystemProfile {
            os: "windows".to_string(),
            arch: "x86_64".to_string(),
            total_ram_mb: ram_mb,
            cpu_cores: cores,
            is_low_spec_hardware: hw_low,
            low_spec_mode_setting: setting,
            low_spec_mode_active: active,
            app_version: "0.1.0".to_string(),
        }
    }

    #[test]
    fn selects_tiny_skia_on_low_spec_hardware_and_software_env() {
        let low_ram = sample_profile(2048, 4, LowSpecMode::Auto);
        let d1 = resolve_renderer_backend(&low_ram, None, None);
        assert_eq!(d1.backend, RendererBackend::TinySkia);
        assert_eq!(d1.backend_env_value, "tiny-skia");
        assert!(d1.should_apply_env);

        let low_cores = sample_profile(8192, 2, LowSpecMode::Auto);
        let d2 = resolve_renderer_backend(&low_cores, None, None);
        assert_eq!(d2.backend, RendererBackend::TinySkia);
        assert!(d2.should_apply_env);

        let forced_on = sample_profile(16384, 8, LowSpecMode::On);
        let d3 = resolve_renderer_backend(&forced_on, None, None);
        assert_eq!(d3.backend, RendererBackend::TinySkia);
        assert!(d3.should_apply_env);

        let high_spec = sample_profile(16384, 8, LowSpecMode::Auto);
        let d4 = resolve_renderer_backend(&high_spec, Some("software"), None);
        assert_eq!(d4.backend, RendererBackend::TinySkia);
        assert!(d4.should_apply_env);
    }

    #[test]
    fn selects_wgpu_on_capable_hardware_and_preserves_explicit_iced_override() {
        let high_spec = sample_profile(16384, 8, LowSpecMode::Auto);
        let d1 = resolve_renderer_backend(&high_spec, None, None);
        assert_eq!(d1.backend, RendererBackend::Wgpu);
        assert!(!d1.should_apply_env);

        // Explicit ICED_BACKEND must NOT be overwritten even on low-spec hardware
        let low_spec = sample_profile(2048, 2, LowSpecMode::On);
        let d2 = resolve_renderer_backend(&low_spec, Some("software"), Some("wgpu"));
        assert_eq!(d2.backend, RendererBackend::Wgpu);
        assert_eq!(d2.backend_env_value, "wgpu");
        assert!(!d2.should_apply_env);

        let d3 = resolve_renderer_backend(&high_spec, None, Some("tiny-skia"));
        assert_eq!(d3.backend, RendererBackend::TinySkia);
        assert_eq!(d3.backend_env_value, "tiny-skia");
        assert!(!d3.should_apply_env);
    }

    #[test]
    fn falls_back_to_tiny_skia_when_wgpu_crash_sentinel_exists() {
        let high_spec = sample_profile(16384, 8, LowSpecMode::Auto);
        let d = resolve_renderer_backend_with_sentinel(&high_spec, None, None, Some("wgpu"));
        assert_eq!(d.backend, RendererBackend::TinySkia);
        assert_eq!(d.backend_env_value, "tiny-skia");
        assert!(d.should_apply_env);
        assert!(d.fallback_triggered);

        // Explicit ICED_BACKEND still overrides sentinel fallback
        let d_override =
            resolve_renderer_backend_with_sentinel(&high_spec, None, Some("wgpu"), Some("wgpu"));
        assert_eq!(d_override.backend, RendererBackend::Wgpu);
        assert!(!d_override.fallback_triggered);

        // Sentinel write/read/clear lifecycle
        let path = std::env::temp_dir().join(format!(
            "fahinex-sentinel-test-{}.sentinel",
            std::process::id()
        ));
        write_renderer_sentinel(&path, BACKEND_WGPU);
        assert_eq!(read_renderer_sentinel(&path).as_deref(), Some("wgpu"));
        clear_renderer_sentinel(&path);
        assert_eq!(read_renderer_sentinel(&path), None);
    }
}
