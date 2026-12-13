//! Port of `lib/debt.ts` (`payDebt`).

use rust_decimal::Decimal;
use sqlx::{Postgres, Row, Transaction};
use uuid::Uuid;

/// Domain error returned by `pay_debt` preserving exact Indonesian messages from `lib/debt.ts`.
#[derive(Debug)]
pub enum PayDebtError {
    Domain(String),
    Database(sqlx::Error),
}

impl std::fmt::Display for PayDebtError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Domain(msg) => f.write_str(msg),
            Self::Database(err) => write!(f, "{err}"),
        }
    }
}

impl std::error::Error for PayDebtError {}

impl From<sqlx::Error> for PayDebtError {
    fn from(value: sqlx::Error) -> Self {
        Self::Database(value)
    }
}

/// Validate payment amount and method before hitting PostgreSQL (`lib/debt.ts:5`).
pub fn validate_debt_payment(amount: Decimal, method: &str) -> Result<(), String> {
    if amount <= Decimal::ZERO || !matches!(method, "cash" | "transfer" | "qris") {
        return Err("Nominal atau metode pembayaran hutang tidak valid.".to_string());
    }
    Ok(())
}

/// Record a customer debt payment inside an already-locked financial transaction (`lib/debt.ts:4`).
/// Caller MUST hold `pg_advisory_xact_lock(824731)` via `begin_financial_tx`.
pub async fn pay_debt(
    tx: &mut Transaction<'_, Postgres>,
    customer_id: Uuid,
    amount: Decimal,
    user_id: Uuid,
    note: &str,
    method: &str,
) -> Result<Decimal, PayDebtError> {
    validate_debt_payment(amount, method).map_err(PayDebtError::Domain)?;

    let session_row = sqlx::query(
        "SELECT id FROM warung.cashier_sessions \
         WHERE cashier_id = $1 AND status = 'open' \
         ORDER BY opened_at DESC LIMIT 1 FOR UPDATE",
    )
    .bind(user_id)
    .fetch_optional(&mut **tx)
    .await?;

    let Some(session) = session_row else {
        return Err(PayDebtError::Domain(
            "Buka shift sebelum menerima pembayaran hutang.".to_string(),
        ));
    };
    let session_id: Uuid = session.try_get("id")?;

    let customer_row = sqlx::query(
        "SELECT current_debt FROM warung.customers \
         WHERE id = $1 AND is_active = true FOR UPDATE",
    )
    .bind(customer_id)
    .fetch_optional(&mut **tx)
    .await?;

    let Some(customer) = customer_row else {
        return Err(PayDebtError::Domain(
            "Pelanggan tidak ditemukan.".to_string(),
        ));
    };
    let current_debt: Decimal = customer.try_get("current_debt")?;
    let remaining = current_debt - amount;
    if remaining < Decimal::ZERO {
        return Err(PayDebtError::Domain(
            "Pembayaran melebihi sisa hutang.".to_string(),
        ));
    }

    sqlx::query("UPDATE warung.customers SET current_debt = $1 WHERE id = $2")
        .bind(remaining)
        .bind(customer_id)
        .execute(&mut **tx)
        .await?;

    sqlx::query(
        "INSERT INTO warung.debt_ledger \
         (customer_id, entry_type, amount, balance_after, note, created_by, session_id, payment_method) \
         VALUES ($1, 'debt_paid', $2, $3, $4, $5, $6, $7)",
    )
    .bind(customer_id)
    .bind(amount)
    .bind(remaining)
    .bind(note)
    .bind(user_id)
    .bind(session_id)
    .bind(method)
    .execute(&mut **tx)
    .await?;

    Ok(remaining)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_amount_and_payment_method() {
        assert!(validate_debt_payment(Decimal::from(5000), "cash").is_ok());
        assert!(validate_debt_payment(Decimal::from(5000), "qris").is_ok());
        assert!(validate_debt_payment(Decimal::from(5000), "transfer").is_ok());
        assert_eq!(
            validate_debt_payment(Decimal::ZERO, "cash").unwrap_err(),
            "Nominal atau metode pembayaran hutang tidak valid."
        );
        assert_eq!(
            validate_debt_payment(Decimal::from(1000), "debt").unwrap_err(),
            "Nominal atau metode pembayaran hutang tidak valid."
        );
    }
}
