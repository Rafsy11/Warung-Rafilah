//! The Rust port of `lib/sanitize.ts`.

#![forbid(unsafe_code)]

use crate::{js, utf16};
use regex::Regex;
use serde_json::{Map, Value};
use std::sync::OnceLock;

const DEFAULT_MAX_LEN: f64 = 1000.0;
const MARKERS: &str =
    "|$undefined|$utf16|$num|$bigint|$date|$regexp|$bytes|$buffer|$map|$set|$object|";

fn is_js_ws(c: char) -> bool {
    matches!(c, '\u{0009}'..='\u{000D}' | ' ' | '\u{00A0}' | '\u{1680}' | '\u{2000}'..='\u{200A}' | '\u{2028}' | '\u{2029}' | '\u{202F}' | '\u{205F}' | '\u{3000}' | '\u{FEFF}')
}

fn sanitize_re() -> &'static (Regex, Regex) {
    static RE: OnceLock<(Regex, Regex)> = OnceLock::new();
    RE.get_or_init(|| {
        // INFALLIBLE: compile-time constant regexes matching lib/sanitize.ts:15-16.
        (
            Regex::new("(?i-u)javascript:").unwrap(),
            Regex::new("(?i-u)on[A-Za-z0-9_]+=").unwrap(),
        )
    })
}

/// Port of `sanitizeString` (`lib/sanitize.ts:8`).
pub fn sanitize_string(input: String, max_length: Option<f64>) -> Result<Value, String> {
    if input.is_empty() {
        return Ok(Value::String(String::new()));
    }
    let units = utf16::units(input.trim_matches(is_js_ws));
    let n = units.len();
    let end = match max_length.unwrap_or(DEFAULT_MAX_LEN) {
        x if x.is_nan() || x == f64::NEG_INFINITY => 0,
        x if x == f64::INFINITY => n,
        x if x.trunc() < 0.0 => (n as f64 + x.trunc()).max(0.0) as usize,
        x => x.trunc().min(n as f64) as usize,
    };
    let sliced = utf16::slice_units(&units, 0, end);
    let (body, lone_hi) = match sliced.last() {
        Some(&hi) if (0xD800..=0xDBFF).contains(&hi) => (&sliced[..sliced.len() - 1], Some(hi)),
        _ => (sliced, None),
    };
    let (re_js, re_on) = sanitize_re();
    let s = String::from_utf16_lossy(body).replace(['<', '>'], "");
    let s = re_on
        .replace_all(&re_js.replace_all(&s, ""), "")
        .into_owned();
    let Some(hi) = lone_hi else {
        return Ok(Value::String(s));
    };
    let mut out = utf16::units(&s);
    out.push(hi);
    Ok(js::utf16_string(&out))
}

/// Port of `sanitizeLikePattern` (`lib/sanitize.ts:22`).
pub fn sanitize_like_pattern(input: String) -> Result<String, String> {
    Ok(input
        .replace('\\', "\\\\")
        .replace('%', "\\%")
        .replace('_', "\\_"))
}

fn parse_js_num_str(raw: &str) -> Option<f64> {
    let s = raw.trim_matches(is_js_ws);
    if s.is_empty() {
        return Some(0.0);
    }
    for (p1, p2, r) in [("0x", "0X", 16), ("0b", "0B", 2), ("0o", "0O", 8)] {
        if let Some(d) = s.strip_prefix(p1).or_else(|| s.strip_prefix(p2)) {
            let step = |a, b: u8| {
                (b as char)
                    .to_digit(r)
                    .map(|v| a * f64::from(r) + f64::from(v))
            };
            return (!d.is_empty())
                .then(|| d.bytes().try_fold(0.0, step))
                .flatten()
                .filter(|n| n.is_finite());
        }
    }
    let ok = s
        .bytes()
        .all(|b| b.is_ascii_digit() || matches!(b, b'+' | b'-' | b'.' | b'e' | b'E'));
    ok.then(|| s.parse::<f64>().ok())
        .flatten()
        .filter(|n| n.is_finite())
}

fn js_to_number(value: &Value, in_arr: bool) -> Option<f64> {
    if js::is_undefined(value) {
        return in_arr.then_some(0.0);
    }
    if let Some(n) = js::as_number(value) {
        return n
            .is_finite()
            .then_some(if in_arr && n == 0.0 { 0.0 } else { n });
    }
    match value {
        Value::Null => Some(0.0),
        Value::Bool(b) if !in_arr => Some(f64::from(u8::from(*b))),
        Value::String(s) => parse_js_num_str(s),
        Value::Array(a) => match a.as_slice() {
            [] => Some(0.0),
            [only] => js_to_number(only, true),
            _ => None,
        },
        Value::Object(m) if m.len() == 1 => {
            if let Some(s) = m.get("$bigint").and_then(Value::as_str) {
                return s.parse::<f64>().ok().filter(|n| n.is_finite());
            }
            match m.get("$bytes").and_then(Value::as_array).map(Vec::as_slice) {
                Some([]) => Some(0.0),
                Some([v]) => v.as_f64(),
                _ => None,
            }
        }
        _ => None,
    }
}

