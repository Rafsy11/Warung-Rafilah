/// Formats a numeric Rupiah amount using Indonesian dot thousands grouping (e.g. `Rp 15.000`).
pub fn format_rp(amount: f64) -> String {
    if !amount.is_finite() {
        return "Rp 0".to_string();
    }
    let rounded = amount.round() as i64;
    let negative = rounded < 0;
    let digits = rounded.unsigned_abs().to_string();

    let mut grouped = String::with_capacity(digits.len() + digits.len() / 3);
    for (idx, ch) in digits.chars().rev().enumerate() {
        if idx > 0 && idx % 3 == 0 {
            grouped.push('.');
        }
        grouped.push(ch);
    }
    let formatted: String = grouped.chars().rev().collect();
    if negative {
        format!("-Rp {formatted}")
    } else {
        format!("Rp {formatted}")
    }
}

/// Parses an Indonesian formatted Rupiah string or plain decimal input into `f64`,
/// preserving a leading negative sign so callers can reject negative inputs cleanly.
pub fn parse_rp(raw: &str) -> Option<f64> {
    let trimmed = raw.trim();
    let negative = trimmed.starts_with('-');
    let digits: String = trimmed.chars().filter(|c| c.is_ascii_digit()).collect();
    if digits.is_empty() {
        return None;
    }
    let value = digits.parse::<f64>().ok()?;
    if negative && value > 0.0 {
        Some(-value)
    } else {
        Some(value)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_and_parses_indonesian_rupiah() {
        assert_eq!(format_rp(0.0), "Rp 0");
        assert_eq!(format_rp(500.0), "Rp 500");
        assert_eq!(format_rp(15000.0), "Rp 15.000");
        assert_eq!(format_rp(1250000.0), "Rp 1.250.000");
        assert_eq!(format_rp(-2500.0), "-Rp 2.500");
        assert_eq!(parse_rp("Rp 15.000"), Some(15000.0));
        assert_eq!(parse_rp("-500"), Some(-500.0));
        assert_eq!(parse_rp("-Rp 2.500"), Some(-2500.0));
        assert_eq!(parse_rp("-0"), Some(0.0));
        assert_eq!(parse_rp(""), None);
    }
}
