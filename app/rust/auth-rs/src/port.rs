//! The Rust port of `lib/auth.ts`.

#![forbid(unsafe_code)]

use crate::utf16;

/// Port of `verifyPin` (`lib/auth.ts:7`) with exact `bcryptjs` v3 validation and non-blocking offload.
pub async fn verify_pin(pin: String, hash: String) -> Result<bool, String> {
    let b64 = |c: u16| {
        c < 128 && matches!(c as u8, b'.' | b'/' | b'0'..=b'9' | b'A'..=b'Z' | b'a'..=b'z')
    };
    let u = utf16::units(&hash);
    if u.len() != 60 {
        return Ok(false);
    }
    if u[0] != 36 || u[1] != 50 {
        return Err(format!("Invalid salt version: {}", utf16::slice(&u, 0, 2)));
    }
    let off = if u[2] == 36 {
        3
    } else if matches!(u[2], 97 | 98 | 121) && u[3] == 36 {
        4
    } else {
        return Err(format!("Invalid salt revision: {}", utf16::slice(&u, 2, 4)));
    };
    if u[off + 2] > 36 {
        return Err("Missing salt rounds".into());
    }
    if !(48..=57).contains(&u[off]) || !(48..=57).contains(&u[off + 1]) {
        return Ok(false);
    }
    let rounds = (u[off] - 48) * 10 + (u[off + 1] - 48);
    if !(4..=31).contains(&rounds) {
        return Err(format!("Illegal number of rounds (4-31): {rounds}"));
    }
    let salt_len = u[off + 3..off + 25].iter().take_while(|&&c| b64(c)).count();
    if salt_len < 22 {
        return Err(format!("Illegal salt length: {} != 16", (salt_len * 3) / 4));
    }
    if off == 3 || u[off + 2] != 36 || !u[29..60].iter().all(|&c| b64(c)) {
        return Ok(false);
    }
    let work = move || Ok(matches!(bcrypt::verify(&pin, &hash), Ok(true)));
    match tokio::runtime::Handle::try_current() {
        Ok(h) => h
            .spawn_blocking(work)
            .await
            .map_err(|e| format!("Error: {e}"))?,
        Err(_) => work(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn verifies_valid_and_rejects_malformed_hashes() {
        let run = |p: &str, h: String| futures::executor::block_on(verify_pin(p.into(), h));
        let h = bcrypt::hash("123456", 4).unwrap();
        assert!(run("123456", h.clone()).unwrap());
        assert!(!run("000000", h).unwrap());
        assert!(!run("123456", "invalid".into()).unwrap());
        let t = "hE/UIKpJm4PIRvgFnMTFnu8Fkk8QUOh8EUYSZTEF1IkT7jMi29bAS";
        assert!(!run("123456", format!("$2b$4$${t}")).unwrap());
        assert!(run("123456", format!("$2x$04${t}")).is_err());
        assert!(run("123456", "é".repeat(60)).is_err());
    }
}
