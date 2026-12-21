use chrono::{DateTime, FixedOffset, Utc};
use pos_core::currency::format_rp;
use pos_core::outbox::OutboxEntryRecord;
use pos_core::printer::CASH_DRAWER_KICK_BYTES;

const ESC: u8 = 0x1B;
const GS: u8 = 0x1D;
const WIB_OFFSET_SECONDS: i32 = 7 * 3600;

#[derive(Debug, Clone, PartialEq)]
pub struct ReceiptStoreInfo {
    pub store_name: String,
    pub store_address: String,
    pub store_phone: String,
    pub footer: String,
    pub paper_width_mm: u16,
}

impl Default for ReceiptStoreInfo {
    fn default() -> Self {
        Self {
            store_name: "FAHINEX POS".to_string(),
            store_address: String::new(),
            store_phone: String::new(),
            footer: "Terima kasih telah berbelanja!".to_string(),
            paper_width_mm: 58,
        }
    }
}

impl ReceiptStoreInfo {
    pub fn from_settings_json(settings: Option<&serde_json::Value>, fallback_name: &str) -> Self {
        let mut info = Self::default();
        if !fallback_name.trim().is_empty() {
            info.store_name = fallback_name.trim().to_string();
        }
        if let Some(val) = settings {
            if let Some(name) = val.get("store_name").and_then(|v| v.as_str()) {
                if !name.trim().is_empty() {
                    info.store_name = name.trim().to_string();
                }
            }
            if let Some(addr) = val.get("store_address").and_then(|v| v.as_str()) {
                info.store_address = addr.trim().to_string();
            }
            if let Some(phone) = val.get("store_phone").and_then(|v| v.as_str()) {
                info.store_phone = phone.trim().to_string();
            }
            if let Some(footer) = val.get("receipt_footer").and_then(|v| v.as_str()) {
                if !footer.trim().is_empty() {
                    info.footer = footer.trim().to_string();
                }
            }
            if let Some(width) = val.get("receipt_paper_width").and_then(|v| v.as_u64()) {
                info.paper_width_mm = if width == 80 { 80 } else { 58 };
            }
        }
        info
    }

