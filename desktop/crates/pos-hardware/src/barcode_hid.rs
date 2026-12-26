use serde::{Deserialize, Serialize};
use serialport::SerialPortType;
use std::io::Read;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

#[cfg(target_os = "windows")]
use std::sync::atomic::AtomicU32;

pub const DEFAULT_WEDGE_THRESHOLD_MS: u64 = 35;
pub const DEFAULT_MIN_BARCODE_LEN: usize = 4;
pub const MAX_BARCODE_BUFFER_LEN: usize = 128;
const SERIAL_BARCODE_TIMEOUT: Duration = Duration::from_millis(100);

/// Metadata describing an available serial or USB Raw HID barcode scanner device.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BarcodeDeviceInfo {
    pub name: String,
    pub device_id: String,
    pub vid_pid: Option<String>,
    pub transport: String,
}

/// Emitted barcode scan payload from serial or Raw HID capture listeners.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BarcodeEvent {
    pub code: String,
    pub source: String,
    pub vid_pid: Option<String>,
}

/// Key event fed into [`WedgeScannerState`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WedgeKey {
    Char(char),
    Enter,
    Other,
}

/// Timing-based HID keyboard-wedge scanner state machine.
///
/// Distinguishes rapid barcode scanner bursts (`< 35ms` inter-keystroke interval,
/// minimum length `>= 4`, terminated by `Enter`) from slower human typing.
#[derive(Debug, Clone)]
pub struct WedgeScannerState {
    buffer: String,
    last_key_at: Option<Instant>,
    is_rapid_sequence: bool,
    threshold_ms: u64,
    min_len: usize,
}

impl Default for WedgeScannerState {
    fn default() -> Self {
        Self::new()
    }
}

impl WedgeScannerState {
    /// Creates a [`WedgeScannerState`] with the default `< 35ms` threshold and `>= 4` length.
    pub fn new() -> Self {
        Self::with_config(DEFAULT_WEDGE_THRESHOLD_MS, DEFAULT_MIN_BARCODE_LEN)
    }

    /// Creates a [`WedgeScannerState`] with custom timing threshold and minimum barcode length.
    pub fn with_config(threshold_ms: u64, min_len: usize) -> Self {
        Self {
            buffer: String::with_capacity(32),
            last_key_at: None,
            is_rapid_sequence: false,
            threshold_ms: threshold_ms.max(1),
            min_len: min_len.max(1),
        }
    }

    pub fn buffer(&self) -> &str {
        &self.buffer
    }

    pub fn is_scanning(&self) -> bool {
        self.is_rapid_sequence
    }

    pub fn reset(&mut self) {
        self.buffer.clear();
        self.last_key_at = None;
        self.is_rapid_sequence = false;
    }

    /// Processes a key event using an explicit inter-keystroke interval (`elapsed_ms`).
    ///
    /// Returns `Some(barcode)` when `Enter` terminates a rapid (`< threshold_ms`)
    /// sequence of length `>= min_len`. Slow human keystrokes (`>= threshold_ms`)
    /// flush any stale prefix.
    pub fn process_key_with_elapsed(
        &mut self,
        key: WedgeKey,
        elapsed_ms: Option<u64>,
    ) -> Option<String> {
        let is_rapid = elapsed_ms.is_some_and(|ms| ms < self.threshold_ms);

        match key {
            WedgeKey::Char(ch) => {
                if ch.is_control() {
                    return None;
                }
                if self.buffer.is_empty() {
                    self.buffer.push(ch);
                    self.is_rapid_sequence = false;
                } else if is_rapid {
                    if self.buffer.len() < MAX_BARCODE_BUFFER_LEN {
                        self.buffer.push(ch);
                    }
                    self.is_rapid_sequence = true;
                } else {
                    // Slow human keystroke: flush stale buffer and keep only latest candidate char
                    self.buffer.clear();
                    self.buffer.push(ch);
                    self.is_rapid_sequence = false;
                }
                None
            }
            WedgeKey::Enter => {
                let valid_timing = self.is_rapid_sequence && is_rapid;
                let result = if valid_timing && self.buffer.len() >= self.min_len {
                    Some(self.buffer.clone())
                } else {
                    None
                };
                self.buffer.clear();
                self.is_rapid_sequence = false;
                result
            }
            WedgeKey::Other => {
                if !is_rapid {
                    self.buffer.clear();
                    self.is_rapid_sequence = false;
                }
                None
            }
        }
    }

