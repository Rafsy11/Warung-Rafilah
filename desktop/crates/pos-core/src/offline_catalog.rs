use crate::outbox::{
    OutboxEnqueueInput, OutboxEntryRecord, OutboxReceiptItemSnapshot, OutboxReceiptSnapshot,
    OutboxSaleItemPayload, OutboxSalePayload, OutboxStatus, OutboxStore, OutboxSummary,
};
use crate::sqlite_wal::SqliteWalDb;
use chrono::{DateTime, FixedOffset, Utc};
use rusqlite::{params, OptionalExtension, Row, Transaction};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

pub const DEFAULT_SCOPE_KEY: &str = "default";
pub const MAX_OFFLINE_MANUAL_DISCOUNT_PCT: f64 = 25.0;
const PERCENT_DIVISOR: f64 = 100.0;
const DEFAULT_SEARCH_LIMIT: usize = 50;
const MAX_SEARCH_LIMIT: usize = 1000;
const DEFAULT_CUSTOMER_LIMIT: usize = 50;
const MAX_CUSTOMER_LIMIT: usize = 200;
const MAX_ITEM_QUANTITY: f64 = 10_000.0;
const WIB_OFFSET_SECONDS: i32 = 7 * 3600;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LocalScopeInput {
    pub scope_key: String,
    pub tenant_id: String,
    pub outlet_id: String,
    #[serde(default)]
    pub tenant_name: String,
    #[serde(default)]
    pub outlet_name: String,
    #[serde(default)]
    pub user_id: String,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub full_name: String,
    #[serde(default = "default_cashier_role")]
    pub user_role: String,
    #[serde(default)]
    pub last_synced_at: Option<String>,
    #[serde(default)]
    pub is_active: bool,
    #[serde(default)]
    pub user_email: Option<String>,
    #[serde(default)]
    pub plan_tier: Option<String>,
    #[serde(default)]
    pub plan_label: Option<String>,
    #[serde(default)]
    pub subscription_state: Option<String>,
    #[serde(default)]
    pub catalog_expected_total: Option<i64>,
    #[serde(default)]
    pub catalog_incomplete: bool,
}

pub type LocalScopeRecord = LocalScopeInput;

