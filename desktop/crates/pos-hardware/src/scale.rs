use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::time::Duration;

const SCALE_SERIAL_TIMEOUT: Duration = Duration::from_millis(800);
const MAX_SCALE_READ_BYTES: usize = 4096;
const MAX_SCALE_FRAMES: usize = 16;
const TARE_COMMAND_BYTES: &[u8] = b"T\r\n";
const POLL_COMMAND_TOLEDO: &[u8] = b"SI\r\n";
const POLL_COMMAND_GENERIC: &[u8] = b"W\r\n";
const GRAMS_PER_KG: f64 = 1000.0;
const KG_PER_LB: f64 = 0.453_592_37;
const KG_PER_OZ: f64 = 0.028_349_523_125;

/// Supported RS-232 digital scale wire protocols.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum ScaleProtocol {
    #[default]
    Auto,
    Cas,
    Toledo,
    #[serde(
        rename = "generic",
        alias = "generic_ascii",
        alias = "generic-ascii",
        alias = "genericascii"
    )]
    GenericAscii,
}

impl ScaleProtocol {
    pub fn as_str(self) -> &'static str {
        match self {
            ScaleProtocol::Auto => "auto",
            ScaleProtocol::Cas => "cas",
            ScaleProtocol::Toledo => "toledo",
            ScaleProtocol::GenericAscii => "generic",
        }
    }
}

/// Normalized weight reading returned by RS-232 scale parsers and serial readers.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ScaleReading {
    pub weight_kg: f64,
    pub raw_unit: String,
    pub raw_frame: String,
    pub stable: bool,
    pub protocol: String,
}

fn round_kg(value: f64) -> f64 {
    let rounded = (value * 1_000_000.0).round() / 1_000_000.0;
    if rounded == -0.0 {
        0.0
    } else {
        rounded
    }
}

fn normalize_weight_to_kg(value: f64, unit_raw: &str) -> Result<(f64, String), String> {
    if !value.is_finite() {
        return Err("Nilai berat timbangan tidak valid (NaN/Infinity).".to_string());
    }
    let unit = unit_raw.trim().to_ascii_lowercase();
    match unit.as_str() {
        "" | "kg" | "kgs" => Ok((round_kg(value), "kg".to_string())),
        "g" | "gr" | "gm" | "gram" | "grams" => {
            Ok((round_kg(value / GRAMS_PER_KG), "g".to_string()))
        }
        "lb" | "lbs" => Ok((round_kg(value * KG_PER_LB), "lb".to_string())),
        "oz" => Ok((round_kg(value * KG_PER_OZ), "oz".to_string())),
        other => Err(format!("Satuan timbangan '{other}' tidak didukung.")),
    }
}

/// Extracts a signed decimal number and trailing unit token from a slice such as
/// `"+  1.250kg"`, `"- 0.500 kg"`, or `"1250 g"`.
fn extract_signed_value_and_unit(input: &str) -> Option<(f64, String)> {
    let bytes = input.as_bytes();
    let mut i = 0;

    while i < bytes.len() {
        let ch = bytes[i] as char;
        let starts_sign = (ch == '+' || ch == '-')
            && bytes[i + 1..]
                .iter()
                .copied()
                .find(|b| !b.is_ascii_whitespace())
                .is_some_and(|b| b.is_ascii_digit() || b == b'.');
        let starts_digit = ch.is_ascii_digit();

        if starts_sign || starts_digit {
            let mut num_buf = String::new();
            if ch == '+' || ch == '-' {
                num_buf.push(ch);
                i += 1;
                while i < bytes.len() && bytes[i].is_ascii_whitespace() {
                    i += 1;
                }
            }
            let mut has_digit = false;
            let mut has_dot = false;
            while i < bytes.len() {
                let c = bytes[i] as char;
                if c.is_ascii_digit() {
                    num_buf.push(c);
                    has_digit = true;
                    i += 1;
                } else if c == '.' && !has_dot {
                    num_buf.push('.');
                    has_dot = true;
                    i += 1;
                } else {
                    break;
                }
            }

            if !has_digit {
                continue;
            }

            let parsed: f64 = match num_buf.parse() {
                Ok(v) => v,
                Err(_) => continue,
            };

            while i < bytes.len() && bytes[i].is_ascii_whitespace() {
                i += 1;
            }
            let mut unit = String::new();
            while i < bytes.len() && bytes[i].is_ascii_alphabetic() {
                unit.push((bytes[i] as char).to_ascii_lowercase());
                i += 1;
            }
            return Some((parsed, unit));
        }
        i += 1;
    }

    None
}

