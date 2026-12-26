use crate::config::{DesktopConfig, PrinterTransport};
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine;
use printers::common::base::job::PrinterJobOptions;
use serde::{Deserialize, Serialize};
use serialport::SerialPortType;
use std::io::Write;
use std::net::{TcpStream, ToSocketAddrs};
use std::time::Duration;

pub const MAX_ESCPOS_PAYLOAD_BYTES: usize = 262_144;
pub const CASH_DRAWER_KICK_BYTES: [u8; 5] = [0x1B, 0x70, 0x00, 0x19, 0x19];
const TCP_CONNECT_TIMEOUT: Duration = Duration::from_secs(4);
const TCP_WRITE_TIMEOUT: Duration = Duration::from_secs(5);
const SERIAL_TIMEOUT: Duration = Duration::from_secs(4);

#[derive(Debug, Clone, Serialize)]
pub struct SpoolerPrinterInfo {
    pub name: String,
    pub system_name: String,
    pub is_default: bool,
    pub state: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct SerialPortInfo {
    pub port_name: String,
    pub description: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct NativePrintersResponse {
    pub spooler_printers: Vec<SpoolerPrinterInfo>,
    pub serial_ports: Vec<SerialPortInfo>,
}

#[derive(Debug, Clone, Serialize)]
pub struct NativePrintResult {
    pub ok: bool,
    pub transport: PrinterTransport,
    pub target: String,
    pub bytes_written: usize,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct NativePrinterOverride {
    pub printer_transport: Option<PrinterTransport>,
    pub printer_name: Option<String>,
    pub printer_tcp_host: Option<String>,
    pub printer_tcp_port: Option<u16>,
    pub printer_serial_port: Option<String>,
    pub printer_baud_rate: Option<u32>,
}

/// Applies optional per-call printer overrides on top of the saved desktop config.
pub fn merge_printer_config(
    base: &DesktopConfig,
    override_cfg: Option<&NativePrinterOverride>,
) -> DesktopConfig {
    let mut merged = base.clone();
    if let Some(ov) = override_cfg {
        if let Some(transport) = ov.printer_transport {
            merged.printer_transport = transport;
        }
        if let Some(name) = &ov.printer_name {
            merged.printer_name = name.trim().to_string();
        }
        if let Some(host) = &ov.printer_tcp_host {
            merged.printer_tcp_host = host.trim().to_string();
        }
        if let Some(port) = ov.printer_tcp_port {
            merged.printer_tcp_port = port;
        }
        if let Some(serial_port) = &ov.printer_serial_port {
            merged.printer_serial_port = serial_port.trim().to_string();
        }
        if let Some(baud_rate) = ov.printer_baud_rate {
            merged.printer_baud_rate = baud_rate;
        }
    }
    merged
}

/// Lists OS spooler printers and serial ports synchronously.
pub fn list_system_printers_sync() -> NativePrintersResponse {
    let spooler_printers = printers::get_printers()
        .into_iter()
        .map(|printer| SpoolerPrinterInfo {
            name: printer.name,
            system_name: printer.system_name,
            is_default: printer.is_default,
            state: format!("{:?}", printer.state),
        })
        .collect();

    let serial_ports = serialport::available_ports()
        .unwrap_or_default()
        .into_iter()
        .map(|port| {
            let description = match port.port_type {
                SerialPortType::UsbPort(info) => {
                    let mut parts = Vec::new();
                    if let Some(manufacturer) = info.manufacturer {
                        if !manufacturer.trim().is_empty() {
                            parts.push(manufacturer.trim().to_string());
                        }
                    }
                    if let Some(product) = info.product {
                        if !product.trim().is_empty() {
                            parts.push(product.trim().to_string());
                        }
                    }
                    if parts.is_empty() {
                        "USB Serial".to_string()
                    } else {
                        parts.join(" ")
                    }
                }
                SerialPortType::BluetoothPort => "Bluetooth Serial".to_string(),
                SerialPortType::PciPort => "PCI Serial".to_string(),
                SerialPortType::Unknown => "Serial Port".to_string(),
            };
            SerialPortInfo {
                port_name: port.port_name,
                description,
            }
        })
        .collect();

    NativePrintersResponse {
        spooler_printers,
        serial_ports,
    }
}

/// Decodes and validates a base64 ESC/POS payload within the safety byte limit.
pub fn decode_escpos_payload(payload_base64: &str) -> Result<Vec<u8>, String> {
    let trimmed = payload_base64.trim();
    if trimmed.is_empty() {
        return Err("Payload ESC/POS kosong.".to_string());
    }

    let bytes = BASE64_STANDARD
        .decode(trimmed)
        .map_err(|err| format!("Payload base64 tidak valid: {err}"))?;

    if bytes.is_empty() {
        return Err("Payload ESC/POS kosong.".to_string());
    }
    if bytes.len() > MAX_ESCPOS_PAYLOAD_BYTES {
        return Err(format!(
            "Ukuran payload ESC/POS ({} byte) melebihi batas maksimum {} byte.",
            bytes.len(),
            MAX_ESCPOS_PAYLOAD_BYTES
        ));
    }

    Ok(bytes)
}

fn print_via_spooler(bytes: &[u8], printer_name: &str) -> Result<NativePrintResult, String> {
    let printer = if printer_name.is_empty() {
        printers::get_default_printer()
            .ok_or_else(|| "Tidak ada printer default pada sistem operasi.".to_string())?
    } else {
        let all = printers::get_printers();
        all.into_iter()
            .find(|p| p.name == printer_name || p.system_name == printer_name)
            .ok_or_else(|| format!("Printer '{printer_name}' tidak ditemukan."))?
    };

    let target = printer.name.clone();

    #[cfg(target_os = "windows")]
    let raw_properties: &[(&str, &str)] = &[("document-format", "RAW")];

    #[cfg(not(target_os = "windows"))]
    let raw_properties: &[(&str, &str)] = &[
        ("document-format", "application/vnd.cups-raw"),
        ("raw", "true"),
    ];

    let options = PrinterJobOptions {
        name: Some("Fahinex POS Receipt"),
        raw_properties,
        converter: printers::common::converters::Converter::None,
    };

    printer
        .print(bytes, options)
        .map_err(|err| format!("Gagal mencetak ke spooler '{target}': {err:?}"))?;

    Ok(NativePrintResult {
        ok: true,
        transport: PrinterTransport::Spooler,
        target,
        bytes_written: bytes.len(),
    })
}

const ALLOWED_TCP_PRINTER_PORT_MIN: u16 = 9100;
const ALLOWED_TCP_PRINTER_PORT_MAX: u16 = 9109;

fn validate_tcp_printer_target(host: &str, port: u16) -> Result<Vec<std::net::SocketAddr>, String> {
    let trimmed_host = host.trim();
    if trimmed_host.is_empty() {
        return Err("Host IP/nama printer LAN TCP belum diisi.".to_string());
    }
    if !(ALLOWED_TCP_PRINTER_PORT_MIN..=ALLOWED_TCP_PRINTER_PORT_MAX).contains(&port) {
        return Err(format!(
            "Port TCP printer '{port}' ditolak. Hanya port raw ESC/POS {ALLOWED_TCP_PRINTER_PORT_MIN}-{ALLOWED_TCP_PRINTER_PORT_MAX} yang diizinkan."
        ));
    }

    let target = format!("{trimmed_host}:{port}");
    let addrs: Vec<std::net::SocketAddr> = target
        .to_socket_addrs()
        .map_err(|err| format!("Gagal resolve alamat printer '{target}': {err}"))?
        .collect();

    if addrs.is_empty() {
        return Err(format!("Alamat printer '{target}' tidak menghasilkan IP valid."));
    }

    for addr in &addrs {
        match addr.ip() {
            std::net::IpAddr::V4(v4) if v4.is_private() => {}
            other => {
                return Err(format!(
                    "Alamat IP printer '{other}' ditolak. Printer TCP hanya diizinkan pada jaringan LAN privat (RFC1918)."
                ));
            }
        }
    }

    Ok(addrs)
}

fn print_via_tcp(bytes: &[u8], host: &str, port: u16) -> Result<NativePrintResult, String> {
    let target = format!("{}:{port}", host.trim());
    let addrs = validate_tcp_printer_target(host, port)?;

    let mut last_err = None;
    let mut stream = None;
    for addr in addrs {
        match TcpStream::connect_timeout(&addr, TCP_CONNECT_TIMEOUT) {
            Ok(s) => {
                stream = Some(s);
                break;
            }
            Err(err) => last_err = Some(err),
        }
    }

    let mut stream = stream.ok_or_else(|| match last_err {
        Some(err) => format!("Gagal terhubung ke printer TCP '{target}': {err}"),
        None => format!("Gagal terhubung ke printer TCP '{target}'."),
    })?;

    stream
        .set_write_timeout(Some(TCP_WRITE_TIMEOUT))
        .map_err(|err| format!("Gagal mengatur timeout tulis TCP: {err}"))?;
    stream
        .write_all(bytes)
        .map_err(|err| format!("Gagal mengirim data ke printer TCP '{target}': {err}"))?;
    stream
        .flush()
        .map_err(|err| format!("Gagal flush data ke printer TCP '{target}': {err}"))?;

    Ok(NativePrintResult {
        ok: true,
        transport: PrinterTransport::Tcp,
        target,
        bytes_written: bytes.len(),
    })
}

fn print_via_serial(bytes: &[u8], port_name: &str, baud_rate: u32) -> Result<NativePrintResult, String> {
    if port_name.is_empty() {
        return Err("Port serial/COM printer belum dipilih.".to_string());
    }
    if baud_rate == 0 {
        return Err("Baud rate serial printer tidak valid.".to_string());
    }

    let mut port = serialport::new(port_name, baud_rate)
        .timeout(SERIAL_TIMEOUT)
        .open()
        .map_err(|err| format!("Gagal membuka port serial '{port_name}': {err}"))?;

    port.write_all(bytes)
        .map_err(|err| format!("Gagal mengirim data ke port serial '{port_name}': {err}"))?;
    port.flush()
        .map_err(|err| format!("Gagal flush port serial '{port_name}': {err}"))?;

    Ok(NativePrintResult {
        ok: true,
        transport: PrinterTransport::Serial,
        target: port_name.to_string(),
        bytes_written: bytes.len(),
    })
}

/// Sends raw ESC/POS bytes using the configured transport.
pub fn print_raw_bytes(bytes: &[u8], cfg: &DesktopConfig) -> Result<NativePrintResult, String> {
    if bytes.is_empty() {
        return Err("Payload ESC/POS kosong.".to_string());
    }
    if bytes.len() > MAX_ESCPOS_PAYLOAD_BYTES {
        return Err(format!(
            "Ukuran payload ESC/POS ({} byte) melebihi batas maksimum {} byte.",
            bytes.len(),
            MAX_ESCPOS_PAYLOAD_BYTES
        ));
    }

    match cfg.printer_transport {
        PrinterTransport::Spooler => print_via_spooler(bytes, &cfg.printer_name),
        PrinterTransport::Tcp => print_via_tcp(bytes, &cfg.printer_tcp_host, cfg.printer_tcp_port),
        PrinterTransport::Serial => {
            print_via_serial(bytes, &cfg.printer_serial_port, cfg.printer_baud_rate)
        }
    }
}

/// Sends the standard ESC/POS cash drawer kick pulse `[0x1B, 0x70, 0x00, 0x19, 0x19]`.
pub fn open_cash_drawer_sync(cfg: &DesktopConfig) -> Result<NativePrintResult, String> {
    print_raw_bytes(&CASH_DRAWER_KICK_BYTES, cfg)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    #[test]
    fn cash_drawer_command_matches_escpos_spec() {
        assert_eq!(CASH_DRAWER_KICK_BYTES, [0x1B, 0x70, 0x00, 0x19, 0x19]);
    }

    #[test]
    fn decodes_valid_and_rejects_invalid_or_oversized_payloads() {
        let encoded = BASE64_STANDARD.encode(CASH_DRAWER_KICK_BYTES);
        assert_eq!(decode_escpos_payload(&encoded).unwrap(), CASH_DRAWER_KICK_BYTES);
        assert!(decode_escpos_payload("").is_err());
        assert!(decode_escpos_payload("!!!not-base64!!!").is_err());

        let oversized = vec![0x41u8; MAX_ESCPOS_PAYLOAD_BYTES + 1];
        let oversized_b64 = BASE64_STANDARD.encode(oversized);
        assert!(decode_escpos_payload(&oversized_b64).is_err());
    }

    #[test]
    fn merges_partial_printer_overrides() {
        let base = DesktopConfig {
            printer_transport: PrinterTransport::Spooler,
            printer_name: "Default".to_string(),
            printer_tcp_host: "192.168.1.10".to_string(),
            printer_tcp_port: 9100,
            printer_serial_port: "COM1".to_string(),
            printer_baud_rate: 9600,
            ..DesktopConfig::default()
        };
        let ov = NativePrinterOverride {
            printer_transport: Some(PrinterTransport::Tcp),
            printer_tcp_host: Some(" 127.0.0.1 ".to_string()),
            printer_tcp_port: Some(9101),
            ..NativePrinterOverride::default()
        };

        let merged = merge_printer_config(&base, Some(&ov));
        assert_eq!(merged.printer_transport, PrinterTransport::Tcp);
        assert_eq!(merged.printer_tcp_host, "127.0.0.1");
        assert_eq!(merged.printer_tcp_port, 9101);
        assert_eq!(merged.printer_name, "Default");
    }

    #[test]
    fn validates_tcp_printer_target_to_rfc1918_and_escpos_ports() {
        let ok_addrs = validate_tcp_printer_target("192.168.1.50", 9100).expect("valid LAN printer");
        assert_eq!(ok_addrs.len(), 1);
        assert!(validate_tcp_printer_target("10.0.0.12", 9109).is_ok());
        assert!(validate_tcp_printer_target("172.16.4.8", 9101).is_ok());

        // Disallowed IPs (loopback, link-local metadata, public, unspecified)
        assert!(validate_tcp_printer_target("127.0.0.1", 9100).is_err());
        assert!(validate_tcp_printer_target("169.254.169.254", 9100).is_err());
        assert!(validate_tcp_printer_target("8.8.8.8", 9100).is_err());
        assert!(validate_tcp_printer_target("0.0.0.0", 9100).is_err());
        assert!(validate_tcp_printer_target("::1", 9100).is_err());

        // Disallowed non-printer ports
        assert!(validate_tcp_printer_target("192.168.1.50", 22).is_err());
        assert!(validate_tcp_printer_target("192.168.1.50", 80).is_err());
        assert!(validate_tcp_printer_target("192.168.1.50", 5432).is_err());
        assert!(validate_tcp_printer_target("192.168.1.50", 9110).is_err());
    }

    #[test]
    fn tcp_transport_rejects_loopback_ssrf_target() {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback");
        let port = listener.local_addr().unwrap().port();
        let cfg = DesktopConfig {
            printer_transport: PrinterTransport::Tcp,
            printer_tcp_host: "127.0.0.1".to_string(),
            printer_tcp_port: port,
            ..DesktopConfig::default()
        };

        let err = print_raw_bytes(&CASH_DRAWER_KICK_BYTES, &cfg).unwrap_err();
        assert!(!err.is_empty());
        drop(listener);
    }

    #[test]
    fn rejects_empty_tcp_and_serial_targets() {
        let tcp_cfg = DesktopConfig {
            printer_transport: PrinterTransport::Tcp,
            printer_tcp_host: String::new(),
            ..DesktopConfig::default()
        };
        assert!(print_raw_bytes(&CASH_DRAWER_KICK_BYTES, &tcp_cfg).is_err());

        let serial_cfg = DesktopConfig {
            printer_transport: PrinterTransport::Serial,
            printer_serial_port: String::new(),
            ..DesktopConfig::default()
        };
        assert!(print_raw_bytes(&CASH_DRAWER_KICK_BYTES, &serial_cfg).is_err());
    }
}
