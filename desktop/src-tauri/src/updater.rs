use crate::config::DesktopConfig;
use tauri::AppHandle;
use tauri_plugin_updater::UpdaterExt;

#[allow(unused_imports)]
pub use pos_core::updater_config::{
    resolve_updater_config, resolve_updater_config_with_env, validate_updater_endpoint,
    validate_updater_endpoint_with_mode, ResolvedUpdaterConfig, UpdateCheckResult,
    UpdateInstallResult,
};

pub async fn check_for_update(
    app: &AppHandle,
    config: &DesktopConfig,
) -> Result<UpdateCheckResult, String> {
    let current_version = app.package_info().version.to_string();

    let Some(resolved) = resolve_updater_config(config)? else {
        return Ok(UpdateCheckResult {
            configured: false,
            update_available: false,
            current_version,
            latest_version: None,
            release_notes: None,
            pub_date: None,
            message: "Auto-updater belum dikonfigurasi (endpoint atau public key belum diisi)."
                .to_string(),
        });
    };

    let updater = app
        .updater_builder()
        .endpoints(resolved.endpoints)
        .map_err(|err| format!("Gagal mengatur endpoint updater: {err}"))?
        .pubkey(resolved.pubkey)
        .build()
        .map_err(|err| format!("Gagal menginisialisasi updater: {err}"))?;

    match updater
        .check()
        .await
        .map_err(|err| format!("Gagal memeriksa pembaruan aplikasi: {err}"))?
    {
        Some(update) => {
            let latest_version = update.version.clone();
            Ok(UpdateCheckResult {
                configured: true,
                update_available: true,
                current_version,
                latest_version: Some(latest_version.clone()),
                release_notes: update.body.clone(),
                pub_date: update.date.map(|d| d.to_string()),
                message: format!("Versi baru {latest_version} tersedia."),
            })
        }
        None => Ok(UpdateCheckResult {
            configured: true,
            update_available: false,
            current_version: current_version.clone(),
            latest_version: Some(current_version),
            release_notes: None,
            pub_date: None,
            message: "Aplikasi sudah menggunakan versi terbaru.".to_string(),
        }),
    }
}

pub async fn install_available_update(
    app: &AppHandle,
    config: &DesktopConfig,
) -> Result<UpdateInstallResult, String> {
    let current_version = app.package_info().version.to_string();

    let Some(resolved) = resolve_updater_config(config)? else {
        return Ok(UpdateInstallResult {
            installed: false,
            version: current_version,
            restart_required: false,
            message: "Auto-updater belum dikonfigurasi (endpoint atau public key belum diisi)."
                .to_string(),
        });
    };

    let updater = app
        .updater_builder()
        .endpoints(resolved.endpoints)
        .map_err(|err| format!("Gagal mengatur endpoint updater: {err}"))?
        .pubkey(resolved.pubkey)
        .build()
        .map_err(|err| format!("Gagal menginisialisasi updater: {err}"))?;

    let Some(update) = updater
        .check()
        .await
        .map_err(|err| format!("Gagal memeriksa pembaruan aplikasi: {err}"))?
    else {
        return Ok(UpdateInstallResult {
            installed: false,
            version: current_version,
            restart_required: false,
            message: "Tidak ada pembaruan yang tersedia untuk diinstal.".to_string(),
        });
    };

    let target_version = update.version.clone();
    update
        .download_and_install(|_chunk_len, _content_len| {}, || {})
        .await
        .map_err(|err| format!("Gagal mengunduh atau memverifikasi tanda tangan pembaruan: {err}"))?;

    Ok(UpdateInstallResult {
        installed: true,
        version: target_version.clone(),
        restart_required: true,
        message: format!("Pembaruan ke versi {target_version} berhasil dipasang. Mulai ulang aplikasi."),
    })
}
