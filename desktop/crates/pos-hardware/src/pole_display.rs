use serde::{Deserialize, Serialize};
use std::io::Write;
use std::time::Duration;

pub const POLE_DISPLAY_COLUMNS: usize = 20;
pub const VFD_CLEAR_BYTE: u8 = 0x0C;
const POLE_SERIAL_TIMEOUT: Duration = Duration::from_secs(2);

/// Payload describing what to render on a 2x20 VFD pole display or secondary display.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct CustomerDisplayPayload {
    pub line1: String,
    pub line2: String,
    pub item_name: Option<String>,
    pub item_price: Option<f64>,
    pub total: Option<f64>,
    pub paid: Option<f64>,
    pub change: Option<f64>,
    pub status: Option<String>,
}

/// Sanitizes a line for a 20-column ASCII VFD display:
/// strips control characters (`< 0x20` and `0x7F`), maps non-ASCII to `?`,
/// truncates to 20 columns, and right-pads with ASCII spaces (`0x20`).
pub fn sanitize_pole_line(raw: &str) -> [u8; POLE_DISPLAY_COLUMNS] {
    let mut out = [b' '; POLE_DISPLAY_COLUMNS];
    let mut col = 0usize;

    for ch in raw.chars() {
        if col >= POLE_DISPLAY_COLUMNS {
            break;
        }
        let code = ch as u32;
        if code < 0x20 || code == 0x7F {
            continue;
        }
        out[col] = if code <= 0x7E { code as u8 } else { b'?' };
        col += 1;
    }

    out
}

/// Formats two lines for a standard 2x20 VFD ESC/POS pole display.
///
/// Emits `[0x0C]` (clear screen & home cursor) followed by 20 ASCII bytes for
/// line 1 and 20 ASCII bytes for line 2 (41 bytes total).
pub fn format_pole_display_bytes(line1: &str, line2: &str) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(1 + POLE_DISPLAY_COLUMNS * 2);
    bytes.push(VFD_CLEAR_BYTE);
    bytes.extend_from_slice(&sanitize_pole_line(line1));
    bytes.extend_from_slice(&sanitize_pole_line(line2));
    bytes
}

fn format_rp_compact(amount: f64) -> String {
    if !amount.is_finite() {
        return "Rp0".to_string();
    }
    let rounded = amount.round() as i64;
    let negative = rounded < 0;
    let abs_str = rounded.unsigned_abs().to_string();

    let mut grouped = String::with_capacity(abs_str.len() + abs_str.len() / 3);
    for (idx, ch) in abs_str.chars().rev().enumerate() {
        if idx > 0 && idx % 3 == 0 {
            grouped.push('.');
        }
        grouped.push(ch);
    }
    let digits: String = grouped.chars().rev().collect();
    if negative {
        format!("-Rp{digits}")
    } else {
        format!("Rp{digits}")
    }
}

fn format_label_value_20(label: &str, value: &str) -> String {
    let clean_label: String = label
        .chars()
        .filter(|c| (*c as u32) >= 0x20 && (*c as u32) != 0x7F)
        .collect();
    let clean_val: String = value
        .chars()
        .filter(|c| (*c as u32) >= 0x20 && (*c as u32) != 0x7F)
        .collect();

    let val_len = clean_val.chars().count();
    if val_len >= POLE_DISPLAY_COLUMNS {
        return clean_val.chars().take(POLE_DISPLAY_COLUMNS).collect();
    }

    let max_label = POLE_DISPLAY_COLUMNS.saturating_sub(val_len + 1);
    let trimmed_label: String = clean_label.trim().chars().take(max_label).collect();
    let label_len = trimmed_label.chars().count();
    let spaces = POLE_DISPLAY_COLUMNS.saturating_sub(label_len + val_len);

    format!("{trimmed_label}{}{clean_val}", " ".repeat(spaces))
}

/// Formats a [`CustomerDisplayPayload`] into 2x20 VFD ESC/POS bytes.
///
/// Uses explicit `line1`/`line2` when provided; otherwise derives a compact
/// 20-column POS summary from `item_name`, `item_price`, `total`, `paid`,
/// `change`, and `status`.
pub fn format_pole_payload(payload: &CustomerDisplayPayload) -> Vec<u8> {
    if !payload.line1.trim().is_empty() || !payload.line2.trim().is_empty() {
        return format_pole_display_bytes(&payload.line1, &payload.line2);
    }

    let (derived_l1, derived_l2) = if let Some(paid) = payload.paid {
        let l1 = format_label_value_20("BAYAR", &format_rp_compact(paid));
        let l2 = if let Some(change) = payload.change {
            format_label_value_20("KEMBALI", &format_rp_compact(change))
        } else if let Some(total) = payload.total {
            format_label_value_20("TOTAL", &format_rp_compact(total))
        } else {
            payload.status.clone().unwrap_or_default()
        };
        (l1, l2)
    } else if let Some(item_name) = payload.item_name.as_deref().filter(|s| !s.trim().is_empty()) {
        let l1 = if let Some(price) = payload.item_price {
            format_label_value_20(item_name, &format_rp_compact(price))
        } else {
            item_name.trim().to_string()
        };
        let l2 = if let Some(total) = payload.total {
            format_label_value_20("TOTAL", &format_rp_compact(total))
        } else {
            payload.status.clone().unwrap_or_default()
        };
        (l1, l2)
    } else if let Some(total) = payload.total {
        let l1 = payload
            .status
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("TOTAL BELANJA")
            .to_string();
        let l2 = format_label_value_20("TOTAL", &format_rp_compact(total));
        (l1, l2)
    } else if let Some(status) = payload.status.as_deref().filter(|s| !s.trim().is_empty()) {
        ("FAHINEX POS".to_string(), status.trim().to_string())
    } else {
        ("FAHINEX POS".to_string(), "SIAP MELAYANI".to_string())
    };

    format_pole_display_bytes(&derived_l1, &derived_l2)
}

