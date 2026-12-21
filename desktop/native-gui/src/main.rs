mod paths;
mod receipt;
mod renderer;
mod scanner;
mod state;
mod theme;
mod views;

use iced::{Size, Task};
use paths::{acquire_single_instance_lock, AppPaths};
use pos_core::config::load_config_from_path;
use pos_core::logging::RotatingFileLogger;
use renderer::configure_backend_before_boot_with_sentinel;
use state::AppState;

const WINDOW_WIDTH: f32 = 1280.0;
const WINDOW_HEIGHT: f32 = 800.0;
const WINDOW_MIN_WIDTH: f32 = 960.0;
const WINDOW_MIN_HEIGHT: f32 = 640.0;
const WINDOW_ICON_PNG: &[u8] = include_bytes!("../../src-tauri/icons/64x64.png");

fn load_window_icon() -> Option<iced::window::Icon> {
    let mut decoder = png::Decoder::new(WINDOW_ICON_PNG);
    decoder.set_transformations(png::Transformations::EXPAND | png::Transformations::ALPHA);
    let mut reader = decoder.read_info().ok()?;
    let mut buf = vec![0; reader.output_buffer_size()];
    let info = reader.next_frame(&mut buf).ok()?;
    let bytes = &buf[..info.buffer_size()];

    let rgba = match info.color_type {
        png::ColorType::Rgba => bytes.to_vec(),
        png::ColorType::Rgb => bytes
            .chunks_exact(3)
            .flat_map(|rgb| [rgb[0], rgb[1], rgb[2], 255])
            .collect(),
        png::ColorType::GrayscaleAlpha => bytes
            .chunks_exact(2)
            .flat_map(|ga| [ga[0], ga[0], ga[0], ga[1]])
            .collect(),
        png::ColorType::Grayscale => bytes
            .iter()
            .flat_map(|&g| [g, g, g, 255])
            .collect(),
        png::ColorType::Indexed => return None,
    };

    iced::window::icon::from_rgba(rgba, info.width, info.height).ok()
}

fn main() -> iced::Result {
    let paths = AppPaths::resolve();
    let _instance_guard = match acquire_single_instance_lock(&paths.lock_path) {
        Ok(guard) => guard,
        Err(err) => {
            eprintln!("[fahinex-native] {err}");
            std::process::exit(1);
        }
    };

    let config = load_config_from_path(&paths.config_path);

    let logger = match RotatingFileLogger::with_defaults(paths.log_dir.clone()) {
        Ok(l) => {
            l.install_panic_hook();
            Some(l)
        }
        Err(err) => {
            eprintln!("[fahinex-native] logger init warning: {err}");
            None
        }
    };

    // Probe hardware & crash sentinel BEFORE iced::application boots so low-spec
    // devices or previous GPU/wgpu crashes select tiny-skia automatically.
    let (system_profile, renderer_decision) = configure_backend_before_boot_with_sentinel(
        config.low_spec_mode,
        env!("CARGO_PKG_VERSION"),
        &paths.renderer_sentinel_path,
    );

    if let Some(ref log) = logger {
        if renderer_decision.fallback_triggered {
            log.warn("renderer", &renderer_decision.reason);
        } else {
            log.info("renderer", &renderer_decision.reason);
        }
    }

    iced::application("Fahinex POS Native", AppState::update, views::view)
        .subscription(AppState::subscription)
        .theme(|state: &AppState| state.theme.to_iced_theme())
        .window(iced::window::Settings {
            size: Size::new(WINDOW_WIDTH, WINDOW_HEIGHT),
            min_size: Some(Size::new(WINDOW_MIN_WIDTH, WINDOW_MIN_HEIGHT)),
            icon: load_window_icon(),
            exit_on_close_request: false,
            ..Default::default()
        })
        .run_with(move || {
            let state = AppState::boot(
                paths,
                config,
                system_profile,
                renderer_decision,
                logger,
            )
            .expect("Gagal menginisialisasi state Fahinex POS Native");
            (state, Task::none())
        })
}

#[cfg(test)]
mod tests {
    use super::load_window_icon;

    #[test]
    fn window_icon_decodes_cleanly() {
        assert!(load_window_icon().is_some());
    }
}
