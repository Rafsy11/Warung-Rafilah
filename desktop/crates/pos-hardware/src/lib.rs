//! Hardware abstraction crate for Fahinex POS.
//!
//! Provides independent, pure-Rust and serial/Win32 integrations for:
//! - RS-232 digital scales (`scale`)
//! - 2x20 ESC/POS VFD customer pole displays (`pole_display`)
//! - Virtual-COM serial & USB HID barcode capture (`barcode_hid`)

pub mod barcode_hid;
pub mod pole_display;
pub mod scale;

pub use barcode_hid::{
    extract_vid_pid_from_path, list_barcode_devices, normalize_vid_pid,
    read_barcode_lines_from_reader, start_raw_hid_listener, start_serial_barcode_listener,
    BarcodeDeviceInfo, BarcodeEvent, BarcodeListenerHandle, WedgeKey, WedgeScannerState,
};
pub use pole_display::{
    clear_pole_display_serial, clear_pole_display_to_writer, format_pole_display_bytes,
    format_pole_payload, sanitize_pole_line, write_pole_display_serial,
    write_pole_display_to_writer, CustomerDisplayPayload, POLE_DISPLAY_COLUMNS, VFD_CLEAR_BYTE,
};
pub use scale::{
    parse_scale_frame, read_scale_weight_from_reader, read_scale_weight_serial, tare_scale_serial,
    tare_scale_to_writer, ScaleProtocol, ScaleReading,
};
