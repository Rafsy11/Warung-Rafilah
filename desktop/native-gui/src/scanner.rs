use iced::keyboard::{self, key::Named, Key, Modifiers};
use iced::Subscription;
use pos_core::config::BarcodeCaptureMode;
use pos_hardware::barcode_hid::{
    start_raw_hid_listener, start_serial_barcode_listener, BarcodeEvent, WedgeKey,
    WedgeScannerState,
};
use std::hash::{Hash, Hasher};
use std::time::{Duration, Instant};

pub const SCANNER_IDLE_RESET_MS: u64 = 50;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HotkeyAction {
    RouteWarung,
    RouteStock,
    RouteReports,
    RouteOutbox,
    RouteSettings,
    FocusSearch,
    FocusPaymentOrSync,
    ReprintLastReceipt,
    OpenManualItem,
    ClearCart,
    OpenCashDrawer,
    EscapeModal,
    ToggleKiosk,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ScannerAction {
    BarcodeScanned { code: String, source: String },
    Hotkey(HotkeyAction),
}

/// Root `<35ms` HID keyboard-wedge state machine + global POS hotkey detector.
#[derive(Debug)]
pub struct RootScannerPipeline {
    wedge: WedgeScannerState,
    last_event_at: Option<Instant>,
}

impl Default for RootScannerPipeline {
    fn default() -> Self {
        Self::new()
    }
}

impl RootScannerPipeline {
    pub fn new() -> Self {
        Self {
            wedge: WedgeScannerState::new(),
            last_event_at: None,
        }
    }

    pub fn reset(&mut self) {
        self.wedge.reset();
        self.last_event_at = None;
    }

    pub fn is_rapid_sequence(&self) -> bool {
        self.wedge.is_scanning()
    }

    /// Processes a key event with an explicit timestamp `now`.
    /// Distinguishes rapid `<35ms` HID barcode scanner bursts (`>= 4` chars + `Enter`)
    /// from `>=35ms` human typing, while also dispatching global POS hotkeys.
    pub fn process_key_at(
        &mut self,
        key: &Key,
        text: Option<&str>,
        modifiers: Modifiers,
        input_captured: bool,
        now: Instant,
    ) -> Option<ScannerAction> {
        // Hotkeys with modifiers always take priority
        if (modifiers.control() || modifiers.logo()) && modifiers.shift() {
            if let Key::Character(c) = key {
                if c.eq_ignore_ascii_case("k") {
                    self.reset();
                    return Some(ScannerAction::Hotkey(HotkeyAction::ToggleKiosk));
                }
            }
        }

        if modifiers.alt() && !modifiers.control() && !modifiers.logo() {
            if let Key::Character(c) = key {
                if c.eq_ignore_ascii_case("n") {
                    self.reset();
                    return Some(ScannerAction::Hotkey(HotkeyAction::OpenManualItem));
                }
            }
        }

        match key {
            Key::Named(Named::F1) => {
                self.reset();
                return Some(ScannerAction::Hotkey(HotkeyAction::RouteWarung));
            }
            Key::Named(Named::F2) => {
                self.reset();
                return Some(ScannerAction::Hotkey(HotkeyAction::RouteStock));
            }
            Key::Named(Named::F3) => {
                self.reset();
                return Some(ScannerAction::Hotkey(HotkeyAction::RouteReports));
            }
            Key::Named(Named::F4) => {
                self.reset();
                return Some(ScannerAction::Hotkey(HotkeyAction::ClearCart));
            }
            Key::Named(Named::F7) => {
                self.reset();
                return Some(ScannerAction::Hotkey(HotkeyAction::FocusSearch));
            }
            Key::Named(Named::F8) => {
                self.reset();
                return Some(ScannerAction::Hotkey(HotkeyAction::RouteOutbox));
            }
            Key::Named(Named::F9) => {
                self.reset();
                return Some(ScannerAction::Hotkey(HotkeyAction::FocusPaymentOrSync));
            }
            Key::Named(Named::F10) => {
                self.reset();
                return Some(ScannerAction::Hotkey(HotkeyAction::ReprintLastReceipt));
            }
            Key::Named(Named::F11) => {
                self.reset();
                return Some(ScannerAction::Hotkey(HotkeyAction::RouteSettings));
            }
            Key::Named(Named::Escape) => {
                self.reset();
                return Some(ScannerAction::Hotkey(HotkeyAction::EscapeModal));
            }
            _ => {}
        }

        if !input_captured && !modifiers.control() && !modifiers.alt() && !modifiers.logo() {
            if let Key::Character(c) = key {
                if c.as_str() == "*" {
                    self.reset();
                    return Some(ScannerAction::Hotkey(HotkeyAction::OpenCashDrawer));
                }
            }
        }

        // Ignore modified shortcuts (Ctrl+C, Alt+Tab, etc.) for wedge capture
        if modifiers.control() || modifiers.alt() || modifiers.logo() {
            return None;
        }

        // Reset stale buffer if idle > 50ms
        if let Some(prev) = self.last_event_at {
            if now.saturating_duration_since(prev) > Duration::from_millis(SCANNER_IDLE_RESET_MS) {
                self.wedge.reset();
            }
        }

        let wedge_key = map_iced_key_to_wedge(key, text);
        let emitted = self.wedge.process_key_at(wedge_key, now);
        self.last_event_at = if matches!(wedge_key, WedgeKey::Enter) {
            None
        } else {
            Some(now)
        };

        emitted.map(|code| ScannerAction::BarcodeScanned {
            code,
            source: "wedge".to_string(),
        })
    }
}

fn map_iced_key_to_wedge(key: &Key, text: Option<&str>) -> WedgeKey {
    match key {
        Key::Named(Named::Enter) => WedgeKey::Enter,
        Key::Named(Named::Space) => WedgeKey::Char(' '),
        Key::Character(ch) => {
            let candidate = text
                .and_then(|t| t.chars().next())
                .or_else(|| ch.chars().next());
            match candidate {
                Some(c) if !c.is_control() => WedgeKey::Char(c),
                _ => WedgeKey::Other,
            }
        }
        _ => WedgeKey::Other,
    }
}

#[derive(Debug, Clone)]
pub struct RawKeyPress {
    pub key: Key,
    pub text: Option<String>,
    pub modifiers: Modifiers,
    pub captured: bool,
    pub at: Instant,
}

fn capture_raw_key_press(
    event: iced::Event,
    status: iced::event::Status,
    _window_id: iced::window::Id,
) -> Option<RawKeyPress> {
    let iced::Event::Keyboard(keyboard::Event::KeyPressed {
        key,
        modifiers,
        text,
        ..
    }) = event
    else {
        return None;
    };

    Some(RawKeyPress {
        key,
        text: text.map(|s| s.to_string()),
        modifiers,
        captured: matches!(status, iced::event::Status::Captured),
        at: Instant::now(),
    })
}

/// Global keyboard-wedge `iced::event::listen_with` subscription capturing `<35ms` HID bursts
/// even when search inputs are not focused.
pub fn wedge_subscription<M>(map_key: fn(RawKeyPress) -> M) -> Subscription<M>
where
    M: Send + 'static,
{
    iced::event::listen_with(capture_raw_key_press).map(map_key)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HardwareScannerConfig {
    pub mode: BarcodeCaptureMode,
    pub serial_port: String,
    pub baud_rate: u32,
    pub vid_pid: String,
}

impl Hash for HardwareScannerConfig {
    fn hash<H: Hasher>(&self, state: &mut H) {
        let tag: u8 = match self.mode {
            BarcodeCaptureMode::Wedge => 0,
            BarcodeCaptureMode::Serial => 1,
            BarcodeCaptureMode::RawHid => 2,
        };
        tag.hash(state);
        self.serial_port.hash(state);
        self.baud_rate.hash(state);
        self.vid_pid.hash(state);
    }
}

/// Optional `pos_hardware` background subscription for exclusive Serial Virtual-COM
/// or Windows Raw Input HID barcode capture.
pub fn hardware_barcode_subscription<M>(
    cfg: HardwareScannerConfig,
    map_event: fn(BarcodeEvent) -> M,
    map_error: fn(String) -> M,
) -> Subscription<M>
where
    M: Send + 'static,
{
    if cfg.mode == BarcodeCaptureMode::Wedge {
        return Subscription::none();
    }
    if cfg.mode == BarcodeCaptureMode::Serial && cfg.serial_port.trim().is_empty() {
        return Subscription::none();
    }

    let id = cfg.clone();
    iced::Subscription::run_with_id(
        id,
        iced::stream::channel(32, move |mut output| async move {
            use iced::futures::StreamExt;

            let (tx, mut rx) = iced::futures::channel::mpsc::channel::<BarcodeEvent>(32);
            let handle_res = match cfg.mode {
                BarcodeCaptureMode::Serial => {
                    start_serial_barcode_listener(&cfg.serial_port, cfg.baud_rate, move |ev| {
                        let mut sender = tx.clone();
                        let _ = sender.try_send(ev);
                    })
                }
                BarcodeCaptureMode::RawHid => {
                    let filter = if cfg.vid_pid.trim().is_empty() {
                        None
                    } else {
                        Some(cfg.vid_pid.clone())
                    };
                    start_raw_hid_listener(filter, move |ev| {
                        let mut sender = tx.clone();
                        let _ = sender.try_send(ev);
                    })
                }
                BarcodeCaptureMode::Wedge => return,
            };

            let mut handle = match handle_res {
                Ok(h) => h,
                Err(err) => {
                    let _ = output.try_send(map_error(err));
                    return;
                }
            };

            while let Some(ev) = rx.next().await {
                if output.try_send(map_event(ev)).is_err() {
                    break;
                }
            }

            handle.stop();
        }),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_rapid_hid_burst_even_when_input_unfocused() {
        let mut pipeline = RootScannerPipeline::new();
        let mut now = Instant::now();
        let code = "899100210001";

        for (idx, ch) in code.chars().enumerate() {
            if idx > 0 {
                now += Duration::from_millis(7);
            }
            let s = ch.to_string();
            let key = Key::Character(s.clone().into());
            let action = pipeline.process_key_at(&key, Some(&s), Modifiers::empty(), false, now);
            assert_eq!(action, None);
        }

        now += Duration::from_millis(8);
        let action = pipeline.process_key_at(
            &Key::Named(Named::Enter),
            None,
            Modifiers::empty(),
            false,
            now,
        );
        assert_eq!(
            action,
            Some(ScannerAction::BarcodeScanned {
                code: code.to_string(),
                source: "wedge".to_string(),
            })
        );
    }

    #[test]
    fn rejects_slow_human_typing_at_or_above_35ms() {
        let mut pipeline = RootScannerPipeline::new();
        let mut now = Instant::now();

        for ch in ['8', '9', '9', '1', '2', '3'] {
            now += Duration::from_millis(45);
            let s = ch.to_string();
            let key = Key::Character(s.clone().into());
            assert_eq!(
                pipeline.process_key_at(&key, Some(&s), Modifiers::empty(), true, now),
                None
            );
        }

        now += Duration::from_millis(45);
        assert_eq!(
            pipeline.process_key_at(
                &Key::Named(Named::Enter),
                None,
                Modifiers::empty(),
                true,
                now,
            ),
            None
        );

        // Exact boundary 35ms is also rejected (< 35ms strictly required)
        let mut t2 = now + Duration::from_millis(200);
        for (idx, ch) in ['1', '2', '3', '4', '5'].iter().enumerate() {
            if idx > 0 {
                t2 += Duration::from_millis(35);
            }
            let s = ch.to_string();
            let key = Key::Character(s.clone().into());
            assert_eq!(
                pipeline.process_key_at(&key, Some(&s), Modifiers::empty(), false, t2),
                None
            );
        }
        t2 += Duration::from_millis(35);
        assert_eq!(
            pipeline.process_key_at(
                &Key::Named(Named::Enter),
                None,
                Modifiers::empty(),
                false,
                t2,
            ),
            None
        );
    }

    #[test]
    fn dispatches_global_hotkeys_and_kiosk_escape() {
        let mut pipeline = RootScannerPipeline::new();
        let now = Instant::now();

        assert_eq!(
            pipeline.process_key_at(
                &Key::Named(Named::F1),
                None,
                Modifiers::empty(),
                true,
                now
            ),
            Some(ScannerAction::Hotkey(HotkeyAction::RouteWarung))
        );
        assert_eq!(
            pipeline.process_key_at(
                &Key::Named(Named::Escape),
                None,
                Modifiers::empty(),
                true,
                now
            ),
            Some(ScannerAction::Hotkey(HotkeyAction::EscapeModal))
        );

        let ctrl_shift = Modifiers::CTRL | Modifiers::SHIFT;
        assert_eq!(
            pipeline.process_key_at(
                &Key::Character("k".into()),
                None,
                ctrl_shift,
                true,
                now
            ),
            Some(ScannerAction::Hotkey(HotkeyAction::ToggleKiosk))
        );
        assert_eq!(
            pipeline.process_key_at(
                &Key::Named(Named::F7),
                None,
                Modifiers::empty(),
                true,
                now
            ),
            Some(ScannerAction::Hotkey(HotkeyAction::FocusSearch))
        );
        assert_eq!(
            pipeline.process_key_at(
                &Key::Named(Named::F9),
                None,
                Modifiers::empty(),
                true,
                now
            ),
            Some(ScannerAction::Hotkey(HotkeyAction::FocusPaymentOrSync))
        );
        assert_eq!(
            pipeline.process_key_at(
                &Key::Named(Named::F10),
                None,
                Modifiers::empty(),
                true,
                now
            ),
            Some(ScannerAction::Hotkey(HotkeyAction::ReprintLastReceipt))
        );
        assert_eq!(
            pipeline.process_key_at(
                &Key::Named(Named::F11),
                None,
                Modifiers::empty(),
                true,
                now
            ),
            Some(ScannerAction::Hotkey(HotkeyAction::RouteSettings))
        );
        assert_eq!(
            pipeline.process_key_at(
                &Key::Character("n".into()),
                None,
                Modifiers::ALT,
                true,
                now
            ),
            Some(ScannerAction::Hotkey(HotkeyAction::OpenManualItem))
        );
    }
}
