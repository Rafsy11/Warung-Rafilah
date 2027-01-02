use crate::sqlite_wal::SqliteWalDb;
use chrono::{DateTime, Duration, Utc};
use rusqlite::{params, OptionalExtension, Row, Transaction};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use uuid::Uuid;

pub const MAX_OUTBOX_ATTEMPTS: i64 = 10;
pub const SYNCED_RETENTION_DAYS: i64 = 7;
pub const SYNCED_MAX_ROWS_PER_SCOPE: usize = 500;
const BASE_BACKOFF_SECS: i64 = 30;
const MAX_BACKOFF_SECS: i64 = 1800;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OutboxStatus {
    Queued,
    Syncing,
    Conflict,
    Synced,
    DeadLetter,
}

impl OutboxStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            OutboxStatus::Queued => "queued",
            OutboxStatus::Syncing => "syncing",
            OutboxStatus::Conflict => "conflict",
            OutboxStatus::Synced => "synced",
            OutboxStatus::DeadLetter => "dead_letter",
        }
    }

    pub fn from_db_str(raw: &str) -> Result<Self, String> {
        match raw {
            "queued" => Ok(OutboxStatus::Queued),
            "syncing" => Ok(OutboxStatus::Syncing),
            "conflict" => Ok(OutboxStatus::Conflict),
            "synced" => Ok(OutboxStatus::Synced),
            "dead_letter" => Ok(OutboxStatus::DeadLetter),
            other => Err(format!("Status outbox tidak dikenal: '{other}'.")),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OutboxSaleItemPayload {
    #[serde(default)]
    pub product_id: Option<String>,
    pub is_manual: bool,
    #[serde(default)]
    pub custom_name: Option<String>,
    pub quantity: f64,
    pub unit_price: f64,
    pub subtotal: f64,
    #[serde(default)]
    pub barcode: Option<String>,
    #[serde(default)]
    pub name: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OutboxSalePayload {
    pub checkout_key: String,
    pub total_amount: f64,
    pub discount: f64,
    pub payment_method: String,
    pub payment_received: f64,
    pub change_given: f64,
    pub items: Vec<OutboxSaleItemPayload>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub customer_id: Option<String>,
    #[serde(default)]
    pub redeem_loyalty_reward: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OutboxReceiptItemSnapshot {
    pub name: String,
    pub qty: f64,
    pub unit_price: f64,
    pub subtotal: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OutboxReceiptSnapshot {
    pub cashier: String,
    pub items: Vec<OutboxReceiptItemSnapshot>,
    pub total: f64,
    pub discount: f64,
    pub payment_received: f64,
    pub change: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tax_label: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tax_rate_pct: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tax_inclusive: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tax_base_amount: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tax_amount: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OutboxEnqueueInput {
    pub checkout_key: String,
    pub scope_key: String,
    pub offline_receipt_code: String,
    pub created_at: String,
    pub payload: OutboxSalePayload,
    pub receipt_snapshot: OutboxReceiptSnapshot,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OutboxEntryRecord {
    pub checkout_key: String,
    pub scope_key: String,
    pub offline_receipt_code: String,
    pub created_at: String,
    pub status: OutboxStatus,
    pub attempts: i64,
    pub next_retry_at: Option<String>,
    pub last_error: Option<String>,
    pub conflict_code: Option<String>,
    pub payload: OutboxSalePayload,
    pub receipt_snapshot: OutboxReceiptSnapshot,
    pub server_sale_id: Option<String>,
    pub server_tx_code: Option<String>,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OutboxSummary {
    pub scope_key: String,
    pub queued_count: usize,
    pub syncing_count: usize,
    pub conflict_count: usize,
    pub dead_letter_count: usize,
    pub synced_count: usize,
}

/// Power-loss-resilient offline sales outbox backed by [`SqliteWalDb`].
/// Strictly accepts `CASH` transactions only (zero Bon/Kasbon support).
#[derive(Clone)]
pub struct OutboxStore {
    db: SqliteWalDb,
}

impl OutboxStore {
    pub fn new(db: SqliteWalDb) -> Self {
        Self { db }
    }

    #[allow(dead_code)]
    pub fn db(&self) -> &SqliteWalDb {
        &self.db
    }

    /// Validates an outbox entry before persistence.
    /// Enforces valid UUID `checkout_key`, strictly requires `payment_method == "CASH"`,
    /// and rejects offline loyalty reward redemption (`redeem_loyalty_reward == true`).
    pub fn validate_entry(entry: &OutboxEnqueueInput) -> Result<(), String> {
        let key = entry.checkout_key.trim();
        if Uuid::parse_str(key).is_err() {
            return Err("checkout_key harus berupa UUID yang valid.".to_string());
        }
        if entry.payload.checkout_key.trim() != key {
            return Err("payload.checkout_key harus sama dengan checkout_key.".to_string());
        }
        if entry.scope_key.trim().is_empty() {
            return Err("scope_key tidak boleh kosong.".to_string());
        }
        if entry.offline_receipt_code.trim().is_empty() {
            return Err("offline_receipt_code tidak boleh kosong.".to_string());
        }
        if entry.created_at.trim().is_empty() {
            return Err("created_at tidak boleh kosong.".to_string());
        }
        if entry.payload.payment_method != "CASH" {
            return Err(format!(
                "Transaksi offline hanya mengizinkan pembayaran CASH (diterima: '{}').",
                entry.payload.payment_method
            ));
        }
        if entry.payload.redeem_loyalty_reward {
            return Err("Penukaran hadiah stempel hanya tersedia saat online.".to_string());
        }
        if let Some(ref cid) = entry.payload.customer_id {
            let trimmed = cid.trim();
            if !trimmed.is_empty() && Uuid::parse_str(trimmed).is_err() {
                return Err("customer_id harus berupa UUID yang valid.".to_string());
            }
        }
        if entry.payload.items.is_empty() {
            return Err("Daftar item transaksi offline tidak boleh kosong.".to_string());
        }

        let scalars = [
            entry.payload.total_amount,
            entry.payload.discount,
            entry.payload.payment_received,
            entry.payload.change_given,
            entry.receipt_snapshot.total,
            entry.receipt_snapshot.discount,
            entry.receipt_snapshot.payment_received,
            entry.receipt_snapshot.change,
        ];
        if scalars.iter().any(|v| !v.is_finite() || *v < 0.0) {
            return Err("Nilai nominal transaksi tidak valid atau negatif.".to_string());
        }

        for item in &entry.payload.items {
            if !item.quantity.is_finite()
                || item.quantity <= 0.0
                || !item.unit_price.is_finite()
                || item.unit_price < 0.0
                || !item.subtotal.is_finite()
                || item.subtotal < 0.0
            {
                return Err("Detail item transaksi offline memiliki angka tidak valid.".to_string());
            }
        }

        Ok(())
    }

    /// Enqueues a `CASH` outbox entry inside an existing `BEGIN IMMEDIATE` transaction.
    /// Idempotent when `checkout_key` and `payload_json` match an existing row.
    pub fn enqueue_in_tx(
        tx: &Transaction<'_>,
        entry: &OutboxEnqueueInput,
    ) -> Result<OutboxEntryRecord, String> {
        Self::validate_entry(entry)?;

        let payload_json = serde_json::to_string(&entry.payload)
            .map_err(|err| format!("Gagal serialisasi payload outbox: {err}"))?;
        let receipt_snapshot_json = serde_json::to_string(&entry.receipt_snapshot)
            .map_err(|err| format!("Gagal serialisasi snapshot struk outbox: {err}"))?;

        let existing: Option<(String, OutboxEntryRecord)> = tx
            .query_row(
                "SELECT payload_json, checkout_key, scope_key, offline_receipt_code, created_at, status, attempts, next_retry_at, last_error, conflict_code, payload_json, receipt_snapshot_json, server_sale_id, server_tx_code, updated_at
                 FROM offline_outbox WHERE checkout_key = ?1",
                params![entry.checkout_key.trim()],
                |row| {
                    let pj: String = row.get(0)?;
                    let rec = row_to_entry_offset(row, 1)?;
                    Ok((pj, rec))
                },
            )
            .optional()
            .map_err(|err| format!("Gagal memeriksa duplikasi checkout_key outbox: {err}"))?;

        if let Some((existing_payload_json, existing_record)) = existing {
            if existing_payload_json == payload_json {
                return Ok(existing_record);
            }
            return Err(format!(
                "checkout_key '{}' sudah ada dengan payload transaksi berbeda.",
                entry.checkout_key.trim()
            ));
        }

        let now = Utc::now().to_rfc3339();
        tx.execute(
            "INSERT INTO offline_outbox (
                checkout_key, scope_key, offline_receipt_code, created_at,
                status, attempts, next_retry_at, last_error, conflict_code,
                payload_json, receipt_snapshot_json, server_sale_id, server_tx_code, updated_at
            ) VALUES (?1, ?2, ?3, ?4, 'queued', 0, NULL, NULL, NULL, ?5, ?6, NULL, NULL, ?7)",
            params![
                entry.checkout_key.trim(),
                entry.scope_key.trim(),
                entry.offline_receipt_code.trim(),
                entry.created_at.trim(),
                payload_json,
                receipt_snapshot_json,
                now,
            ],
        )
        .map_err(|err| format!("Gagal menyimpan transaksi ke outbox SQLite: {err}"))?;

        fetch_entry_in_conn(tx, entry.checkout_key.trim())?
            .ok_or_else(|| "Gagal membaca ulang entri outbox setelah insert.".to_string())
    }

    /// Enqueues a validated `CASH` outbox entry atomically.
    pub fn enqueue(&self, entry: OutboxEnqueueInput) -> Result<OutboxEntryRecord, String> {
        let mut out: Option<OutboxEntryRecord> = None;
        self.db.with_tx(|tx| {
            let rec = Self::enqueue_in_tx(tx, &entry).map_err(to_sqlite_err)?;
            out = Some(rec);
            Ok(())
        })?;
        out.ok_or_else(|| "Gagal menyimpan entri outbox.".to_string())
    }

    /// Recovers any rows left in `status = 'syncing'` after an unexpected crash or power loss,
    /// returning them to `'queued'` without incrementing `attempts`.
    pub fn recover_interrupted_syncing(&self) -> Result<usize, String> {
        let now = Utc::now().to_rfc3339();
        self.db.with_tx(|tx| {
            tx.execute(
                "UPDATE offline_outbox
                 SET status = 'queued', updated_at = ?1
                 WHERE status = 'syncing'",
                params![now],
            )
        })
    }

    /// Selects the single FIFO head `'queued'` candidate for `scope_key`.
    /// When `ignore_backoff` is `false` and the head row is waiting on backoff
    /// (`next_retry_at > now_iso`), returns `Ok(None)` so later entries never jump ahead.
    /// Manual online sync passes `ignore_backoff = true` to retry immediately.
    pub fn next_fifo_candidate_with_options(
        &self,
        scope_key: &str,
        now_iso: &str,
        ignore_backoff: bool,
    ) -> Result<Option<OutboxEntryRecord>, String> {
        let head = self.db.with_conn(|conn| {
            conn.query_row(
                "SELECT checkout_key, scope_key, offline_receipt_code, created_at, status, attempts,
                        next_retry_at, last_error, conflict_code, payload_json, receipt_snapshot_json,
                        server_sale_id, server_tx_code, updated_at
                 FROM offline_outbox
                 WHERE scope_key = ?1 AND status = 'queued'
                 ORDER BY created_at ASC, rowid ASC
                 LIMIT 1",
                params![scope_key.trim()],
                |row| row_to_entry_offset(row, 0),
            )
            .optional()
        })?;

        let Some(entry) = head else {
            return Ok(None);
        };

        if !ignore_backoff {
            if let Some(ref next_retry_at) = entry.next_retry_at {
                if is_timestamp_after(next_retry_at, now_iso) {
                    return Ok(None);
                }
            }
        }

        Ok(Some(entry))
    }

    /// Selects the single FIFO head `'queued'` candidate for `scope_key`.
    /// If the head row is waiting on backoff (`next_retry_at > now_iso`), returns `Ok(None)`
    /// so later entries never jump ahead and scramble sequential inventory deduction.
    #[allow(dead_code)]
    pub fn next_fifo_candidate(
        &self,
        scope_key: &str,
        now_iso: &str,
    ) -> Result<Option<OutboxEntryRecord>, String> {
        self.next_fifo_candidate_with_options(scope_key, now_iso, false)
    }

    /// Transitions an entry to `syncing`.
    pub fn mark_syncing(&self, checkout_key: &str) -> Result<OutboxEntryRecord, String> {
        let key = checkout_key.trim().to_string();
        let now = Utc::now().to_rfc3339();
        let mut updated: Option<OutboxEntryRecord> = None;

        self.db.with_tx(|tx| {
            let current = fetch_entry_in_conn(tx, &key)
                .map_err(to_sqlite_err)?
                .ok_or(rusqlite::Error::QueryReturnedNoRows)?;
            if current.status == OutboxStatus::Synced {
                return Err(to_sqlite_err(
                    "Entri outbox sudah berstatus synced.".to_string(),
                ));
            }
            tx.execute(
                "UPDATE offline_outbox
                 SET status = 'syncing', updated_at = ?1
                 WHERE checkout_key = ?2",
                params![now, key],
            )?;
            updated = fetch_entry_in_conn(tx, &key).map_err(to_sqlite_err)?;
            Ok(())
        })?;

        updated.ok_or_else(|| format!("Entri outbox '{checkout_key}' tidak ditemukan."))
    }

    /// Transitions an entry to `synced` with server-assigned sale metadata.
    pub fn mark_synced(
        &self,
        checkout_key: &str,
        server_sale_id: Option<&str>,
        server_tx_code: Option<&str>,
    ) -> Result<OutboxEntryRecord, String> {
        let key = checkout_key.trim().to_string();
        let sale_id = server_sale_id
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let tx_code = server_tx_code
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let now = Utc::now().to_rfc3339();
        let mut updated: Option<OutboxEntryRecord> = None;

        self.db.with_tx(|tx| {
            let affected = tx.execute(
                "UPDATE offline_outbox
                 SET status = 'synced',
                     next_retry_at = NULL,
                     last_error = NULL,
                     conflict_code = NULL,
                     server_sale_id = ?1,
                     server_tx_code = ?2,
                     updated_at = ?3
                 WHERE checkout_key = ?4",
                params![sale_id, tx_code, now, key],
            )?;
            if affected == 0 {
                return Err(rusqlite::Error::QueryReturnedNoRows);
            }
            updated = fetch_entry_in_conn(tx, &key).map_err(to_sqlite_err)?;
            Ok(())
        })?;

        updated.ok_or_else(|| format!("Entri outbox '{checkout_key}' tidak ditemukan."))
    }

    /// Records a transient failure, incrementing `attempts`, applying bounded exponential backoff
    /// (`min(30 * 2^(attempts - 1), 1800)` seconds), and moving to `dead_letter` at `MAX_OUTBOX_ATTEMPTS`.
    pub fn mark_retry(
        &self,
        checkout_key: &str,
        error_message: &str,
    ) -> Result<OutboxEntryRecord, String> {
        self.mark_retry_at(checkout_key, error_message, Utc::now())
    }

    pub fn mark_retry_at(
        &self,
        checkout_key: &str,
        error_message: &str,
        now: DateTime<Utc>,
    ) -> Result<OutboxEntryRecord, String> {
        let key = checkout_key.trim().to_string();
        let err_msg = error_message.trim().to_string();
        let now_iso = now.to_rfc3339();
        let mut updated: Option<OutboxEntryRecord> = None;

        self.db.with_tx(|tx| {
            let current = fetch_entry_in_conn(tx, &key)
                .map_err(to_sqlite_err)?
                .ok_or(rusqlite::Error::QueryReturnedNoRows)?;
            if current.status == OutboxStatus::Synced {
                return Err(to_sqlite_err(
                    "Tidak dapat menjadwalkan retry untuk entri yang sudah synced.".to_string(),
                ));
            }

            let next_attempts = current.attempts + 1;
            let (next_status, next_retry_at) = if next_attempts >= MAX_OUTBOX_ATTEMPTS {
                (OutboxStatus::DeadLetter, None)
            } else {
                let shift = (next_attempts - 1).clamp(0, 10) as u32;
                let backoff = BASE_BACKOFF_SECS
                    .saturating_mul(1_i64 << shift)
                    .min(MAX_BACKOFF_SECS);
                (
                    OutboxStatus::Queued,
                    Some((now + Duration::seconds(backoff)).to_rfc3339()),
                )
            };

            tx.execute(
                "UPDATE offline_outbox
                 SET status = ?1,
                     attempts = ?2,
                     next_retry_at = ?3,
                     last_error = ?4,
                     updated_at = ?5
                 WHERE checkout_key = ?6",
                params![
                    next_status.as_str(),
                    next_attempts,
                    next_retry_at,
                    if err_msg.is_empty() {
                        None
                    } else {
                        Some(err_msg)
                    },
                    now_iso,
                    key
                ],
            )?;

            updated = fetch_entry_in_conn(tx, &key).map_err(to_sqlite_err)?;
            Ok(())
        })?;

        updated.ok_or_else(|| format!("Entri outbox '{checkout_key}' tidak ditemukan."))
    }

    /// Pauses an entry back to `queued` without incrementing `attempts` or setting backoff,
    /// used when sync pauses on `401`, `403`, or `shift_required`.
    #[allow(dead_code)]
    pub fn pause_without_penalty(
        &self,
        checkout_key: &str,
        error_message: &str,
    ) -> Result<OutboxEntryRecord, String> {
        let key = checkout_key.trim().to_string();
        let err_msg = error_message.trim().to_string();
        let now_iso = Utc::now().to_rfc3339();
        let mut updated: Option<OutboxEntryRecord> = None;

        self.db.with_tx(|tx| {
            let current = fetch_entry_in_conn(tx, &key)
                .map_err(to_sqlite_err)?
                .ok_or(rusqlite::Error::QueryReturnedNoRows)?;
            if current.status == OutboxStatus::Synced {
                return Err(to_sqlite_err(
                    "Entri outbox sudah berstatus synced.".to_string(),
                ));
            }

            tx.execute(
                "UPDATE offline_outbox
                 SET status = 'queued',
                     next_retry_at = NULL,
                     last_error = ?1,
                     updated_at = ?2
                 WHERE checkout_key = ?3",
                params![
                    if err_msg.is_empty() {
                        None
                    } else {
                        Some(err_msg)
                    },
                    now_iso,
                    key
                ],
            )?;
            updated = fetch_entry_in_conn(tx, &key).map_err(to_sqlite_err)?;
            Ok(())
        })?;

        updated.ok_or_else(|| format!("Entri outbox '{checkout_key}' tidak ditemukan."))
    }

    /// Parks an entry in `conflict` status (e.g. `400`/`409`/`422` business conflict)
    /// so subsequent valid queued items are not permanently blocked once reviewed.
    pub fn mark_conflict(
        &self,
        checkout_key: &str,
        conflict_code: &str,
        error_message: &str,
    ) -> Result<OutboxEntryRecord, String> {
        let key = checkout_key.trim().to_string();
        let code = conflict_code.trim().to_string();
        let err_msg = error_message.trim().to_string();
        let now_iso = Utc::now().to_rfc3339();
        let mut updated: Option<OutboxEntryRecord> = None;

        self.db.with_tx(|tx| {
            let affected = tx.execute(
                "UPDATE offline_outbox
                 SET status = 'conflict',
                     next_retry_at = NULL,
                     conflict_code = ?1,
                     last_error = ?2,
                     updated_at = ?3
                 WHERE checkout_key = ?4 AND status != 'synced'",
                params![
                    if code.is_empty() { None } else { Some(code) },
                    if err_msg.is_empty() {
                        None
                    } else {
                        Some(err_msg)
                    },
                    now_iso,
                    key
                ],
            )?;
            if affected == 0 {
                return Err(rusqlite::Error::QueryReturnedNoRows);
            }
            updated = fetch_entry_in_conn(tx, &key).map_err(to_sqlite_err)?;
            Ok(())
        })?;

        updated.ok_or_else(|| {
            format!("Entri outbox '{checkout_key}' tidak ditemukan atau sudah synced.")
        })
    }

    /// Manually resets a `conflict` or `dead_letter` (or stuck) entry back to `queued`
    /// with `attempts = 0` for re-submission.
    pub fn requeue_entry(&self, checkout_key: &str) -> Result<OutboxEntryRecord, String> {
        let key = checkout_key.trim().to_string();
        let now_iso = Utc::now().to_rfc3339();
        let mut updated: Option<OutboxEntryRecord> = None;

        self.db.with_tx(|tx| {
            let current = fetch_entry_in_conn(tx, &key)
                .map_err(to_sqlite_err)?
                .ok_or(rusqlite::Error::QueryReturnedNoRows)?;
            if current.status == OutboxStatus::Synced {
                return Err(to_sqlite_err(
                    "Entri yang sudah synced tidak dapat di-requeue.".to_string(),
                ));
            }
            tx.execute(
                "UPDATE offline_outbox
                 SET status = 'queued',
                     attempts = 0,
                     next_retry_at = NULL,
                     last_error = NULL,
                     conflict_code = NULL,
                     updated_at = ?1
                 WHERE checkout_key = ?2",
                params![now_iso, key],
            )?;
            updated = fetch_entry_in_conn(tx, &key).map_err(to_sqlite_err)?;
            Ok(())
        })?;

        updated.ok_or_else(|| format!("Entri outbox '{checkout_key}' tidak ditemukan."))
    }

    /// Deletes an outbox entry by `checkout_key`. Returns `true` if a row was removed.
    pub fn delete_sale(&self, checkout_key: &str) -> Result<bool, String> {
        let key = checkout_key.trim().to_string();
        let affected = self.db.with_tx(|tx| {
            tx.execute(
                "DELETE FROM offline_outbox WHERE checkout_key = ?1",
                params![key],
            )
        })?;
        Ok(affected > 0)
    }

    /// Lists outbox entries for `scope_key` ordered chronologically (FIFO).
    pub fn list_sales(
        &self,
        scope_key: &str,
        include_synced: bool,
    ) -> Result<Vec<OutboxEntryRecord>, String> {
        let scope = scope_key.trim().to_string();
        self.db.with_conn(|conn| {
            let sql = if include_synced {
                "SELECT checkout_key, scope_key, offline_receipt_code, created_at, status, attempts,
                        next_retry_at, last_error, conflict_code, payload_json, receipt_snapshot_json,
                        server_sale_id, server_tx_code, updated_at
                 FROM offline_outbox
                 WHERE scope_key = ?1
                 ORDER BY created_at ASC, rowid ASC"
            } else {
                "SELECT checkout_key, scope_key, offline_receipt_code, created_at, status, attempts,
                        next_retry_at, last_error, conflict_code, payload_json, receipt_snapshot_json,
                        server_sale_id, server_tx_code, updated_at
                 FROM offline_outbox
                 WHERE scope_key = ?1 AND status != 'synced'
                 ORDER BY created_at ASC, rowid ASC"
            };
            let mut stmt = conn.prepare(sql)?;
            let rows = stmt.query_map(params![scope], |row| row_to_entry_offset(row, 0))?;
            let mut items = Vec::new();
            for row in rows {
                items.push(row?);
            }
            Ok(items)
        })
    }

    /// Returns per-status counts for `scope_key`.
    pub fn summary(&self, scope_key: &str) -> Result<OutboxSummary, String> {
        let scope = scope_key.trim().to_string();
        self.db.with_conn(|conn| {
            let mut summary = OutboxSummary {
                scope_key: scope.clone(),
                queued_count: 0,
                syncing_count: 0,
                conflict_count: 0,
                dead_letter_count: 0,
                synced_count: 0,
            };

            let mut stmt = conn.prepare(
                "SELECT status, COUNT(*) FROM offline_outbox WHERE scope_key = ?1 GROUP BY status",
            )?;
            let rows = stmt.query_map(params![scope], |row| {
                let status: String = row.get(0)?;
                let count: i64 = row.get(1)?;
                Ok((status, count.max(0) as usize))
            })?;

            for row in rows {
                let (status, count) = row?;
                match status.as_str() {
                    "queued" => summary.queued_count = count,
                    "syncing" => summary.syncing_count = count,
                    "conflict" => summary.conflict_count = count,
                    "dead_letter" => summary.dead_letter_count = count,
                    "synced" => summary.synced_count = count,
                    _ => {}
                }
            }

            Ok(summary)
        })
    }

    /// Counts all non-synced (`queued`, `syncing`, `conflict`, `dead_letter`) outbox rows across every scope.
    pub fn count_pending_all_scopes(&self) -> Result<i64, String> {
        self.db.with_conn(|conn| {
            conn.query_row(
                "SELECT COUNT(*) FROM offline_outbox WHERE status != 'synced'",
                [],
                |row| row.get(0),
            )
        })
    }

    /// Prunes `synced` rows older than `retention_days` or exceeding `max_per_scope` newest rows
    /// per scope. Never deletes `queued`, `syncing`, `conflict`, or `dead_letter` rows.
    pub fn prune_synced(&self, retention_days: i64, max_per_scope: usize) -> Result<usize, String> {
        self.prune_synced_at(retention_days, max_per_scope, Utc::now())
    }

    pub fn prune_synced_at(
        &self,
        retention_days: i64,
        max_per_scope: usize,
        now: DateTime<Utc>,
    ) -> Result<usize, String> {
        let retention_days = retention_days.max(0);
        let cutoff = now - Duration::days(retention_days);

        self.db.with_tx(|tx| {
            let mut deleted_total = 0usize;

            let mut synced_stmt = tx.prepare(
                "SELECT checkout_key, scope_key, updated_at
                 FROM offline_outbox
                 WHERE status = 'synced'
                 ORDER BY updated_at DESC, rowid DESC",
            )?;
            let synced_rows: Vec<(String, String, String)> = synced_stmt
                .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?
                .collect::<Result<Vec<_>, _>>()?;
            drop(synced_stmt);

            let mut to_delete: HashSet<String> = HashSet::new();
            let mut per_scope_kept: std::collections::HashMap<String, usize> =
                std::collections::HashMap::new();

            for (checkout_key, scope_key, updated_at) in synced_rows {
                let expired = DateTime::parse_from_rfc3339(&updated_at)
                    .map(|dt| dt.with_timezone(&Utc) < cutoff)
                    .unwrap_or_else(|_| updated_at.as_str() < cutoff.to_rfc3339().as_str());

                if expired {
                    to_delete.insert(checkout_key);
                    continue;
                }

                let kept = per_scope_kept.entry(scope_key).or_insert(0);
                if *kept >= max_per_scope {
                    to_delete.insert(checkout_key);
                } else {
                    *kept += 1;
                }
            }

            if !to_delete.is_empty() {
                let mut del_stmt = tx.prepare(
                    "DELETE FROM offline_outbox WHERE checkout_key = ?1 AND status = 'synced'",
                )?;
                for key in to_delete {
                    deleted_total += del_stmt.execute(params![key])?;
                }
            }

            Ok(deleted_total)
        })
    }
}

fn to_sqlite_err(msg: String) -> rusqlite::Error {
    rusqlite::Error::ToSqlConversionFailure(Box::new(std::io::Error::new(
        std::io::ErrorKind::InvalidInput,
        msg,
    )))
}

fn fetch_entry_in_conn(
    conn: &rusqlite::Connection,
    checkout_key: &str,
) -> Result<Option<OutboxEntryRecord>, String> {
    conn.query_row(
        "SELECT checkout_key, scope_key, offline_receipt_code, created_at, status, attempts,
                next_retry_at, last_error, conflict_code, payload_json, receipt_snapshot_json,
                server_sale_id, server_tx_code, updated_at
         FROM offline_outbox
         WHERE checkout_key = ?1",
        params![checkout_key],
        |row| row_to_entry_offset(row, 0),
    )
    .optional()
    .map_err(|err| format!("Gagal membaca entri outbox: {err}"))
}

fn row_to_entry_offset(row: &Row<'_>, offset: usize) -> rusqlite::Result<OutboxEntryRecord> {
    let status_str: String = row.get(offset + 4)?;
    let status = OutboxStatus::from_db_str(&status_str).map_err(|msg| {
        rusqlite::Error::FromSqlConversionFailure(
            offset + 4,
            rusqlite::types::Type::Text,
            Box::new(std::io::Error::new(std::io::ErrorKind::InvalidData, msg)),
        )
    })?;

    let payload_json: String = row.get(offset + 9)?;
    let payload: OutboxSalePayload = serde_json::from_str(&payload_json).map_err(|err| {
        rusqlite::Error::FromSqlConversionFailure(
            offset + 9,
            rusqlite::types::Type::Text,
            Box::new(err),
        )
    })?;

    let snapshot_json: String = row.get(offset + 10)?;
    let receipt_snapshot: OutboxReceiptSnapshot =
        serde_json::from_str(&snapshot_json).map_err(|err| {
            rusqlite::Error::FromSqlConversionFailure(
                offset + 10,
                rusqlite::types::Type::Text,
                Box::new(err),
            )
        })?;

    Ok(OutboxEntryRecord {
        checkout_key: row.get(offset)?,
        scope_key: row.get(offset + 1)?,
        offline_receipt_code: row.get(offset + 2)?,
        created_at: row.get(offset + 3)?,
        status,
        attempts: row.get(offset + 5)?,
        next_retry_at: row.get(offset + 6)?,
        last_error: row.get(offset + 7)?,
        conflict_code: row.get(offset + 8)?,
        payload,
        receipt_snapshot,
        server_sale_id: row.get(offset + 11)?,
        server_tx_code: row.get(offset + 12)?,
        updated_at: row.get(offset + 13)?,
    })
}

fn is_timestamp_after(lhs_iso: &str, rhs_iso: &str) -> bool {
    match (
        DateTime::parse_from_rfc3339(lhs_iso),
        DateTime::parse_from_rfc3339(rhs_iso),
    ) {
        (Ok(lhs), Ok(rhs)) => lhs > rhs,
        _ => lhs_iso > rhs_iso,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    fn sample_entry(key: &str, created_at: &str, payment_method: &str) -> OutboxEnqueueInput {
        OutboxEnqueueInput {
            checkout_key: key.to_string(),
            scope_key: "tenant-1:outlet-1".to_string(),
            offline_receipt_code: "OFF-261220-0001".to_string(),
            created_at: created_at.to_string(),
            payload: OutboxSalePayload {
                checkout_key: key.to_string(),
                total_amount: 25_000.0,
                discount: 0.0,
                payment_method: payment_method.to_string(),
                payment_received: 30_000.0,
                change_given: 5_000.0,
                items: vec![OutboxSaleItemPayload {
                    product_id: Some("prod-1".to_string()),
                    is_manual: false,
                    custom_name: None,
                    quantity: 2.0,
                    unit_price: 12_500.0,
                    subtotal: 25_000.0,
                    barcode: Some("8990001".to_string()),
                    name: Some("Indomie Goreng".to_string()),
                }],
                customer_id: None,
                redeem_loyalty_reward: false,
            },
            receipt_snapshot: OutboxReceiptSnapshot {
                cashier: "Kasir 1".to_string(),
                items: vec![OutboxReceiptItemSnapshot {
                    name: "Indomie Goreng".to_string(),
                    qty: 2.0,
                    unit_price: 12_500.0,
                    subtotal: 25_000.0,
                }],
                total: 25_000.0,
                discount: 0.0,
                payment_received: 30_000.0,
                change: 5_000.0,
                tax_label: None,
                tax_rate_pct: None,
                tax_inclusive: None,
                tax_base_amount: None,
                tax_amount: None,
            },
        }
    }

    fn test_store() -> OutboxStore {
        let db = SqliteWalDb::open_in_memory().expect("in-memory sqlite");
        OutboxStore::new(db)
    }

    #[test]
    fn rejects_non_cash_and_retired_bon_kasbon_methods() {
        let store = test_store();
        for forbidden in ["BON", "KASBON", "DEBT", "QRIS", "TRANSFER", "SPLIT", "cash"] {
            let key = Uuid::new_v4().to_string();
            let entry = sample_entry(&key, "2026-12-20T10:00:00Z", forbidden);
            let res = store.enqueue(entry);
            assert!(res.is_err(), "method '{forbidden}' must be rejected");
        }

        let valid_key = Uuid::new_v4().to_string();
        let valid = store
            .enqueue(sample_entry(&valid_key, "2026-12-20T10:00:00Z", "CASH"))
            .expect("CASH should succeed");
        assert_eq!(valid.status, OutboxStatus::Queued);
    }

    #[test]
    fn rejects_offline_loyalty_redemption() {
        let store = test_store();
        let key = Uuid::new_v4().to_string();
        let mut entry = sample_entry(&key, "2026-12-20T10:00:00Z", "CASH");
        entry.payload.customer_id = Some(Uuid::new_v4().to_string());
        entry.payload.redeem_loyalty_reward = true;

        let err = store.enqueue(entry).unwrap_err();
        assert!(err.contains("hanya tersedia saat online"));
    }

    #[test]
    fn enqueue_is_idempotent_for_identical_payload_and_rejects_mismatch() {
        let store = test_store();
        let key = Uuid::new_v4().to_string();
        let entry = sample_entry(&key, "2026-12-20T10:00:00Z", "CASH");

        let first = store.enqueue(entry.clone()).expect("first enqueue");
        let second = store.enqueue(entry.clone()).expect("idempotent enqueue");
        assert_eq!(first.checkout_key, second.checkout_key);

        let mut modified = entry;
        modified.payload.total_amount = 50_000.0;
        assert!(store.enqueue(modified).is_err());
    }

    #[test]
    fn recovers_interrupted_syncing_without_incrementing_attempts() {
        let store = test_store();
        let key = Uuid::new_v4().to_string();
        store
            .enqueue(sample_entry(&key, "2026-12-20T10:00:00Z", "CASH"))
            .unwrap();
        let syncing = store.mark_syncing(&key).unwrap();
        assert_eq!(syncing.status, OutboxStatus::Syncing);
        assert_eq!(syncing.attempts, 0);

        let recovered = store.recover_interrupted_syncing().unwrap();
        assert_eq!(recovered, 1);

        let items = store.list_sales("tenant-1:outlet-1", true).unwrap();
        assert_eq!(items[0].status, OutboxStatus::Queued);
        assert_eq!(items[0].attempts, 0);
    }

    #[test]
    fn enforces_strict_fifo_head_deferral_and_conflict_bypass() {
        let store = test_store();
        let k1 = Uuid::new_v4().to_string();
        let k2 = Uuid::new_v4().to_string();

        store
            .enqueue(sample_entry(&k1, "2026-12-20T10:00:00Z", "CASH"))
            .unwrap();
        store
            .enqueue(sample_entry(&k2, "2026-12-20T10:01:00Z", "CASH"))
            .unwrap();

        let t0 = Utc.with_ymd_and_hms(2026, 12, 20, 10, 2, 0).unwrap();
        let retried = store.mark_retry_at(&k1, "network timeout", t0).unwrap();
        assert_eq!(retried.status, OutboxStatus::Queued);
        assert_eq!(retried.attempts, 1);

        let candidate_blocked = store
            .next_fifo_candidate("tenant-1:outlet-1", "2026-12-20T10:02:10Z")
            .unwrap();
        assert!(candidate_blocked.is_none());

        let candidate_ready = store
            .next_fifo_candidate("tenant-1:outlet-1", "2026-12-20T10:02:35Z")
            .unwrap()
            .unwrap();
        assert_eq!(candidate_ready.checkout_key, k1);

        store
            .mark_conflict(&k1, "insufficient_stock", "Stok kurang")
            .unwrap();
        let next_after_conflict = store
            .next_fifo_candidate("tenant-1:outlet-1", "2026-12-20T10:02:35Z")
            .unwrap()
            .unwrap();
        assert_eq!(next_after_conflict.checkout_key, k2);
    }

    #[test]
    fn pause_without_penalty_preserves_zero_attempts_and_dead_letter_at_max() {
        let store = test_store();
        let k1 = Uuid::new_v4().to_string();
        store
            .enqueue(sample_entry(&k1, "2026-12-20T10:00:00Z", "CASH"))
            .unwrap();

        let paused = store.pause_without_penalty(&k1, "shift_required").unwrap();
        assert_eq!(paused.status, OutboxStatus::Queued);
        assert_eq!(paused.attempts, 0);
        assert!(paused.next_retry_at.is_none());

        let t0 = Utc.with_ymd_and_hms(2026, 12, 20, 10, 0, 0).unwrap();
        for attempt in 1..MAX_OUTBOX_ATTEMPTS {
            let r = store.mark_retry_at(&k1, "503 unavailable", t0).unwrap();
            assert_eq!(r.attempts, attempt);
            assert_eq!(r.status, OutboxStatus::Queued);
        }

        let dead = store.mark_retry_at(&k1, "503 unavailable", t0).unwrap();
        assert_eq!(dead.attempts, MAX_OUTBOX_ATTEMPTS);
        assert_eq!(dead.status, OutboxStatus::DeadLetter);
        assert!(dead.next_retry_at.is_none());

        let requeued = store.requeue_entry(&k1).unwrap();
        assert_eq!(requeued.status, OutboxStatus::Queued);
        assert_eq!(requeued.attempts, 0);
    }

    #[test]
    fn prunes_only_old_or_excess_synced_rows_and_preserves_unsynced() {
        let store = test_store();
        let now = Utc::now();

        let k_queued = Uuid::new_v4().to_string();
        let k_conflict = Uuid::new_v4().to_string();
        store
            .enqueue(sample_entry(&k_queued, "2026-12-01T10:00:00Z", "CASH"))
            .unwrap();
        store
            .enqueue(sample_entry(&k_conflict, "2026-12-01T10:01:00Z", "CASH"))
            .unwrap();
        store
            .mark_conflict(&k_conflict, "price_mismatch", "Harga berubah")
            .unwrap();

        let mut synced_keys = Vec::new();
        for i in 0..4 {
            let k = Uuid::new_v4().to_string();
            store
                .enqueue(sample_entry(&k, "2026-12-19T10:00:00Z", "CASH"))
                .unwrap();
            store
                .mark_synced(&k, Some(&format!("sale-{i}")), Some(&format!("TX-{i}")))
                .unwrap();
            synced_keys.push(k);
        }

        let old_ts = (now - Duration::days(10)).to_rfc3339();
        store
            .db()
            .with_tx(|tx| {
                tx.execute(
                    "UPDATE offline_outbox SET updated_at = ?1 WHERE checkout_key = ?2",
                    params![old_ts, synced_keys[0]],
                )
            })
            .unwrap();

        let pruned = store.prune_synced_at(7, 2, now).unwrap();
        assert_eq!(pruned, 2);

        let summary = store.summary("tenant-1:outlet-1").unwrap();
        assert_eq!(summary.queued_count, 1);
        assert_eq!(summary.conflict_count, 1);
        assert_eq!(summary.synced_count, 2);
    }
}