fn sanitize_frame(frame: &str) -> String {
    frame
        .trim_matches(|c: char| c == '\r' || c == '\n' || c == '\x02' || c == '\x03' || c.is_whitespace())
        .to_string()
}

fn parse_cas_frame(frame: &str) -> Result<ScaleReading, String> {
    let clean = sanitize_frame(frame);
    if clean.is_empty() {
        return Err("Frame CAS kosong.".to_string());
    }

    let parts: Vec<&str> = clean.split(',').map(|p| p.trim()).collect();
    if parts.len() < 3 {
        return Err("Format frame CAS tidak lengkap.".to_string());
    }

    let status = parts[0].to_ascii_uppercase();
    let stable = match status.as_str() {
        "ST" => true,
        "US" => false,
        "OL" => return Err("Timbangan CAS overload (OL).".to_string()),
        _ => return Err(format!("Status frame CAS '{}' tidak dikenal.", parts[0])),
    };

    let mode = parts[1].to_ascii_uppercase();
    if !matches!(mode.as_str(), "GS" | "NT" | "TR") {
        return Err(format!("Mode berat CAS '{}' tidak dikenal.", parts[1]));
    }

    let payload = parts[2..].join(",");
    let (value, unit) = extract_signed_value_and_unit(&payload)
        .ok_or_else(|| format!("Nilai berat CAS tidak terbaca pada frame '{clean}'."))?;
    let (weight_kg, raw_unit) = normalize_weight_to_kg(value, &unit)?;

    Ok(ScaleReading {
        weight_kg,
        raw_unit,
        raw_frame: clean,
        stable,
        protocol: "cas".to_string(),
    })
}

fn parse_toledo_frame(frame: &str) -> Result<ScaleReading, String> {
    let has_stx = frame.starts_with('\x02')
        || frame
            .trim_start()
            .to_ascii_uppercase()
            .starts_with("STX");
    let clean = sanitize_frame(frame);
    if clean.is_empty() {
        return Err("Frame Toledo kosong.".to_string());
    }

    let body = if clean.to_ascii_uppercase().starts_with("STX") {
        clean[3..].trim_start()
    } else {
        clean.as_str()
    };

    let tokens: Vec<&str> = body.split_whitespace().collect();
    if tokens.is_empty() {
        return Err("Frame Toledo tidak memiliki data berat.".to_string());
    }

    let is_sics_header = tokens.len() >= 2
        && tokens[0].eq_ignore_ascii_case("S")
        && (matches!(tokens[1].to_ascii_uppercase().as_str(), "S" | "D" | "I")
            || (tokens.len() == 2 && matches!(tokens[1], "+" | "-")));

    let stable = if is_sics_header {
        match tokens[1].to_ascii_uppercase().as_str() {
            "S" => true,
            "D" => false,
            "I" | "+" | "-" => {
                return Err("Timbangan Toledo belum siap atau overload.".to_string());
            }
            _ => unreachable!(),
        }
    } else if has_stx {
        // Continuous STX frame: optional status letter ('S' stable, 'D'/'?' unstable)
        let first_upper = tokens[0].to_ascii_uppercase();
        if first_upper == "I"
            || first_upper == "OL"
            || first_upper.starts_with("ERR")
            || first_upper.contains("OVER")
        {
            return Err("Timbangan Toledo overload/invalid.".to_string());
        }
        first_upper != "D" && first_upper != "US" && !first_upper.starts_with('?')
    } else {
        return Err("Bukan frame Toledo yang valid.".to_string());
    };

    let numeric_slice = if is_sics_header {
        tokens[2..].join(" ")
    } else if matches!(tokens[0].to_ascii_uppercase().as_str(), "S" | "D" | "ST" | "US") {
        tokens[1..].join(" ")
    } else {
        body.to_string()
    };

    let (value, unit) = extract_signed_value_and_unit(&numeric_slice)
        .ok_or_else(|| format!("Nilai berat Toledo tidak terbaca pada frame '{clean}'."))?;
    let (weight_kg, raw_unit) = normalize_weight_to_kg(value, &unit)?;

    Ok(ScaleReading {
        weight_kg,
        raw_unit,
        raw_frame: clean,
        stable,
        protocol: "toledo".to_string(),
    })
}

