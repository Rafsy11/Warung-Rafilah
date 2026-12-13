//! Native Rust ports of operational scripts (`scripts/migrate.mjs`, `assert-schema.mjs`,
//! `verify-upgrade.mjs`, `reset-admin-pin.mjs`).

use sqlx::{Connection, PgConnection, PgPool, Row};
use std::path::Path;

/// Session-level advisory lock key matching `scripts/migrate.mjs:9`.
pub const MIGRATION_LOCK_ID: i64 = 824730;
pub const REQUIRED_SCHEMA_MIGRATION: &str = "022_transaction_integrity.sql";
pub const OPTIONAL_WAHA_MIGRATION: &str = "007_waha_debt_alert_workflow.sql";

/// Strip standalone `BEGIN;` / `COMMIT;` lines used in legacy migrations `016`/`021` (`scripts/migrate.mjs:22`).
pub fn strip_legacy_tx_lines(sql: &str) -> String {
    let mut out = String::with_capacity(sql.len());
    for chunk in sql.split_inclusive('\n') {
        let trimmed = chunk.trim_end_matches(['\r', '\n']);
        let is_legacy_boundary = trimmed
            .strip_prefix("BEGIN;")
            .or_else(|| trimmed.strip_prefix("COMMIT;"))
            .is_some_and(|rest| rest.chars().all(|c| c.is_whitespace()));
        if is_legacy_boundary {
            if chunk.ends_with('\n') {
                out.push('\n');
            }
        } else {
            out.push_str(chunk);
        }
    }
    out
}

/// Validate restore-check database name matching `/^pos_restore_check_\d+_\d+$/` (`scripts/verify-upgrade.mjs:34`).
pub fn is_valid_restore_check_db(db_name: &str) -> bool {
    let Some(rest) = db_name.strip_prefix("pos_restore_check_") else {
        return false;
    };
    let Some((a, b)) = rest.split_once('_') else {
        return false;
    };
    !a.is_empty()
        && !b.is_empty()
        && a.bytes().all(|c| c.is_ascii_digit())
        && b.bytes().all(|c| c.is_ascii_digit())
}

/// Validate admin PIN length (8..=64 UTF-16 code units, matching `scripts/reset-admin-pin.mjs:5`).
pub fn validate_admin_pin(raw: &str) -> Result<String, String> {
    let pin = raw.trim();
    let len = pin.encode_utf16().count();
    if !(8..=64).contains(&len) {
        return Err("PIN/password harus 8–64 karakter.".to_string());
    }
    Ok(pin.to_string())
}

/// Port of `migrate(client, directory)` (`scripts/migrate.mjs:6`).
/// Uses a single `PgConnection` so `pg_advisory_lock(824730)` and `pg_advisory_unlock(824730)` share session affinity.
pub async fn run_migrations(
    conn: &mut PgConnection,
    directory: &Path,
) -> Result<Vec<String>, String> {
    let entries = std::fs::read_dir(directory)
        .map_err(|e| format!("Failed to read migrations directory: {e}"))?;
    let mut files: Vec<String> = Vec::new();
    for entry in entries {
        let entry = entry.map_err(|e| format!("Failed to read directory entry: {e}"))?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.ends_with(".sql") {
            files.push(name);
        }
    }
    files.sort();
    if files.is_empty() {
        return Err("Migration files missing; startup refused.".to_string());
    }

    sqlx::query("SELECT pg_advisory_lock($1)")
        .bind(MIGRATION_LOCK_ID)
        .execute(&mut *conn)
        .await
        .map_err(|e| format!("Failed to acquire migration advisory lock: {e}"))?;

    let result = apply_migrations_locked(conn, directory, &files).await;

    let _ = sqlx::query("SELECT pg_advisory_unlock($1)")
        .bind(MIGRATION_LOCK_ID)
        .execute(&mut *conn)
        .await;

    result
}

async fn apply_migrations_locked(
    conn: &mut PgConnection,
    directory: &Path,
    files: &[String],
) -> Result<Vec<String>, String> {
    sqlx::raw_sql(
        "CREATE SCHEMA IF NOT EXISTS warung;\n\
         CREATE TABLE IF NOT EXISTS warung.schema_migrations \
         (filename VARCHAR(255) PRIMARY KEY, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)",
    )
    .execute(&mut *conn)
    .await
    .map_err(|e| format!("Failed to ensure warung.schema_migrations: {e}"))?;

    let mut applied = Vec::new();
    for file in files {
        let exists = sqlx::query("SELECT 1 FROM warung.schema_migrations WHERE filename = $1")
            .bind(file)
            .fetch_optional(&mut *conn)
            .await
            .map_err(|e| format!("Failed checking migration {file}: {e}"))?;
        if exists.is_some() {
            continue;
        }

        if file == OPTIONAL_WAHA_MIGRATION {
            let reg: Option<String> =
                sqlx::query_scalar("SELECT to_regclass('n8n.workflow_entity')::text")
                    .fetch_one(&mut *conn)
                    .await
                    .map_err(|e| format!("Failed checking n8n.workflow_entity: {e}"))?;
            if reg.is_none() {
                eprintln!("Deferred optional WhatsApp workflow: n8n schema is not ready.");
                continue;
            }
        }

        let raw_sql = std::fs::read_to_string(directory.join(file))
            .map_err(|e| format!("Migration {file} failed; application will not start. ({e})"))?;
        let cleaned = strip_legacy_tx_lines(&raw_sql);

        let mut tx = conn
            .begin()
            .await
            .map_err(|e| format!("Migration {file} failed; application will not start. ({e})"))?;

        if let Err(err) = sqlx::raw_sql(&cleaned).execute(&mut *tx).await {
            let _ = tx.rollback().await;
            return Err(format!(
                "Migration {file} failed; application will not start. ({err})"
            ));
        }
        if let Err(err) = sqlx::query(
            "INSERT INTO warung.schema_migrations(filename) VALUES ($1) ON CONFLICT DO NOTHING",
        )
        .bind(file)
        .execute(&mut *tx)
        .await
        {
            let _ = tx.rollback().await;
            return Err(format!(
                "Migration {file} failed; application will not start. ({err})"
            ));
        }
        tx.commit()
            .await
            .map_err(|e| format!("Migration {file} failed; application will not start. ({e})"))?;

        println!("Applied {file}");
        applied.push(file.clone());
    }
    Ok(applied)
}

