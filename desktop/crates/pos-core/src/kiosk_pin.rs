use crate::vault::{SessionVault, VAULT_KEY_KIOSK_PIN_HASH};
use hmac::Hmac;
use pbkdf2::pbkdf2;
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub const KIOSK_PIN_MIN_LEN: usize = 4;
pub const KIOSK_PIN_MAX_LEN: usize = 32;
pub const KIOSK_PIN_PBKDF2_ROUNDS: u32 = 600_000;
pub const KIOSK_PIN_MAX_ATTEMPTS: u32 = 5;
pub const KIOSK_PIN_LOCKOUT_SECS: u64 = 30;
const SALT_LEN_BYTES: usize = 16;
const DK_LEN_BYTES: usize = 32;
const HASH_SCHEME_PREFIX: &str = "pbkdf2_sha256";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KioskPinStatus {
    pub configured: bool,
}

#[derive(Debug, Default)]
struct PinAttemptState {
    failed_attempts: u32,
    locked_until: Option<Instant>,
}

/// Manages salted PBKDF2-HMAC-SHA256 Kiosk Exit PIN storage in [`SessionVault`]
/// with constant-time verification and 5-attempt / 30-second lockout protection.
#[derive(Clone)]
pub struct KioskPinManager {
    vault: Arc<dyn SessionVault>,
    attempts: Arc<Mutex<PinAttemptState>>,
}

impl KioskPinManager {
    pub fn new(vault: Arc<dyn SessionVault>) -> Self {
        Self {
            vault,
            attempts: Arc::new(Mutex::new(PinAttemptState::default())),
        }
    }

    pub fn is_configured(&self) -> Result<bool, String> {
        Ok(self.vault.get_secret(VAULT_KEY_KIOSK_PIN_HASH)?.is_some())
    }

    /// Returns whether a PIN is configured, degrading cleanly to `false` if the OS
    /// keyring daemon is unavailable (e.g., minimal headless Linux without D-Bus secrets).
    pub fn is_configured_best_effort(&self) -> bool {
        match self.vault.get_secret(VAULT_KEY_KIOSK_PIN_HASH) {
            Ok(Some(_)) => true,
            Ok(None) => false,
            Err(err) => {
                eprintln!("[fahinex-desktop] kiosk PIN vault warning: {err}");
                false
            }
        }
    }

    pub fn verify_for_exit(&self, pin: &str) -> Result<(), String> {
        self.verify_against_stored_at(Some(pin), Instant::now())
    }

    pub fn set_pin(
        &self,
        current_pin: Option<&str>,
        new_pin: &str,
        kiosk_active: bool,
    ) -> Result<KioskPinStatus, String> {
        self.set_pin_at(current_pin, new_pin, kiosk_active, Instant::now())
    }

    pub fn clear_pin(
        &self,
        current_pin: &str,
        kiosk_active: bool,
    ) -> Result<KioskPinStatus, String> {
        self.clear_pin_at(current_pin, kiosk_active, Instant::now())
    }

    pub fn set_pin_at(
        &self,
        current_pin: Option<&str>,
        new_pin: &str,
        kiosk_active: bool,
        now: Instant,
    ) -> Result<KioskPinStatus, String> {
        let existing_hash = self.vault.get_secret(VAULT_KEY_KIOSK_PIN_HASH)?;

        if let Some(ref stored) = existing_hash {
            self.verify_hash_with_lockout(current_pin, stored, now)?;
        } else if kiosk_active {
            return Err(
                "Tidak dapat mengatur PIN baru saat mode kiosk aktif tanpa verifikasi sebelumnya."
                    .to_string(),
            );
        }

        validate_pin_format(new_pin)?;
        let encoded = hash_pin(new_pin)?;
        self.vault.set_secret(VAULT_KEY_KIOSK_PIN_HASH, &encoded)?;
        Ok(KioskPinStatus { configured: true })
    }

    pub fn clear_pin_at(
        &self,
        current_pin: &str,
        kiosk_active: bool,
        now: Instant,
    ) -> Result<KioskPinStatus, String> {
        let existing_hash = self.vault.get_secret(VAULT_KEY_KIOSK_PIN_HASH)?;

        match existing_hash {
            Some(ref stored) => {
                self.verify_hash_with_lockout(Some(current_pin), stored, now)?;
                self.vault.delete_secret(VAULT_KEY_KIOSK_PIN_HASH)?;
                Ok(KioskPinStatus { configured: false })
            }
            None => {
                if kiosk_active {
                    return Err(
                        "Mode kiosk aktif dan PIN keluar belum dikonfigurasi.".to_string(),
                    );
                }
                self.vault.delete_secret(VAULT_KEY_KIOSK_PIN_HASH)?;
                Ok(KioskPinStatus { configured: false })
            }
        }
    }