fn is_overload_or_error_generic(clean: &str, upper: &str) -> bool {
    if upper.contains("OVER")
        || upper == "OL"
        || upper.starts_with("OL,")
        || upper.starts_with("OL ")
        || upper.starts_with("ERR")
        || upper.starts_with("STX I")
        || upper == "I"
        || upper.starts_with("I ")
        || upper == "S I"
        || upper.starts_with("S I ")
        || upper == "S +"
        || upper == "S -"
    {
        return true;
    }

    clean
        .split(|c: char| c.is_whitespace() || c == ',' || c == ':')
        .any(|tok| {
            let t = tok.to_ascii_uppercase();
            matches!(t.as_str(), "OL" | "ERR" | "ERROR" | "OVERLOAD" | "INVALID")
        })
}

fn parse_generic_ascii_frame(frame: &str) -> Result<ScaleReading, String> {
    let clean = sanitize_frame(frame);
    if clean.is_empty() {
        return Err("Frame timbangan kosong.".to_string());
    }

    let upper = clean.to_ascii_uppercase();
    if is_overload_or_error_generic(&clean, &upper) {
        return Err(format!("Timbangan melaporkan error/overload: '{clean}'."));
    }

    let (value, unit) = extract_signed_value_and_unit(&clean)
        .ok_or_else(|| format!("Nilai berat tidak ditemukan pada frame '{clean}'."))?;
    let (weight_kg, raw_unit) = normalize_weight_to_kg(value, &unit)?;

    let stable = !upper.contains("UNSTABLE") && !upper.starts_with("US");

    Ok(ScaleReading {
        weight_kg,
        raw_unit,
        raw_frame: clean,
        stable,
        protocol: "generic".to_string(),
    })
}

/// Parses a single RS-232 scale response frame into a normalized [`ScaleReading`].
///
/// Supports `CAS` (`ST,GS,+  1.250kg`), `Toledo` (`S S   1.250 kg` / `STX ...`),
/// `GenericAscii` (`1250 g` -> `1.25 kg`), and `Auto` detection.
pub fn parse_scale_frame(frame: &str, protocol: ScaleProtocol) -> Result<ScaleReading, String> {
    match protocol {
        ScaleProtocol::Cas => parse_cas_frame(frame),
        ScaleProtocol::Toledo => parse_toledo_frame(frame),
        ScaleProtocol::GenericAscii => parse_generic_ascii_frame(frame),
        ScaleProtocol::Auto => {
            let clean = sanitize_frame(frame);
            let upper = clean.to_ascii_uppercase();

            // Explicit CAS signature/overload must not fall through to GenericAscii.
            if upper.starts_with("ST,") || upper.starts_with("US,") || upper.starts_with("OL,") {
                return parse_cas_frame(frame);
            }

            // Explicit Toledo SICS/STX signature/overload must not fall through to GenericAscii.
            let trimmed_start = frame.trim_start();
            if frame.starts_with('\x02')
                || trimmed_start.to_ascii_uppercase().starts_with("STX")
                || upper.starts_with("S S")
                || upper.starts_with("S D")
                || upper == "S I"
                || upper.starts_with("S I ")
                || upper == "S +"
                || upper == "S -"
            {
                return parse_toledo_frame(frame);
            }

            parse_generic_ascii_frame(frame)
        }
    }
}

/// Reads bytes from any [`Read`] stream until a valid scale frame is decoded.
pub fn read_scale_weight_from_reader<R: Read>(
    reader: &mut R,
    protocol: ScaleProtocol,
) -> Result<ScaleReading, String> {
    let mut buf = [0u8; 1];
    let mut line = Vec::with_capacity(64);
    let mut total_bytes = 0usize;
    let mut frames_tried = 0usize;
    let mut last_err: Option<String> = None;

    while total_bytes < MAX_SCALE_READ_BYTES && frames_tried < MAX_SCALE_FRAMES {
        match reader.read(&mut buf) {
            Ok(0) => break,
            Ok(_) => {
                total_bytes += 1;
                let byte = buf[0];
                if byte == b'\n' || byte == b'\r' || byte == 0x03 {
                    if !line.is_empty() {
                        let text = String::from_utf8_lossy(&line).into_owned();
                        line.clear();
                        if !sanitize_frame(&text).is_empty() {
                            frames_tried += 1;
                            match parse_scale_frame(&text, protocol) {
                                Ok(reading) => return Ok(reading),
                                Err(err) => last_err = Some(err),
                            }
                        }
                    }
                } else {
                    line.push(byte);
                }
            }
            Err(err) if err.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(err) => {
                if !line.is_empty() {
                    let text = String::from_utf8_lossy(&line);
                    if let Ok(reading) = parse_scale_frame(&text, protocol) {
                        return Ok(reading);
                    }
                }
                return Err(format!("Gagal membaca stream timbangan: {err}"));
            }
        }
    }

    if !line.is_empty() {
        let text = String::from_utf8_lossy(&line);
        if !sanitize_frame(&text).is_empty() {
            match parse_scale_frame(&text, protocol) {
                Ok(reading) => return Ok(reading),
                Err(err) => last_err = Some(err),
            }
        }
    }

    Err(last_err.unwrap_or_else(|| "Tidak ada frame data yang diterima dari timbangan.".to_string()))
}