fn default_cashier_role() -> String {
    "cashier".to_string()
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PricingTierDto {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub product_id: Option<String>,
    pub min_qty: f64,
    pub tier_price: f64,
    #[serde(default)]
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProductDiscountDto {
    pub id: String,
    pub name: String,
    pub discount_type: String,
    pub value_type: String,
    pub discount_value: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LocalProductInput {
    pub id: String,
    #[serde(default)]
    pub barcode: String,
    pub name: String,
    #[serde(default)]
    pub category: String,
    #[serde(default)]
    pub unit: String,
    pub sell_price: String,
    #[serde(default = "default_zero_stock")]
    pub stock_qty: String,
    #[serde(default)]
    pub auto_convert_stock: i64,
    #[serde(default)]
    pub effective_stock: i64,
    #[serde(default)]
    pub pricing_tiers: Vec<PricingTierDto>,
    #[serde(default)]
    pub active_discount: Option<ProductDiscountDto>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<String>,
}

pub type LocalProductRecord = LocalProductInput;

fn default_zero_stock() -> String {
    "0".to_string()
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LocalDiscountInput {
    pub id: String,
    pub name: String,
    pub discount_type: String,
    pub value_type: String,
    pub discount_value: f64,
    #[serde(default)]
    pub min_purchase_amount: f64,
    #[serde(default)]
    pub product_id: Option<String>,
    #[serde(default = "default_true")]
    pub is_active: bool,
}

pub type LocalDiscountRecord = LocalDiscountInput;

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LocalCustomerInput {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub phone: String,
    #[serde(default)]
    pub phone_normalized: String,
    #[serde(default)]
    pub stamp_balance: i64,
    #[serde(default)]
    pub lifetime_stamps: i64,
    #[serde(default)]
    pub total_visits: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<String>,
}

pub type LocalCustomerRecord = LocalCustomerInput;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LocalLoyaltyProgramInput {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default = "default_loyalty_program_name")]
    pub program_name: String,
    #[serde(default = "default_stamps_target")]
    pub stamps_target: i64,
    #[serde(default = "default_min_spend_per_stamp")]
    pub min_spend_per_stamp: f64,
    #[serde(default = "default_reward_discount_amount")]
    pub reward_discount_amount: f64,
    #[serde(default)]
    pub earn_on_redemption: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<String>,
}

pub type LocalLoyaltyProgramRecord = LocalLoyaltyProgramInput;

fn default_loyalty_program_name() -> String {
    "Kartu Stempel Member".to_string()
}

fn default_stamps_target() -> i64 {
    10
}

fn default_min_spend_per_stamp() -> f64 {
    10_000.0
}

fn default_reward_discount_amount() -> f64 {
    5_000.0
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LocalDailyReportTx {
    pub checkout_key: String,
    pub offline_receipt_code: String,
    pub created_at: String,
    pub status: OutboxStatus,
    pub total_amount: f64,
    pub discount: f64,
    pub payable_amount: f64,
    pub cashier: String,
    pub items_count: usize,
    pub customer_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LocalDailyReportSummary {
    pub scope_key: String,
    pub date_wib: String,
    pub tx_count: usize,
    pub total_cash_sales: f64,
    pub total_discount: f64,
    pub queued_count: usize,
    pub synced_count: usize,
    pub conflict_count: usize,
    pub dead_letter_count: usize,
    pub transactions: Vec<LocalDailyReportTx>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OfflineBootstrapPayload {
    pub paired: bool,
    pub has_sync_session: bool,
    pub active_scope: Option<LocalScopeRecord>,
    pub store_settings: Option<serde_json::Value>,
    pub products_count: usize,
    pub discounts_count: usize,
    pub outbox_summary: OutboxSummary,
    #[serde(default)]
    pub total_pending_outbox_all_scopes: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OfflineCashCheckoutInput {
    pub scope_key: String,
    #[serde(default)]
    pub checkout_key: Option<String>,
    #[serde(default)]
    pub offline_receipt_code: Option<String>,
    pub cashier_name: String,
    pub total_amount: f64,
    #[serde(default)]
    pub discount: f64,
    pub payment_received: f64,
    pub change_given: f64,
    pub items: Vec<OutboxSaleItemPayload>,
    #[serde(default)]
    pub customer_id: Option<String>,
    #[serde(default)]
    pub redeem_loyalty_reward: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdatedStockItem {
    pub product_id: String,
    pub effective_stock: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OfflineCashCheckoutResult {
    pub entry: OutboxEntryRecord,
    pub updated_stocks: Vec<UpdatedStockItem>,
}

#[derive(Clone)]
pub struct OfflineCatalogStore {
    db: SqliteWalDb,
    outbox: OutboxStore,
}

impl OfflineCatalogStore {
    pub fn new(db: SqliteWalDb, outbox: OutboxStore) -> Self {
        Self { db, outbox }
    }

    pub fn db(&self) -> &SqliteWalDb {
        &self.db
    }

    pub fn outbox(&self) -> &OutboxStore {
        &self.outbox
    }

    /// Loads bootstrap metadata for the cold-start offline POS shell.
    pub fn get_bootstrap(
        &self,
        scope_key: Option<&str>,
        has_sync_session: bool,
    ) -> Result<OfflineBootstrapPayload, String> {
        let requested_scope = scope_key
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);

        let active_scope = self.db.with_conn(|conn| {
            if let Some(ref key) = requested_scope {
                if key == DEFAULT_SCOPE_KEY {
                    return Ok(None);
                }
                fetch_scope_by_key(conn, key)
            } else {
                conn.query_row(
                    "SELECT scope_key, tenant_id, outlet_id, tenant_name, outlet_name,
                            user_id, username, full_name, user_role, last_synced_at,
                            is_active, user_email, plan_tier, plan_label, subscription_state,
                            catalog_expected_total, catalog_incomplete
                     FROM local_scopes
                     WHERE scope_key != ?1
                       AND (is_active = 1 OR last_synced_at IS NOT NULL OR user_id != '')
                     ORDER BY is_active DESC, COALESCE(last_synced_at, '') DESC, rowid DESC
                     LIMIT 1",
                    params![DEFAULT_SCOPE_KEY],
                    row_to_scope,
                )
                .optional()
            }
        })?;

        let paired = active_scope.is_some();
        let effective_scope_key = active_scope
            .as_ref()
            .map(|s| s.scope_key.clone())
            .or(requested_scope)
            .unwrap_or_else(|| DEFAULT_SCOPE_KEY.to_string());

        let (store_settings, products_count, discounts_count) = self.db.with_conn(|conn| {
            let settings_raw: Option<String> = conn
                .query_row(
                    "SELECT settings_json FROM local_store_settings WHERE scope_key = ?1",
                    params![effective_scope_key],
                    |row| row.get(0),
                )
                .optional()?;

            let store_settings = match settings_raw {
                Some(raw) => serde_json::from_str::<serde_json::Value>(&raw).ok(),
                None => None,
            };

            let prod_count: i64 = conn.query_row(
                "SELECT COUNT(*) FROM local_products WHERE scope_key = ?1",
                params![effective_scope_key],
                |row| row.get(0),
            )?;

            let disc_count: i64 = conn.query_row(
                "SELECT COUNT(*) FROM local_discounts WHERE scope_key = ?1 AND is_active = 1",
                params![effective_scope_key],
                |row| row.get(0),
            )?;

            Ok((
                store_settings,
                prod_count.max(0) as usize,
                disc_count.max(0) as usize,
            ))
        })?;

        let outbox_summary = self.outbox.summary(&effective_scope_key)?;
        let total_pending_outbox_all_scopes = self.outbox.count_pending_all_scopes()?;

        Ok(OfflineBootstrapPayload {
            paired,
            has_sync_session,
            active_scope,
            store_settings,
            products_count,
            discounts_count,
            outbox_summary,
            total_pending_outbox_all_scopes,
        })
    }

    /// Returns the currently active paired scope, if any.
    pub fn get_active_scope(&self) -> Result<Option<LocalScopeRecord>, String> {
        self.db.with_conn(|conn| {
            conn.query_row(
                "SELECT scope_key, tenant_id, outlet_id, tenant_name, outlet_name,
                        user_id, username, full_name, user_role, last_synced_at,
                        is_active, user_email, plan_tier, plan_label, subscription_state,
                        catalog_expected_total, catalog_incomplete
                 FROM local_scopes
                 WHERE scope_key != ?1
                   AND (is_active = 1 OR last_synced_at IS NOT NULL OR user_id != '')
                 ORDER BY is_active DESC, COALESCE(last_synced_at, '') DESC, rowid DESC
                 LIMIT 1",
                params![DEFAULT_SCOPE_KEY],
                row_to_scope,
            )
            .optional()
        })
    }

    /// Atomically persists a scoped snapshot of scope metadata, products, discounts, and store settings,
    /// subtracting any remaining `queued`, `syncing`, or `conflict` outbox catalog quantities from pulled stock
    /// (clamped at 0) inside the same `BEGIN IMMEDIATE` transaction.
    pub fn cache_snapshot(
        &self,
        scope: LocalScopeInput,
        products: Vec<LocalProductInput>,
        discounts: Vec<LocalDiscountInput>,
        store_settings_json: Option<String>,
    ) -> Result<usize, String> {
        self.cache_snapshot_with_loyalty(
            scope,
            products,
            discounts,
            None,
            None,
            store_settings_json,
        )
    }

    /// Atomically persists scope metadata, products, discounts, loyalty customers,
    /// loyalty program configuration, and store settings inside one `BEGIN IMMEDIATE` transaction.
    pub fn cache_full_snapshot(
        &self,
        scope: LocalScopeInput,
        products: Vec<LocalProductInput>,
        discounts: Vec<LocalDiscountInput>,
        customers: Vec<LocalCustomerInput>,
        loyalty_program: Option<LocalLoyaltyProgramInput>,
        store_settings_json: Option<String>,
    ) -> Result<usize, String> {
        self.cache_snapshot_with_loyalty(
            scope,
            products,
            discounts,
            Some(customers),
            loyalty_program,
            store_settings_json,
        )
    }

    /// Atomically persists scope metadata, products, discounts, optional loyalty customers,
    /// optional loyalty program configuration, and store settings inside one `BEGIN IMMEDIATE` transaction.
    /// Passing `customers = None` retains previously cached `local_customers` on transient pull errors.
    pub fn cache_snapshot_with_loyalty(
        &self,
        scope: LocalScopeInput,
        products: Vec<LocalProductInput>,
        discounts: Vec<LocalDiscountInput>,
        customers: Option<Vec<LocalCustomerInput>>,
        loyalty_program: Option<LocalLoyaltyProgramInput>,
        store_settings_json: Option<String>,
    ) -> Result<usize, String> {
        let scope_key = scope.scope_key.trim().to_string();
        if scope_key.is_empty() {
            return Err("scope_key tidak boleh kosong.".to_string());
        }
        if scope.tenant_id.trim().is_empty() || scope.outlet_id.trim().is_empty() {
            return Err("tenant_id dan outlet_id wajib diisi untuk snapshot offline.".to_string());
        }

        if let Some(ref settings_json) = store_settings_json {
            let trimmed = settings_json.trim();
            if !trimmed.is_empty() {
                serde_json::from_str::<serde_json::Value>(trimmed)
                    .map_err(|err| format!("store_settings_json tidak valid: {err}"))?;
            }
        }

        let mut inserted_count = 0usize;
        self.db.with_tx(|tx| {
            inserted_count = Self::replace_snapshot_full_in_tx(
                tx,
                &scope,
                &products,
                &discounts,
                customers.as_deref(),
                loyalty_program.as_ref(),
                store_settings_json.as_deref(),
            )
            .map_err(to_sqlite_err)?;
            Ok(())
        })?;

        Ok(inserted_count)
    }

    /// Replaces local cache tables for `scope` inside an open `BEGIN IMMEDIATE` transaction,
    /// subtracting any unsynced outbox catalog quantities from pulled stock (clamped at 0).
    pub fn replace_snapshot_in_tx(
        tx: &Transaction<'_>,
        scope: &LocalScopeInput,
        products: &[LocalProductInput],
        discounts: &[LocalDiscountInput],
        store_settings_json: Option<&str>,
    ) -> Result<usize, String> {
        Self::replace_snapshot_full_in_tx(
            tx,
            scope,
            products,
            discounts,
            Some(&[]),
            None,
            store_settings_json,
        )
    }

    pub fn replace_snapshot_full_in_tx(
        tx: &Transaction<'_>,
        scope: &LocalScopeInput,
        products: &[LocalProductInput],
        discounts: &[LocalDiscountInput],
        customers: Option<&[LocalCustomerInput]>,
        loyalty_program: Option<&LocalLoyaltyProgramInput>,
        store_settings_json: Option<&str>,
    ) -> Result<usize, String> {
        let scope_key = scope.scope_key.trim();
        let now = Utc::now().to_rfc3339();
        let last_synced_at = scope
            .last_synced_at
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(&now);

        tx.execute(
            "UPDATE local_scopes SET is_active = 0 WHERE scope_key != ?1",
            params![scope_key],
        )
        .map_err(|err| format!("Gagal menonaktifkan scope lokal lainnya: {err}"))?;

        tx.execute(
            "INSERT INTO local_scopes (
                scope_key, tenant_id, outlet_id, tenant_name, outlet_name,
                user_id, username, full_name, user_role, last_synced_at,
                is_active, user_email, plan_tier, plan_label, subscription_state,
                catalog_expected_total, catalog_incomplete
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 1, ?11, ?12, ?13, ?14, ?15, ?16)
             ON CONFLICT(scope_key) DO UPDATE SET
                tenant_id = excluded.tenant_id,
                outlet_id = excluded.outlet_id,
                tenant_name = excluded.tenant_name,
                outlet_name = excluded.outlet_name,
                user_id = excluded.user_id,
                username = excluded.username,
                full_name = excluded.full_name,
                user_role = excluded.user_role,
                last_synced_at = excluded.last_synced_at,
                is_active = 1,
                user_email = excluded.user_email,
                plan_tier = excluded.plan_tier,
                plan_label = excluded.plan_label,
                subscription_state = excluded.subscription_state,
                catalog_expected_total = excluded.catalog_expected_total,
                catalog_incomplete = excluded.catalog_incomplete",
            params![
                scope_key,
                scope.tenant_id.trim(),
                scope.outlet_id.trim(),
                scope.tenant_name.trim(),
                scope.outlet_name.trim(),
                scope.user_id.trim(),
                scope.username.trim(),
                scope.full_name.trim(),
                if scope.user_role.trim().is_empty() {
                    "cashier"
                } else {
                    scope.user_role.trim()
                },
                last_synced_at,
                scope
                    .user_email
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty()),
                scope
                    .plan_tier
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty()),
                scope
                    .plan_label
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty()),
                scope
                    .subscription_state
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty()),
                scope.catalog_expected_total,
                if scope.catalog_incomplete { 1i64 } else { 0i64 },
            ],
        )
        .map_err(|err| format!("Gagal menyimpan scope lokal: {err}"))?;

        Self::adopt_default_outbox_to_scope_in_tx(tx, scope_key)?;

        let pending_deductions = collect_pending_catalog_quantities(tx, scope_key)?;

        tx.execute(
            "DELETE FROM local_products WHERE scope_key = ?1",
            params![scope_key],
        )
        .map_err(|err| format!("Gagal membersihkan cache produk lama: {err}"))?;

        {
            let mut stmt = tx
                .prepare(
                    "INSERT INTO local_products (
                        scope_key, id, barcode, name, category, unit, sell_price,
                        stock_qty, auto_convert_stock, effective_stock,
                        pricing_tiers_json, active_discount_json, updated_at
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
                )
                .map_err(|err| format!("Gagal menyiapkan insert produk lokal: {err}"))?;

            for product in products {
                let pending_qty = pending_deductions
                    .get(product.id.trim())
                    .copied()
                    .unwrap_or(0);

                let adjusted_effective = (product.effective_stock - pending_qty).max(0);
                let parsed_stock = product
                    .stock_qty
                    .trim()
                    .parse::<f64>()
                    .unwrap_or(product.effective_stock as f64);
                let adjusted_stock_num = (parsed_stock - (pending_qty as f64)).max(0.0);
                let adjusted_stock_str = format_stock_qty(adjusted_stock_num);

                let pricing_tiers_json = serde_json::to_string(&product.pricing_tiers)
                    .map_err(|err| format!("Gagal serialisasi pricing_tiers: {err}"))?;
                let active_discount_json = match &product.active_discount {
                    Some(disc) => Some(
                        serde_json::to_string(disc)
                            .map_err(|err| format!("Gagal serialisasi active_discount: {err}"))?,
                    ),
                    None => None,
                };
                let updated_at = product
                    .updated_at
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or(&now);

                stmt.execute(params![
                    scope_key,
                    product.id.trim(),
                    product.barcode.trim(),
                    product.name.trim(),
                    product.category.trim(),
                    product.unit.trim(),
                    product.sell_price.trim(),
                    adjusted_stock_str,
                    product.auto_convert_stock.max(0),
                    adjusted_effective,
                    pricing_tiers_json,
                    active_discount_json,
                    updated_at,
                ])
                .map_err(|err| format!("Gagal menyimpan produk lokal '{}': {err}", product.name))?;
            }
        }

        tx.execute(
            "DELETE FROM local_discounts WHERE scope_key = ?1",
            params![scope_key],
        )
        .map_err(|err| format!("Gagal membersihkan cache diskon lama: {err}"))?;

        {
            let mut stmt = tx
                .prepare(
                    "INSERT INTO local_discounts (
                        scope_key, id, name, discount_type, value_type,
                        discount_value, min_purchase_amount, product_id, is_active, updated_at
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                )
                .map_err(|err| format!("Gagal menyiapkan insert diskon lokal: {err}"))?;

            for disc in discounts {
                if !matches!(disc.discount_type.as_str(), "global" | "product")
                    || !matches!(disc.value_type.as_str(), "fixed" | "percentage")
                {
                    continue;
                }
                stmt.execute(params![
                    scope_key,
                    disc.id.trim(),
                    disc.name.trim(),
                    disc.discount_type,
                    disc.value_type,
                    disc.discount_value.max(0.0),
                    disc.min_purchase_amount.max(0.0),
                    disc.product_id
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty()),
                    if disc.is_active { 1_i64 } else { 0_i64 },
                    &now,
                ])
                .map_err(|err| format!("Gagal menyimpan diskon lokal '{}': {err}", disc.name))?;
            }
        }

        if let Some(customers_slice) = customers {
            tx.execute(
                "DELETE FROM local_customers WHERE scope_key = ?1",
                params![scope_key],
            )
            .map_err(|err| format!("Gagal membersihkan cache member lama: {err}"))?;

            let mut stmt = tx
                .prepare(
                    "INSERT INTO local_customers (
                        scope_key, id, name, phone, phone_normalized,
                        stamp_balance, lifetime_stamps, total_visits, updated_at
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                )
                .map_err(|err| format!("Gagal menyiapkan insert member lokal: {err}"))?;

            for cust in customers_slice {
                let updated_at = cust
                    .updated_at
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or(&now);
                stmt.execute(params![
                    scope_key,
                    cust.id.trim(),
                    cust.name.trim(),
                    cust.phone.trim(),
                    cust.phone_normalized.trim(),
                    cust.stamp_balance.max(0),
                    cust.lifetime_stamps.max(0),
                    cust.total_visits.max(0),
                    updated_at,
                ])
                .map_err(|err| format!("Gagal menyimpan member lokal '{}': {err}", cust.name))?;
            }
        }

        if let Some(prog) = loyalty_program {
            let updated_at = prog
                .updated_at
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(&now);
            let prog_name = if prog.program_name.trim().is_empty() {
                default_loyalty_program_name()
            } else {
                prog.program_name.trim().to_string()
            };
            tx.execute(
                "INSERT INTO local_loyalty_program (
                    scope_key, enabled, program_name, stamps_target,
                    min_spend_per_stamp, reward_discount_amount, earn_on_redemption, updated_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                 ON CONFLICT(scope_key) DO UPDATE SET
                    enabled = excluded.enabled,
                    program_name = excluded.program_name,
                    stamps_target = excluded.stamps_target,
                    min_spend_per_stamp = excluded.min_spend_per_stamp,
                    reward_discount_amount = excluded.reward_discount_amount,
                    earn_on_redemption = excluded.earn_on_redemption,
                    updated_at = excluded.updated_at",
                params![
                    scope_key,
                    if prog.enabled { 1_i64 } else { 0_i64 },
                    prog_name,
                    prog.stamps_target.max(1),
                    prog.min_spend_per_stamp.max(0.0),
                    prog.reward_discount_amount.max(0.0),
                    if prog.earn_on_redemption {
                        1_i64
                    } else {
                        0_i64
                    },
                    updated_at,
                ],
            )
            .map_err(|err| format!("Gagal menyimpan pengaturan loyalty lokal: {err}"))?;
        } else {
            tx.execute(
                "DELETE FROM local_loyalty_program WHERE scope_key = ?1",
                params![scope_key],
            )
            .map_err(|err| format!("Gagal membersihkan cache loyalty lama: {err}"))?;
        }

        if let Some(settings_raw) = store_settings_json {
            let trimmed = settings_raw.trim();
            if !trimmed.is_empty() {
                tx.execute(
                    "INSERT INTO local_store_settings (scope_key, settings_json, updated_at)
                     VALUES (?1, ?2, ?3)
                     ON CONFLICT(scope_key) DO UPDATE SET
                        settings_json = excluded.settings_json,
                        updated_at = excluded.updated_at",
                    params![scope_key, trimmed, &now],
                )
                .map_err(|err| format!("Gagal menyimpan pengaturan toko lokal: {err}"))?;
            }
        }

        Ok(products.len())
    }

    /// Searches locally cached products by exact barcode or name/barcode substring within `scope_key`.
    pub fn search_products(
        &self,
        scope_key: &str,
        query: &str,
        limit: Option<usize>,
    ) -> Result<Vec<LocalProductRecord>, String> {
        let scope = scope_key.trim();
        let trimmed_query = query.trim();
        let capped_limit = limit
            .unwrap_or(DEFAULT_SEARCH_LIMIT)
            .clamp(1, MAX_SEARCH_LIMIT) as i64;

        self.db.with_conn(|conn| {
            if trimmed_query.is_empty() {
                let mut stmt = conn.prepare(
                    "SELECT id, barcode, name, category, unit, sell_price, stock_qty,
                            auto_convert_stock, effective_stock, pricing_tiers_json,
                            active_discount_json, updated_at
                     FROM local_products
                     WHERE scope_key = ?1
                     ORDER BY name ASC
                     LIMIT ?2",
                )?;
                let rows = stmt.query_map(params![scope, capped_limit], row_to_product)?;
                rows.collect::<Result<Vec<_>, _>>()
            } else {
                let like_pattern =
                    format!("%{}%", escape_sqlite_like(&trimmed_query.to_lowercase()));
                let mut stmt = conn.prepare(
                    "SELECT id, barcode, name, category, unit, sell_price, stock_qty,
                            auto_convert_stock, effective_stock, pricing_tiers_json,
                            active_discount_json, updated_at
                     FROM local_products
                     WHERE scope_key = ?1
                       AND (LOWER(name) LIKE ?2 ESCAPE '\\' OR LOWER(barcode) LIKE ?2 ESCAPE '\\')
                     ORDER BY CASE WHEN TRIM(barcode) = ?3 THEN 0 ELSE 1 END, name ASC
                     LIMIT ?4",
                )?;
                let rows = stmt.query_map(
                    params![scope, like_pattern, trimmed_query, capped_limit],
                    row_to_product,
                )?;
                rows.collect::<Result<Vec<_>, _>>()
            }
        })
    }

    /// Looks up a single product by exact barcode within `scope_key`.
    pub fn lookup_barcode(
        &self,
        scope_key: &str,
        barcode: &str,
    ) -> Result<Option<LocalProductRecord>, String> {
        let scope = scope_key.trim();
        let code = barcode.trim();
        if code.is_empty() {
            return Ok(None);
        }

        self.db.with_conn(|conn| {
            conn.query_row(
                "SELECT id, barcode, name, category, unit, sell_price, stock_qty,
                        auto_convert_stock, effective_stock, pricing_tiers_json,
                        active_discount_json, updated_at
                 FROM local_products
                 WHERE scope_key = ?1 AND TRIM(barcode) = ?2
                 LIMIT 1",
                params![scope, code],
                row_to_product,
            )
            .optional()
        })
    }

    /// Lists active cached discounts for `scope_key`.
    pub fn list_discounts(&self, scope_key: &str) -> Result<Vec<LocalDiscountRecord>, String> {
        let scope = scope_key.trim();
        self.db.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT id, name, discount_type, value_type, discount_value,
                        min_purchase_amount, product_id, is_active
                 FROM local_discounts
                 WHERE scope_key = ?1 AND is_active = 1
                 ORDER BY discount_type ASC, name ASC",
            )?;
            let rows = stmt.query_map(params![scope], row_to_discount)?;
            rows.collect::<Result<Vec<_>, _>>()
        })
    }

    /// Searches locally cached Loyalty Stamp members for `scope_key` (read-only attach-to-earn).
    pub fn search_customers(
        &self,
        scope_key: &str,
        query: &str,
        limit: Option<usize>,
    ) -> Result<Vec<LocalCustomerRecord>, String> {
        let scope = scope_key.trim();
        let trimmed_query = query.trim();
        let capped_limit = limit
            .unwrap_or(DEFAULT_CUSTOMER_LIMIT)
            .clamp(1, MAX_CUSTOMER_LIMIT) as i64;

        self.db.with_conn(|conn| {
            if trimmed_query.is_empty() {
                let mut stmt = conn.prepare(
                    "SELECT id, name, phone, phone_normalized, stamp_balance,
                            lifetime_stamps, total_visits, updated_at
                     FROM local_customers
                     WHERE scope_key = ?1
                     ORDER BY stamp_balance DESC, name ASC
                     LIMIT ?2",
                )?;
                let rows = stmt.query_map(params![scope, capped_limit], row_to_customer)?;
                rows.collect::<Result<Vec<_>, _>>()
            } else {
                let like_pattern =
                    format!("%{}%", escape_sqlite_like(&trimmed_query.to_lowercase()));
                let digits_only: String =
                    trimmed_query.chars().filter(|c| c.is_ascii_digit()).collect();
                let digit_pattern = if digits_only.is_empty() {
                    like_pattern.clone()
                } else {
                    format!("%{}%", escape_sqlite_like(&digits_only))
                };

                let mut stmt = conn.prepare(
                    "SELECT id, name, phone, phone_normalized, stamp_balance,
                            lifetime_stamps, total_visits, updated_at
                     FROM local_customers
                     WHERE scope_key = ?1
                       AND (
                         LOWER(name) LIKE ?2 ESCAPE '\\'
                         OR LOWER(phone) LIKE ?2 ESCAPE '\\'
                         OR phone_normalized LIKE ?3 ESCAPE '\\'
                       )
                     ORDER BY stamp_balance DESC, name ASC
                     LIMIT ?4",
                )?;
                let rows = stmt.query_map(
                    params![scope, like_pattern, digit_pattern, capped_limit],
                    row_to_customer,
                )?;
                rows.collect::<Result<Vec<_>, _>>()
            }
        })
    }

    /// Returns cached Loyalty Stamp program configuration for `scope_key`, if available.
    pub fn get_loyalty_program(
        &self,
        scope_key: &str,
    ) -> Result<Option<LocalLoyaltyProgramRecord>, String> {
        let scope = scope_key.trim();
        self.db.with_conn(|conn| {
            conn.query_row(
                "SELECT enabled, program_name, stamps_target, min_spend_per_stamp,
                        reward_discount_amount, earn_on_redemption, updated_at
                 FROM local_loyalty_program
                 WHERE scope_key = ?1",
                params![scope],
                row_to_loyalty_program,
            )
            .optional()
        })
    }

    /// Aggregates today's (WIB `+07:00`) offline outbox transactions for `scope_key`.
    pub fn get_local_daily_report(&self, scope_key: &str) -> Result<LocalDailyReportSummary, String> {
        let wib = FixedOffset::east_opt(WIB_OFFSET_SECONDS).unwrap();
        let today_wib = Utc::now().with_timezone(&wib).format("%Y-%m-%d").to_string();
        self.get_local_daily_report_for_date(scope_key, &today_wib)
    }

    pub fn get_local_daily_report_for_date(
        &self,
        scope_key: &str,
        date_wib: &str,
    ) -> Result<LocalDailyReportSummary, String> {
        let scope = scope_key.trim().to_string();
        let target_date = date_wib.trim().to_string();
        let all_entries = self.outbox.list_sales(&scope, true)?;
        let wib = FixedOffset::east_opt(WIB_OFFSET_SECONDS).unwrap();

        let mut summary = LocalDailyReportSummary {
            scope_key: scope,
            date_wib: target_date.clone(),
            tx_count: 0,
            total_cash_sales: 0.0,
            total_discount: 0.0,
            queued_count: 0,
            synced_count: 0,
            conflict_count: 0,
            dead_letter_count: 0,
            transactions: Vec::new(),
        };

        for entry in all_entries {
            let entry_date_wib = DateTime::parse_from_rfc3339(&entry.created_at)
                .map(|dt| dt.with_timezone(&wib).format("%Y-%m-%d").to_string())
                .unwrap_or_else(|_| entry.created_at.chars().take(10).collect());

            if entry_date_wib != target_date {
                continue;
            }

            let payable = (entry.payload.total_amount - entry.payload.discount).max(0.0);
            summary.tx_count += 1;
            summary.total_cash_sales += payable;
            summary.total_discount += entry.payload.discount;

            match entry.status {
                OutboxStatus::Queued | OutboxStatus::Syncing => summary.queued_count += 1,
                OutboxStatus::Synced => summary.synced_count += 1,
                OutboxStatus::Conflict => summary.conflict_count += 1,
                OutboxStatus::DeadLetter => summary.dead_letter_count += 1,
            }

            summary.transactions.push(LocalDailyReportTx {
                checkout_key: entry.checkout_key,
                offline_receipt_code: entry.offline_receipt_code,
                created_at: entry.created_at,
                status: entry.status,
                total_amount: entry.payload.total_amount,
                discount: entry.payload.discount,
                payable_amount: payable,
                cashier: entry.receipt_snapshot.cashier,
                items_count: entry.payload.items.len(),
                customer_id: entry.payload.customer_id,
            });
        }

        summary.transactions.reverse();
        Ok(summary)
    }

    /// Atomically validates `CASH`-only rules, rejects offline loyalty redemption,
    /// enforces the 25% offline discount cap (or active global promo ceiling),
    /// decrements local `effective_stock` / `stock_qty` inside `BEGIN IMMEDIATE`,
    /// and enqueues the sale into `offline_outbox`.
    pub fn checkout_cash(
        &self,
        input: OfflineCashCheckoutInput,
    ) -> Result<OfflineCashCheckoutResult, String> {
        let scope_key = input.scope_key.trim().to_string();
        if scope_key.is_empty() {
            return Err("scope_key tidak boleh kosong.".to_string());
        }
        if input.redeem_loyalty_reward {
            return Err("Penukaran hadiah stempel hanya tersedia saat online.".to_string());
        }
        let customer_id = match input
            .customer_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            Some(raw) => {
                Uuid::parse_str(raw)
                    .map_err(|_| "customer_id harus berupa UUID yang valid.".to_string())?;
                Some(raw.to_string())
            }
            None => None,
        };
        if input.items.is_empty() {
            return Err("Keranjang transaksi offline tidak boleh kosong.".to_string());
        }

        let scalars = [
            input.total_amount,
            input.discount,
            input.payment_received,
            input.change_given,
        ];
        if scalars.iter().any(|v| !v.is_finite() || *v < 0.0) {
            return Err("Nominal transaksi offline tidak valid atau negatif.".to_string());
        }
        if input.discount > input.total_amount + 0.005 {
            return Err("Diskon tidak boleh melebihi subtotal transaksi.".to_string());
        }

        let payable = ((input.total_amount - input.discount).max(0.0) * 100.0).round() / 100.0;
        if input.payment_received + 0.005 < payable {
            return Err("Uang tunai diterima kurang dari total tagihan.".to_string());
        }
        let expected_change =
            ((input.payment_received - payable).max(0.0) * 100.0).round() / 100.0;
        if (input.change_given - expected_change).abs() > 0.05 {
            return Err("Kembalian tidak sesuai dengan pembayaran tunai.".to_string());
        }

        let checkout_key = match input
            .checkout_key
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            Some(raw) => {
                Uuid::parse_str(raw)
                    .map_err(|_| "checkout_key harus berupa UUID yang valid.".to_string())?;
                raw.to_string()
            }
            None => Uuid::new_v4().to_string(),
        };

        let offline_receipt_code = input
            .offline_receipt_code
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or_else(generate_offline_receipt_code);

        let cashier_name = {
            let trimmed = input.cashier_name.trim();
            if trimmed.is_empty() {
                "Kasir Offline".to_string()
            } else {
                trimmed.to_string()
            }
        };

        let mut seen_catalog_ids = HashSet::new();
        for item in &input.items {
            if !item.quantity.is_finite()
                || item.quantity <= 0.0
                || item.quantity > MAX_ITEM_QUANTITY
                || (item.quantity - item.quantity.round()).abs() > 1e-6
            {
                return Err(
                    "Kuantitas item harus berupa bilangan bulat antara 1 dan 10.000.".to_string(),
                );
            }
            if !item.unit_price.is_finite() || item.unit_price < 0.0 || !item.subtotal.is_finite() {
                return Err("Harga item tidak valid.".to_string());
            }
            if item.is_manual {
                let label = item
                    .custom_name
                    .as_deref()
                    .or(item.name.as_deref())
                    .map(str::trim)
                    .unwrap_or("");
                if label.is_empty() {
                    return Err("Nama item manual wajib diisi.".to_string());
                }
                if item.unit_price <= 0.0 {
                    return Err("Harga item manual harus lebih dari 0.".to_string());
                }
            } else {
                let pid = item
                    .product_id
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| "product_id wajib diisi untuk produk katalog.".to_string())?;
                if !seen_catalog_ids.insert(pid.to_string()) {
                    return Err("Produk duplikat dalam keranjang tidak diizinkan.".to_string());
                }
            }
        }

        let sale_payload = OutboxSalePayload {
            checkout_key: checkout_key.clone(),
            total_amount: input.total_amount,
            discount: input.discount,
            payment_method: "CASH".to_string(),
            payment_received: input.payment_received,
            change_given: input.change_given,
            items: input.items.clone(),
            customer_id,
            redeem_loyalty_reward: false,
        };
        let payload_json = serde_json::to_string(&sale_payload)
            .map_err(|err| format!("Gagal serialisasi payload checkout offline: {err}"))?;

        let mut result_holder: Option<OfflineCashCheckoutResult> = None;
        self.db.with_tx(|tx| {
            let existing_payload: Option<String> = tx
                .query_row(
                    "SELECT payload_json FROM offline_outbox WHERE checkout_key = ?1",
                    params![&checkout_key],
                    |row| row.get(0),
                )
                .optional()?;

            if let Some(existing_json) = existing_payload {
                if existing_json != payload_json {
                    return Err(to_sqlite_err(format!(
                        "checkout_key '{checkout_key}' sudah ada dengan payload transaksi berbeda."
                    )));
                }
                let dummy_snapshot = OutboxReceiptSnapshot {
                    cashier: cashier_name.clone(),
                    items: Vec::new(),
                    total: payable,
                    discount: input.discount,
                    payment_received: input.payment_received,
                    change: input.change_given,
                };
                let existing_entry = OutboxStore::enqueue_in_tx(
                    tx,
                    &OutboxEnqueueInput {
                        checkout_key: checkout_key.clone(),
                        scope_key: scope_key.clone(),
                        offline_receipt_code: offline_receipt_code.clone(),
                        created_at: Utc::now().to_rfc3339(),
                        payload: sale_payload.clone(),
                        receipt_snapshot: dummy_snapshot,
                    },
                )
                .map_err(to_sqlite_err)?;

                result_holder = Some(OfflineCashCheckoutResult {
                    entry: existing_entry,
                    updated_stocks: Vec::new(),
                });
                return Ok(());
            }

            if input.discount > 0.0 {
                let max_allowed =
                    compute_max_offline_discount_in_tx(tx, &scope_key, input.total_amount)
                        .map_err(to_sqlite_err)?;
                if input.discount - max_allowed > 0.01 {
                    return Err(to_sqlite_err(format!(
                        "Diskon offline melebihi batas maksimal ({MAX_OFFLINE_MANUAL_DISCOUNT_PCT}% atau promo global aktif)."
                    )));
                }
            }

            let now_iso = Utc::now().to_rfc3339();
            let mut updated_stocks = Vec::new();
            let mut receipt_items = Vec::with_capacity(input.items.len());

            for item in &input.items {
                let label = if item.is_manual {
                    item.custom_name
                        .as_deref()
                        .or(item.name.as_deref())
                        .unwrap_or("Item Manual")
                        .trim()
                        .to_string()
                } else {
                    let pid = item.product_id.as_deref().unwrap().trim();
                    let qty_i64 = item.quantity.round() as i64;
                    let row: Option<(String, String, i64)> = tx
                        .query_row(
                            "SELECT name, stock_qty, effective_stock
                             FROM local_products
                             WHERE scope_key = ?1 AND id = ?2",
                            params![scope_key, pid],
                            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                        )
                        .optional()?;

                    let (prod_name, stock_qty_raw, current_effective) = row.ok_or_else(|| {
                        to_sqlite_err(format!(
                            "Produk '{pid}' tidak ditemukan di katalog lokal scope '{scope_key}'."
                        ))
                    })?;

                    if current_effective < qty_i64 {
                        return Err(to_sqlite_err(format!(
                            "Stok lokal \"{prod_name}\" tidak mencukupi (tersedia {current_effective}, diminta {qty_i64})."
                        )));
                    }

                    let next_effective = current_effective - qty_i64;
                    let current_stock_f = stock_qty_raw.trim().parse::<f64>().unwrap_or(0.0);
                    let next_stock_f = (current_stock_f - (qty_i64 as f64)).max(0.0);
                    let next_stock_str = format_stock_qty(next_stock_f);

                    tx.execute(
                        "UPDATE local_products
                         SET effective_stock = ?1,
                             stock_qty = ?2,
                             updated_at = ?3
                         WHERE scope_key = ?4 AND id = ?5",
                        params![next_effective, next_stock_str, &now_iso, scope_key, pid],
                    )?;

                    updated_stocks.push(UpdatedStockItem {
                        product_id: pid.to_string(),
                        effective_stock: next_effective,
                    });

                    item.name
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(str::to_string)
                        .unwrap_or(prod_name)
                };

                receipt_items.push(OutboxReceiptItemSnapshot {
                    name: label,
                    qty: item.quantity,
                    unit_price: item.unit_price,
                    subtotal: item.subtotal,
                });
            }

            let enqueue_input = OutboxEnqueueInput {
                checkout_key: checkout_key.clone(),
                scope_key: scope_key.clone(),
                offline_receipt_code: offline_receipt_code.clone(),
                created_at: now_iso,
                payload: sale_payload,
                receipt_snapshot: OutboxReceiptSnapshot {
                    cashier: cashier_name,
                    items: receipt_items,
                    total: payable,
                    discount: input.discount,
                    payment_received: input.payment_received,
                    change: input.change_given,
                },
            };

            let entry =
                OutboxStore::enqueue_in_tx(tx, &enqueue_input).map_err(to_sqlite_err)?;

            result_holder = Some(OfflineCashCheckoutResult {
                entry,
                updated_stocks,
            });
            Ok(())
        })?;

        result_holder.ok_or_else(|| "Gagal memproses checkout offline.".to_string())
    }

    /// Migrates non-synced outbox rows created while unpaired (`scope_key = 'default'`)
    /// into `target_scope_key` inside an existing transaction.
    pub fn adopt_default_outbox_to_scope_in_tx(
        tx: &Transaction<'_>,
        target_scope_key: &str,
    ) -> Result<usize, String> {
        let target = target_scope_key.trim();
        if target.is_empty() || target == DEFAULT_SCOPE_KEY {
            return Ok(0);
        }
        let now_iso = Utc::now().to_rfc3339();
        tx.execute(
            "UPDATE offline_outbox
             SET scope_key = ?1, updated_at = ?2
             WHERE scope_key = ?3 AND status != 'synced'",
            params![target, now_iso, DEFAULT_SCOPE_KEY],
        )
        .map_err(|err| format!("Gagal mengadopsi outbox default ke scope '{target}': {err}"))
    }

    /// Migrates non-synced outbox rows created while unpaired (`scope_key = 'default'`)
    /// into the newly paired `target_scope_key` inside an atomic `BEGIN IMMEDIATE` transaction.
    pub fn adopt_default_outbox_to_scope(&self, target_scope_key: &str) -> Result<usize, String> {
        let mut adopted = 0usize;
        self.db.with_tx(|tx| {
            adopted = Self::adopt_default_outbox_to_scope_in_tx(tx, target_scope_key)
                .map_err(to_sqlite_err)?;
            Ok(())
        })?;
        Ok(adopted)
    }

    /// Deactivates all local scopes (`is_active = 0`) and clears cached PII/catalog/settings tables
    /// (`local_customers`, `local_products`, `local_discounts`, `local_loyalty_program`,
    /// `local_store_settings`, and scope user metadata) inside `BEGIN IMMEDIATE`,
    /// strictly preserving all `offline_outbox` rows so no offline sales are ever lost.
    pub fn clear_active_scope_and_pii(&self) -> Result<(), String> {
        self.db.with_tx(|tx| {
            tx.execute("DELETE FROM local_products", [])?;
            tx.execute("DELETE FROM local_discounts", [])?;
            tx.execute("DELETE FROM local_customers", [])?;
            tx.execute("DELETE FROM local_loyalty_program", [])?;
            tx.execute("DELETE FROM local_store_settings", [])?;
            tx.execute(
                "UPDATE local_scopes
                 SET is_active = 0,
                     user_id = '',
                     username = '',
                     full_name = '',
                     user_role = 'cashier',
                     user_email = NULL,
                     plan_tier = NULL,
                     plan_label = NULL,
                     subscription_state = NULL,
                     last_synced_at = NULL",
                [],
            )?;
            Ok(())
        })
    }

    /// Clears all cached catalog, discounts, customers, loyalty settings, store settings,
    /// and scopes inside `BEGIN IMMEDIATE`, strictly preserving all `offline_outbox` rows.
    pub fn clear_catalog_preserve_outbox(&self) -> Result<(), String> {
        self.db.with_tx(|tx| {
            tx.execute("DELETE FROM local_products", [])?;
            tx.execute("DELETE FROM local_discounts", [])?;
            tx.execute("DELETE FROM local_customers", [])?;
            tx.execute("DELETE FROM local_loyalty_program", [])?;
            tx.execute("DELETE FROM local_store_settings", [])?;
            tx.execute("DELETE FROM local_scopes", [])?;
            Ok(())
        })
    }
}