    pub fn verify_against_stored_at(&self, pin: Option<&str>, now: Instant) -> Result<(), String> {
        let Some(stored) = self.vault.get_secret(VAULT_KEY_KIOSK_PIN_HASH)? else {
            return Ok(());
        };
        self.verify_hash_with_lockout(pin, &stored, now)
    }

    fn verify_hash_with_lockout(
        &self,
        candidate_pin: Option<&str>,
        stored_hash: &str,
        now: Instant,
    ) -> Result<(), String> {
        {
            let mut guard = self
                .attempts
                .lock()
                .map_err(|_| "Gagal mengunci status percobaan PIN kiosk.".to_string())?;
            if let Some(until) = guard.locked_until {
                if now < until {
                    let remaining = (until - now).as_secs().max(1);
                    return Err(format!(
                        "Terlalu banyak percobaan PIN salah. Coba lagi dalam {remaining} detik."
                    ));
                }
                guard.locked_until = None;
                guard.failed_attempts = 0;
            }
        }

        let pin = candidate_pin.unwrap_or("");
        let matched = if pin.is_empty() {
            false
        } else {
            verify_pin_hash(pin, stored_hash)?
        };

        let mut guard = self
            .attempts
            .lock()
            .map_err(|_| "Gagal mengunci status percobaan PIN kiosk.".to_string())?;

        if matched {
            guard.failed_attempts = 0;
            guard.locked_until = None;
            return Ok(());
        }

        guard.failed_attempts += 1;
        if guard.failed_attempts >= KIOSK_PIN_MAX_ATTEMPTS {
            guard.locked_until = Some(now + Duration::from_secs(KIOSK_PIN_LOCKOUT_SECS));
            return Err(format!(
                "PIN keluar kiosk salah {KIOSK_PIN_MAX_ATTEMPTS} kali. Terkunci selama {KIOSK_PIN_LOCKOUT_SECS} detik."
            ));
        }

        let remaining_tries = KIOSK_PIN_MAX_ATTEMPTS - guard.failed_attempts;
        if candidate_pin.is_none() || pin.is_empty() {
            Err(format!(
                "PIN keluar kiosk wajib diisi ({remaining_tries} percobaan tersisa)."
            ))
        } else {
            Err(format!(
                "PIN keluar kiosk salah ({remaining_tries} percobaan tersisa)."
            ))
        }
    }
}

pub fn validate_pin_format(pin: &str) -> Result<(), String> {
    let len = pin.chars().count();
    if !(KIOSK_PIN_MIN_LEN..=KIOSK_PIN_MAX_LEN).contains(&len) {
        return Err(format!(
            "PIN keluar kiosk harus terdiri dari {KIOSK_PIN_MIN_LEN} hingga {KIOSK_PIN_MAX_LEN} karakter."
        ));
    }
    if pin.chars().any(char::is_whitespace) {
        return Err("PIN keluar kiosk tidak boleh mengandung spasi atau whitespace.".to_string());
    }
    Ok(())
}

pub fn hash_pin(pin: &str) -> Result<String, String> {
    validate_pin_format(pin)?;
    let mut salt = [0u8; SALT_LEN_BYTES];
    getrandom::getrandom(&mut salt)
        .map_err(|err| format!("Gagal menghasilkan salt acak PIN kiosk: {err}"))?;

    let mut dk = [0u8; DK_LEN_BYTES];
    pbkdf2::<Hmac<Sha256>>(pin.as_bytes(), &salt, KIOSK_PIN_PBKDF2_ROUNDS, &mut dk)
        .map_err(|err| format!("Gagal menghitung hash PBKDF2 PIN kiosk: {err}"))?;

    Ok(format!(
        "{HASH_SCHEME_PREFIX}${KIOSK_PIN_PBKDF2_ROUNDS}${}${}",
        hex_encode(&salt),
        hex_encode(&dk)
    ))
}

