//! Domain DTOs and API envelopes ported from `types/api.ts`, `types/pos.ts`, `lib/rbac.ts`, and `lib/audit-logger.ts`.

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// RBAC role from `core.users.role` (`lib/rbac.ts:3`).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum UserRole {
    Owner,
    Cashier,
    AgentOperator,
}

impl UserRole {
    /// Parse a header or database role string.
    pub fn parse(raw: &str) -> Option<Self> {
        match raw {
            "owner" => Some(Self::Owner),
            "cashier" => Some(Self::Cashier),
            "agent_operator" => Some(Self::AgentOperator),
            _ => None,
        }
    }

    /// Canonical wire/database string value.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Owner => "owner",
            Self::Cashier => "cashier",
            Self::AgentOperator => "agent_operator",
        }
    }
}

/// Standard API error payload `{ error: { code, message } }`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ApiErrorBody {
    pub code: String,
    pub message: String,
}

/// Standard API error JSON envelope.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ApiErrorEnvelope {
    pub error: ApiErrorBody,
}

impl ApiErrorEnvelope {
    /// Construct a new error envelope with exact code and message.
    pub fn new(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            error: ApiErrorBody {
                code: code.into(),
                message: message.into(),
            },
        }
    }
}

/// Audit event action union (`lib/audit-logger.ts:3`).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AuditAction {
    LoginSuccess,
    LoginFailed,
    Logout,
    ProductCreate,
    ProductUpdate,
    ProductDelete,
    SaleCreate,
    SaleCancel,
    StockAdjust,
    FloatAdjust,
    TransactionCreate,
    TransactionManualConfirm,
    ClosingPerform,
}

impl AuditAction {
    /// Canonical database value for `core.audit_logs.action`.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::LoginSuccess => "login_success",
            Self::LoginFailed => "login_failed",
            Self::Logout => "logout",
            Self::ProductCreate => "product_create",
            Self::ProductUpdate => "product_update",
            Self::ProductDelete => "product_delete",
            Self::SaleCreate => "sale_create",
            Self::SaleCancel => "sale_cancel",
            Self::StockAdjust => "stock_adjust",
            Self::FloatAdjust => "float_adjust",
            Self::TransactionCreate => "transaction_create",
            Self::TransactionManualConfirm => "transaction_manual_confirm",
            Self::ClosingPerform => "closing_perform",
        }
    }
}

/// Audit entry status (`lib/audit-logger.ts:26`).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AuditStatus {
    Success,
    Failed,
}

impl AuditStatus {
    /// Canonical database value for `core.audit_logs.status`.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Success => "success",
            Self::Failed => "failed",
        }
    }
}

/// Session status (`types/api.ts:1`).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SessionStatus {
    Open,
    Closed,
}

/// Open/closed cashier session (`types/api.ts:1`).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct CashSession {
    pub id: String,
    pub cashier_id: String,
    pub opened_at: String,
    pub starting_cash: String,
    pub status: SessionStatus,
}

/// Cashier session history row (`types/api.ts:2`).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionHistory {
    #[serde(flatten)]
    pub session: CashSession,
    pub cashier_name: String,
    pub closed_at: Option<String>,
    pub expected_cash: String,
    pub actual_cash: String,
    pub cash_difference: String,
    pub total_cash_sales: String,
    pub total_qris_sales: String,
    pub total_debt_sales: String,
    pub notes: Option<String>,
}

/// Discount scope (`types/api.ts:3`).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DiscountType {
    Global,
    Product,
}

/// Discount value kind (`types/api.ts:3`).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DiscountValueType {
    Fixed,
    Percentage,
}

/// Discount DTO (`types/api.ts:3`).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Discount {
    pub id: String,
    pub name: String,
    pub discount_type: DiscountType,
    pub value_type: DiscountValueType,
    pub discount_value: f64,
    pub min_purchase_amount: f64,
}

/// Debt ledger row (`types/api.ts:4`).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct DebtEntry {
    pub id: String,
    pub entry_type: String,
    pub amount: String,
    pub balance_after: String,
    pub note: Option<String>,
    pub created_at: String,
    pub created_by_name: Option<String>,
}

/// Customer sale history row (`types/api.ts:5`).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct CustomerSale {
    pub id: String,
    pub transaction_code: String,
    pub total_amount: String,
    pub payment_method: String,
    pub created_at: String,
}

/// Shrinkage summary aggregate (`types/api.ts:6`).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ShrinkageSummary {
    pub movement_type: String,
    pub total_occurrences: i64,
    pub total_qty: f64,
    pub total_loss: Option<f64>,
}

/// Consignment summary aggregate (`types/api.ts:7`).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ConsignmentSummary {
    pub supplier_name: String,
    pub total_sold_qty: f64,
    pub total_unpaid_owed: f64,
    pub total_paid_owed: f64,
}

/// Consignment ledger row (`types/api.ts:8`).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ConsignmentLog {
    pub id: String,
    pub supplier_name: String,
    pub product_name: String,
    pub product_unit: String,
    pub qty_sold: f64,
    pub cost_share: f64,
    pub total_owed: f64,
    pub status: String,
    pub paid_at: Option<String>,
    pub created_at: String,
}

/// Wholesale pricing tier (`types/api.ts:9`).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PricingTier {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub product_id: Option<String>,
    pub min_qty: Value,
    pub tier_price: Value,
    pub name: String,
}

/// Low-stock procurement suggestion (`types/api.ts:10`).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ProcurementItem {
    pub id: String,
    pub name: String,
    pub barcode: String,
    pub stock_qty: f64,
    pub reorder_threshold: f64,
    pub suggested_qty: f64,
    pub cost_price: f64,
    pub estimated_cost: f64,
    pub unit: String,
    pub category: String,
}

/// Product unit conversion mapping (`types/api.ts:11`).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ConversionMap {
    pub id: String,
    pub source_product_id: String,
    pub dest_product_id: String,
    pub source_name: String,
    pub source_barcode: String,
    pub source_unit: String,
    pub source_stock: String,
    pub dest_name: String,
    pub dest_barcode: String,
    pub dest_unit: String,
    pub dest_stock: String,
    pub conversion_ratio: f64,
    pub auto_convert: bool,
}

/// AmarthaFin digital service type (`types/pos.ts:26`).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AgentServiceType {
    EWalletTopup,
    BillPayment,
    QrisDeposit,
    CashWithdrawal,
    Transfer,
}

/// Digital service details embedded in unified cart items (`types/pos.ts:25`).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct DigitalDetails {
    pub service_type: AgentServiceType,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub customer_phone: Option<String>,
    pub amount: f64,
    pub admin_fee: f64,
    pub agent_commission: f64,
}
