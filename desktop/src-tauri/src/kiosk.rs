use crate::config::DesktopConfig;
use serde::{Deserialize, Serialize};
use tauri::WebviewWindow;
use tauri_plugin_window_state::StateFlags;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KioskState {
    pub kiosk_mode: bool,
    pub kiosk_always_on_top: bool,
    pub kiosk_hide_decorations: bool,
    pub kiosk_shortcut_guard: bool,
    pub is_fullscreen: bool,
}

/// Returns `tauri-plugin-window-state` persistence flags excluding `FULLSCREEN` and
/// `DECORATIONS` so saved window geometry never overrides startup kiosk configuration.
pub fn window_state_flags() -> StateFlags {
    StateFlags::all() - StateFlags::FULLSCREEN - StateFlags::DECORATIONS
}

/// Returns whether the browser shortcut/close guard should be active.
pub fn is_guard_active(cfg: &DesktopConfig) -> bool {
    cfg.kiosk_mode && cfg.kiosk_shortcut_guard
}

/// Returns whether `WindowEvent::CloseRequested` should be intercepted.
pub fn should_block_close(cfg: &DesktopConfig, app_exiting: bool) -> bool {
    cfg.kiosk_mode && cfg.kiosk_shortcut_guard && !app_exiting
}

pub fn state_from_config(cfg: &DesktopConfig, is_fullscreen: bool) -> KioskState {
    KioskState {
        kiosk_mode: cfg.kiosk_mode,
        kiosk_always_on_top: cfg.kiosk_always_on_top,
        kiosk_hide_decorations: cfg.kiosk_hide_decorations,
        kiosk_shortcut_guard: cfg.kiosk_shortcut_guard,
        is_fullscreen,
    }
}

/// Generates the Tauri `initialization_script` injected into both online (`server_url`)
/// and bundled (`pos.html` / `index.html`) WebView contexts.
///
/// - Provides the `Ctrl+Shift+K` / `Cmd+Shift+K` escape hatch to exit kiosk mode directly.
/// - When `window.__FAHINEX_KIOSK_GUARD__` is `true`, blocks `F5`, `Ctrl/Cmd+R`, `F12`, and
///   `Ctrl/Cmd+Shift+I` while preserving POS hotkeys (`F1`-`F10` except `F5`, `Alt+*`, `Escape`)
///   and HID barcode scanner keystrokes.
pub fn kiosk_initialization_script(initial_guard_active: bool) -> String {
    let flag = if initial_guard_active { "true" } else { "false" };
    format!(
        r#"(function() {{
  if (typeof window.__FAHINEX_KIOSK_GUARD__ === 'undefined') {{
    window.__FAHINEX_KIOSK_GUARD__ = {flag};
  }}
  if (window.__FAHINEX_KIOSK_LISTENER_INSTALLED__) return;
  window.__FAHINEX_KIOSK_LISTENER_INSTALLED__ = true;

  function invokeDesktop(cmd, args) {{
    try {{
      if (window.__TAURI__ && window.__TAURI__.core && typeof window.__TAURI__.core.invoke === 'function') {{
        return window.__TAURI__.core.invoke(cmd, args);
      }}
      if (window.__TAURI_INTERNALS__ && typeof window.__TAURI_INTERNALS__.invoke === 'function') {{
        return window.__TAURI_INTERNALS__.invoke(cmd, args);
      }}
    }} catch (_) {{}}
    return Promise.resolve(null);
  }}

  window.addEventListener('keydown', function(e) {{
    var key = typeof e.key === 'string' ? e.key : '';
    var mod = !!(e.ctrlKey || e.metaKey);

    // Escape hatch: Ctrl+Shift+K (Windows/Linux) or Cmd+Shift+K (macOS)
    if (mod && e.shiftKey && (key === 'K' || key === 'k')) {{
      e.preventDefault();
      e.stopPropagation();
      invokeDesktop('set_kiosk_mode', {{ enabled: false }});
      return;
    }}

    if (!window.__FAHINEX_KIOSK_GUARD__) return;

    if (
      key === 'F5' ||
      key === 'F12' ||
      (mod && !e.shiftKey && !e.altKey && (key === 'r' || key === 'R')) ||
      (mod && e.shiftKey && (key === 'I' || key === 'i'))
    ) {{
      e.preventDefault();
      e.stopPropagation();
    }}
  }}, true);
}})();"#
    )
}

/// Updates the runtime guard flag inside an existing WebView window without reloading.
pub fn sync_guard_to_window(window: &WebviewWindow, guard_active: bool) {
    let flag = if guard_active { "true" } else { "false" };
    let _ = window.eval(&format!("window.__FAHINEX_KIOSK_GUARD__ = {flag};"));
}

/// Applies kiosk fullscreen, always-on-top, window decorations, and shortcut guard state
/// to the main desktop window.
pub fn apply_kiosk_to_window(
    window: &WebviewWindow,
    cfg: &DesktopConfig,
) -> Result<KioskState, String> {
    let effective_fullscreen = cfg.kiosk_mode;
    let effective_always_on_top = cfg.kiosk_mode && cfg.kiosk_always_on_top;
    let effective_decorations = !(cfg.kiosk_mode && cfg.kiosk_hide_decorations);

    window
        .set_fullscreen(effective_fullscreen)
        .map_err(|err| format!("Gagal mengatur mode layar penuh: {err}"))?;
    window
        .set_always_on_top(effective_always_on_top)
        .map_err(|err| format!("Gagal mengatur mode always-on-top: {err}"))?;
    window
        .set_decorations(effective_decorations)
        .map_err(|err| format!("Gagal mengatur dekorasi jendela: {err}"))?;

    sync_guard_to_window(window, is_guard_active(cfg));

    let is_fullscreen = window.is_fullscreen().unwrap_or(effective_fullscreen);
    Ok(state_from_config(cfg, is_fullscreen))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn window_state_flags_exclude_fullscreen_and_decorations() {
        let flags = window_state_flags();
        assert!(!flags.contains(StateFlags::FULLSCREEN));
        assert!(!flags.contains(StateFlags::DECORATIONS));
        assert!(flags.contains(StateFlags::SIZE));
        assert!(flags.contains(StateFlags::POSITION));
        assert!(flags.contains(StateFlags::MAXIMIZED));
        assert!(flags.contains(StateFlags::VISIBLE));
    }

    #[test]
    fn evaluates_guard_and_close_block_rules() {
        let mut cfg = DesktopConfig::default();
        assert!(!is_guard_active(&cfg));
        assert!(!should_block_close(&cfg, false));

        cfg.kiosk_mode = true;
        cfg.kiosk_shortcut_guard = true;
        assert!(is_guard_active(&cfg));
        assert!(should_block_close(&cfg, false));
        assert!(!should_block_close(&cfg, true));

        cfg.kiosk_shortcut_guard = false;
        assert!(!is_guard_active(&cfg));
        assert!(!should_block_close(&cfg, false));
    }

    #[test]
    fn initialization_script_contains_escape_hatch_and_guard_keys() {
        let script_on = kiosk_initialization_script(true);
        assert!(script_on.contains("window.__FAHINEX_KIOSK_GUARD__ = true;"));
        assert!(script_on.contains("set_kiosk_mode"));
        assert!(script_on.contains("'F5'"));
        assert!(script_on.contains("'F12'"));

        let script_off = kiosk_initialization_script(false);
        assert!(script_off.contains("window.__FAHINEX_KIOSK_GUARD__ = false;"));
    }
}