pub fn generate_offline_receipt_code() -> String {
    let wib = FixedOffset::east_opt(WIB_OFFSET_SECONDS).unwrap();
    let now_wib = Utc::now().with_timezone(&wib);
    let uuid_bytes = Uuid::new_v4();
    let raw = uuid_bytes.as_bytes();
    let suffix = u16::from_be_bytes([raw[0], raw[1]]);
    format!("OFF-{}-{suffix:04X}", now_wib.format("%y%m%d"))
}

fn collect_pending_catalog_quantities(
    tx: &Transaction<'_>,
    scope_key: &str,
) -> Result<HashMap<String, i64>, String> {
    let mut stmt = tx
        .prepare(
            "SELECT payload_json
             FROM offline_outbox
             WHERE scope_key = ?1 AND status IN ('queued', 'syncing', 'conflict')",
        )
        .map_err(|err| format!("Gagal membaca antrean outbox tertunda: {err}"))?;

    let rows = stmt
        .query_map(params![scope_key], |row| row.get::<_, String>(0))
        .map_err(|err| format!("Gagal iterasi antrean outbox tertunda: {err}"))?;

    let mut totals: HashMap<String, i64> = HashMap::new();
    for row in rows {
        let payload_json = row.map_err(|err| format!("Gagal membaca payload outbox: {err}"))?;
        if let Ok(payload) = serde_json::from_str::<OutboxSalePayload>(&payload_json) {
            for item in payload.items {
                if item.is_manual {
                    continue;
                }
                if let Some(pid) = item
                    .product_id
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                {
                    let qty = item.quantity.round().max(0.0) as i64;
                    if qty > 0 {
                        *totals.entry(pid.to_string()).or_insert(0) += qty;
                    }
                }
            }
        }
    }
    Ok(totals)
}