pub fn verify_pin_hash(pin: &str, stored: &str) -> Result<bool, String> {
    let parts: Vec<&str> = stored.trim().split('$').collect();
    if parts.len() != 4 || parts[0] != HASH_SCHEME_PREFIX {
        return Err("Format hash PIN keluar kiosk tidak valid.".to_string());
    }
    let rounds: u32 = parts[1]
        .parse()
        .map_err(|_| "Jumlah iterasi PBKDF2 PIN kiosk tidak valid.".to_string())?;
    if rounds == 0 {
        return Err("Jumlah iterasi PBKDF2 PIN kiosk tidak boleh nol.".to_string());
    }
    let salt = hex_decode(parts[2])?;
    let expected_dk = hex_decode(parts[3])?;
    if salt.is_empty() || expected_dk.is_empty() {
        return Err("Salt atau digest PIN kiosk kosong.".to_string());
    }

    let mut actual_dk = vec![0u8; expected_dk.len()];
    pbkdf2::<Hmac<Sha256>>(pin.as_bytes(), &salt, rounds, &mut actual_dk)
        .map_err(|err| format!("Gagal memverifikasi hash PBKDF2 PIN kiosk: {err}"))?;

    Ok(constant_time_eq(&actual_dk, &expected_dk))
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff: u8 = 0;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn hex_encode(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

fn hex_decode(raw: &str) -> Result<Vec<u8>, String> {
    let bytes = raw.as_bytes();
    if bytes.len() % 2 != 0 {
        return Err("Panjang hex PIN hash tidak valid.".to_string());
    }
    let mut out = Vec::with_capacity(bytes.len() / 2);
    for chunk in bytes.chunks_exact(2) {
        let hi = hex_nibble(chunk[0])?;
        let lo = hex_nibble(chunk[1])?;
        out.push((hi << 4) | lo);
    }
    Ok(out)
}

fn hex_nibble(ch: u8) -> Result<u8, String> {
    match ch {
        b'0'..=b'9' => Ok(ch - b'0'),
        b'a'..=b'f' => Ok(ch - b'a' + 10),
        b'A'..=b'F' => Ok(ch - b'A' + 10),
        _ => Err("Karakter hex tidak valid pada PIN hash.".to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vault::MemorySessionVault;

    #[test]
    fn validates_pin_bounds_and_whitespace() {
        assert!(validate_pin_format("123").is_err());
        assert!(validate_pin_format("12 34").is_err());
        assert!(validate_pin_format("1234\t").is_err());
        assert!(validate_pin_format(&"9".repeat(33)).is_err());

        assert!(validate_pin_format("1234").is_ok());
        assert!(validate_pin_format("Abc123!@#").is_ok());
        assert!(validate_pin_format(&"7".repeat(32)).is_ok());
    }

    #[test]
    fn hashes_with_random_salt_and_verifies_constant_time() {
        let h1 = hash_pin("2580").unwrap();
        let h2 = hash_pin("2580").unwrap();
        assert_ne!(h1, h2);
        assert!(h1.starts_with("pbkdf2_sha256$600000$"));
        assert!(verify_pin_hash("2580", &h1).unwrap());
        assert!(!verify_pin_hash("2581", &h1).unwrap());
        assert!(!verify_pin_hash("258", &h1).unwrap());

        // Legacy 100,000-round hashes must remain verifiable for seamless upgrade.
        let salt = [0x42u8; SALT_LEN_BYTES];
        let mut dk = [0u8; DK_LEN_BYTES];
        pbkdf2::<Hmac<Sha256>>(b"2580", &salt, 100_000, &mut dk).unwrap();
        let legacy_hash = format!(
            "{HASH_SCHEME_PREFIX}$100000${}${}",
            hex_encode(&salt),
            hex_encode(&dk)
        );
        assert!(verify_pin_hash("2580", &legacy_hash).unwrap());
        assert!(!verify_pin_hash("9999", &legacy_hash).unwrap());
    }

    #[test]
    fn enforces_5_attempt_30s_lockout_and_kiosk_modification_guard() {
        let vault = Arc::new(MemorySessionVault::new());
        let mgr = KioskPinManager::new(vault);
        let t0 = Instant::now();

        assert!(!mgr.is_configured().unwrap());
        // Cannot set initial PIN while already locked inside kiosk
        assert!(mgr.set_pin_at(None, "4321", true, t0).is_err());

        let status = mgr.set_pin_at(None, "4321", false, t0).unwrap();
        assert!(status.configured);
        assert!(mgr.is_configured().unwrap());

        // Modifying while configured requires valid current_pin (None counts toward lockout)
        assert!(mgr.set_pin_at(None, "9999", false, t0).is_err());
        assert!(mgr.verify_against_stored_at(Some("0000"), t0).is_err());
        assert!(mgr.verify_against_stored_at(Some("1111"), t0).is_err());
        assert!(mgr.verify_against_stored_at(Some("2222"), t0).is_err());
        // 5th failure triggers 30s lockout
        let fifth = mgr.verify_against_stored_at(Some("3333"), t0);
        assert!(fifth.is_err());
        assert!(fifth.unwrap_err().contains("30 detik"));

        // Even the RIGHT PIN is rejected during the 30s lockout
        let during_lock = mgr.verify_against_stored_at(Some("4321"), t0 + Duration::from_secs(15));
        assert!(during_lock.is_err());

        // After 30s, the right PIN succeeds and resets attempt counter
        assert!(mgr
            .verify_against_stored_at(Some("4321"), t0 + Duration::from_secs(31))
            .is_ok());

        // Clearing requires current PIN
        assert!(mgr
            .clear_pin_at("wrong", false, t0 + Duration::from_secs(31))
            .is_err());
        let cleared = mgr
            .clear_pin_at("4321", true, t0 + Duration::from_secs(31))
            .unwrap();
        assert!(!cleared.configured);
        assert!(!mgr.is_configured().unwrap());
    }
}