/// Port of `sanitizeNumber` (`lib/sanitize.ts:34`).
pub fn sanitize_number(input: Value) -> Result<Option<f64>, String> {
    Ok(js_to_number(&input, false))
}

/// Port of `sanitizeUuid` (`lib/sanitize.ts:43`).
pub fn sanitize_uuid(input: String) -> Result<Option<String>, String> {
    let b = input.as_bytes();
    let dash = |i| matches!(i, 8 | 13 | 18 | 23);
    let ok = b.len() == 36
        && b.iter().enumerate().all(|(i, &c)| {
            if dash(i) {
                c == b'-'
            } else {
                c.is_ascii_hexdigit()
            }
        });
    Ok(ok.then(|| input.to_ascii_lowercase()))
}

/// Port of `sanitizePhoneNumber` (`lib/sanitize.ts:52`).
pub fn sanitize_phone_number(input: String) -> Result<String, String> {
    Ok(input
        .chars()
        .filter(|c| c.is_ascii_digit() || *c == '+')
        .collect())
}

/// Port of `sanitizeBarcode` (`lib/sanitize.ts:60`).
pub fn sanitize_barcode(input: String) -> Result<String, String> {
    Ok(input
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
        .collect())
}

/// Port of `sanitizeEmail` (`lib/sanitize.ts:68`).
pub fn sanitize_email(input: String) -> Result<Option<String>, String> {
    let email = input.trim_matches(is_js_ws).to_lowercase();
    let Some((l, d)) = email.split_once('@') else {
        return Ok(None);
    };
    let dot = d
        .char_indices()
        .any(|(i, c)| c == '.' && i > 0 && i + 1 < d.len());
    let ok = !l.is_empty() && !d.contains('@') && !email.chars().any(is_js_ws) && dot;
    Ok(ok.then_some(email))
}

/// Port of `escapeHtml` (`lib/sanitize.ts:81`).
pub fn escape_html(input: String) -> Result<String, String> {
    Ok(input
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
        .replace('/', "&#x2F;"))
}

fn normalize_json(value: Value) -> Value {
    match value {
        Value::Number(n) => match n.as_f64() {
            Some(f) if (f == 0.0 && f.is_sign_negative()) || !f.is_finite() => js::number(f),
            _ => Value::Number(n),
        },
        Value::Array(items) => Value::Array(items.into_iter().map(normalize_json).collect()),
        Value::Object(map) => {
            let mut pairs: Vec<_> = map
                .into_iter()
                .map(|(k, v)| (k, normalize_json(v)))
                .collect();
            pairs.sort_by_key(|(k, _)| {
                let ok = k == "0" || (!k.starts_with('0') && k.bytes().all(|b| b.is_ascii_digit()));
                let idx = ok
                    .then(|| k.parse::<u32>().ok().filter(|&n| n < u32::MAX))
                    .flatten();
                (idx.is_none(), idx.unwrap_or(0))
            });
            let ord: Map<String, Value> = pairs.into_iter().collect();
            let is_mk = ord.len() == 1
                && ord
                    .keys()
                    .next()
                    .is_some_and(|k| MARKERS.contains(&format!("|{k}|")));
            if is_mk {
                serde_json::json!({ "$object": ord })
            } else {
                Value::Object(ord)
            }
        }
        other => other,
    }
}

/// Port of `safeJsonParse` (`lib/sanitize.ts:99`).
pub fn safe_json_parse(input: String, fallback: Value) -> Result<Value, String> {
    Ok(serde_json::from_str::<Value>(&input).map_or(fallback, normalize_json))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn sanitizes_core_pos_inputs() {
        let s = sanitize_string(" <script>javascript:x</script> onClick=1 ".into(), None).unwrap();
        assert_eq!(s, Value::String("scriptx/script 1".into()));
        let like = sanitize_like_pattern("100%_off\\x".into()).unwrap();
        assert_eq!(like, "100\\%\\_off\\\\x");
        let u = sanitize_uuid("550E8400-E29B-41D4-A716-446655440000".into()).unwrap();
        assert_eq!(u.as_deref(), Some("550e8400-e29b-41d4-a716-446655440000"));
        let p = sanitize_phone_number("+62 812-345".into()).unwrap();
        assert_eq!(p, "+62812345");
        assert_eq!(sanitize_barcode("899-2761!@#".into()).unwrap(), "899-2761");
        let e = sanitize_email(" Kasir@Warung.ID ".into()).unwrap();
        assert_eq!(e.as_deref(), Some("kasir@warung.id"));
        let h = escape_html("<b>'a&b/c'</b>".into()).unwrap();
        assert_eq!(h, "&lt;b&gt;&#39;a&amp;b&#x2F;c&#39;&lt;&#x2F;b&gt;");
        assert_eq!(sanitize_number(json!([{"$num": "-0"}])).unwrap(), Some(0.0));
        assert_eq!(sanitize_number(json!([true])).unwrap(), None);
        let j = safe_json_parse("{\"a\":1}".into(), Value::Null).unwrap();
        assert_eq!(j, json!({"a": 1}));
    }
}