/// Writes a formatted [`CustomerDisplayPayload`] to any [`Write`] sink.
pub fn write_pole_display_to_writer<W: Write>(
    writer: &mut W,
    payload: &CustomerDisplayPayload,
) -> Result<usize, String> {
    let bytes = format_pole_payload(payload);
    writer
        .write_all(&bytes)
        .map_err(|err| format!("Gagal menulis ke pole display: {err}"))?;
    writer
        .flush()
        .map_err(|err| format!("Gagal flush pole display: {err}"))?;
    Ok(bytes.len())
}

/// Sends a clear-screen command (`0x0C`) to any [`Write`] sink.
pub fn clear_pole_display_to_writer<W: Write>(writer: &mut W) -> Result<(), String> {
    writer
        .write_all(&[VFD_CLEAR_BYTE])
        .map_err(|err| format!("Gagal membersihkan pole display: {err}"))?;
    writer
        .flush()
        .map_err(|err| format!("Gagal flush pole display: {err}"))?;
    Ok(())
}

/// Writes a [`CustomerDisplayPayload`] to a serial 2x20 VFD customer pole display.
pub fn write_pole_display_serial(
    port_name: &str,
    baud_rate: u32,
    payload: &CustomerDisplayPayload,
) -> Result<usize, String> {
    let trimmed_port = port_name.trim();
    if trimmed_port.is_empty() {
        return Err("Port serial customer pole display belum dikonfigurasi.".to_string());
    }
    if baud_rate == 0 {
        return Err("Baud rate serial customer pole display harus lebih dari 0.".to_string());
    }

    let mut port = serialport::new(trimmed_port, baud_rate)
        .timeout(POLE_SERIAL_TIMEOUT)
        .open()
        .map_err(|err| format!("Gagal membuka port pole display '{trimmed_port}': {err}"))?;

    write_pole_display_to_writer(&mut port, payload)
}

/// Clears a serial 2x20 VFD customer pole display (`0x0C`).
pub fn clear_pole_display_serial(port_name: &str, baud_rate: u32) -> Result<(), String> {
    let trimmed_port = port_name.trim();
    if trimmed_port.is_empty() {
        return Err("Port serial customer pole display belum dikonfigurasi.".to_string());
    }
    if baud_rate == 0 {
        return Err("Baud rate serial customer pole display harus lebih dari 0.".to_string());
    }

    let mut port = serialport::new(trimmed_port, baud_rate)
        .timeout(POLE_SERIAL_TIMEOUT)
        .open()
        .map_err(|err| format!("Gagal membuka port pole display '{trimmed_port}': {err}"))?;

    clear_pole_display_to_writer(&mut port)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_2x20_vfd_bytes_and_strips_control_chars() {
        let bytes = format_pole_display_bytes(
            "Kopi\x1B\x07 Hitam\n",
            "Total: Rp 15.000 (123456789)",
        );
        assert_eq!(bytes.len(), 41);
        assert_eq!(bytes[0], 0x0C);
        assert_eq!(&bytes[1..21], b"Kopi Hitam          ");
        assert_eq!(&bytes[21..41], b"Total: Rp 15.000 (12");
        assert!(!bytes[1..].iter().any(|&b| b < 0x20 || b == 0x7F));
    }

    #[test]
    fn formats_structured_payload_with_item_and_payment() {
        let item_payload = CustomerDisplayPayload {
            item_name: Some("Beras Ramos 5kg".to_string()),
            item_price: Some(68_000.0),
            total: Some(136_000.0),
            ..CustomerDisplayPayload::default()
        };
        let bytes = format_pole_payload(&item_payload);
        assert_eq!(bytes.len(), 41);
        assert_eq!(bytes[0], 0x0C);

        let line1 = String::from_utf8_lossy(&bytes[1..21]).to_string();
        let line2 = String::from_utf8_lossy(&bytes[21..41]).to_string();
        assert_eq!(line1, "Beras Ramos Rp68.000");
        assert_eq!(line2, "TOTAL      Rp136.000");

        let paid_payload = CustomerDisplayPayload {
            paid: Some(150_000.0),
            change: Some(14_000.0),
            ..CustomerDisplayPayload::default()
        };
        let paid_bytes = format_pole_payload(&paid_payload);
        assert_eq!(&paid_bytes[1..21], b"BAYAR      Rp150.000");
        assert_eq!(&paid_bytes[21..41], b"KEMBALI     Rp14.000");
    }

    #[test]
    fn writes_and_clears_mock_writer_and_rejects_empty_port() {
        let mut sink = Vec::new();
        let payload = CustomerDisplayPayload {
            line1: "SELAMAT DATANG".to_string(),
            line2: "WARUNG RAFILAH".to_string(),
            ..CustomerDisplayPayload::default()
        };
        let written = write_pole_display_to_writer(&mut sink, &payload).unwrap();
        assert_eq!(written, 41);
        assert_eq!(sink[0], 0x0C);
        assert_eq!(&sink[1..21], b"SELAMAT DATANG      ");
        assert_eq!(&sink[21..41], b"WARUNG RAFILAH      ");

        sink.clear();
        clear_pole_display_to_writer(&mut sink).unwrap();
        assert_eq!(sink, vec![0x0C]);

        assert!(write_pole_display_serial("", 9600, &payload).is_err());
        assert!(write_pole_display_serial("COM2", 0, &payload).is_err());
        assert!(clear_pole_display_serial("", 9600).is_err());
    }
}
