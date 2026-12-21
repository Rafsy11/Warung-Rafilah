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
    #[serde(default)]
    pub pin_configured: bool,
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
pub fn should_block_close(cfg: &DesktopConfig, pin_configured: bool, app_exiting: bool) -> bool {
    cfg.kiosk_mode && (cfg.kiosk_shortcut_guard || pin_configured) && !app_exiting
}

pub fn state_from_config(
    cfg: &DesktopConfig,
    is_fullscreen: bool,
    pin_configured: bool,
) -> KioskState {
    KioskState {
        kiosk_mode: cfg.kiosk_mode,
        kiosk_always_on_top: cfg.kiosk_always_on_top,
        kiosk_hide_decorations: cfg.kiosk_hide_decorations,
        kiosk_shortcut_guard: cfg.kiosk_shortcut_guard,
        is_fullscreen,
        pin_configured,
    }
}

/// Generates the Tauri `initialization_script` injected into both online (`server_url`)
/// and bundled (`pos.html` / `index.html`) WebView contexts.
///
/// - Provides the `Ctrl+Shift+K` / `Cmd+Shift+K` escape hatch to exit kiosk mode.
/// - Handles `fahinex-kiosk-exit-request` dispatched from tray menu actions when a PIN is configured.
/// - Uses a CSP-safe native `<dialog>` with inline `element.style` properties ONLY (no `<style>` tag
///   injection) and capture-phase `stopPropagation()` so Next.js CSP and `useGlobalHotkeys.ts` work
///   cleanly without hijacking PIN keystrokes.
/// - When `window.__FAHINEX_KIOSK_GUARD__` is `true`, blocks `F5`, `Ctrl/Cmd+R`, `F12`, and
///   `Ctrl/Cmd+Shift+I` while preserving POS hotkeys (`F1`-`F10` except `F5`, `Alt+*`, `Escape`).
/// - Supports suppressing duplicate rapid `<35ms` keyboard-wedge bursts when pinned `raw_hid` is active.
pub fn kiosk_initialization_script(
    initial_guard_active: bool,
    initial_raw_hid_pinned: bool,
) -> String {
    let flag = if initial_guard_active { "true" } else { "false" };
    let raw_hid_flag = if initial_raw_hid_pinned {
        "true"
    } else {
        "false"
    };
    format!(
        r#"(function() {{
  if (typeof window.__FAHINEX_KIOSK_GUARD__ === 'undefined') {{
    window.__FAHINEX_KIOSK_GUARD__ = {flag};
  }}
  if (typeof window.__FAHINEX_RAW_HID_PINNED__ === 'undefined') {{
    window.__FAHINEX_RAW_HID_PINNED__ = {raw_hid_flag};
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

  var pinDialog = null;
  var pinInput = null;
  var pinError = null;
  var pinSubmitBtn = null;
  var pinSubtitle = null;
  var pendingAction = 'kiosk';
  var wedgeBufferCount = 0;
  var wedgeLastKeyAt = 0;

  function ensurePinDialog() {{
    if (pinDialog && document.body && document.body.contains(pinDialog)) {{
      return pinDialog;
    }}
    if (!document.body) return null;

    var dlg = document.createElement('dialog');
    dlg.id = 'fahinex-kiosk-pin-dialog';
    dlg.style.width = 'min(92vw, 380px)';
    dlg.style.padding = '0';
    dlg.style.border = '1px solid #334155';
    dlg.style.borderRadius = '12px';
    dlg.style.background = '#101114';
    dlg.style.color = '#f1f5f9';
    dlg.style.fontFamily = 'system-ui, -apple-system, Segoe UI, sans-serif';
    dlg.style.boxShadow = '0 24px 48px rgba(0, 0, 0, 0.55)';
    dlg.style.margin = 'auto';

    var form = document.createElement('form');
    form.style.padding = '18px';
    form.style.display = 'flex';
    form.style.flexDirection = 'column';
    form.style.gap = '12px';

    var title = document.createElement('h1');
    title.textContent = 'Verifikasi PIN Keluar Kiosk';
    title.style.margin = '0';
    title.style.fontSize = '16px';
    title.style.fontWeight = '700';

    var subtitle = document.createElement('p');
    subtitle.textContent = 'Masukkan PIN pemilik/kasir untuk menonaktifkan Mode Kiosk.';
    subtitle.style.margin = '0';
    subtitle.style.fontSize = '12px';
    subtitle.style.color = '#94a3b8';

    var input = document.createElement('input');
    input.type = 'password';
    input.autocomplete = 'off';
    input.placeholder = 'Masukkan PIN (4-32 karakter)';
    input.style.width = '100%';
    input.style.boxSizing = 'border-box';
    input.style.minHeight = '40px';
    input.style.padding = '8px 12px';
    input.style.borderRadius = '8px';
    input.style.border = '1px solid #334155';
    input.style.background = '#070709';
    input.style.color = '#f1f5f9';
    input.style.fontSize = '14px';

    var errBox = document.createElement('div');
    errBox.style.minHeight = '18px';
    errBox.style.fontSize = '12px';
    errBox.style.color = '#f87171';

    var actions = document.createElement('div');
    actions.style.display = 'flex';
    actions.style.justifyContent = 'flex-end';
    actions.style.gap = '8px';

    var cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.textContent = 'Batal';
    cancelBtn.style.minHeight = '36px';
    cancelBtn.style.padding = '0 14px';
    cancelBtn.style.borderRadius = '8px';
    cancelBtn.style.border = '1px solid #334155';
    cancelBtn.style.background = '#1d2027';
    cancelBtn.style.color = '#f1f5f9';
    cancelBtn.style.cursor = 'pointer';

    var submitBtn = document.createElement('button');
    submitBtn.type = 'submit';
    submitBtn.textContent = 'Konfirmasi';
    submitBtn.style.minHeight = '36px';
    submitBtn.style.padding = '0 14px';
    submitBtn.style.borderRadius = '8px';
    submitBtn.style.border = '1px solid #008080';
    submitBtn.style.background = '#008080';
    submitBtn.style.color = '#ffffff';
    submitBtn.style.fontWeight = '600';
    submitBtn.style.cursor = 'pointer';

    cancelBtn.addEventListener('click', function() {{
      if (dlg.open) dlg.close();
    }});

    form.addEventListener('submit', function(ev) {{
      ev.preventDefault();
      var pinVal = input.value;
      if (!pinVal) {{
        errBox.textContent = 'PIN wajib diisi.';
        input.focus();
        return;
      }}
      submitBtn.disabled = true;
      errBox.textContent = '';
      var cmd = 'set_kiosk_mode';
      var payload = {{ enabled: false, pin: pinVal }};
      if (pendingAction === 'quit') {{
        cmd = 'exit_app_with_pin';
        payload = {{ pin: pinVal }};
      }} else if (pendingAction === 'settings') {{
        cmd = 'open_desktop_launcher';
        payload = {{ pin: pinVal }};
      }}
      Promise.resolve(invokeDesktop(cmd, payload))
        .then(function(nextState) {{
          input.value = '';
          if (dlg.open) dlg.close();
          if (pendingAction === 'kiosk') {{
            var detail = nextState && typeof nextState === 'object' ? nextState : {{ kiosk_mode: false }};
            window.dispatchEvent(new CustomEvent('fahinex-kiosk-state-changed', {{ detail: detail }}));
            document.dispatchEvent(new CustomEvent('fahinex-kiosk-state-changed', {{ detail: detail }}));
          }}
        }})
        .catch(function(err) {{
          errBox.textContent = String(err || 'PIN salah.');
          input.select();
          input.focus();
        }})
        .finally(function() {{
          submitBtn.disabled = false;
        }});
    }});

    actions.appendChild(cancelBtn);
    actions.appendChild(submitBtn);
    form.appendChild(title);
    form.appendChild(subtitle);
    form.appendChild(input);
    form.appendChild(errBox);
    form.appendChild(actions);
    dlg.appendChild(form);
    document.body.appendChild(dlg);

    pinDialog = dlg;
    pinInput = input;
    pinError = errBox;
    pinSubmitBtn = submitBtn;
    pinSubtitle = subtitle;
    return dlg;
  }}

  function handleExitRequest(action) {{
    pendingAction = action === 'quit' ? 'quit' : (action === 'settings' ? 'settings' : 'kiosk');
    Promise.resolve(invokeDesktop('get_kiosk_state'))
      .then(function(state) {{
        if (!state || !state.kiosk_mode) {{
          if (pendingAction === 'quit') {{
            return invokeDesktop('exit_app_with_pin', {{ pin: null }});
          }}
          if (pendingAction === 'settings') {{
            return invokeDesktop('open_desktop_launcher', {{ pin: null }});
          }}
          return null;
        }}
        if (!state.pin_configured) {{
          if (pendingAction === 'quit') {{
            return invokeDesktop('exit_app_with_pin', {{ pin: null }});
          }}
          if (pendingAction === 'settings') {{
            return invokeDesktop('open_desktop_launcher', {{ pin: null }});
          }}
          return Promise.resolve(invokeDesktop('set_kiosk_mode', {{ enabled: false }})).then(function(nextState) {{
            var detail = nextState && typeof nextState === 'object' ? nextState : {{ kiosk_mode: false }};
            window.dispatchEvent(new CustomEvent('fahinex-kiosk-state-changed', {{ detail: detail }}));
            document.dispatchEvent(new CustomEvent('fahinex-kiosk-state-changed', {{ detail: detail }}));
            return nextState;
          }});
        }}
        var dlg = ensurePinDialog();
        if (!dlg) return null;
        if (pendingAction === 'quit') {{
          pinSubtitle.textContent = 'Masukkan PIN untuk keluar dari aplikasi POS.';
        }} else if (pendingAction === 'settings') {{
          pinSubtitle.textContent = 'Masukkan PIN untuk membuka Pengaturan Server Desktop.';
        }} else {{
          pinSubtitle.textContent = 'Masukkan PIN pemilik/kasir untuk keluar dari Mode Kiosk.';
        }}
        pinError.textContent = '';
        pinInput.value = '';
        pinSubmitBtn.disabled = false;
        if (!dlg.open) {{
          dlg.showModal();
        }}
        pinInput.focus();
        return null;
      }})
      .catch(function() {{}});
  }}

  window.addEventListener('fahinex-kiosk-exit-request', function(ev) {{
    var detail = ev && ev.detail ? ev.detail : {{}};
    handleExitRequest(detail.action || 'kiosk');
  }});

  function stripLeakedWedgeChar(target) {{
    if (!target || typeof target.value !== 'string' || !target.value.length) return;
    var tag = target.tagName ? String(target.tagName).toUpperCase() : '';
    if (tag !== 'INPUT' && tag !== 'TEXTAREA') return;
    var t = tag === 'INPUT' ? String(target.type || 'text').toLowerCase() : 'textarea';
    if (tag === 'INPUT' && (t === 'checkbox' || t === 'radio' || t === 'button' || t === 'submit' || t === 'reset' || t === 'file' || t === 'range' || t === 'color')) return;
    var start = typeof target.selectionStart === 'number' ? target.selectionStart : target.value.length;
    var end = typeof target.selectionEnd === 'number' ? target.selectionEnd : start;
    if (start !== end || start <= 0) return;
    var nextVal = target.value.slice(0, start - 1) + target.value.slice(start);
    var proto = tag === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    var desc = proto && Object.getOwnPropertyDescriptor(proto, 'value');
    if (desc && typeof desc.set === 'function') {{
      desc.set.call(target, nextVal);
    }} else {{
      target.value = nextVal;
    }}
    try {{
      target.setSelectionRange(start - 1, start - 1);
    }} catch (_) {{}}
    try {{
      target.dispatchEvent(new Event('input', {{ bubbles: true }}));
    }} catch (_) {{}}
  }}

  window.addEventListener('keydown', function(e) {{
    if (pinDialog && pinDialog.open) {{
      e.stopPropagation();
      if (e.key === 'Escape') {{
        e.preventDefault();
        pinDialog.close();
      }}
      return;
    }}

    if (window.__FAHINEX_RAW_HID_PINNED__ && !e.ctrlKey && !e.metaKey && !e.altKey) {{
      var now = performance.now ? performance.now() : Date.now();
      var delta = now - wedgeLastKeyAt;
      wedgeLastKeyAt = now;
      var k = typeof e.key === 'string' ? e.key : '';
      if (k.length === 1) {{
        if (delta < 35) {{
          wedgeBufferCount += 1;
          if (wedgeBufferCount === 2) {{
            stripLeakedWedgeChar(e.target || document.activeElement);
          }}
          if (wedgeBufferCount >= 2) {{
            e.preventDefault();
            e.stopPropagation();
            return;
          }}
        }} else {{
          wedgeBufferCount = 1;
        }}
      }} else if (k === 'Enter' && delta < 35 && wedgeBufferCount >= 3) {{
        e.preventDefault();
        e.stopPropagation();
        wedgeBufferCount = 0;
        return;
      }} else {{
        wedgeBufferCount = 0;
      }}
    }}

    var key = typeof e.key === 'string' ? e.key : '';
    var mod = !!(e.ctrlKey || e.metaKey);

    // Escape hatch: Ctrl+Shift+K (Windows/Linux) or Cmd+Shift+K (macOS)
    if (mod && e.shiftKey && (key === 'K' || key === 'k')) {{
      e.preventDefault();
      e.stopPropagation();
      handleExitRequest('kiosk');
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

/// Updates the runtime Raw HID wedge-deduplication flag inside an existing WebView window.
pub fn sync_raw_hid_pinned_to_window(window: &WebviewWindow, pinned: bool) {
    let flag = if pinned { "true" } else { "false" };
    let _ = window.eval(&format!("window.__FAHINEX_RAW_HID_PINNED__ = {flag};"));
}

/// Applies kiosk fullscreen, always-on-top, window decorations, and shortcut guard state
/// to the main desktop window.
pub fn apply_kiosk_to_window(
    window: &WebviewWindow,
    cfg: &DesktopConfig,
    pin_configured: bool,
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
    let next_state = state_from_config(cfg, is_fullscreen, pin_configured);
    if let Ok(state_json) = serde_json::to_string(&next_state) {
        let _ = window.eval(&format!(
            "try {{ var d = {state_json}; window.dispatchEvent(new CustomEvent('fahinex-kiosk-state-changed', {{ detail: d }})); document.dispatchEvent(new CustomEvent('fahinex-kiosk-state-changed', {{ detail: d }})); }} catch (_) {{}}"
        ));
    }
    Ok(next_state)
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
        assert!(!should_block_close(&cfg, false, false));
        assert!(!should_block_close(&cfg, true, false));

        cfg.kiosk_mode = true;
        cfg.kiosk_shortcut_guard = true;
        assert!(is_guard_active(&cfg));
        assert!(should_block_close(&cfg, false, false));
        assert!(!should_block_close(&cfg, false, true));

        // Even when shortcut_guard is false, an active PIN keeps CloseRequested blocked
        cfg.kiosk_shortcut_guard = false;
        assert!(!is_guard_active(&cfg));
        assert!(!should_block_close(&cfg, false, false));
        assert!(should_block_close(&cfg, true, false));
        assert!(!should_block_close(&cfg, true, true));
    }

    #[test]
    fn initialization_script_is_csp_safe_and_handles_pin_exit_requests() {
        let script_on = kiosk_initialization_script(true, false);
        assert!(script_on.contains("window.__FAHINEX_KIOSK_GUARD__ = true;"));
        assert!(script_on.contains("window.__FAHINEX_RAW_HID_PINNED__ = false;"));
        assert!(script_on.contains("fahinex-kiosk-pin-dialog"));
        assert!(script_on.contains("fahinex-kiosk-exit-request"));
        assert!(script_on.contains("fahinex-kiosk-state-changed"));
        assert!(script_on.contains("exit_app_with_pin"));
        assert!(script_on.contains("open_desktop_launcher"));
        assert!(script_on.contains("set_kiosk_mode"));
        assert!(script_on.contains("e.stopPropagation()"));
        assert!(script_on.contains("'F5'"));
        assert!(script_on.contains("'F12'"));
        // CSP-safe: must NEVER inject <style> tags or inline event handlers
        assert!(!script_on.contains("<style"));
        assert!(!script_on.contains("onclick"));

        let script_off = kiosk_initialization_script(false, true);
        assert!(script_off.contains("window.__FAHINEX_KIOSK_GUARD__ = false;"));
        assert!(script_off.contains("window.__FAHINEX_RAW_HID_PINNED__ = true;"));
        assert!(script_off.contains("stripLeakedWedgeChar"));
        assert!(script_off.contains("wedgeBufferCount === 2"));
    }
}
