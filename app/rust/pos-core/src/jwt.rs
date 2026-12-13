//! Manual HS256 JWT signing/verification and SHA-256 hex digest matching `app/proxy.ts`
//! and `app/app/api/auth/login/route.ts`.

use base64::Engine;
use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

type HmacSha256 = Hmac<Sha256>;

/// Constant base64url header matching `Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')`.
const JWT_HEADER_JSON: &str = r#"{"alg":"HS256","typ":"JWT"}"#;

/// JWT payload claims matching `app/app/api/auth/login/route.ts:126-133`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionClaims {
    pub sub: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub username: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub full_name: Option<String>,
    pub role: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub jti: Option<String>,
    pub exp: i64,
}

/// Compute lowercase hex SHA-256 digest matching `createHash('sha256').update(token).digest('hex')`.
pub fn sha256_hex(input: &str) -> String {
    let digest = Sha256::digest(input.as_bytes());
    let mut out = String::with_capacity(64);
    for byte in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{byte:02x}");
    }
    out
}

/// Sign an HS256 JWT matching `app/app/api/auth/login/route.ts:125-139`.
pub fn sign_jwt(claims: &SessionClaims, secret: &str) -> Result<String, String> {
    let header_b64 = URL_SAFE_NO_PAD.encode(JWT_HEADER_JSON.as_bytes());
    let payload_json = serde_json::to_string(claims).map_err(|e| e.to_string())?;
    let payload_b64 = URL_SAFE_NO_PAD.encode(payload_json.as_bytes());
    let signing_input = format!("{header_b64}.{payload_b64}");

    let mut mac = HmacSha256::new_from_slice(secret.as_bytes())
        .map_err(|e| format!("HMAC key error: {e}"))?;
    mac.update(signing_input.as_bytes());
    let sig_b64 = URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes());

    Ok(format!("{signing_input}.{sig_b64}"))
}

fn decode_base64url_lenient(segment: &str) -> Option<Vec<u8>> {
    // Mirror proxy.ts:27-31 replacing -/_ and padding to a multiple of 4.
    let mut b64 = segment.replace('-', "+").replace('_', "/");
    let pad = (4 - (b64.len() % 4)) % 4;
    for _ in 0..pad {
        b64.push('=');
    }
    STANDARD.decode(b64.as_bytes()).ok()
}

/// Verify an HS256 JWT in constant time and check `decoded.exp > now_secs` (`app/proxy.ts:10-52`).
pub fn verify_jwt(token: &str, secret: &str, now_secs: i64) -> Option<SessionClaims> {
    let mut parts = token.split('.');
    let header = parts.next().filter(|s| !s.is_empty())?;
    let payload = parts.next().filter(|s| !s.is_empty())?;
    let sig = parts.next().filter(|s| !s.is_empty())?;

    let sig_bytes = decode_base64url_lenient(sig)?;
    let mut mac = HmacSha256::new_from_slice(secret.as_bytes()).ok()?;
    mac.update(header.as_bytes());
    mac.update(b".");
    mac.update(payload.as_bytes());
    mac.verify_slice(&sig_bytes).ok()?;

    let payload_bytes = decode_base64url_lenient(payload)?;
    let claims: SessionClaims = serde_json::from_slice(&payload_bytes).ok()?;
    (claims.exp > now_secs).then_some(claims)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn signs_verifies_and_rejects_expired_or_tampered_tokens() {
        let claims = SessionClaims {
            sub: "11111111-1111-4111-8111-111111111111".into(),
            username: Some("admin".into()),
            full_name: Some("Admin".into()),
            role: "owner".into(),
            jti: Some("22222222-2222-4222-8222-222222222222".into()),
            exp: 2_000_000_000,
        };
        let token = sign_jwt(&claims, "fallback_dev_secret").unwrap();
        assert_eq!(token.split('.').count(), 3);
        assert!(token.starts_with("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9."));

        let verified = verify_jwt(&token, "fallback_dev_secret", 1_999_999_999).unwrap();
        assert_eq!(verified, claims);

        assert!(verify_jwt(&token, "fallback_dev_secret", 2_000_000_000).is_none());
        assert!(verify_jwt(&token, "wrong_secret", 1_000).is_none());

        let tampered = format!("{token}x");
        assert!(verify_jwt(&tampered, "fallback_dev_secret", 1_000).is_none());

        assert_eq!(
            sha256_hex("abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }
}