    pub fn char_columns(&self) -> usize {
        if self.paper_width_mm == 80 {
            48
        } else {
            32
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct ThermalReceiptPreview {
    pub receipt_code: String,
    pub columns: usize,
    pub lines: Vec<String>,
    pub raw_escpos_bytes: Vec<u8>,
}

fn sanitize_ascii_line(raw: &str, max_len: usize) -> String {
    raw.chars()
        .map(|c| if c == '\r' || c == '\n' || c == '\t' { ' ' } else { c })
        .filter(|c| !c.is_control())
        .take(max_len)
        .collect::<String>()
        .trim()
        .to_string()
}

fn pad_columns(left: &str, right: &str, width: usize) -> String {
    let left_len = left.chars().count();
    let right_len = right.chars().count();
    let spaces = width.saturating_sub(left_len + right_len).max(1);
    format!("{left}{}{right}", " ".repeat(spaces))
}

fn center_line(text: &str, width: usize) -> String {
    let len = text.chars().count();
    if len >= width {
        text.chars().take(width).collect()
    } else {
        let pad = (width - len) / 2;
        format!("{}{text}", " ".repeat(pad))
    }
}

pub fn build_offline_receipt(
    entry: &OutboxEntryRecord,
    store: &ReceiptStoreInfo,
    kick_cash_drawer: bool,
) -> ThermalReceiptPreview {
    let width = store.char_columns();
    let divider = "-".repeat(width);
    let wib = FixedOffset::east_opt(WIB_OFFSET_SECONDS).unwrap();
    let ts_label = DateTime::parse_from_rfc3339(&entry.created_at)
        .map(|dt| dt.with_timezone(&wib).format("%d/%m/%Y %H:%M WIB").to_string())
        .unwrap_or_else(|_| {
            Utc::now()
                .with_timezone(&wib)
                .format("%d/%m/%Y %H:%M WIB")
                .to_string()
        });

    let store_name = sanitize_ascii_line(&store.store_name, 80).to_ascii_uppercase();
    let store_addr = sanitize_ascii_line(&store.store_address, 80);
    let store_phone = sanitize_ascii_line(&store.store_phone, 32);
    let footer = sanitize_ascii_line(&store.footer, 120);

    let mut preview_lines = Vec::new();
    preview_lines.push(center_line(&store_name, width));
    if !store_addr.is_empty() {
        preview_lines.push(center_line(&store_addr, width));
    }
    if !store_phone.is_empty() {
        preview_lines.push(center_line(&format!("Telp: {store_phone}"), width));
    }
    preview_lines.push(divider.clone());
    preview_lines.push(center_line("[OFFLINE - MENUNGGU SINKRON]", width));
    preview_lines.push(divider.clone());
    preview_lines.push(format!("No    : {}", entry.offline_receipt_code));
    preview_lines.push(format!("Waktu : {ts_label}"));
    preview_lines.push(format!(
        "Kasir : {}",
        sanitize_ascii_line(&entry.receipt_snapshot.cashier, 40)
    ));
    preview_lines.push(divider.clone());

    let mut bytes = Vec::with_capacity(512);
    bytes.extend_from_slice(&[ESC, b'@']);
    if kick_cash_drawer {
        bytes.extend_from_slice(&CASH_DRAWER_KICK_BYTES);
    }

    bytes.extend_from_slice(&[ESC, b'a', 1, ESC, b'E', 1]);
    bytes.extend_from_slice(store_name.as_bytes());
    bytes.push(b'\n');
    bytes.extend_from_slice(&[ESC, b'E', 0]);
    if !store_addr.is_empty() {
        bytes.extend_from_slice(store_addr.as_bytes());
        bytes.push(b'\n');
    }
    if !store_phone.is_empty() {
        bytes.extend_from_slice(format!("Telp: {store_phone}\n").as_bytes());
    }
    bytes.extend_from_slice(format!("{divider}\n").as_bytes());

    bytes.extend_from_slice(&[ESC, b'a', 1, ESC, b'E', 1]);
    bytes.extend_from_slice(b"[OFFLINE - MENUNGGU SINKRON]\n");
    bytes.extend_from_slice(&[ESC, b'E', 0]);
    bytes.extend_from_slice(format!("{divider}\n").as_bytes());

    bytes.extend_from_slice(&[ESC, b'a', 0]);
    bytes.extend_from_slice(format!("No: {}\n", entry.offline_receipt_code).as_bytes());
    bytes.extend_from_slice(format!("Waktu: {ts_label}\n").as_bytes());
    bytes.extend_from_slice(
        format!(
            "Kasir: {}\n",
            sanitize_ascii_line(&entry.receipt_snapshot.cashier, 40)
        )
        .as_bytes(),
    );
    bytes.extend_from_slice(format!("{divider}\n").as_bytes());

    for item in &entry.receipt_snapshot.items {
        let name = sanitize_ascii_line(&item.name, 80);
        let qty_price = format!("{} x {}", item.qty, format_rp(item.unit_price));
        let sub = format_rp(item.subtotal);
        let line2 = pad_columns(&qty_price, &sub, width);

        preview_lines.push(name.clone());
        preview_lines.push(line2.clone());

        bytes.extend_from_slice(format!("{name}\n{line2}\n").as_bytes());
    }

    bytes.extend_from_slice(format!("{divider}\n").as_bytes());
    preview_lines.push(divider.clone());

    let total_line = pad_columns("TOTAL", &format_rp(entry.receipt_snapshot.total), width);
    bytes.extend_from_slice(&[ESC, b'E', 1]);
    bytes.extend_from_slice(format!("{total_line}\n").as_bytes());
    bytes.extend_from_slice(&[ESC, b'E', 0]);
    preview_lines.push(total_line);

    if entry.receipt_snapshot.discount > 0.0 {
        let disc_line = pad_columns("Hemat", &format_rp(entry.receipt_snapshot.discount), width);
        bytes.extend_from_slice(format!("{disc_line}\n").as_bytes());
        preview_lines.push(disc_line);
    }

    let paid_line = pad_columns(
        "Bayar (Tunai)",
        &format_rp(entry.receipt_snapshot.payment_received),
        width,
    );
    let change_line = pad_columns("Kembali", &format_rp(entry.receipt_snapshot.change), width);
    bytes.extend_from_slice(format!("{paid_line}\n{change_line}\n").as_bytes());
    preview_lines.push(paid_line);
    preview_lines.push(change_line);

    bytes.extend_from_slice(format!("{divider}\n").as_bytes());
    bytes.extend_from_slice(&[ESC, b'a', 1]);
    bytes.extend_from_slice(format!("{footer}\n\n\n\n").as_bytes());
    bytes.extend_from_slice(&[GS, b'V', 0]);

    preview_lines.push(divider);
    preview_lines.push(center_line(&footer, width));

    ThermalReceiptPreview {
        receipt_code: entry.offline_receipt_code.clone(),
        columns: width,
        lines: preview_lines,
        raw_escpos_bytes: bytes,
    }
}
