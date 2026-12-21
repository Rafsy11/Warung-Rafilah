mod paths;
mod receipt;
mod renderer;
mod scanner;
mod state;
mod theme;
mod views;

use iced::{Size, Task};
use paths::AppPaths;
use pos_core::config::load_config_from_path;
use pos_core::logging::RotatingFileLogger;
use renderer::configure_backend_before_boot;
use state::AppState;

const WINDOW_WIDTH: f32 = 1280.0;
const WINDOW_HEIGHT: f32 = 800.0;
const WINDOW_MIN_WIDTH: f32 = 960.0;
const WINDOW_MIN_HEIGHT: f32 = 640.0;

fn main() -> iced::Result {
    let paths = AppPaths::resolve();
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

    // Probe hardware BEFORE iced::application boots so low-spec devices select tiny-skia
    let (system_profile, renderer_decision) =
        configure_backend_before_boot(config.low_spec_mode, env!("CARGO_PKG_VERSION"));

    if let Some(ref log) = logger {
        log.info("renderer", &renderer_decision.reason);
    }

    iced::application("Fahinex POS Native", AppState::update, views::view)
        .subscription(AppState::subscription)
        .theme(|state: &AppState| state.theme.to_iced_theme())
        .window(iced::window::Settings {
            size: Size::new(WINDOW_WIDTH, WINDOW_HEIGHT),
            min_size: Some(Size::new(WINDOW_MIN_WIDTH, WINDOW_MIN_HEIGHT)),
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
