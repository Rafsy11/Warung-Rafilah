//! Port of `lib/rate-limiter.ts`.

use crate::types::ApiErrorEnvelope;
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

pub const STATUS_TOO_MANY_REQUESTS: u16 = 429;
const CLEANUP_WINDOW_MS: u64 = 5 * 60 * 1000;

/// Rate limit bucket configuration (`lib/rate-limiter.ts:128`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct RateLimitConfig {
    pub limit: usize,
    pub window_ms: u64,
}

/// Rate limit bucket names (`lib/rate-limiter.ts:128`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RateLimitBucket {
    Login,
    ApiGeneral,
    ApiWrite,
    Webhook,
}

impl RateLimitBucket {
    /// Return the exact `(limit, window_ms)` tuple from `RATE_LIMITS`.
    pub const fn config(self) -> RateLimitConfig {
        match self {
            Self::Login => RateLimitConfig {
                limit: 5,
                window_ms: 5 * 60 * 1000,
            },
            Self::ApiGeneral => RateLimitConfig {
                limit: 100,
                window_ms: 60 * 1000,
            },
            Self::ApiWrite => RateLimitConfig {
                limit: 30,
                window_ms: 60 * 1000,
            },
            Self::Webhook => RateLimitConfig {
                limit: 50,
                window_ms: 60 * 1000,
            },
        }
    }
}

/// Rate limit rejection payload with HTTP `429` and `Retry-After` seconds.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RateLimitRejection {
    pub status: u16,
    pub retry_after_secs: u64,
    pub body: ApiErrorEnvelope,
}

#[derive(Clone, Debug)]
struct RateLimitEntry {
    count: usize,
    reset_at: u64,
    attempts: Vec<u64>,
}

/// Sliding-window in-memory rate limiter (`lib/rate-limiter.ts:14`).
#[derive(Debug, Default)]
pub struct RateLimiter {
    store: Mutex<HashMap<String, RateLimitEntry>>,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

impl RateLimiter {
    /// Create a fresh limiter store.
    pub fn new() -> Self {
        Self::default()
    }

    /// Sliding-window check at explicit timestamp `now` (milliseconds).
    pub fn is_rate_limited_at(&self, key: &str, limit: usize, window_ms: u64, now: u64) -> bool {
        let mut store = self.store.lock().unwrap_or_else(|e| e.into_inner());
        let entry = store
            .entry(key.to_string())
            .or_insert_with(|| RateLimitEntry {
                count: 0,
                reset_at: now.saturating_add(window_ms),
                attempts: Vec::new(),
            });

        entry
            .attempts
            .retain(|&ts| now.saturating_sub(ts) < window_ms);

        if entry.attempts.len() >= limit {
            return true;
        }

        entry.attempts.push(now);
        entry.count = entry.attempts.len();
        false
    }

    /// Port of `RateLimiter.isRateLimited` (`lib/rate-limiter.ts:33`).
    pub fn is_rate_limited(&self, key: &str, limit: usize, window_ms: u64) -> bool {
        self.is_rate_limited_at(key, limit, window_ms, now_ms())
    }

    /// Remaining attempts at explicit timestamp `now` (milliseconds).
    pub fn get_remaining_attempts_at(
        &self,
        key: &str,
        limit: usize,
        window_ms: u64,
        now: u64,
    ) -> usize {
        let store = self.store.lock().unwrap_or_else(|e| e.into_inner());
        let Some(entry) = store.get(key) else {
            return limit;
        };
        let valid = entry
            .attempts
            .iter()
            .filter(|&&ts| now.saturating_sub(ts) < window_ms)
            .count();
        limit.saturating_sub(valid)
    }

    /// Port of `RateLimiter.getRemainingAttempts` (`lib/rate-limiter.ts:61`).
    pub fn get_remaining_attempts(&self, key: &str, limit: usize, window_ms: u64) -> usize {
        self.get_remaining_attempts_at(key, limit, window_ms, now_ms())
    }

    /// Port of `RateLimiter.reset` (`lib/rate-limiter.ts:77`).
    pub fn reset(&self, key: &str) {
        let mut store = self.store.lock().unwrap_or_else(|e| e.into_inner());
        store.remove(key);
    }

    /// Port of `RateLimiter.cleanup` (`lib/rate-limiter.ts:84`).
    pub fn cleanup_at(&self, now: u64) {
        let cutoff = now.saturating_sub(CLEANUP_WINDOW_MS);
        let mut store = self.store.lock().unwrap_or_else(|e| e.into_inner());
        store.retain(|_, entry| {
            entry.attempts.retain(|&ts| ts > cutoff);
            !(entry.reset_at < now && entry.attempts.is_empty())
        });
    }

