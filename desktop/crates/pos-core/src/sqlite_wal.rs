use rusqlite::{Connection, Transaction, TransactionBehavior};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

const LATEST_SCHEMA_VERSION: i64 = 3;

const CONNECTION_PRAGMAS: &str = "
PRAGMA journal_mode = WAL;
PRAGMA synchronous = FULL;
PRAGMA busy_timeout = 5000;
PRAGMA foreign_keys = ON;
PRAGMA temp_store = MEMORY;
PRAGMA cache_size = -4000;
PRAGMA wal_autocheckpoint = 200;
";

const MIGRATION_V1_SQL: &str = "
CREATE TABLE IF NOT EXISTS offline_outbox (
  checkout_key          TEXT PRIMARY KEY,
  scope_key             TEXT NOT NULL,
  offline_receipt_code  TEXT NOT NULL,
  created_at            TEXT NOT NULL,
  status                TEXT NOT NULL CHECK (status IN ('queued', 'syncing', 'conflict', 'synced', 'dead_letter')),
  attempts              INTEGER NOT NULL DEFAULT 0,
  next_retry_at         TEXT,
  last_error            TEXT,
  conflict_code         TEXT,
  payload_json          TEXT NOT NULL,
  receipt_snapshot_json TEXT NOT NULL,
  server_sale_id        TEXT,
  server_tx_code        TEXT,
  updated_at            TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_offline_outbox_scope_status_created
  ON offline_outbox (scope_key, status, created_at ASC);
PRAGMA user_version = 1;
";

const MIGRATION_V2_SQL: &str = "
CREATE TABLE IF NOT EXISTS local_scopes (
  scope_key       TEXT PRIMARY KEY,
  tenant_id       TEXT NOT NULL,
  outlet_id       TEXT NOT NULL,
  tenant_name     TEXT NOT NULL DEFAULT '',
  outlet_name     TEXT NOT NULL DEFAULT '',
  user_id         TEXT NOT NULL DEFAULT '',
  username        TEXT NOT NULL DEFAULT '',
  full_name       TEXT NOT NULL DEFAULT '',
  user_role       TEXT NOT NULL DEFAULT 'cashier',
  last_synced_at  TEXT
);

CREATE TABLE IF NOT EXISTS local_products (
  scope_key            TEXT NOT NULL,
  id                   TEXT NOT NULL,
  barcode              TEXT NOT NULL DEFAULT '',
  name                 TEXT NOT NULL,
  category             TEXT NOT NULL DEFAULT '',
  unit                 TEXT NOT NULL DEFAULT '',
  sell_price           TEXT NOT NULL,
  stock_qty            TEXT NOT NULL DEFAULT '0',
  auto_convert_stock   INTEGER NOT NULL DEFAULT 0,
  effective_stock      INTEGER NOT NULL DEFAULT 0,
  pricing_tiers_json   TEXT NOT NULL DEFAULT '[]',
  active_discount_json TEXT,
  updated_at           TEXT NOT NULL,
  PRIMARY KEY (scope_key, id)
);
CREATE INDEX IF NOT EXISTS idx_local_products_scope_barcode
  ON local_products (scope_key, barcode);
CREATE INDEX IF NOT EXISTS idx_local_products_scope_name
  ON local_products (scope_key, name);

CREATE TABLE IF NOT EXISTS local_discounts (
  scope_key           TEXT NOT NULL,
  id                  TEXT NOT NULL,
  name                TEXT NOT NULL,
  discount_type       TEXT NOT NULL CHECK (discount_type IN ('global', 'product')),
  value_type          TEXT NOT NULL CHECK (value_type IN ('fixed', 'percentage')),
  discount_value      REAL NOT NULL,
  min_purchase_amount REAL NOT NULL DEFAULT 0,
  product_id          TEXT,
  is_active           INTEGER NOT NULL DEFAULT 1,
  updated_at           TEXT NOT NULL,
  PRIMARY KEY (scope_key, id)
);

CREATE TABLE IF NOT EXISTS local_store_settings (
  scope_key     TEXT PRIMARY KEY,
  settings_json TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
PRAGMA user_version = 2;
";

const MIGRATION_V3_SQL: &str = "
CREATE TABLE IF NOT EXISTS local_customers (
  scope_key         TEXT NOT NULL,
  id                TEXT NOT NULL,
  name              TEXT NOT NULL,
  phone             TEXT NOT NULL DEFAULT '',
  phone_normalized  TEXT NOT NULL DEFAULT '',
  stamp_balance     INTEGER NOT NULL DEFAULT 0,
  lifetime_stamps   INTEGER NOT NULL DEFAULT 0,
  total_visits      INTEGER NOT NULL DEFAULT 0,
  updated_at        TEXT NOT NULL,
  PRIMARY KEY (scope_key, id)
);
CREATE INDEX IF NOT EXISTS idx_local_customers_scope_phone
  ON local_customers (scope_key, phone_normalized);
CREATE INDEX IF NOT EXISTS idx_local_customers_scope_name
  ON local_customers (scope_key, name);

CREATE TABLE IF NOT EXISTS local_loyalty_program (
  scope_key              TEXT PRIMARY KEY,
  enabled                INTEGER NOT NULL DEFAULT 0,
  program_name           TEXT NOT NULL DEFAULT 'Kartu Stempel Member',
  stamps_target          INTEGER NOT NULL DEFAULT 10,
  min_spend_per_stamp    REAL NOT NULL DEFAULT 10000,
  reward_discount_amount REAL NOT NULL DEFAULT 5000,
  earn_on_redemption     INTEGER NOT NULL DEFAULT 0,
  updated_at             TEXT NOT NULL
);
PRAGMA user_version = 3;
";

/// Shared thread-safe SQLite WAL database handle configured for power-loss resilience
/// and low-spec 2-4 GB RAM / HDD hardware.
#[derive(Clone)]
pub struct SqliteWalDb {
    conn: Arc<Mutex<Connection>>,
    path: Option<PathBuf>,
}

impl SqliteWalDb {
    /// Opens or creates a persistent SQLite WAL database at `path`, configuring
    /// durability PRAGMAs and running idempotent schema migrations.
    pub fn open(path: &Path) -> Result<Self, String> {
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() {
                fs::create_dir_all(parent).map_err(|err| {
                    format!(
                        "Gagal membuat direktori database SQLite '{}': {err}",
                        parent.display()
                    )
                })?;
            }
        }

        let conn = Connection::open(path).map_err(|err| {
            format!(
                "Gagal membuka database SQLite '{}': {err}",
                path.display()
            )
        })?;

        Self::configure_and_migrate(conn, Some(path.to_path_buf()))
    }

    /// Opens an in-memory SQLite database with identical PRAGMAs and schema migrations
    /// for isolated unit testing.
    #[allow(dead_code)]
    pub fn open_in_memory() -> Result<Self, String> {
        let conn = Connection::open_in_memory()
            .map_err(|err| format!("Gagal membuka database SQLite in-memory: {err}"))?;
        Self::configure_and_migrate(conn, None)
    }

    fn configure_and_migrate(mut conn: Connection, path: Option<PathBuf>) -> Result<Self, String> {
        conn.execute_batch(CONNECTION_PRAGMAS)
            .map_err(|err| format!("Gagal menerapkan PRAGMA SQLite WAL: {err}"))?;

        apply_migrations(&mut conn)?;

        Ok(Self {
            conn: Arc::new(Mutex::new(conn)),
            path,
        })
    }

    /// Returns the filesystem path of the database, or `None` for in-memory instances.
    #[allow(dead_code)]
    pub fn db_path(&self) -> Option<&Path> {
        self.path.as_deref()
    }

    /// Executes a read or write closure with a locked reference to the SQLite connection.
    pub fn with_conn<F, T>(&self, f: F) -> Result<T, String>
    where
        F: FnOnce(&Connection) -> rusqlite::Result<T>,
    {
        let guard = self
            .conn
            .lock()
            .map_err(|_| "Gagal mengunci koneksi database SQLite.".to_string())?;
        f(&guard).map_err(|err| format!("Kesalahan query SQLite: {err}"))
    }

    /// Executes a closure inside an atomic `BEGIN IMMEDIATE` transaction.
    pub fn with_tx<F, T>(&self, f: F) -> Result<T, String>
    where
        F: FnOnce(&Transaction<'_>) -> rusqlite::Result<T>,
    {
        let mut guard = self
            .conn
            .lock()
            .map_err(|_| "Gagal mengunci koneksi database SQLite.".to_string())?;
        let tx = guard
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| format!("Gagal memulai transaksi SQLite IMMEDIATE: {err}"))?;
        let result = f(&tx).map_err(|err| format!("Kesalahan transaksi SQLite: {err}"))?;
        tx.commit()
            .map_err(|err| format!("Gagal commit transaksi SQLite: {err}"))?;
        Ok(result)
    }

    /// Forces a `TRUNCATE` WAL checkpoint to bound `-wal` file growth on low-spec HDDs.
    pub fn checkpoint_truncate(&self) -> Result<(), String> {
        self.with_conn(|conn| conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);"))
    }

    /// Runs SQLite `PRAGMA integrity_check` and returns `true` when the database is healthy.
    #[allow(dead_code)]
    pub fn integrity_check(&self) -> Result<bool, String> {
        self.with_conn(|conn| {
            let status: String = conn.query_row("PRAGMA integrity_check;", [], |row| row.get(0))?;
            Ok(status.eq_ignore_ascii_case("ok"))
        })
    }
}

fn apply_migrations(conn: &mut Connection) -> Result<(), String> {
    let current_version: i64 = conn
        .query_row("PRAGMA user_version;", [], |row| row.get(0))
        .map_err(|err| format!("Gagal membaca user_version SQLite: {err}"))?;

    if current_version < 1 {
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| format!("Gagal memulai migrasi SQLite v1: {err}"))?;
        tx.execute_batch(MIGRATION_V1_SQL)
            .map_err(|err| format!("Gagal menjalankan migrasi SQLite v1: {err}"))?;
        tx.commit()
            .map_err(|err| format!("Gagal commit migrasi SQLite v1: {err}"))?;
    }

    if current_version < 2 {
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| format!("Gagal memulai migrasi SQLite v2: {err}"))?;
        tx.execute_batch(MIGRATION_V2_SQL)
            .map_err(|err| format!("Gagal menjalankan migrasi SQLite v2: {err}"))?;
        tx.commit()
            .map_err(|err| format!("Gagal commit migrasi SQLite v2: {err}"))?;
    }

    if current_version < 3 {
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| format!("Gagal memulai migrasi SQLite v3: {err}"))?;
        tx.execute_batch(MIGRATION_V3_SQL)
            .map_err(|err| format!("Gagal menjalankan migrasi SQLite v3: {err}"))?;
        tx.commit()
            .map_err(|err| format!("Gagal commit migrasi SQLite v3: {err}"))?;
    }

    let final_version: i64 = conn
        .query_row("PRAGMA user_version;", [], |row| row.get(0))
        .map_err(|err| format!("Gagal memverifikasi user_version SQLite: {err}"))?;

    if final_version < LATEST_SCHEMA_VERSION {
        return Err(format!(
            "Versi skema SQLite ({final_version}) lebih rendah dari yang diharapkan ({LATEST_SCHEMA_VERSION})."
        ));
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn unique_temp_db(label: &str) -> (PathBuf, PathBuf) {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system time before epoch")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "fahinex-sqlite-{label}-{}-{nanos}",
            std::process::id()
        ));
        let path = dir.join("fahinex-pos.db");
        (dir, path)
    }

    #[test]
    fn opens_disk_db_with_wal_full_sync_and_low_spec_pragmas() {
        let (dir, db_path) = unique_temp_db("wal-pragmas");
        let db = SqliteWalDb::open(&db_path).expect("disk db should open");
        assert_eq!(db.db_path(), Some(db_path.as_path()));

        let (journal_mode, synchronous, cache_size, user_version): (String, i64, i64, i64) = db
            .with_conn(|conn| {
                let jm: String = conn.query_row("PRAGMA journal_mode;", [], |r| r.get(0))?;
                let sync_mode: i64 = conn.query_row("PRAGMA synchronous;", [], |r| r.get(0))?;
                let cache: i64 = conn.query_row("PRAGMA cache_size;", [], |r| r.get(0))?;
                let uv: i64 = conn.query_row("PRAGMA user_version;", [], |r| r.get(0))?;
                Ok((jm, sync_mode, cache, uv))
            })
            .expect("pragma query should succeed");

        assert_eq!(journal_mode.to_lowercase(), "wal");
        // SQLite PRAGMA synchronous: 2 = FULL, 3 = EXTRA
        assert_eq!(synchronous, 2);
        assert_eq!(cache_size, -4000);
        assert_eq!(user_version, LATEST_SCHEMA_VERSION);
        assert!(db.integrity_check().expect("integrity check"));

        db.checkpoint_truncate().expect("checkpoint truncate");
        drop(db);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn migrations_are_idempotent_across_reopens() {
        let (dir, db_path) = unique_temp_db("reopen");
        {
            let db = SqliteWalDb::open(&db_path).expect("first open");
            assert!(db.integrity_check().unwrap());
        }

        let reopened = SqliteWalDb::open(&db_path).expect("second open");
        let table_count: i64 = reopened
            .with_conn(|conn| {
                conn.query_row(
                    "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name IN ('offline_outbox', 'local_scopes', 'local_products', 'local_discounts', 'local_store_settings', 'local_customers', 'local_loyalty_program')",
                    [],
                    |r| r.get(0),
                )
            })
            .expect("table query");
        assert_eq!(table_count, 7);

        drop(reopened);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn with_tx_immediate_rolls_back_on_error() {
        let db = SqliteWalDb::open_in_memory().expect("memory db");

        let res: Result<(), String> = db.with_tx(|tx| {
            tx.execute(
                "INSERT INTO local_store_settings (scope_key, settings_json, updated_at) VALUES (?1, ?2, ?3)",
                rusqlite::params!["scope-1", "{}", "2026-12-20T00:00:00Z"],
            )?;
            Err(rusqlite::Error::QueryReturnedNoRows)
        });
        assert!(res.is_err());

        let count: i64 = db
            .with_conn(|conn| {
                conn.query_row("SELECT COUNT(*) FROM local_store_settings", [], |r| r.get(0))
            })
            .expect("count query");
        assert_eq!(count, 0);
    }
}