fn compute_max_offline_discount_in_tx(
    tx: &Transaction<'_>,
    scope_key: &str,
    total_amount: f64,
) -> Result<f64, String> {
    if total_amount <= 0.0 {
        return Ok(0.0);
    }

    let pct_cap =
        ((total_amount * MAX_OFFLINE_MANUAL_DISCOUNT_PCT / PERCENT_DIVISOR) * 100.0).round()
            / 100.0;
    let mut max_allowed = pct_cap;

    let mut stmt = tx
        .prepare(
            "SELECT value_type, discount_value, min_purchase_amount
             FROM local_discounts
             WHERE scope_key = ?1 AND is_active = 1 AND discount_type = 'global'",
        )
        .map_err(|err| format!("Gagal membaca promo global lokal: {err}"))?;

    let rows = stmt
        .query_map(params![scope_key], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, f64>(1)?,
                row.get::<_, f64>(2)?,
            ))
        })
        .map_err(|err| format!("Gagal memproses promo global lokal: {err}"))?;

    for row in rows {
        let (value_type, discount_value, min_purchase) =
            row.map_err(|err| format!("Gagal membaca baris diskon lokal: {err}"))?;
        if min_purchase > total_amount {
            continue;
        }
        let promo_amt = if value_type == "percentage" {
            ((total_amount * discount_value / PERCENT_DIVISOR) * 100.0).round() / 100.0
        } else {
            discount_value
        };
        if promo_amt > max_allowed {
            max_allowed = promo_amt;
        }
    }

    Ok(max_allowed.min(total_amount))
}