    /// Cleanup expired entries using wall-clock time.
    pub fn cleanup(&self) {
        self.cleanup_at(now_ms());
    }

    /// Seconds until oldest attempt leaves the window at explicit timestamp `now`.
    pub fn get_time_until_reset_at(&self, key: &str, window_ms: u64, now: u64) -> u64 {
        let store = self.store.lock().unwrap_or_else(|e| e.into_inner());
        let Some(entry) = store.get(key) else {
            return 0;
        };
        let Some(&oldest) = entry.attempts.first() else {
            return 0;
        };
        let reset_time = oldest.saturating_add(window_ms);
        if reset_time <= now {
            return 0;
        }
        (reset_time - now).div_ceil(1000)
    }

    /// Port of `RateLimiter.getTimeUntilReset` (`lib/rate-limiter.ts:97`).
    pub fn get_time_until_reset(&self, key: &str, window_ms: u64) -> u64 {
        self.get_time_until_reset_at(key, window_ms, now_ms())
    }

    /// Clear all stored keys (`lib/rate-limiter.ts:113`).
    pub fn clear(&self) {
        let mut store = self.store.lock().unwrap_or_else(|e| e.into_inner());
        store.clear();
    }

    /// Enforce a bucket and scope at explicit timestamp `now` (`lib/rate-limiter.ts:148`).
    pub fn enforce_at(
        &self,
        actor: &str,
        bucket: RateLimitBucket,
        scope: &str,
        now: u64,
    ) -> Result<(), RateLimitRejection> {
        let cfg = bucket.config();
        let key = format!("{scope}:{actor}");
        if !self.is_rate_limited_at(&key, cfg.limit, cfg.window_ms, now) {
            return Ok(());
        }
        let retry_after = self.get_time_until_reset_at(&key, cfg.window_ms, now);
        Err(RateLimitRejection {
            status: STATUS_TOO_MANY_REQUESTS,
            retry_after_secs: retry_after,
            body: ApiErrorEnvelope::new(
                "rate_limited",
                format!("Terlalu banyak permintaan. Coba lagi dalam {retry_after} detik."),
            ),
        })
    }

    /// Enforce a bucket and scope using wall-clock time.
    pub fn enforce(
        &self,
        actor: &str,
        bucket: RateLimitBucket,
        scope: &str,
    ) -> Result<(), RateLimitRejection> {
        self.enforce_at(actor, bucket, scope, now_ms())
    }
}

/// Port of `getRateLimitActor` (`lib/rate-limiter.ts:135`).
pub fn get_rate_limit_actor(
    user_id: Option<&str>,
    cf_connecting_ip: Option<&str>,
    real_ip: Option<&str>,
    forwarded_for: Option<&str>,
) -> String {
    if let Some(uid) = user_id.map(str::trim).filter(|s| !s.is_empty()) {
        return format!("user:{uid}");
    }
    let ip = cf_connecting_ip
        .filter(|s| !s.is_empty())
        .or_else(|| real_ip.filter(|s| !s.is_empty()))
        .or_else(|| {
            forwarded_for
                .and_then(|v| v.split(',').next())
                .map(str::trim)
                .filter(|s| !s.is_empty())
        })
        .unwrap_or("unknown");
    format!("ip:{ip}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sliding_window_limits_and_recovers() {
        let limiter = RateLimiter::new();
        let actor = get_rate_limit_actor(None, None, None, Some("10.0.0.5, 192.168.1.1"));
        assert_eq!(actor, "ip:10.0.0.5");

        for i in 0..5 {
            assert!(
                limiter
                    .enforce_at(&actor, RateLimitBucket::Login, "login", 10_000 + i * 1_000)
                    .is_ok()
            );
        }

        let rej = limiter
            .enforce_at(&actor, RateLimitBucket::Login, "login", 20_000)
            .unwrap_err();
        assert_eq!(rej.status, 429);
        assert_eq!(rej.retry_after_secs, 290);
        assert_eq!(
            rej.body.error.message,
            "Terlalu banyak permintaan. Coba lagi dalam 290 detik."
        );

        // Once the first attempt expires at 10_000 + 300_000 = 310_000, slot reopens.
        assert!(
            limiter
                .enforce_at(&actor, RateLimitBucket::Login, "login", 310_000)
                .is_ok()
        );
    }

    #[test]
    fn prefers_authenticated_user_actor() {
        assert_eq!(
            get_rate_limit_actor(Some(" 42 "), Some("1.2.3.4"), None, None),
            "user:42"
        );
        assert_eq!(
            get_rate_limit_actor(Some("   "), None, None, None),
            "ip:unknown"
        );
    }
}
