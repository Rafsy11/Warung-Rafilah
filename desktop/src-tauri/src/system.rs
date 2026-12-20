use crate::config::LowSpecMode;
use serde::Serialize;
use sysinfo::{CpuRefreshKind, MemoryRefreshKind, RefreshKind, System};

pub const LOW_SPEC_RAM_MB: u64 = 4096;
pub const LOW_SPEC_CPU_CORES: usize = 2;
const BYTES_PER_MIB: u64 = 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
pub struct SystemProfile {
    pub os: String,
    pub arch: String,
    pub total_ram_mb: u64,
    pub cpu_cores: usize,
    pub is_low_spec_hardware: bool,
    pub low_spec_mode_setting: LowSpecMode,
    pub low_spec_mode_active: bool,
    pub app_version: String,
}

/// Returns true when the machine qualifies as low-spec ("potato PC") hardware.
pub fn is_low_spec_hardware(total_ram_mb: u64, cpu_cores: usize) -> bool {
    total_ram_mb <= LOW_SPEC_RAM_MB || cpu_cores <= LOW_SPEC_CPU_CORES
}

/// Resolves whether low-spec optimizations should be active given the user setting and hardware probe.
pub fn resolve_low_spec_active(setting: LowSpecMode, hardware_is_low_spec: bool) -> bool {
    match setting {
        LowSpecMode::Auto => hardware_is_low_spec,
        LowSpecMode::On => true,
        LowSpecMode::Off => false,
    }
}

/// Probes host OS, CPU, and RAM with minimal `sysinfo` overhead.
pub fn collect_system_profile(setting: LowSpecMode) -> SystemProfile {
    let mut sys = System::new_with_specifics(
        RefreshKind::nothing()
            .with_memory(MemoryRefreshKind::nothing().with_ram())
            .with_cpu(CpuRefreshKind::nothing()),
    );
    sys.refresh_memory();
    sys.refresh_cpu_list(CpuRefreshKind::nothing());

    let total_ram_mb = sys.total_memory() / BYTES_PER_MIB;
    let cpu_cores = sys.cpus().len().max(1);
    let hardware_is_low_spec = is_low_spec_hardware(total_ram_mb, cpu_cores);
    let low_spec_mode_active = resolve_low_spec_active(setting, hardware_is_low_spec);

    SystemProfile {
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        total_ram_mb,
        cpu_cores,
        is_low_spec_hardware: hardware_is_low_spec,
        low_spec_mode_setting: setting,
        low_spec_mode_active,
        app_version: env!("CARGO_PKG_VERSION").to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn evaluates_low_spec_thresholds() {
        assert!(is_low_spec_hardware(4096, 4));
        assert!(is_low_spec_hardware(2048, 8));
        assert!(is_low_spec_hardware(8192, 2));
        assert!(is_low_spec_hardware(8192, 1));
        assert!(!is_low_spec_hardware(4097, 4));
        assert!(!is_low_spec_hardware(8192, 4));
    }

    #[test]
    fn resolves_mode_setting_overrides() {
        assert!(resolve_low_spec_active(LowSpecMode::Auto, true));
        assert!(!resolve_low_spec_active(LowSpecMode::Auto, false));
        assert!(resolve_low_spec_active(LowSpecMode::On, false));
        assert!(!resolve_low_spec_active(LowSpecMode::Off, true));
    }

    #[test]
    fn collects_live_system_profile() {
        let profile = collect_system_profile(LowSpecMode::Auto);
        assert!(!profile.os.is_empty());
        assert!(!profile.arch.is_empty());
        assert!(profile.total_ram_mb > 0);
        assert!(profile.cpu_cores >= 1);
        assert_eq!(profile.app_version, env!("CARGO_PKG_VERSION"));
    }
}