fn format_stock_qty(val: f64) -> String {
    if (val - val.round()).abs() < 1e-6 {
        format!("{}", val.round() as i64)
    } else {
        format!("{val:.2}")
    }
}

fn escape_sqlite_like(input: &str) -> String {
    input
        .replace('\\', "\\\\")
        .replace('%', "\\%")
        .replace('_', "\\_")
}

fn to_sqlite_err(msg: String) -> rusqlite::Error {
    rusqlite::Error::ToSqlConversionFailure(Box::new(std::io::Error::new(
        std::io::ErrorKind::InvalidInput,
        msg,
    )))
}

fn fetch_scope_by_key(
    conn: &rusqlite::Connection,
    scope_key: &str,
) -> rusqlite::Result<Option<LocalScopeRecord>> {
    conn.query_row(
        "SELECT scope_key, tenant_id, outlet_id, tenant_name, outlet_name,
                user_id, username, full_name, user_role, last_synced_at,
                is_active, user_email, plan_tier, plan_label, subscription_state,
                catalog_expected_total, catalog_incomplete
         FROM local_scopes
         WHERE scope_key = ?1",
        params![scope_key],
        row_to_scope,
    )
    .optional()
}

fn row_to_scope(row: &Row<'_>) -> rusqlite::Result<LocalScopeRecord> {
    let is_active_i64: i64 = row.get(10)?;
    let catalog_incomplete_i64: i64 = row.get(16)?;
    Ok(LocalScopeRecord {
        scope_key: row.get(0)?,
        tenant_id: row.get(1)?,
        outlet_id: row.get(2)?,
        tenant_name: row.get(3)?,
        outlet_name: row.get(4)?,
        user_id: row.get(5)?,
        username: row.get(6)?,
        full_name: row.get(7)?,
        user_role: row.get(8)?,
        last_synced_at: row.get(9)?,
        is_active: is_active_i64 != 0,
        user_email: row.get(11)?,
        plan_tier: row.get(12)?,
        plan_label: row.get(13)?,
        subscription_state: row.get(14)?,
        catalog_expected_total: row.get(15)?,
        catalog_incomplete: catalog_incomplete_i64 != 0,
    })
}