    /// Processes a key event timestamped with `now`.
    pub fn process_key_at(&mut self, key: WedgeKey, now: Instant) -> Option<String> {
        let elapsed_ms = self
            .last_key_at
            .map(|prev| now.saturating_duration_since(prev).as_millis() as u64);
        self.last_key_at = Some(now);
        let emitted = self.process_key_with_elapsed(key, elapsed_ms);
        if matches!(key, WedgeKey::Enter) {
            self.last_key_at = None;
        }
        emitted
    }
}

/// Handle controlling a running background barcode capture thread (Serial or Raw HID).
pub struct BarcodeListenerHandle {
    stop_flag: Arc<AtomicBool>,
    join_handle: Option<JoinHandle<()>>,
    #[cfg(target_os = "windows")]
    win_thread_id: Arc<AtomicU32>,
}

impl BarcodeListenerHandle {
    pub fn is_running(&self) -> bool {
        !self.stop_flag.load(Ordering::Acquire)
            && self
                .join_handle
                .as_ref()
                .is_some_and(|handle| !handle.is_finished())
    }

    /// Signals the background listener thread to exit and waits for it to join.
    pub fn stop(&mut self) {
        self.stop_flag.store(true, Ordering::SeqCst);

        #[cfg(target_os = "windows")]
        {
            let tid = self.win_thread_id.load(Ordering::Acquire);
            if tid != 0 {
                unsafe {
                    windows_sys::Win32::UI::WindowsAndMessaging::PostThreadMessageW(
                        tid,
                        windows_sys::Win32::UI::WindowsAndMessaging::WM_QUIT,
                        0,
                        0,
                    );
                }
            }
        }

        if let Some(handle) = self.join_handle.take() {
            let _ = handle.join();
        }
    }
}

impl Drop for BarcodeListenerHandle {
    fn drop(&mut self) {
        self.stop();
    }
}

/// Normalizes a `VID:PID` string (`"05E0:1200"` -> `"05e0:1200"`).
pub fn normalize_vid_pid(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().to_ascii_lowercase();
    let (vid, pid) = trimmed
        .split_once(':')
        .ok_or_else(|| "Format VID:PID harus 'xxxx:yyyy' (contoh: '05e0:1200').".to_string())?;
    let valid_hex = |s: &str| s.len() == 4 && s.chars().all(|c| c.is_ascii_hexdigit());
    if !valid_hex(vid) || !valid_hex(pid) {
        return Err("Format VID:PID harus 4 digit hex dipisah ':' (contoh: '05e0:1200').".to_string());
    }
    Ok(format!("{vid}:{pid}"))
}

/// Extracts lowercase `"xxxx:yyyy"` from a Windows/USB device path such as
/// `\\?\HID#VID_05E0&PID_1200#...`.
pub fn extract_vid_pid_from_path(raw: &str) -> Option<String> {
    let upper = raw.to_ascii_uppercase();
    let vid_pos = upper.find("VID_")?;
    let vid_slice = upper.get(vid_pos + 4..vid_pos + 8)?;
    if !vid_slice.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }

    let rest = &upper[vid_pos + 8..];
    let pid_pos = rest.find("PID_")?;
    let pid_slice = rest.get(pid_pos + 4..pid_pos + 8)?;
    if !pid_slice.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }

    Some(format!(
        "{}:{}",
        vid_slice.to_ascii_lowercase(),
        pid_slice.to_ascii_lowercase()
    ))
}

fn sanitize_serial_barcode_line(raw: &[u8]) -> String {
    let text = String::from_utf8_lossy(raw);
    text.chars()
        .filter(|ch| !ch.is_control())
        .collect::<String>()
        .trim()
        .to_string()
}

