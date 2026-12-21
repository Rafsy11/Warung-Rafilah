use crate::config::LowSpecMode;
#[allow(unused_imports)]
pub use pos_core::system::{
    is_low_spec_hardware, resolve_low_spec_active, SystemProfile, LOW_SPEC_CPU_CORES,
    LOW_SPEC_RAM_MB,
};

/// Probes host OS, CPU, and RAM with minimal `sysinfo` overhead, tagging the Tauri crate version.
pub fn collect_system_profile(setting: LowSpecMode) -> SystemProfile {
    pos_core::system::collect_system_profile(setting, env!("CARGO_PKG_VERSION"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn collects_live_system_profile_with_tauri_pkg_version() {
        let profile = collect_system_profile(LowSpecMode::Auto);
        assert_eq!(profile.app_version, env!("CARGO_PKG_VERSION"));
    }
}