/// Port of `scripts/assert-schema.mjs` — read-only startup probe.
pub async fn assert_schema(pool: &PgPool) -> Result<(), String> {
    let row = sqlx::query("SELECT 1 FROM warung.schema_migrations WHERE filename = $1")
        .bind(REQUIRED_SCHEMA_MIGRATION)
        .fetch_optional(pool)
        .await
        .map_err(|e| e.to_string())?;
    if row.is_none() {
        return Err(
            "Schema belum siap. Jalankan bash deploy-update.sh dengan backup eksternal."
                .to_string(),
        );
    }
    Ok(())
}

fn quote_ident(name: &str) -> String {
    format!("\"{}\"", name.replace('"', "\"\""))
}

/// Port of `verifyUpgrade(client, directory)` (`scripts/verify-upgrade.mjs:7`).
pub async fn verify_upgrade(conn: &mut PgConnection, directory: &Path) -> Result<usize, String> {
    let table_rows = sqlx::query(
        "SELECT table_schema, table_name FROM information_schema.tables \
         WHERE table_schema IN ('warung', 'agent', 'core') \
           AND table_type = 'BASE TABLE' \
           AND table_name <> 'schema_migrations' \
         ORDER BY table_schema, table_name",
    )
    .fetch_all(&mut *conn)
    .await
    .map_err(|e| e.to_string())?;

    let mut snapshots: Vec<(String, String, (String, String))> =
        Vec::with_capacity(table_rows.len());
    for row in table_rows {
        let schema: String = row.try_get("table_schema").map_err(|e| e.to_string())?;
        let table: String = row.try_get("table_name").map_err(|e| e.to_string())?;

        let cols = sqlx::query(
            "SELECT column_name FROM information_schema.columns \
             WHERE table_schema = $1 AND table_name = $2 \
             ORDER BY ordinal_position",
        )
        .bind(&schema)
        .bind(&table)
        .fetch_all(&mut *conn)
        .await
        .map_err(|e| e.to_string())?;

        let projection = cols
            .iter()
            .map(|c| {
                c.try_get::<String, _>("column_name")
                    .map(|name| quote_ident(&name))
            })
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?
            .join(",");

        let sql = format!(
            "SELECT count(*)::text AS count, \
             md5(COALESCE(string_agg(row_text, E'\\n' ORDER BY row_text), '')) AS hash \
             FROM (SELECT row_to_json(t)::text AS row_text FROM (SELECT {projection} FROM {}.{}) t) rows",
            quote_ident(&schema),
            quote_ident(&table)
        );
        let snap_row = sqlx::query(&sql)
            .fetch_one(&mut *conn)
            .await
            .map_err(|e| e.to_string())?;
        let count: String = snap_row.try_get("count").map_err(|e| e.to_string())?;
        let hash: String = snap_row.try_get("hash").map_err(|e| e.to_string())?;
        snapshots.push((table, sql, (count, hash)));
    }

    run_migrations(conn, directory).await?;
    run_migrations(conn, directory).await?;

    for (table, sql, expected) in &snapshots {
        let after_row = sqlx::query(sql)
            .fetch_one(&mut *conn)
            .await
            .map_err(|e| e.to_string())?;
        let after_count: String = after_row.try_get("count").map_err(|e| e.to_string())?;
        let after_hash: String = after_row.try_get("hash").map_err(|e| e.to_string())?;
        if (after_count, after_hash) != *expected {
            return Err(format!(
                "Existing rows changed in {table}; production upgrade refused."
            ));
        }
    }

    println!(
        "Upgrade/re-run preserved all existing values in {} operational tables.",
        snapshots.len()
    );
    Ok(snapshots.len())
}

/// Port of `scripts/reset-admin-pin.mjs`.
pub async fn reset_admin_pin(pool: &PgPool, raw_pin: &str) -> Result<(), String> {
    let pin = validate_admin_pin(raw_pin)?;
    let updated = sqlx::query(
        "UPDATE core.users SET pin_hash = crypt($1, gen_salt('bf', 12)) \
         WHERE username = 'admin' RETURNING id",
    )
    .bind(&pin)
    .fetch_optional(pool)
    .await
    .map_err(|e| e.to_string())?;

    if updated.is_none() {
        return Err("Akun admin tidak ditemukan.".to_string());
    }
    println!("Password admin diperbarui. Sesi lama dicabut.");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_legacy_begin_commit_and_validates_ops_guards() {
        let sql = "BEGIN;\nCREATE TABLE x (id INT);\nCOMMIT;   \n";
        assert_eq!(strip_legacy_tx_lines(sql), "\nCREATE TABLE x (id INT);\n\n");

        assert!(is_valid_restore_check_db("pos_restore_check_20261213_1"));
        assert!(!is_valid_restore_check_db("pos_production"));
        assert!(!is_valid_restore_check_db("pos_restore_check_abc_1"));

        assert_eq!(validate_admin_pin("  12345678  ").unwrap(), "12345678");
        assert_eq!(
            validate_admin_pin("short").unwrap_err(),
            "PIN/password harus 8–64 karakter."
        );
    }
}
