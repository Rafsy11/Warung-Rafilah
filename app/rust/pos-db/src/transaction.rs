//! Port of `lib/transaction.ts` — global financial transaction advisory lock (`824731`).

use sqlx::{PgPool, Postgres, Transaction};

/// Advisory transaction lock key matching `app/lib/transaction.ts:7`.
pub const FINANCIAL_TX_LOCK_ID: i64 = 824731;

/// Begin a PostgreSQL transaction and immediately acquire `pg_advisory_xact_lock(824731)`.
/// All participating financial writers acquire this before row locks to prevent lock inversion.
pub async fn begin_financial_tx(pool: &PgPool) -> Result<Transaction<'_, Postgres>, sqlx::Error> {
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock($1)")
        .bind(FINANCIAL_TX_LOCK_ID)
        .execute(&mut *tx)
        .await?;
    Ok(tx)
}
