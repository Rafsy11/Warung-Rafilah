use std::collections::HashMap;
use std::sync::{Arc, Mutex};

pub const VAULT_SERVICE_NAME: &str = "com.fahinex.pos";
pub const VAULT_KEY_POS_SESSION: &str = "pos_session";
pub const VAULT_KEY_POS_SESSION_META: &str = "pos_session_meta";
pub const VAULT_KEY_KIOSK_PIN_HASH: &str = "kiosk_exit_pin_hash";

/// Abstract encrypted OS credential storage contract.
pub trait SessionVault: Send + Sync {
    fn get_secret(&self, key: &str) -> Result<Option<String>, String>;
    fn set_secret(&self, key: &str, value: &str) -> Result<(), String>;
    fn delete_secret(&self, key: &str) -> Result<(), String>;
}

/// Native OS credential vault backed by `keyring` v3:
/// - Windows Credential Manager (`windows-native`)
/// - macOS Keychain (`apple-native`)
/// - Linux Secret Service (`sync-secret-service` + `crypto-rust`)
#[derive(Debug, Clone)]
pub struct OsKeyringVault {
    service: String,
}

impl Default for OsKeyringVault {
    fn default() -> Self {
        Self::new()
    }
}

impl OsKeyringVault {
    pub fn new() -> Self {
        Self {
            service: VAULT_SERVICE_NAME.to_string(),
        }
    }

    pub fn with_service(service: impl Into<String>) -> Self {
        Self {
            service: service.into(),
        }
    }

    fn entry(&self, key: &str) -> Result<keyring::Entry, String> {
        let trimmed = key.trim();
        if trimmed.is_empty() {
            return Err("Kunci vault kredensial tidak boleh kosong.".to_string());
        }
        keyring::Entry::new(&self.service, trimmed)
            .map_err(|err| format!("Gagal membuka entri vault OS '{trimmed}': {err}"))
    }
}

impl SessionVault for OsKeyringVault {
    fn get_secret(&self, key: &str) -> Result<Option<String>, String> {
        let entry = self.entry(key)?;
        match entry.get_password() {
            Ok(secret) => {
                let trimmed = secret.trim().to_string();
                if trimmed.is_empty() {
                    Ok(None)
                } else {
                    Ok(Some(trimmed))
                }
            }
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(err) => Err(format!("Gagal membaca kredensial '{key}' dari vault OS: {err}")),
        }
    }

    fn set_secret(&self, key: &str, value: &str) -> Result<(), String> {
        let trimmed = value.trim();
        if trimmed.is_empty() {
            return Err("Nilai kredensial tidak boleh kosong.".to_string());
        }
        let entry = self.entry(key)?;
        entry
            .set_password(trimmed)
            .map_err(|err| format!("Gagal menyimpan kredensial '{key}' ke vault OS: {err}"))
    }

    fn delete_secret(&self, key: &str) -> Result<(), String> {
        let entry = self.entry(key)?;
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(err) => Err(format!("Gagal menghapus kredensial '{key}' dari vault OS: {err}")),
        }
    }
}

/// Deterministic thread-safe in-memory vault for automated unit/integration testing.
#[derive(Debug, Clone, Default)]
pub struct MemorySessionVault {
    secrets: Arc<Mutex<HashMap<String, String>>>,
}

impl MemorySessionVault {
    pub fn new() -> Self {
        Self::default()
    }
}

impl SessionVault for MemorySessionVault {
    fn get_secret(&self, key: &str) -> Result<Option<String>, String> {
        let guard = self
            .secrets
            .lock()
            .map_err(|_| "Gagal mengunci MemorySessionVault.".to_string())?;
        Ok(guard.get(key.trim()).cloned())
    }

    fn set_secret(&self, key: &str, value: &str) -> Result<(), String> {
        let k = key.trim();
        let v = value.trim();
        if k.is_empty() || v.is_empty() {
            return Err("Kunci dan nilai vault tidak boleh kosong.".to_string());
        }
        let mut guard = self
            .secrets
            .lock()
            .map_err(|_| "Gagal mengunci MemorySessionVault.".to_string())?;
        guard.insert(k.to_string(), v.to_string());
        Ok(())
    }

    fn delete_secret(&self, key: &str) -> Result<(), String> {
        let mut guard = self
            .secrets
            .lock()
            .map_err(|_| "Gagal mengunci MemorySessionVault.".to_string())?;
        guard.remove(key.trim());
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn memory_vault_crud_roundtrip() {
        let vault = MemorySessionVault::new();
        assert_eq!(vault.get_secret(VAULT_KEY_POS_SESSION).unwrap(), None);

        vault
            .set_secret(VAULT_KEY_POS_SESSION, "  jwt-token-123  ")
            .unwrap();
        assert_eq!(
            vault.get_secret(VAULT_KEY_POS_SESSION).unwrap().as_deref(),
            Some("jwt-token-123")
        );

        vault.delete_secret(VAULT_KEY_POS_SESSION).unwrap();
        assert_eq!(vault.get_secret(VAULT_KEY_POS_SESSION).unwrap(), None);
        // Deleting missing key is idempotent
        vault.delete_secret(VAULT_KEY_POS_SESSION).unwrap();
    }

    #[test]
    #[ignore = "requires interactive OS credential manager (Windows Credential Manager / Keychain / Secret Service)"]
    fn os_keyring_vault_roundtrip_smoke() {
        let vault = OsKeyringVault::with_service("com.fahinex.pos.test");
        let key = "smoke_test_secret";
        vault.set_secret(key, "smoke-value-123").unwrap();
        assert_eq!(vault.get_secret(key).unwrap().as_deref(), Some("smoke-value-123"));
        vault.delete_secret(key).unwrap();
        assert_eq!(vault.get_secret(key).unwrap(), None);
    }
}