/// Reads newline/CR-delimited barcode scans from any [`Read`] stream until EOF or `stop_flag`.
pub fn read_barcode_lines_from_reader<R: Read, F>(
    reader: &mut R,
    stop_flag: &AtomicBool,
    mut on_code: F,
) -> Result<usize, String>
where
    F: FnMut(String),
{
    let mut byte = [0u8; 1];
    let mut line: Vec<u8> = Vec::with_capacity(64);
    let mut emitted = 0usize;

    while !stop_flag.load(Ordering::Acquire) {
        match reader.read(&mut byte) {
            Ok(0) => break,
            Ok(_) => {
                let b = byte[0];
                if b == b'\r' || b == b'\n' {
                    if !line.is_empty() {
                        let code = sanitize_serial_barcode_line(&line);
                        line.clear();
                        if !code.is_empty() {
                            on_code(code);
                            emitted += 1;
                        }
                    }
                } else if line.len() < MAX_BARCODE_BUFFER_LEN {
                    line.push(b);
                }
            }
            Err(err)
                if matches!(
                    err.kind(),
                    std::io::ErrorKind::TimedOut
                        | std::io::ErrorKind::WouldBlock
                        | std::io::ErrorKind::Interrupted
                ) =>
            {
                continue;
            }
            Err(err) => return Err(format!("Gagal membaca stream barcode serial: {err}")),
        }
    }

    if !stop_flag.load(Ordering::Acquire) && !line.is_empty() {
        let code = sanitize_serial_barcode_line(&line);
        if !code.is_empty() {
            on_code(code);
            emitted += 1;
        }
    }

    Ok(emitted)
}

/// Opens an exclusive Virtual-COM serial port and streams barcode scans on a background thread.
pub fn start_serial_barcode_listener<F>(
    port_name: &str,
    baud_rate: u32,
    mut on_event: F,
) -> Result<BarcodeListenerHandle, String>
where
    F: FnMut(BarcodeEvent) + Send + 'static,
{
    let trimmed_port = port_name.trim().to_string();
    if trimmed_port.is_empty() {
        return Err("Port serial barcode scanner belum dipilih.".to_string());
    }
    if baud_rate == 0 {
        return Err("Baud rate serial barcode scanner harus lebih dari 0.".to_string());
    }

    let vid_pid = serialport::available_ports()
        .unwrap_or_default()
        .into_iter()
        .find(|p| p.port_name.eq_ignore_ascii_case(&trimmed_port))
        .and_then(|p| match p.port_type {
            SerialPortType::UsbPort(info) => Some(format!("{:04x}:{:04x}", info.vid, info.pid)),
            _ => None,
        });

    let mut port = serialport::new(&trimmed_port, baud_rate)
        .timeout(SERIAL_BARCODE_TIMEOUT)
        .open()
        .map_err(|err| format!("Gagal membuka port barcode serial '{trimmed_port}': {err}"))?;

    let stop_flag = Arc::new(AtomicBool::new(false));
    let thread_stop = Arc::clone(&stop_flag);
    #[cfg(target_os = "windows")]
    let win_thread_id = Arc::new(AtomicU32::new(0));

    let join_handle = thread::Builder::new()
        .name("pos-barcode-serial".to_string())
        .spawn(move || {
            let _ = read_barcode_lines_from_reader(&mut port, &thread_stop, |code| {
                on_event(BarcodeEvent {
                    code,
                    source: "serial".to_string(),
                    vid_pid: vid_pid.clone(),
                });
            });
        })
        .map_err(|err| format!("Gagal memulai thread barcode serial: {err}"))?;

    Ok(BarcodeListenerHandle {
        stop_flag,
        join_handle: Some(join_handle),
        #[cfg(target_os = "windows")]
        win_thread_id,
    })
}