/// Reads a single weight measurement from an RS-232 digital scale serial port.
///
/// Reads continuous frames first and falls back to sending a standard poll command
/// (`SI\r\n` for Toledo or `W\r\n` otherwise) if the scale is in on-demand mode.
pub fn read_scale_weight_serial(
    port_name: &str,
    baud_rate: u32,
    protocol: ScaleProtocol,
) -> Result<ScaleReading, String> {
    let trimmed_port = port_name.trim();
    if trimmed_port.is_empty() {
        return Err("Port serial timbangan belum dikonfigurasi.".to_string());
    }
    if baud_rate == 0 {
        return Err("Baud rate serial timbangan harus lebih dari 0.".to_string());
    }

    let mut port = serialport::new(trimmed_port, baud_rate)
        .timeout(SCALE_SERIAL_TIMEOUT)
        .open()
        .map_err(|err| format!("Gagal membuka port timbangan '{trimmed_port}': {err}"))?;

    match read_scale_weight_from_reader(&mut port, protocol) {
        Ok(reading) => Ok(reading),
        Err(initial_err) => {
            let poll_cmd = match protocol {
                ScaleProtocol::Toledo => POLL_COMMAND_TOLEDO,
                _ => POLL_COMMAND_GENERIC,
            };
            let _ = port.write_all(poll_cmd);
            let _ = port.flush();
            read_scale_weight_from_reader(&mut port, protocol).map_err(|poll_err| {
                format!("{initial_err} (percobaan poll gagal: {poll_err})")
            })
        }
    }
}

/// Writes a standard tare command (`T\r\n`) to any [`Write`] sink.
pub fn tare_scale_to_writer<W: Write>(writer: &mut W) -> Result<bool, String> {
    writer
        .write_all(TARE_COMMAND_BYTES)
        .map_err(|err| format!("Gagal mengirim perintah tare timbangan: {err}"))?;
    writer
        .flush()
        .map_err(|err| format!("Gagal flush perintah tare timbangan: {err}"))?;
    Ok(true)
}

