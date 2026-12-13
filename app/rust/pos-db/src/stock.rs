//! Port of `logStockChange` (`lib/product-write.ts:18`).

use rust_decimal::Decimal;
use sqlx::{Postgres, Transaction};
use uuid::Uuid;

/// Insert an `adjustment` row in `warung.stock_movements` when stock quantity changed.
pub async fn log_stock_change(
    tx: &mut Transaction<'_, Postgres>,
    product_id: Uuid,
    before: Decimal,
    after: Decimal,
    user_id: Option<Uuid>,
    note: &str,
) -> Result<(), sqlx::Error> {
    if before != after {
        sqlx::query(
            "INSERT INTO warung.stock_movements \
             (product_id, movement_type, qty_change, note, created_by) \
             VALUES ($1, 'adjustment', $2, $3, $4)",
        )
        .bind(product_id)
        .bind(after - before)
        .bind(note)
        .bind(user_id)
        .execute(&mut **tx)
        .await?;
    }
    Ok(())
}