/// Enumerates serial Virtual-COM ports and (on Windows) Raw Input HID keyboard/scanner devices.
pub fn list_barcode_devices() -> Vec<BarcodeDeviceInfo> {
    let mut devices = Vec::new();

    if let Ok(ports) = serialport::available_ports() {
        for port in ports {
            let (name, vid_pid) = match port.port_type {
                SerialPortType::UsbPort(info) => {
                    let vp = format!("{:04x}:{:04x}", info.vid, info.pid);
                    let label = match (info.manufacturer, info.product) {
                        (Some(m), Some(p)) if !m.trim().is_empty() || !p.trim().is_empty() => {
                            format!("{} {} ({})", m.trim(), p.trim(), port.port_name)
                                .trim()
                                .to_string()
                        }
                        _ => format!("USB Serial ({})", port.port_name),
                    };
                    (label, Some(vp))
                }
                SerialPortType::BluetoothPort => (
                    format!("Bluetooth Serial ({})", port.port_name),
                    None,
                ),
                SerialPortType::PciPort => (format!("PCI Serial ({})", port.port_name), None),
                SerialPortType::Unknown => (format!("Serial Port ({})", port.port_name), None),
            };

            devices.push(BarcodeDeviceInfo {
                name,
                device_id: port.port_name,
                vid_pid,
                transport: "serial".to_string(),
            });
        }
    }

    #[cfg(target_os = "windows")]
    {
        devices.extend(win32::enumerate_raw_input_devices());
    }

    devices
}

/// Starts a background Raw HID keyboard capture listener pinned to an optional `VID:PID`.
///
/// On Windows, uses an invisible `HWND_MESSAGE` window with `RegisterRawInputDevices`
/// (`RIDEV_INPUTSINK`) and shuts down cleanly via `PostThreadMessageW(WM_QUIT)`.
pub fn start_raw_hid_listener<F>(
    vid_pid_filter: Option<String>,
    on_event: F,
) -> Result<BarcodeListenerHandle, String>
where
    F: FnMut(BarcodeEvent) + Send + 'static,
{
    let normalized_filter = match vid_pid_filter {
        Some(raw) if !raw.trim().is_empty() => normalize_vid_pid(&raw)?,
        _ => {
            return Err(
                "Mode Raw HID global membutuhkan filter VID:PID scanner spesifik agar tidak menangkap ketikan keyboard umum."
                    .to_string(),
            );
        }
    };

    #[cfg(target_os = "windows")]
    {
        win32::start_raw_hid_listener_win(normalized_filter, on_event)
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (normalized_filter, on_event);
        Err(
            "Raw HID device pinning saat ini hanya didukung di Windows. Gunakan mode 'wedge' atau 'serial'."
                .to_string(),
        )
    }
}