fn row_to_product(row: &Row<'_>) -> rusqlite::Result<LocalProductRecord> {
    let tiers_json: String = row.get(9)?;
    let pricing_tiers: Vec<PricingTierDto> = serde_json::from_str(&tiers_json).map_err(|err| {
        rusqlite::Error::FromSqlConversionFailure(9, rusqlite::types::Type::Text, Box::new(err))
    })?;

    let disc_json: Option<String> = row.get(10)?;
    let active_discount: Option<ProductDiscountDto> = match disc_json {
        Some(raw) if !raw.trim().is_empty() => serde_json::from_str(&raw).map_err(|err| {
            rusqlite::Error::FromSqlConversionFailure(
                10,
                rusqlite::types::Type::Text,
                Box::new(err),
            )
        })?,
        _ => None,
    };

    Ok(LocalProductRecord {
        id: row.get(0)?,
        barcode: row.get(1)?,
        name: row.get(2)?,
        category: row.get(3)?,
        unit: row.get(4)?,
        sell_price: row.get(5)?,
        stock_qty: row.get(6)?,
        auto_convert_stock: row.get(7)?,
        effective_stock: row.get(8)?,
        pricing_tiers,
        active_discount,
        updated_at: row.get(11)?,
    })
}

fn row_to_discount(row: &Row<'_>) -> rusqlite::Result<LocalDiscountRecord> {
    let active_i64: i64 = row.get(7)?;
    Ok(LocalDiscountRecord {
        id: row.get(0)?,
        name: row.get(1)?,
        discount_type: row.get(2)?,
        value_type: row.get(3)?,
        discount_value: row.get(4)?,
        min_purchase_amount: row.get(5)?,
        product_id: row.get(6)?,
        is_active: active_i64 != 0,
    })
}

fn row_to_customer(row: &Row<'_>) -> rusqlite::Result<LocalCustomerRecord> {
    Ok(LocalCustomerRecord {
        id: row.get(0)?,
        name: row.get(1)?,
        phone: row.get(2)?,
        phone_normalized: row.get(3)?,
        stamp_balance: row.get(4)?,
        lifetime_stamps: row.get(5)?,
        total_visits: row.get(6)?,
        updated_at: row.get(7)?,
    })
}

