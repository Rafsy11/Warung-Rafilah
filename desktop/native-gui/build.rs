fn main() {
    #[cfg(windows)]
    {
        let icon_path = "../src-tauri/icons/icon.ico";
        println!("cargo:rerun-if-changed={icon_path}");
        let mut res = tauri_winres::WindowsResource::new();
        res.set_icon(icon_path);
        res.compile()
            .expect("failed to embed Windows icon into fahinex-native.exe");
    }
}