#[cfg(target_os = "windows")]
mod win32 {
    use super::*;
    use std::collections::HashMap;
    use std::ffi::c_void;
    use std::mem::{size_of, zeroed};
    use std::ptr::{null, null_mut};
    use std::sync::mpsc;
    use windows_sys::Win32::Foundation::HANDLE;
    use windows_sys::Win32::System::Threading::GetCurrentThreadId;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        VK_LSHIFT, VK_NUMPAD0, VK_NUMPAD9, VK_OEM_1, VK_OEM_2, VK_OEM_MINUS, VK_OEM_PERIOD,
        VK_OEM_PLUS, VK_RETURN, VK_RSHIFT, VK_SHIFT, VK_SPACE,
    };
    use windows_sys::Win32::UI::Input::{
        GetRawInputData, GetRawInputDeviceInfoW, GetRawInputDeviceList, RegisterRawInputDevices,
        HRAWINPUT, RAWINPUTDEVICE, RAWINPUTDEVICELIST, RAWINPUTHEADER, RAWKEYBOARD, RIDEV_INPUTSINK,
        RIDI_DEVICENAME, RID_INPUT, RIM_TYPEHID, RIM_TYPEKEYBOARD,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DestroyWindow, DispatchMessageW, GetMessageW, TranslateMessage,
        HWND_MESSAGE, MSG, WM_INPUT,
    };

    const RI_KEY_BREAK_FLAG: u16 = 0x0001;
    const HID_USAGE_PAGE_GENERIC: u16 = 0x01;
    const HID_USAGE_GENERIC_KEYBOARD: u16 = 0x06;

    fn query_device_name(device_handle: HANDLE) -> Option<String> {
        unsafe {
            let mut char_count: u32 = 0;
            let first = GetRawInputDeviceInfoW(
                device_handle,
                RIDI_DEVICENAME,
                null_mut(),
                &mut char_count,
            );
            if first == u32::MAX || char_count == 0 {
                return None;
            }
            let mut buf = vec![0u16; char_count as usize];
            let written = GetRawInputDeviceInfoW(
                device_handle,
                RIDI_DEVICENAME,
                buf.as_mut_ptr() as *mut c_void,
                &mut char_count,
            );
            if written == u32::MAX {
                return None;
            }
            let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
            let decoded = String::from_utf16_lossy(&buf[..end]);
            if decoded.trim().is_empty() {
                None
            } else {
                Some(decoded)
            }
        }
    }

    pub(super) fn enumerate_raw_input_devices() -> Vec<BarcodeDeviceInfo> {
        let mut results = Vec::new();
        unsafe {
            let mut count: u32 = 0;
            let entry_size = size_of::<RAWINPUTDEVICELIST>() as u32;
            if GetRawInputDeviceList(null_mut(), &mut count, entry_size) != 0 || count == 0 {
                return results;
            }

            let mut list: Vec<RAWINPUTDEVICELIST> = vec![zeroed(); count as usize];
            let fetched = GetRawInputDeviceList(list.as_mut_ptr(), &mut count, entry_size);
            if fetched == u32::MAX {
                return results;
            }

            for item in list.into_iter().take(fetched as usize) {
                if item.dwType != RIM_TYPEKEYBOARD && item.dwType != RIM_TYPEHID {
                    continue;
                }
                let Some(device_path) = query_device_name(item.hDevice) else {
                    continue;
                };
                if device_path.to_ascii_uppercase().contains("ROOT#RDP_") {
                    continue;
                }

                let vid_pid = extract_vid_pid_from_path(&device_path);
                let kind_label = if item.dwType == RIM_TYPEKEYBOARD {
                    "HID Keyboard"
                } else {
                    "HID Device"
                };
                let name = match &vid_pid {
                    Some(vp) => format!("{kind_label} [{vp}]"),
                    None => kind_label.to_string(),
                };

                results.push(BarcodeDeviceInfo {
                    name,
                    device_id: device_path,
                    vid_pid,
                    transport: "raw_hid".to_string(),
                });
            }
        }
        results
    }

    fn vkey_to_wedge_key(vkey: u16, shift_down: bool) -> WedgeKey {
        match vkey {
            VK_RETURN => WedgeKey::Enter,
            VK_SPACE => WedgeKey::Char(' '),
            0x30..=0x39 => {
                let ch = (b'0' + (vkey - 0x30) as u8) as char;
                WedgeKey::Char(ch)
            }
            VK_NUMPAD0..=VK_NUMPAD9 => {
                let ch = (b'0' + (vkey - VK_NUMPAD0) as u8) as char;
                WedgeKey::Char(ch)
            }
            0x41..=0x5A => {
                let base = b'a' + (vkey - 0x41) as u8;
                let ch = if shift_down {
                    (base as char).to_ascii_uppercase()
                } else {
                    base as char
                };
                WedgeKey::Char(ch)
            }
            VK_OEM_MINUS => WedgeKey::Char(if shift_down { '_' } else { '-' }),
            VK_OEM_PERIOD => WedgeKey::Char('.'),
            VK_OEM_2 => WedgeKey::Char('/'),
            VK_OEM_PLUS => WedgeKey::Char(if shift_down { '+' } else { '=' }),
            VK_OEM_1 => WedgeKey::Char(if shift_down { ':' } else { ';' }),
            _ => WedgeKey::Other,
        }
    }

    pub(super) fn start_raw_hid_listener_win<F>(
        vid_pid_filter: String,
        mut on_event: F,
    ) -> Result<BarcodeListenerHandle, String>
    where
        F: FnMut(BarcodeEvent) + Send + 'static,
    {
        let stop_flag = Arc::new(AtomicBool::new(false));
        let thread_stop = Arc::clone(&stop_flag);
        let win_thread_id = Arc::new(AtomicU32::new(0));
        let thread_tid_ref = Arc::clone(&win_thread_id);
        let (ready_tx, ready_rx) = mpsc::sync_channel::<Result<(), String>>(1);

        let join_handle = thread::Builder::new()
            .name("pos-barcode-raw-hid".to_string())
            // SAFETY: Win32 Raw Input APIs below operate exclusively on thread-owned
            // `HWND_MESSAGE` handle `hwnd`, NUL-terminated UTF-16 slices, initialized
            // structs, and bounds-checked unaligned reads into `raw_buf`.
            .spawn(move || unsafe {
                let tid = GetCurrentThreadId();
                thread_tid_ref.store(tid, Ordering::Release);

                let class_name: Vec<u16> = "STATIC\0".encode_utf16().collect();
                let window_title: Vec<u16> = format!("FahinexRawHid_{tid}\0").encode_utf16().collect();

                let hwnd = CreateWindowExW(
                    0,
                    class_name.as_ptr(),
                    window_title.as_ptr(),
                    0,
                    0,
                    0,
                    0,
                    0,
                    HWND_MESSAGE,
                    null_mut(),
                    null_mut(),
                    null(),
                );

                if hwnd.is_null() {
                    let _ = ready_tx.send(Err("Gagal membuat HWND_MESSAGE Raw Input.".to_string()));
                    return;
                }

                let rid = RAWINPUTDEVICE {
                    usUsagePage: HID_USAGE_PAGE_GENERIC,
                    usUsage: HID_USAGE_GENERIC_KEYBOARD,
                    dwFlags: RIDEV_INPUTSINK,
                    hwndTarget: hwnd,
                };

                if RegisterRawInputDevices(&rid, 1, size_of::<RAWINPUTDEVICE>() as u32) == 0 {
                    DestroyWindow(hwnd);
                    let _ = ready_tx.send(Err(
                        "Gagal mendaftarkan RegisterRawInputDevices untuk barcode HID.".to_string(),
                    ));
                    return;
                }

                let _ = ready_tx.send(Ok(()));

                let mut msg: MSG = zeroed();
                let mut scanner = WedgeScannerState::new();
                let mut shift_down = false;
                let mut device_vid_cache: HashMap<usize, Option<String>> = HashMap::new();
                let mut raw_buf: Vec<u8> = Vec::with_capacity(64);

                while !thread_stop.load(Ordering::Acquire) {
                    let ret = GetMessageW(&mut msg, null_mut(), 0, 0);
                    if ret <= 0 {
                        break;
                    }

                    if msg.message == WM_INPUT {
                        let hraw = msg.lParam as HRAWINPUT;
                        let mut data_size: u32 = 0;
                        let header_size = size_of::<RAWINPUTHEADER>() as u32;
                        if GetRawInputData(hraw, RID_INPUT, null_mut(), &mut data_size, header_size)
                            == 0
                            && data_size > 0
                        {
                            raw_buf.resize(data_size as usize, 0);
                            let copied = GetRawInputData(
                                hraw,
                                RID_INPUT,
                                raw_buf.as_mut_ptr() as *mut c_void,
                                &mut data_size,
                                header_size,
                            );
                            let header_len = size_of::<RAWINPUTHEADER>();
                            let kb_len = size_of::<RAWKEYBOARD>();
                            if copied != u32::MAX
                                && (copied as usize) <= raw_buf.len()
                                && (copied as usize) >= header_len
                            {
                                let header = std::ptr::read_unaligned(
                                    raw_buf.as_ptr() as *const RAWINPUTHEADER,
                                );
                                if header.dwType == RIM_TYPEKEYBOARD
                                    && (copied as usize) >= header_len + kb_len
                                {
                                    let kb = std::ptr::read_unaligned(
                                        raw_buf.as_ptr().add(header_len) as *const RAWKEYBOARD,
                                    );
                                    let is_break = (kb.Flags & RI_KEY_BREAK_FLAG) != 0;

                                    if matches!(kb.VKey, VK_SHIFT | VK_LSHIFT | VK_RSHIFT) {
                                        shift_down = !is_break;
                                    } else if !is_break {
                                        let dev_key = header.hDevice as usize;
                                        let dev_vid_pid = device_vid_cache
                                            .entry(dev_key)
                                            .or_insert_with(|| {
                                                query_device_name(header.hDevice)
                                                    .and_then(|p| extract_vid_pid_from_path(&p))
                                            })
                                            .clone();

                                        if dev_vid_pid.as_deref() == Some(vid_pid_filter.as_str()) {
                                            let key = vkey_to_wedge_key(kb.VKey, shift_down);
                                            if let Some(code) =
                                                scanner.process_key_at(key, Instant::now())
                                            {
                                                on_event(BarcodeEvent {
                                                    code,
                                                    source: "raw_hid".to_string(),
                                                    vid_pid: dev_vid_pid,
                                                });
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }

                    TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }

                DestroyWindow(hwnd);
            })
            .map_err(|err| format!("Gagal memulai thread Raw HID: {err}"))?;

        match ready_rx.recv() {
            Ok(Ok(())) => Ok(BarcodeListenerHandle {
                stop_flag,
                join_handle: Some(join_handle),
                win_thread_id,
            }),
            Ok(Err(err)) => {
                let _ = join_handle.join();
                Err(err)
            }
            Err(_) => {
                let _ = join_handle.join();
                Err("Thread Raw HID berhenti sebelum selesai inisialisasi.".to_string())
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;
    use std::sync::{Arc, Mutex};

    #[test]
    fn raw_hid_rejects_missing_or_empty_vid_pid_filter() {
        assert!(start_raw_hid_listener(None, |_| {}).is_err());
        assert!(start_raw_hid_listener(Some("   ".to_string()), |_| {}).is_err());
        assert!(start_raw_hid_listener(Some("invalid".to_string()), |_| {}).is_err());
    }

    #[test]
    fn wedge_scanner_accepts_rapid_burst_and_rejects_slow_human_typing() {
        let mut scanner = WedgeScannerState::new();
        let base = Instant::now();

        // Rapid scan (< 35ms per char): "899100210" + Enter
        let digits = ['8', '9', '9', '1', '0', '0', '2', '1', '0'];
        let mut t = base;
        for (idx, ch) in digits.iter().enumerate() {
            if idx > 0 {
                t += Duration::from_millis(8);
            }
            assert_eq!(scanner.process_key_at(WedgeKey::Char(*ch), t), None);
        }
        t += Duration::from_millis(8);
        let scanned = scanner.process_key_at(WedgeKey::Enter, t);
        assert_eq!(scanned.as_deref(), Some("899100210"));
        assert_eq!(scanner.buffer(), "");

        // Slow human typing (> 35ms per char): "89910" + Enter should NOT emit
        let mut human_t = t + Duration::from_millis(200);
        for ch in ['8', '9', '9', '1', '0'] {
            human_t += Duration::from_millis(80);
            assert_eq!(scanner.process_key_at(WedgeKey::Char(ch), human_t), None);
        }
        human_t += Duration::from_millis(80);
        assert_eq!(scanner.process_key_at(WedgeKey::Enter, human_t), None);
    }

    #[test]
    fn wedge_scanner_enforces_min_length_and_flushes_slow_prefix() {
        let mut scanner = WedgeScannerState::new();

        // Too short (< 4 chars) even when rapid
        assert_eq!(
            scanner.process_key_with_elapsed(WedgeKey::Char('1'), None),
            None
        );
        assert_eq!(
            scanner.process_key_with_elapsed(WedgeKey::Char('2'), Some(5)),
            None
        );
        assert_eq!(
            scanner.process_key_with_elapsed(WedgeKey::Char('3'), Some(5)),
            None
        );
        assert_eq!(
            scanner.process_key_with_elapsed(WedgeKey::Enter, Some(5)),
            None
        );

        // Slow character followed by rapid burst discards the old prefix on slow transition
        scanner.process_key_with_elapsed(WedgeKey::Char('x'), None);
        scanner.process_key_with_elapsed(WedgeKey::Char('A'), Some(120));
        assert_eq!(scanner.buffer(), "A");
        scanner.process_key_with_elapsed(WedgeKey::Char('B'), Some(10));
        scanner.process_key_with_elapsed(WedgeKey::Char('C'), Some(10));
        scanner.process_key_with_elapsed(WedgeKey::Char('D'), Some(10));
        let code = scanner.process_key_with_elapsed(WedgeKey::Enter, Some(10));
        assert_eq!(code.as_deref(), Some("ABCD"));
    }

    #[test]
    fn extracts_and_normalizes_vid_pid_paths() {
        assert_eq!(
            extract_vid_pid_from_path(r"\\?\HID#VID_05E0&PID_1200#6&1a2b3c&0&0000#{884b96c3}"),
            Some("05e0:1200".to_string())
        );
        assert_eq!(extract_vid_pid_from_path("no-ids-here"), None);
        assert_eq!(normalize_vid_pid(" 05E0:1200 ").unwrap(), "05e0:1200");
        assert!(normalize_vid_pid("bad-format").is_err());
        assert!(normalize_vid_pid("zzzz:1200").is_err());
    }

    #[test]
    fn reads_serial_barcode_lines_from_mock_stream_and_honors_stop_flag() {
        let stream = b"8999999001122\r\n\r\n  8886008101012 \x02\n";
        let mut cursor = Cursor::new(&stream[..]);
        let stop = AtomicBool::new(false);
        let mut collected = Vec::new();

        let count = read_barcode_lines_from_reader(&mut cursor, &stop, |code| {
            collected.push(code);
        })
        .unwrap();

        assert_eq!(count, 2);
        assert_eq!(
            collected,
            vec!["8999999001122".to_string(), "8886008101012".to_string()]
        );

        // Pre-stopped flag reads zero items
        let mut cursor2 = Cursor::new(&stream[..]);
        let stop2 = AtomicBool::new(true);
        let mut collected2 = Vec::new();
        let count2 = read_barcode_lines_from_reader(&mut cursor2, &stop2, |code| {
            collected2.push(code);
        })
        .unwrap();
        assert_eq!(count2, 0);
        assert!(collected2.is_empty());
    }

    #[test]
    fn barcode_listener_handle_stops_cleanly_and_validates_inputs() {
        assert!(start_serial_barcode_listener("", 9600, |_| {}).is_err());
        assert!(start_serial_barcode_listener("COM1", 0, |_| {}).is_err());
        assert!(start_raw_hid_listener(Some("invalid".to_string()), |_| {}).is_err());

        let stop_flag = Arc::new(AtomicBool::new(false));
        let thread_stop = Arc::clone(&stop_flag);
        let exited = Arc::new(Mutex::new(false));
        let thread_exited = Arc::clone(&exited);

        let join_handle = thread::spawn(move || {
            while !thread_stop.load(Ordering::Acquire) {
                thread::sleep(Duration::from_millis(10));
            }
            *thread_exited.lock().unwrap() = true;
        });

        let mut handle = BarcodeListenerHandle {
            stop_flag,
            join_handle: Some(join_handle),
            #[cfg(target_os = "windows")]
            win_thread_id: Arc::new(AtomicU32::new(0)),
        };

        assert!(handle.is_running());
        handle.stop();
        assert!(!handle.is_running());
        assert!(*exited.lock().unwrap());
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn windows_list_barcode_devices_and_raw_hid_lifecycle_smoke_test() {
        let devices = list_barcode_devices();
        assert!(devices.iter().all(|d| !d.device_id.is_empty() && !d.transport.is_empty()));

        let mut handle = start_raw_hid_listener(Some("05e0:1200".to_string()), |_| {})
            .expect("Windows Raw HID HWND_MESSAGE listener should start cleanly");
        assert!(handle.is_running());
        handle.stop();
        assert!(!handle.is_running());
    }
}