/// Sends a standard tare command (`T\r\n`) to an RS-232 digital scale.
pub fn tare_scale_serial(port_name: &str, baud_rate: u32) -> Result<bool, String> {
    let trimmed_port = port_name.trim();
    if trimmed_port.is_empty() {
        return Err("Port serial timbangan belum dikonfigurasi.".to_string());
    }
    if baud_rate == 0 {
        return Err("Baud rate serial timbangan harus lebih dari 0.".to_string());
    }

    let mut port = serialport::new(trimmed_port, baud_rate)
        .timeout(SCALE_SERIAL_TIMEOUT)
        .open()
        .map_err(|err| format!("Gagal membuka port timbangan '{trimmed_port}': {err}"))?;

    tare_scale_to_writer(&mut port)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn parses_cas_stable_and_unstable_frames() {
        let stable = parse_scale_frame("ST,GS,+  1.250kg\r\n", ScaleProtocol::Cas).unwrap();
        assert_eq!(stable.weight_kg, 1.25);
        assert_eq!(stable.raw_unit, "kg");
        assert!(stable.stable);
        assert_eq!(stable.protocol, "cas");

        let unstable = parse_scale_frame("US,NT,- 0.500 kg", ScaleProtocol::Auto).unwrap();
        assert_eq!(unstable.weight_kg, -0.5);
        assert_eq!(unstable.raw_unit, "kg");
        assert!(!unstable.stable);
        assert_eq!(unstable.protocol, "cas");

        let grams = parse_scale_frame("ST,NT,+001250 g", ScaleProtocol::Cas).unwrap();
        assert_eq!(grams.weight_kg, 1.25);
        assert_eq!(grams.raw_unit, "g");
        assert!(grams.stable);

        assert!(parse_scale_frame("OL,GS,+  0.000kg", ScaleProtocol::Cas).is_err());
    }

    #[test]
    fn parses_toledo_sics_and_stx_frames() {
        let sics_stable = parse_scale_frame("S S     1.250 kg\r\n", ScaleProtocol::Toledo).unwrap();
        assert_eq!(sics_stable.weight_kg, 1.25);
        assert!(sics_stable.stable);
        assert_eq!(sics_stable.protocol, "toledo");

        let sics_dyn = parse_scale_frame("S D     0.850 kg", ScaleProtocol::Auto).unwrap();
        assert_eq!(sics_dyn.weight_kg, 0.85);
        assert!(!sics_dyn.stable);
        assert_eq!(sics_dyn.protocol, "toledo");

        let stx = parse_scale_frame("\x02S   2500 g\x03", ScaleProtocol::Auto).unwrap();
        assert_eq!(stx.weight_kg, 2.5);
        assert_eq!(stx.raw_unit, "g");
        assert!(stx.stable);
        assert_eq!(stx.protocol, "toledo");

        let stx_literal = parse_scale_frame("STX D   0.320 kg", ScaleProtocol::Toledo).unwrap();
        assert_eq!(stx_literal.weight_kg, 0.32);
        assert!(!stx_literal.stable);

        assert!(parse_scale_frame("S I", ScaleProtocol::Toledo).is_err());
    }

    #[test]
    fn parses_generic_ascii_and_normalizes_grams_to_kg() {
        let g = parse_scale_frame("1250 g\r\n", ScaleProtocol::GenericAscii).unwrap();
        assert_eq!(g.weight_kg, 1.25);
        assert_eq!(g.raw_unit, "g");
        assert!(g.stable);
        assert_eq!(g.protocol, "generic");

        let kg = parse_scale_frame("0.450 kg", ScaleProtocol::Auto).unwrap();
        assert_eq!(kg.weight_kg, 0.45);
        assert_eq!(kg.raw_unit, "kg");
        assert_eq!(kg.protocol, "generic");

        let prefixed = parse_scale_frame("W: +3.750 kg", ScaleProtocol::GenericAscii).unwrap();
        assert_eq!(prefixed.weight_kg, 3.75);

        assert!(parse_scale_frame("NO_DATA", ScaleProtocol::GenericAscii).is_err());
    }

    #[test]
    fn reads_weight_from_mock_stream_skipping_noise() {
        let stream = b"\r\nNOISE\r\nST,GS,+  2.400kg\r\n";
        let mut cursor = Cursor::new(&stream[..]);
        let reading = read_scale_weight_from_reader(&mut cursor, ScaleProtocol::Auto).unwrap();
        assert_eq!(reading.weight_kg, 2.4);
        assert_eq!(reading.protocol, "cas");
        assert!(reading.stable);
    }

    #[test]
    fn sends_tare_command_to_mock_writer_and_rejects_empty_port() {
        let mut sink = Vec::new();
        assert!(tare_scale_to_writer(&mut sink).unwrap());
        assert_eq!(sink, b"T\r\n");

        assert!(read_scale_weight_serial("", 9600, ScaleProtocol::Auto).is_err());
        assert!(read_scale_weight_serial("COM1", 0, ScaleProtocol::Auto).is_err());
        assert!(tare_scale_serial("", 9600).is_err());
    }

    #[test]
    fn scale_protocol_serde_supports_generic_and_aliases() {
        let proto: ScaleProtocol = serde_json::from_str(r#""generic""#).unwrap();
        assert_eq!(proto, ScaleProtocol::GenericAscii);
        let serialized = serde_json::to_string(&proto).unwrap();
        assert_eq!(serialized, r#""generic""#);

        let alias: ScaleProtocol = serde_json::from_str(r#""generic_ascii""#).unwrap();
        assert_eq!(alias, ScaleProtocol::GenericAscii);
    }

    #[test]
    fn rejects_cas_toledo_and_generic_overload_frames_under_auto_and_generic() {
        let overload_frames = [
            "OL,GS,+  0.000kg",
            "OL,NT,-  9.999kg",
            "STX I 999.9 kg",
            "\x02I   999.9 kg\x03",
            "OL 0.000 kg",
            "S I 999.9 kg",
            "ERR 10.0 kg",
            "OVERLOAD 5.0 kg",
        ];

        for frame in overload_frames {
            assert!(
                parse_scale_frame(frame, ScaleProtocol::Auto).is_err(),
                "expected Auto to reject overload/invalid frame: {frame:?}"
            );
            assert!(
                parse_scale_frame(frame, ScaleProtocol::GenericAscii).is_err(),
                "expected GenericAscii to reject overload/invalid frame: {frame:?}"
            );
        }
    }
}
