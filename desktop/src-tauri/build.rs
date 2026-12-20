fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(
            tauri_build::AppManifest::new().commands(&[
                "get_system_profile",
                "get_desktop_config",
                "save_desktop_config",
                "check_server_health",
                "list_system_printers",
                "print_raw_escpos",
                "open_cash_drawer",
                "open_desktop_launcher",
            ]),
        ),
    )
    .expect("failed to run tauri-build");
}