fn row_to_loyalty_program(row: &Row<'_>) -> rusqlite::Result<LocalLoyaltyProgramRecord> {
    let enabled_i64: i64 = row.get(0)?;
    let earn_i64: i64 = row.get(5)?;
    Ok(LocalLoyaltyProgramRecord {
        enabled: enabled_i64 != 0,
        program_name: row.get(1)?,
        stamps_target: row.get(2)?,
        min_spend_per_stamp: row.get(3)?,
        reward_discount_amount: row.get(4)?,
        earn_on_redemption: earn_i64 != 0,
        updated_at: row.get(6)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_catalog() -> OfflineCatalogStore {
        let db = SqliteWalDb::open_in_memory().expect("in-memory sqlite");
        let outbox = OutboxStore::new(db.clone());
        OfflineCatalogStore::new(db, outbox)
    }

    fn sample_scope() -> LocalScopeInput {
        LocalScopeInput {
            scope_key: "t1:o1".to_string(),
            tenant_id: "t1".to_string(),
            outlet_id: "o1".to_string(),
            tenant_name: "Toko Rafilah".to_string(),
            outlet_name: "Pusat".to_string(),
            user_id: "u1".to_string(),
            username: "kasir1".to_string(),
            full_name: "Kasir Satu".to_string(),
            user_role: "cashier".to_string(),
            last_synced_at: None,
            is_active: true,
            user_email: Some("kasir1@rafi.test".to_string()),
            plan_tier: Some("pro".to_string()),
            plan_label: Some("Pro".to_string()),
            subscription_state: Some("active".to_string()),
            catalog_expected_total: None,
            catalog_incomplete: false,
        }
    }

    fn sample_product(id: &str, barcode: &str, name: &str, stock: i64) -> LocalProductInput {
        LocalProductInput {
            id: id.to_string(),
            barcode: barcode.to_string(),
            name: name.to_string(),
            category: "Minuman".to_string(),
            unit: "pcs".to_string(),
            sell_price: "10000".to_string(),
            stock_qty: stock.to_string(),
            auto_convert_stock: 0,
            effective_stock: stock,
            pricing_tiers: vec![PricingTierDto {
                id: Some("tier-1".to_string()),
                product_id: Some(id.to_string()),
                min_qty: 3.0,
                tier_price: 9000.0,
                name: "Grosir 3+".to_string(),
            }],
            active_discount: None,
            updated_at: None,
        }
    }

    #[test]
    fn bootstrap_supports_unpaired_default_and_paired_scope() {
        let store = test_catalog();
        let boot_unpaired = store.get_bootstrap(None, false).unwrap();
        assert!(!boot_unpaired.paired);
        assert!(!boot_unpaired.has_sync_session);
        assert!(boot_unpaired.active_scope.is_none());
        assert_eq!(boot_unpaired.outbox_summary.scope_key, "default");

        let prod_id = Uuid::new_v4().to_string();
        let cached = store
            .cache_snapshot(
                sample_scope(),
                vec![sample_product(&prod_id, "8991001", "Kopi Susu", 15)],
                vec![],
                Some(r#"{"store_name":"Warung Rafilah","receipt_paper_width":58}"#.to_string()),
            )
            .unwrap();
        assert_eq!(cached, 1);

        let boot_paired = store.get_bootstrap(None, true).unwrap();
        assert!(boot_paired.paired);
        assert!(boot_paired.has_sync_session);
        assert_eq!(boot_paired.products_count, 1);
        assert_eq!(
            boot_paired
                .store_settings
                .as_ref()
                .and_then(|v| v.get("store_name"))
                .and_then(|v| v.as_str()),
            Some("Warung Rafilah")
        );
    }

    #[test]
    fn checkout_cash_atomically_decrements_effective_stock_and_enqueues_outbox() {
        let store = test_catalog();
        let prod_id = Uuid::new_v4().to_string();
        store
            .cache_snapshot(
                sample_scope(),
                vec![sample_product(&prod_id, "8991001", "Kopi Susu", 5)],
                vec![],
                None,
            )
            .unwrap();

        let cust_id = Uuid::new_v4().to_string();
        let res = store
            .checkout_cash(OfflineCashCheckoutInput {
                scope_key: "t1:o1".to_string(),
                checkout_key: None,
                offline_receipt_code: None,
                cashier_name: "Kasir Satu".to_string(),
                total_amount: 30_000.0,
                discount: 0.0,
                payment_received: 50_000.0,
                change_given: 20_000.0,
                items: vec![OutboxSaleItemPayload {
                    product_id: Some(prod_id.clone()),
                    is_manual: false,
                    custom_name: None,
                    quantity: 3.0,
                    unit_price: 10_000.0,
                    subtotal: 30_000.0,
                    barcode: Some("8991001".to_string()),
                    name: Some("Kopi Susu".to_string()),
                }],
                customer_id: Some(cust_id.clone()),
                redeem_loyalty_reward: false,
            })
            .expect("checkout should succeed");

        assert_eq!(res.entry.status, OutboxStatus::Queued);
        assert_eq!(res.entry.payload.payment_method, "CASH");
        assert_eq!(res.entry.payload.customer_id.as_deref(), Some(cust_id.as_str()));
        assert!(!res.entry.payload.redeem_loyalty_reward);
        assert_eq!(res.updated_stocks.len(), 1);
        assert_eq!(res.updated_stocks[0].effective_stock, 2);

        let lookup = store.lookup_barcode("t1:o1", "8991001").unwrap().unwrap();
        assert_eq!(lookup.effective_stock, 2);
        assert_eq!(lookup.stock_qty, "2");

        let overflow = store.checkout_cash(OfflineCashCheckoutInput {
            scope_key: "t1:o1".to_string(),
            checkout_key: None,
            offline_receipt_code: None,
            cashier_name: "Kasir Satu".to_string(),
            total_amount: 30_000.0,
            discount: 0.0,
            payment_received: 30_000.0,
            change_given: 0.0,
            items: vec![OutboxSaleItemPayload {
                product_id: Some(prod_id.clone()),
                is_manual: false,
                custom_name: None,
                quantity: 3.0,
                unit_price: 10_000.0,
                subtotal: 30_000.0,
                barcode: Some("8991001".to_string()),
                name: Some("Kopi Susu".to_string()),
            }],
            customer_id: None,
            redeem_loyalty_reward: false,
        });
        assert!(overflow.is_err());
        assert_eq!(store.outbox().summary("t1:o1").unwrap().queued_count, 1);
        assert_eq!(
            store
                .lookup_barcode("t1:o1", "8991001")
                .unwrap()
                .unwrap()
                .effective_stock,
            2
        );
    }

    #[test]
    fn checkout_cash_rejects_loyalty_redemption_offline() {
        let store = test_catalog();
        let prod_id = Uuid::new_v4().to_string();
        store
            .cache_snapshot(
                sample_scope(),
                vec![sample_product(&prod_id, "8991001", "Kopi Susu", 5)],
                vec![],
                None,
            )
            .unwrap();

        let err = store
            .checkout_cash(OfflineCashCheckoutInput {
                scope_key: "t1:o1".to_string(),
                checkout_key: None,
                offline_receipt_code: None,
                cashier_name: "Kasir Satu".to_string(),
                total_amount: 10_000.0,
                discount: 0.0,
                payment_received: 10_000.0,
                change_given: 0.0,
                items: vec![OutboxSaleItemPayload {
                    product_id: Some(prod_id.clone()),
                    is_manual: false,
                    custom_name: None,
                    quantity: 1.0,
                    unit_price: 10_000.0,
                    subtotal: 10_000.0,
                    barcode: Some("8991001".to_string()),
                    name: Some("Kopi Susu".to_string()),
                }],
                customer_id: Some(Uuid::new_v4().to_string()),
                redeem_loyalty_reward: true,
            })
            .unwrap_err();
        assert!(err.contains("hanya tersedia saat online"));
        // Stock must be untouched
        assert_eq!(
            store
                .lookup_barcode("t1:o1", "8991001")
                .unwrap()
                .unwrap()
                .effective_stock,
            5
        );
    }

    #[test]
    fn enforces_25_percent_offline_discount_cap_unless_global_promo_covers_it() {
        let store = test_catalog();
        let prod_id = Uuid::new_v4().to_string();
        store
            .cache_snapshot(
                sample_scope(),
                vec![sample_product(&prod_id, "8991001", "Kopi Susu", 10)],
                vec![],
                None,
            )
            .unwrap();

        let rejected = store.checkout_cash(OfflineCashCheckoutInput {
            scope_key: "t1:o1".to_string(),
            checkout_key: None,
            offline_receipt_code: None,
            cashier_name: "Kasir".to_string(),
            total_amount: 10_000.0,
            discount: 3_000.0,
            payment_received: 7_000.0,
            change_given: 0.0,
            items: vec![OutboxSaleItemPayload {
                product_id: Some(prod_id.clone()),
                is_manual: false,
                custom_name: None,
                quantity: 1.0,
                unit_price: 10_000.0,
                subtotal: 10_000.0,
                barcode: Some("8991001".to_string()),
                name: Some("Kopi Susu".to_string()),
            }],
            customer_id: None,
            redeem_loyalty_reward: false,
        });
        assert!(rejected.is_err());

        store
            .cache_snapshot(
                sample_scope(),
                vec![sample_product(&prod_id, "8991001", "Kopi Susu", 10)],
                vec![LocalDiscountInput {
                    id: Uuid::new_v4().to_string(),
                    name: "Promo Grand Opening".to_string(),
                    discount_type: "global".to_string(),
                    value_type: "percentage".to_string(),
                    discount_value: 40.0,
                    min_purchase_amount: 5_000.0,
                    product_id: None,
                    is_active: true,
                }],
                None,
            )
            .unwrap();

        let allowed = store.checkout_cash(OfflineCashCheckoutInput {
            scope_key: "t1:o1".to_string(),
            checkout_key: None,
            offline_receipt_code: None,
            cashier_name: "Kasir".to_string(),
            total_amount: 10_000.0,
            discount: 3_000.0,
            payment_received: 7_000.0,
            change_given: 0.0,
            items: vec![OutboxSaleItemPayload {
                product_id: Some(prod_id),
                is_manual: false,
                custom_name: None,
                quantity: 1.0,
                unit_price: 10_000.0,
                subtotal: 10_000.0,
                barcode: Some("8991001".to_string()),
                name: Some("Kopi Susu".to_string()),
            }],
            customer_id: None,
            redeem_loyalty_reward: false,
        });
        assert!(allowed.is_ok());
    }

    #[test]
    fn allows_manual_item_checkout_in_unpaired_default_scope() {
        let store = test_catalog();
        let res = store
            .checkout_cash(OfflineCashCheckoutInput {
                scope_key: DEFAULT_SCOPE_KEY.to_string(),
                checkout_key: None,
                offline_receipt_code: None,
                cashier_name: "Kasir Cold Start".to_string(),
                total_amount: 15_000.0,
                discount: 0.0,
                payment_received: 20_000.0,
                change_given: 5_000.0,
                items: vec![OutboxSaleItemPayload {
                    product_id: None,
                    is_manual: true,
                    custom_name: Some("Es Teh Jumbo".to_string()),
                    quantity: 3.0,
                    unit_price: 5_000.0,
                    subtotal: 15_000.0,
                    barcode: None,
                    name: Some("Es Teh Jumbo".to_string()),
                }],
                customer_id: None,
                redeem_loyalty_reward: false,
            })
            .expect("manual item in unpaired scope should succeed");

        assert!(res.updated_stocks.is_empty());
        assert_eq!(res.entry.scope_key, "default");
        assert_eq!(res.entry.status, OutboxStatus::Queued);
    }

    #[test]
    fn cache_snapshot_subtracts_pending_outbox_quantities_clamped_at_zero() {
        let store = test_catalog();
        let prod_id = Uuid::new_v4().to_string();
        store
            .cache_snapshot(
                sample_scope(),
                vec![sample_product(&prod_id, "8991001", "Kopi Susu", 10)],
                vec![],
                None,
            )
            .unwrap();

        store
            .checkout_cash(OfflineCashCheckoutInput {
                scope_key: "t1:o1".to_string(),
                checkout_key: None,
                offline_receipt_code: None,
                cashier_name: "Kasir".to_string(),
                total_amount: 40_000.0,
                discount: 0.0,
                payment_received: 40_000.0,
                change_given: 0.0,
                items: vec![OutboxSaleItemPayload {
                    product_id: Some(prod_id.clone()),
                    is_manual: false,
                    custom_name: None,
                    quantity: 4.0,
                    unit_price: 10_000.0,
                    subtotal: 40_000.0,
                    barcode: Some("8991001".to_string()),
                    name: Some("Kopi Susu".to_string()),
                }],
                customer_id: None,
                redeem_loyalty_reward: false,
            })
            .unwrap();

        store
            .cache_snapshot(
                sample_scope(),
                vec![sample_product(&prod_id, "8991001", "Kopi Susu", 3)],
                vec![],
                None,
            )
            .unwrap();

        let item = store.lookup_barcode("t1:o1", "8991001").unwrap().unwrap();
        assert_eq!(item.effective_stock, 0);
        assert_eq!(item.stock_qty, "0");
    }

    #[test]
    fn checkout_cash_retry_with_same_checkout_key_is_idempotent_without_double_decrement() {
        let store = test_catalog();
        let prod_id = Uuid::new_v4().to_string();
        store
            .cache_snapshot(
                sample_scope(),
                vec![sample_product(&prod_id, "8991001", "Kopi Susu", 5)],
                vec![],
                None,
            )
            .unwrap();

        let stable_key = Uuid::new_v4().to_string();
        let input = OfflineCashCheckoutInput {
            scope_key: "t1:o1".to_string(),
            checkout_key: Some(stable_key.clone()),
            offline_receipt_code: Some("OFF-261221-1111".to_string()),
            cashier_name: "Kasir".to_string(),
            total_amount: 30_000.0,
            discount: 0.0,
            payment_received: 30_000.0,
            change_given: 0.0,
            items: vec![OutboxSaleItemPayload {
                product_id: Some(prod_id.clone()),
                is_manual: false,
                custom_name: None,
                quantity: 3.0,
                unit_price: 10_000.0,
                subtotal: 30_000.0,
                barcode: Some("8991001".to_string()),
                name: Some("Kopi Susu".to_string()),
            }],
            customer_id: None,
            redeem_loyalty_reward: false,
        };

        let first = store.checkout_cash(input.clone()).expect("first checkout");
        assert_eq!(first.updated_stocks[0].effective_stock, 2);

        let second = store.checkout_cash(input).expect("idempotent retry");
        assert_eq!(second.entry.checkout_key, first.entry.checkout_key);
        assert!(second.updated_stocks.is_empty());

        let prod = store.lookup_barcode("t1:o1", "8991001").unwrap().unwrap();
        assert_eq!(prod.effective_stock, 2);
        assert_eq!(prod.stock_qty, "2");
        assert_eq!(store.outbox().summary("t1:o1").unwrap().queued_count, 1);

        let mismatched = store.checkout_cash(OfflineCashCheckoutInput {
            scope_key: "t1:o1".to_string(),
            checkout_key: Some(stable_key),
            offline_receipt_code: Some("OFF-261221-1111".to_string()),
            cashier_name: "Kasir".to_string(),
            total_amount: 40_000.0,
            discount: 0.0,
            payment_received: 40_000.0,
            change_given: 0.0,
            items: vec![OutboxSaleItemPayload {
                product_id: Some(prod_id),
                is_manual: false,
                custom_name: None,
                quantity: 4.0,
                unit_price: 10_000.0,
                subtotal: 40_000.0,
                barcode: Some("8991001".to_string()),
                name: Some("Kopi Susu".to_string()),
            }],
            customer_id: None,
            redeem_loyalty_reward: false,
        });
        assert!(mismatched.is_err());
        assert_eq!(
            store
                .lookup_barcode("t1:o1", "8991001")
                .unwrap()
                .unwrap()
                .effective_stock,
            2
        );
    }

    #[test]
    fn rejects_fractional_or_oversized_quantity_on_manual_items() {
        let store = test_catalog();
        for bad_qty in [1.5, 0.25, 10_001.0] {
            let res = store.checkout_cash(OfflineCashCheckoutInput {
                scope_key: DEFAULT_SCOPE_KEY.to_string(),
                checkout_key: None,
                offline_receipt_code: None,
                cashier_name: "Kasir".to_string(),
                total_amount: 5_000.0,
                discount: 0.0,
                payment_received: 5_000.0,
                change_given: 0.0,
                items: vec![OutboxSaleItemPayload {
                    product_id: None,
                    is_manual: true,
                    custom_name: Some("Item Manual".to_string()),
                    quantity: bad_qty,
                    unit_price: 5_000.0 / bad_qty,
                    subtotal: 5_000.0,
                    barcode: None,
                    name: Some("Item Manual".to_string()),
                }],
                customer_id: None,
                redeem_loyalty_reward: false,
            });
            assert!(res.is_err(), "quantity {bad_qty} must be rejected");
        }
    }

    #[test]
    fn caches_and_queries_loyalty_customers_and_wipes_pii_on_logout() {
        let store = test_catalog();
        let cust_id = Uuid::new_v4().to_string();
        store
            .cache_full_snapshot(
                sample_scope(),
                vec![],
                vec![],
                vec![LocalCustomerInput {
                    id: cust_id.clone(),
                    name: "Bu Sari".to_string(),
                    phone: "0812-3456-7890".to_string(),
                    phone_normalized: "6281234567890".to_string(),
                    stamp_balance: 7,
                    lifetime_stamps: 17,
                    total_visits: 9,
                    updated_at: None,
                }],
                Some(LocalLoyaltyProgramInput {
                    enabled: true,
                    program_name: "Kartu Stempel Rafilah".to_string(),
                    stamps_target: 10,
                    min_spend_per_stamp: 15_000.0,
                    reward_discount_amount: 10_000.0,
                    earn_on_redemption: false,
                    updated_at: None,
                }),
                None,
            )
            .unwrap();

        let by_name = store.search_customers("t1:o1", "sari", None).unwrap();
        assert_eq!(by_name.len(), 1);
        assert_eq!(by_name[0].stamp_balance, 7);

        let by_phone = store.search_customers("t1:o1", "7890", None).unwrap();
        assert_eq!(by_phone.len(), 1);
        assert_eq!(by_phone[0].id, cust_id);

        let prog = store.get_loyalty_program("t1:o1").unwrap().unwrap();
        assert!(prog.enabled);
        assert_eq!(prog.program_name, "Kartu Stempel Rafilah");
        assert_eq!(prog.stamps_target, 10);

        // Enqueue an outbox sale before wiping
        store
            .checkout_cash(OfflineCashCheckoutInput {
                scope_key: "t1:o1".to_string(),
                checkout_key: None,
                offline_receipt_code: None,
                cashier_name: "Kasir".to_string(),
                total_amount: 15_000.0,
                discount: 0.0,
                payment_received: 20_000.0,
                change_given: 5_000.0,
                items: vec![OutboxSaleItemPayload {
                    product_id: None,
                    is_manual: true,
                    custom_name: Some("Beras 1kg".to_string()),
                    quantity: 1.0,
                    unit_price: 15_000.0,
                    subtotal: 15_000.0,
                    barcode: None,
                    name: Some("Beras 1kg".to_string()),
                }],
                customer_id: Some(cust_id),
                redeem_loyalty_reward: false,
            })
            .unwrap();

        // Logout PII wipe clears customers & loyalty program but keeps outbox!
        store.clear_catalog_preserve_outbox().unwrap();
        assert!(store.search_customers("t1:o1", "", None).unwrap().is_empty());
        assert!(store.get_loyalty_program("t1:o1").unwrap().is_none());
        assert_eq!(store.outbox().summary("t1:o1").unwrap().queued_count, 1);
    }

    #[test]
    fn aggregates_local_daily_report_in_wib() {
        let store = test_catalog();
        // 2026-12-21T18:30:00Z = 2026-12-22 01:30:00 WIB (next WIB day!)
        // 2026-12-21T10:00:00Z = 2026-12-21 17:00:00 WIB (same WIB day)
        let k1 = Uuid::new_v4().to_string();
        let k2 = Uuid::new_v4().to_string();

        for (key, ts, total, disc) in [
            (&k1, "2026-12-21T10:00:00Z", 25_000.0, 5_000.0),
            (&k2, "2026-12-21T18:30:00Z", 50_000.0, 0.0),
        ] {
            store
                .outbox()
                .enqueue(OutboxEnqueueInput {
                    checkout_key: key.clone(),
                    scope_key: "t1:o1".to_string(),
                    offline_receipt_code: "OFF-TEST".to_string(),
                    created_at: ts.to_string(),
                    payload: OutboxSalePayload {
                        checkout_key: key.clone(),
                        total_amount: total,
                        discount: disc,
                        payment_method: "CASH".to_string(),
                        payment_received: total - disc,
                        change_given: 0.0,
                        items: vec![OutboxSaleItemPayload {
                            product_id: None,
                            is_manual: true,
                            custom_name: Some("Manual".to_string()),
                            quantity: 1.0,
                            unit_price: total,
                            subtotal: total,
                            barcode: None,
                            name: Some("Manual".to_string()),
                        }],
                        customer_id: None,
                        redeem_loyalty_reward: false,
                    },
                    receipt_snapshot: OutboxReceiptSnapshot {
                        cashier: "Kasir".to_string(),
                        items: vec![],
                        total: total - disc,
                        discount: disc,
                        payment_received: total - disc,
                        change: 0.0,
                    },
                })
                .unwrap();
        }

        let report = store
            .get_local_daily_report_for_date("t1:o1", "2026-12-21")
            .unwrap();
        assert_eq!(report.tx_count, 1);
        assert_eq!(report.total_cash_sales, 20_000.0);
        assert_eq!(report.total_discount, 5_000.0);
        assert_eq!(report.queued_count, 1);
        assert_eq!(report.transactions[0].checkout_key, k1);
    }

    #[test]
    fn replace_snapshot_adopts_default_outbox_and_marks_single_active_scope() {
        let store = test_catalog();
        // Queue a manual sale under "default" scope before pairing
        let pre = store
            .checkout_cash(OfflineCashCheckoutInput {
                scope_key: DEFAULT_SCOPE_KEY.to_string(),
                checkout_key: None,
                offline_receipt_code: None,
                cashier_name: "Kasir".to_string(),
                total_amount: 10_000.0,
                discount: 0.0,
                payment_received: 10_000.0,
                change_given: 0.0,
                items: vec![OutboxSaleItemPayload {
                    product_id: None,
                    is_manual: true,
                    custom_name: Some("Teh Manis".to_string()),
                    quantity: 1.0,
                    unit_price: 10_000.0,
                    subtotal: 10_000.0,
                    barcode: None,
                    name: Some("Teh Manis".to_string()),
                }],
                customer_id: None,
                redeem_loyalty_reward: false,
            })
            .unwrap();

        let scope1 = sample_scope();
        store
            .cache_snapshot(scope1, vec![], vec![], None)
            .expect("cache scope1");

        // Default outbox row must have been adopted atomically inside replace_snapshot_full_in_tx
        assert_eq!(store.outbox().summary(DEFAULT_SCOPE_KEY).unwrap().queued_count, 0);
        let adopted = store.outbox().list_sales("t1:o1", false).unwrap();
        assert_eq!(adopted.len(), 1);
        assert_eq!(adopted[0].checkout_key, pre.entry.checkout_key);

        // Cache a second scope with OLDER last_synced_at; it must become the active scope
        let scope2 = LocalScopeInput {
            scope_key: "t2:o2".to_string(),
            tenant_id: "t2".to_string(),
            outlet_id: "o2".to_string(),
            tenant_name: "Toko Dua".to_string(),
            outlet_name: "Cabang".to_string(),
            user_id: "u2".to_string(),
            username: "kasir2".to_string(),
            full_name: "Kasir Dua".to_string(),
            user_role: "owner".to_string(),
            last_synced_at: Some("2025-01-01T00:00:00Z".to_string()),
            is_active: true,
            user_email: Some("owner@dua.test".to_string()),
            plan_tier: Some("enterprise".to_string()),
            plan_label: Some("Enterprise".to_string()),
            subscription_state: Some("trial".to_string()),
            catalog_expected_total: None,
            catalog_incomplete: false,
        };
        store
            .cache_snapshot(scope2, vec![], vec![], None)
            .expect("cache scope2");

        let boot = store.get_bootstrap(None, true).unwrap();
        let active = boot.active_scope.expect("active scope");
        assert_eq!(active.scope_key, "t2:o2");
        assert!(active.is_active);
        assert_eq!(active.user_email.as_deref(), Some("owner@dua.test"));
        assert_eq!(active.plan_label.as_deref(), Some("Enterprise"));
        assert_eq!(active.subscription_state.as_deref(), Some("trial"));

        // Verify previous scope was deactivated
        let old_is_active: i64 = store
            .db()
            .with_conn(|conn| {
                conn.query_row(
                    "SELECT is_active FROM local_scopes WHERE scope_key = 't1:o1'",
                    [],
                    |r| r.get(0),
                )
            })
            .unwrap();
        assert_eq!(old_is_active, 0);

        // Verify total_pending_outbox_all_scopes counts across BOTH t1:o1 and t2:o2
        store
            .checkout_cash(OfflineCashCheckoutInput {
                scope_key: "t2:o2".to_string(),
                checkout_key: None,
                offline_receipt_code: None,
                cashier_name: "Kasir Dua".to_string(),
                total_amount: 5_000.0,
                discount: 0.0,
                payment_received: 5_000.0,
                change_given: 0.0,
                items: vec![OutboxSaleItemPayload {
                    product_id: None,
                    is_manual: true,
                    custom_name: Some("Kerupuk".to_string()),
                    quantity: 1.0,
                    unit_price: 5_000.0,
                    subtotal: 5_000.0,
                    barcode: None,
                    name: Some("Kerupuk".to_string()),
                }],
                customer_id: None,
                redeem_loyalty_reward: false,
            })
            .unwrap();

        let boot_multi = store.get_bootstrap(None, true).unwrap();
        assert_eq!(boot_multi.outbox_summary.scope_key, "t2:o2");
        assert_eq!(boot_multi.outbox_summary.queued_count, 1);
        assert_eq!(boot_multi.total_pending_outbox_all_scopes, 2);
    }

    #[test]
    fn clear_active_scope_and_pii_deactivates_scopes_wipes_pii_and_preserves_outbox() {
        let store = test_catalog();
        let prod_id = Uuid::new_v4().to_string();
        let cust_id = Uuid::new_v4().to_string();
        store
            .cache_full_snapshot(
                sample_scope(),
                vec![sample_product(&prod_id, "8991001", "Kopi", 10)],
                vec![],
                vec![LocalCustomerInput {
                    id: cust_id,
                    name: "Bu Siti".to_string(),
                    phone: "081299990000".to_string(),
                    phone_normalized: "6281299990000".to_string(),
                    stamp_balance: 5,
                    lifetime_stamps: 5,
                    total_visits: 2,
                    updated_at: None,
                }],
                None,
                Some(r#"{"store_name":"Toko Rafilah"}"#.to_string()),
            )
            .unwrap();

        store
            .checkout_cash(OfflineCashCheckoutInput {
                scope_key: "t1:o1".to_string(),
                checkout_key: None,
                offline_receipt_code: None,
                cashier_name: "Kasir".to_string(),
                total_amount: 10_000.0,
                discount: 0.0,
                payment_received: 10_000.0,
                change_given: 0.0,
                items: vec![OutboxSaleItemPayload {
                    product_id: Some(prod_id),
                    is_manual: false,
                    custom_name: None,
                    quantity: 1.0,
                    unit_price: 10_000.0,
                    subtotal: 10_000.0,
                    barcode: Some("8991001".to_string()),
                    name: Some("Kopi".to_string()),
                }],
                customer_id: None,
                redeem_loyalty_reward: false,
            })
            .unwrap();

        store.clear_active_scope_and_pii().unwrap();

        // Products, customers, settings wiped; scope deactivated & user PII cleared
        assert!(store.search_products("t1:o1", "", None).unwrap().is_empty());
        assert!(store.search_customers("t1:o1", "", None).unwrap().is_empty());

        let (is_active, user_id, user_email): (i64, String, Option<String>) = store
            .db()
            .with_conn(|conn| {
                conn.query_row(
                    "SELECT is_active, user_id, user_email FROM local_scopes WHERE scope_key = 't1:o1'",
                    [],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )
            })
            .unwrap();
        assert_eq!(is_active, 0);
        assert!(user_id.is_empty());
        assert!(user_email.is_none());

        // Bootstrap reports unpaired, yet total_pending_outbox_all_scopes preserves the offline sale!
        let boot = store.get_bootstrap(None, false).unwrap();
        assert!(!boot.paired);
        assert!(boot.active_scope.is_none());
        assert_eq!(boot.total_pending_outbox_all_scopes, 1);
        assert_eq!(store.outbox().count_pending_all_scopes().unwrap(), 1);
    }
}
