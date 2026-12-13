//! Exact Zod v4 (`zod@^4.4.3`) parity port of `lib/validation.ts` and `lib/product-write.ts` (`productFields`).

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

const MAX_PRICE: f64 = 1_000_000_000.0;
const MAX_STOCK: f64 = 1_000_000.0;
const MAX_QTY: f64 = 10_000.0;
const MAX_AGENT_AMOUNT: f64 = 10_000_000.0;
const MAX_AGENT_FEE: f64 = 100_000.0;
const MAX_FLOAT_AMOUNT: f64 = 100_000_000.0;

/// Result envelope matching `validateRequest` (`lib/validation.ts:128`).
#[derive(Clone, Debug, PartialEq)]
pub enum ValidationResult<T> {
    Success(T),
    Error(String),
}

impl<T> ValidationResult<T> {
    /// Convert into `Result<T, String>` for idiomatic `?` chaining.
    pub fn into_result(self) -> Result<T, String> {
        match self {
            Self::Success(v) => Ok(v),
            Self::Error(e) => Err(e),
        }
    }
}

/// Validated login payload (`lib/validation.ts:4`).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct LoginInput {
    pub username: String,
    pub pin: String,
}

/// Validated product create payload (`lib/validation.ts:15`).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ProductCreateInput {
    pub barcode: String,
    pub name: String,
    pub category: Option<String>,
    pub unit: Option<String>,
    pub cost_price: f64,
    pub sell_price: f64,
    pub stock_qty: i64,
    pub reorder_threshold: Option<i64>,
}

/// Validated partial product update payload (`lib/validation.ts:46`).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct ProductUpdateInput {
    pub barcode: Option<String>,
    pub name: Option<String>,
    pub category: Option<String>,
    pub unit: Option<String>,
    pub cost_price: Option<f64>,
    pub sell_price: Option<f64>,
    pub stock_qty: Option<i64>,
    pub reorder_threshold: Option<i64>,
}

/// Validated sale line item (`lib/validation.ts:49`).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SaleItemInput {
    pub product_id: String,
    pub qty: i64,
    pub unit_price: f64,
}

/// Validated sale create payload (`lib/validation.ts:60`).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct CreateSaleInput {
    pub items: Vec<SaleItemInput>,
    pub payment_method: String,
    pub payment_received: Option<f64>,
    pub customer_change: Option<f64>,
}

/// Validated agent transaction payload (`lib/validation.ts:76`).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct AgentTransactionInput {
    pub service_type: String,
    pub provider: String,
    pub customer_phone: Option<String>,
    pub amount: f64,
    pub admin_fee: Option<f64>,
    pub agent_commission: Option<f64>,
}

/// Validated stock adjustment payload (`lib/validation.ts:100`).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct StockAdjustmentInput {
    pub product_id: String,
    pub adjustment_type: String,
    pub qty_change: i64,
    pub note: Option<String>,
}

/// Validated float adjustment payload (`lib/validation.ts:115`).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct FloatAdjustmentInput {
    pub amount: f64,
    pub entry_type: String,
    pub note: Option<String>,
}

/// Validated `productFields` payload (`lib/product-write.ts:4`).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ProductFieldsInput {
    pub barcode: String,
    pub name: String,
    pub category: Option<String>,
    pub unit: Option<String>,
    pub cost_price: f64,
    pub sell_price: f64,
    pub stock_qty: f64,
    pub reorder_threshold: Option<f64>,
    pub is_consignment: Option<bool>,
    pub consignment_supplier_name: Option<String>,
    pub consignment_cost_share: Option<f64>,
    pub nearest_expiry_date: Option<String>,
}

fn zod_type_name(val: Option<&Value>) -> &'static str {
    match val {
        None => "undefined",
        Some(Value::Null) => "null",
        Some(Value::Bool(_)) => "boolean",
        Some(Value::Number(_)) => "number",
        Some(Value::String(_)) => "string",
        Some(Value::Array(_)) => "array",
        Some(Value::Object(_)) => "object",
    }
}

fn expect_object(data: &Value) -> Result<&Map<String, Value>, String> {
    data.as_object().ok_or_else(|| {
        format!(
            "Invalid input: expected object, received {}",
            zod_type_name(Some(data))
        )
    })
}

fn expect_string<'a>(obj: &'a Map<String, Value>, key: &str) -> Result<&'a str, String> {
    let val = obj.get(key);
    val.and_then(Value::as_str).ok_or_else(|| {
        format!(
            "Invalid input: expected string, received {}",
            zod_type_name(val)
        )
    })
}

fn expect_opt_string<'a>(
    obj: &'a Map<String, Value>,
    key: &str,
) -> Result<Option<&'a str>, String> {
    match obj.get(key) {
        None => Ok(None),
        Some(Value::String(s)) => Ok(Some(s.as_str())),
        other => Err(format!(
            "Invalid input: expected string, received {}",
            zod_type_name(other)
        )),
    }
}

fn expect_nullable_opt_string<'a>(
    obj: &'a Map<String, Value>,
    key: &str,
) -> Result<Option<&'a str>, String> {
    match obj.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(s.as_str())),
        other => Err(format!(
            "Invalid input: expected string, received {}",
            zod_type_name(other)
        )),
    }
}

fn expect_number(obj: &Map<String, Value>, key: &str) -> Result<f64, String> {
    let val = obj.get(key);
    let Some(n) = val.and_then(Value::as_f64) else {
        return Err(format!(
            "Invalid input: expected number, received {}",
            zod_type_name(val)
        ));
    };
    if !n.is_finite() {
        return Err("Invalid input: expected number, received number".into());
    }
    Ok(n)
}

fn expect_opt_number(obj: &Map<String, Value>, key: &str) -> Result<Option<f64>, String> {
    match obj.get(key) {
        None => Ok(None),
        Some(_) => expect_number(obj, key).map(Some),
    }
}

fn expect_nullable_opt_number(obj: &Map<String, Value>, key: &str) -> Result<Option<f64>, String> {
    match obj.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(_) => expect_number(obj, key).map(Some),
    }
}

fn expect_nullable_opt_bool(obj: &Map<String, Value>, key: &str) -> Result<Option<bool>, String> {
    match obj.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Bool(b)) => Ok(Some(*b)),
        other => Err(format!(
            "Invalid input: expected boolean, received {}",
            zod_type_name(other)
        )),
    }
}

fn utf16_len(s: &str) -> usize {
    s.encode_utf16().count()
}

fn is_js_whitespace(c: char) -> bool {
    matches!(
        c,
        '\u{0009}'..='\u{000D}'
            | '\u{0020}'
            | '\u{00A0}'
            | '\u{1680}'
            | '\u{2000}'..='\u{200A}'
            | '\u{2028}'
            | '\u{2029}'
            | '\u{202F}'
            | '\u{205F}'
            | '\u{3000}'
            | '\u{FEFF}'
    )
}

fn trim_js(s: &str) -> &str {
    s.trim_matches(is_js_whitespace)
}

/// Zod v4 RFC 9562 UUID validation (version 1..=8 with variant [89abAB], plus nil/max UUIDs).
pub fn is_zod_v4_uuid(s: &str) -> bool {
    let b = s.as_bytes();
    if b.len() != 36 {
        return false;
    }
    if b[8] != b'-' || b[13] != b'-' || b[18] != b'-' || b[23] != b'-' {
        return false;
    }
    if !b
        .iter()
        .enumerate()
        .all(|(i, &c)| matches!(i, 8 | 13 | 18 | 23) || c.is_ascii_hexdigit())
    {
        return false;
    }
    if s == "00000000-0000-0000-0000-000000000000"
        || s.eq_ignore_ascii_case("ffffffff-ffff-ffff-ffff-ffffffffffff")
    {
        return true;
    }
    let version_ok = matches!(b[14], b'1'..=b'8');
    let variant_ok = matches!(b[19], b'8' | b'9' | b'a' | b'b' | b'A' | b'B');
    version_ok && variant_ok
}

fn is_id_phone(s: &str) -> bool {
    let rest = if let Some(r) = s.strip_prefix("+62") {
        r
    } else if let Some(r) = s.strip_prefix("62") {
        r
    } else if let Some(r) = s.strip_prefix('0') {
        r
    } else {
        return false;
    };
    (9..=12).contains(&rest.len()) && rest.bytes().all(|b| b.is_ascii_digit())
}

fn check_int(n: f64, msg: &str) -> Result<i64, String> {
    if n.fract() != 0.0 || n.abs() > 9_007_199_254_740_991.0 {
        return Err(msg.to_string());
    }
    Ok(n as i64)
}

/// Port of `validateRequest(loginSchema, data)` (`lib/validation.ts:4`).
pub fn validate_login(data: &Value) -> ValidationResult<LoginInput> {
    match validate_login_inner(data) {
        Ok(v) => ValidationResult::Success(v),
        Err(e) => ValidationResult::Error(e),
    }
}

fn validate_login_inner(data: &Value) -> Result<LoginInput, String> {
    let obj = expect_object(data)?;
    let username = expect_string(obj, "username")?;
    if utf16_len(username) < 3 {
        return Err("Username minimal 3 karakter".into());
    }
    if utf16_len(username) > 50 {
        return Err("Username maksimal 50 karakter".into());
    }
    if !username
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return Err("Username hanya boleh huruf, angka, underscore dan dash".into());
    }

    let pin = expect_string(obj, "pin")?;
    if utf16_len(pin) < 4 {
        return Err("Password/PIN minimal 4 karakter".into());
    }
    if utf16_len(pin) > 64 {
        return Err("Password/PIN maksimal 64 karakter".into());
    }

    Ok(LoginInput {
        username: username.to_string(),
        pin: pin.to_string(),
    })
}

/// Port of `validateRequest(productCreateSchema, data)` (`lib/validation.ts:15`).
pub fn validate_product_create(data: &Value) -> ValidationResult<ProductCreateInput> {
    match validate_product_create_inner(data) {
        Ok(v) => ValidationResult::Success(v),
        Err(e) => ValidationResult::Error(e),
    }
}

fn validate_barcode(barcode: &str) -> Result<String, String> {
    if utf16_len(barcode) < 1 {
        return Err("Barcode wajib diisi".into());
    }
    if utf16_len(barcode) > 50 {
        return Err("Barcode maksimal 50 karakter".into());
    }
    if !barcode
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'-')
    {
        return Err("Barcode tidak valid".into());
    }
    Ok(barcode.to_string())
}

fn validate_product_name(name: &str) -> Result<String, String> {
    // Zod checks `.min(1).max(200)` BEFORE `.trim()` (`lib/validation.ts:20-23`).
    if utf16_len(name) < 1 {
        return Err("Nama produk wajib diisi".into());
    }
    if utf16_len(name) > 200 {
        return Err("Nama produk maksimal 200 karakter".into());
    }
    Ok(trim_js(name).to_string())
}

fn validate_product_create_inner(data: &Value) -> Result<ProductCreateInput, String> {
    let obj = expect_object(data)?;
    let barcode = validate_barcode(expect_string(obj, "barcode")?)?;
    let name = validate_product_name(expect_string(obj, "name")?)?;

    let category = match expect_opt_string(obj, "category")? {
        Some(c) if utf16_len(c) > 100 => return Err("Kategori maksimal 100 karakter".into()),
        Some(c) => Some(c.to_string()),
        None => None,
    };
    let unit = match expect_opt_string(obj, "unit")? {
        Some(u) if utf16_len(u) > 20 => return Err("Unit maksimal 20 karakter".into()),
        Some(u) => Some(u.to_string()),
        None => None,
    };

    let cost_price = expect_number(obj, "cost_price")?;
    if cost_price < 0.0 {
        return Err("Harga modal tidak boleh negatif".into());
    }
    if cost_price > MAX_PRICE {
        return Err("Harga modal terlalu besar".into());
    }

    let sell_price = expect_number(obj, "sell_price")?;
    if sell_price < 0.0 {
        return Err("Harga jual tidak boleh negatif".into());
    }
    if sell_price > MAX_PRICE {
        return Err("Harga jual terlalu besar".into());
    }

    let stock_raw = expect_number(obj, "stock_qty")?;
    let stock_qty = check_int(stock_raw, "Stok harus bilangan bulat")?;
    if stock_qty < 0 {
        return Err("Stok tidak boleh negatif".into());
    }
    if (stock_qty as f64) > MAX_STOCK {
        return Err("Stok terlalu besar".into());
    }

    let reorder_threshold = match expect_opt_number(obj, "reorder_threshold")? {
        Some(raw) => {
            let t = check_int(raw, "Threshold harus bilangan bulat")?;
            if t < 0 {
                return Err("Threshold tidak boleh negatif".into());
            }
            Some(t)
        }
        None => None,
    };

    Ok(ProductCreateInput {
        barcode,
        name,
        category,
        unit,
        cost_price,
        sell_price,
        stock_qty,
        reorder_threshold,
    })
}

/// Port of `validateRequest(productUpdateSchema, data)` (`lib/validation.ts:46`).
pub fn validate_product_update(data: &Value) -> ValidationResult<ProductUpdateInput> {
    match validate_product_update_inner(data) {
        Ok(v) => ValidationResult::Success(v),
        Err(e) => ValidationResult::Error(e),
    }
}

fn validate_product_update_inner(data: &Value) -> Result<ProductUpdateInput, String> {
    let obj = expect_object(data)?;
    let barcode = match expect_opt_string(obj, "barcode")? {
        Some(s) => Some(validate_barcode(s)?),
        None => None,
    };
    let name = match expect_opt_string(obj, "name")? {
        Some(s) => Some(validate_product_name(s)?),
        None => None,
    };
    let category = match expect_opt_string(obj, "category")? {
        Some(c) if utf16_len(c) > 100 => return Err("Kategori maksimal 100 karakter".into()),
        Some(c) => Some(c.to_string()),
        None => None,
    };
    let unit = match expect_opt_string(obj, "unit")? {
        Some(u) if utf16_len(u) > 20 => return Err("Unit maksimal 20 karakter".into()),
        Some(u) => Some(u.to_string()),
        None => None,
    };
    let cost_price = match expect_opt_number(obj, "cost_price")? {
        Some(v) if v < 0.0 => return Err("Harga modal tidak boleh negatif".into()),
        Some(v) if v > MAX_PRICE => return Err("Harga modal terlalu besar".into()),
        other => other,
    };
    let sell_price = match expect_opt_number(obj, "sell_price")? {
        Some(v) if v < 0.0 => return Err("Harga jual tidak boleh negatif".into()),
        Some(v) if v > MAX_PRICE => return Err("Harga jual terlalu besar".into()),
        other => other,
    };
    let stock_qty = match expect_opt_number(obj, "stock_qty")? {
        Some(raw) => {
            let v = check_int(raw, "Stok harus bilangan bulat")?;
            if v < 0 {
                return Err("Stok tidak boleh negatif".into());
            }
            if (v as f64) > MAX_STOCK {
                return Err("Stok terlalu besar".into());
            }
            Some(v)
        }
        None => None,
    };
    let reorder_threshold = match expect_opt_number(obj, "reorder_threshold")? {
        Some(raw) => {
            let v = check_int(raw, "Threshold harus bilangan bulat")?;
            if v < 0 {
                return Err("Threshold tidak boleh negatif".into());
            }
            Some(v)
        }
        None => None,
    };

    Ok(ProductUpdateInput {
        barcode,
        name,
        category,
        unit,
        cost_price,
        sell_price,
        stock_qty,
        reorder_threshold,
    })
}

/// Port of `validateRequest(saleItemSchema, data)` (`lib/validation.ts:49`).
pub fn validate_sale_item(data: &Value) -> ValidationResult<SaleItemInput> {
    match validate_sale_item_inner(data) {
        Ok(v) => ValidationResult::Success(v),
        Err(e) => ValidationResult::Error(e),
    }
}

fn validate_sale_item_inner(data: &Value) -> Result<SaleItemInput, String> {
    let obj = expect_object(data)?;
    let product_id = expect_string(obj, "product_id")?;
    if !is_zod_v4_uuid(product_id) {
        return Err("Product ID tidak valid".into());
    }
    let qty = check_int(expect_number(obj, "qty")?, "Qty harus bilangan bulat")?;
    if qty < 1 {
        return Err("Qty minimal 1".into());
    }
    if (qty as f64) > MAX_QTY {
        return Err("Qty terlalu besar".into());
    }
    let unit_price = expect_number(obj, "unit_price")?;
    if unit_price < 0.0 {
        return Err("Harga tidak boleh negatif".into());
    }
    if unit_price > MAX_PRICE {
        return Err("Harga terlalu besar".into());
    }
    Ok(SaleItemInput {
        product_id: product_id.to_string(),
        qty,
        unit_price,
    })
}

/// Port of `validateRequest(createSaleSchema, data)` (`lib/validation.ts:60`).
pub fn validate_create_sale(data: &Value) -> ValidationResult<CreateSaleInput> {
    match validate_create_sale_inner(data) {
        Ok(v) => ValidationResult::Success(v),
        Err(e) => ValidationResult::Error(e),
    }
}

fn validate_create_sale_inner(data: &Value) -> Result<CreateSaleInput, String> {
    let obj = expect_object(data)?;
    let items_val = obj.get("items");
    let Some(items_arr) = items_val.and_then(Value::as_array) else {
        return Err(format!(
            "Invalid input: expected array, received {}",
            zod_type_name(items_val)
        ));
    };
    if items_arr.is_empty() {
        return Err("Minimal 1 item dalam transaksi".into());
    }
    if items_arr.len() > 100 {
        return Err("Maksimal 100 item per transaksi".into());
    }
    let mut items = Vec::with_capacity(items_arr.len());
    for item in items_arr {
        items.push(validate_sale_item_inner(item)?);
    }

    let method = obj
        .get("payment_method")
        .and_then(Value::as_str)
        .filter(|m| matches!(*m, "cash" | "qris" | "transfer"))
        .ok_or_else(|| "Payment method tidak valid".to_string())?;

    let payment_received = match expect_opt_number(obj, "payment_received")? {
        Some(v) if v < 0.0 => return Err("Pembayaran tidak boleh negatif".into()),
        other => other,
    };
    let customer_change = match expect_opt_number(obj, "customer_change")? {
        Some(v) if v < 0.0 => return Err("Kembalian tidak boleh negatif".into()),
        other => other,
    };

    Ok(CreateSaleInput {
        items,
        payment_method: method.to_string(),
        payment_received,
        customer_change,
    })
}

/// Port of `validateRequest(agentTransactionSchema, data)` (`lib/validation.ts:76`).
pub fn validate_agent_transaction(data: &Value) -> ValidationResult<AgentTransactionInput> {
    match validate_agent_transaction_inner(data) {
        Ok(v) => ValidationResult::Success(v),
        Err(e) => ValidationResult::Error(e),
    }
}

fn validate_agent_transaction_inner(data: &Value) -> Result<AgentTransactionInput, String> {
    let obj = expect_object(data)?;
    let service_type = expect_string(obj, "service_type")?;
    if utf16_len(service_type) < 1 {
        return Err("Jenis layanan wajib diisi".into());
    }
    if utf16_len(service_type) > 50 {
        return Err("Jenis layanan terlalu panjang".into());
    }

    let provider = expect_string(obj, "provider")?;
    if utf16_len(provider) < 1 {
        return Err("Provider wajib diisi".into());
    }
    if utf16_len(provider) > 50 {
        return Err("Provider terlalu panjang".into());
    }

    let customer_phone = match expect_opt_string(obj, "customer_phone")? {
        Some(phone) if !is_id_phone(phone) => {
            return Err("Format nomor telepon tidak valid".into());
        }
        Some(phone) => Some(phone.to_string()),
        None => None,
    };

    let amount = expect_number(obj, "amount")?;
    if amount < 1.0 {
        return Err("Jumlah minimal Rp 1".into());
    }
    if amount > MAX_AGENT_AMOUNT {
        return Err("Jumlah maksimal Rp 10 juta".into());
    }

    let admin_fee = match expect_opt_number(obj, "admin_fee")? {
        Some(v) if v < 0.0 => return Err("Biaya admin tidak boleh negatif".into()),
        Some(v) if v > MAX_AGENT_FEE => return Err("Biaya admin terlalu besar".into()),
        other => other,
    };
    let agent_commission = match expect_opt_number(obj, "agent_commission")? {
        Some(v) if v < 0.0 => return Err("Komisi tidak boleh negatif".into()),
        Some(v) if v > MAX_AGENT_FEE => return Err("Komisi terlalu besar".into()),
        other => other,
    };

    Ok(AgentTransactionInput {
        service_type: service_type.to_string(),
        provider: provider.to_string(),
        customer_phone,
        amount,
        admin_fee,
        agent_commission,
    })
}

/// Port of `validateRequest(stockAdjustmentSchema, data)` (`lib/validation.ts:100`).
pub fn validate_stock_adjustment(data: &Value) -> ValidationResult<StockAdjustmentInput> {
    match validate_stock_adjustment_inner(data) {
        Ok(v) => ValidationResult::Success(v),
        Err(e) => ValidationResult::Error(e),
    }
}

fn validate_stock_adjustment_inner(data: &Value) -> Result<StockAdjustmentInput, String> {
    let obj = expect_object(data)?;
    let product_id = expect_string(obj, "product_id")?;
    if !is_zod_v4_uuid(product_id) {
        return Err("Product ID tidak valid".into());
    }
    let adjustment_type = obj
        .get("adjustment_type")
        .and_then(Value::as_str)
        .filter(|t| matches!(*t, "in" | "out" | "correction"))
        .ok_or_else(|| "Tipe adjustment tidak valid".to_string())?;
    let qty_change = check_int(
        expect_number(obj, "qty_change")?,
        "Perubahan qty harus bilangan bulat",
    )?;
    if qty_change < 1 {
        return Err("Perubahan qty minimal 1".into());
    }
    if (qty_change as f64) > MAX_QTY {
        return Err("Perubahan qty terlalu besar".into());
    }
    let note = match expect_opt_string(obj, "note")? {
        Some(n) if utf16_len(n) > 500 => return Err("Catatan maksimal 500 karakter".into()),
        Some(n) => Some(n.to_string()),
        None => None,
    };
    Ok(StockAdjustmentInput {
        product_id: product_id.to_string(),
        adjustment_type: adjustment_type.to_string(),
        qty_change,
        note,
    })
}

/// Port of `validateRequest(floatAdjustmentSchema, data)` (`lib/validation.ts:115`).
pub fn validate_float_adjustment(data: &Value) -> ValidationResult<FloatAdjustmentInput> {
    match validate_float_adjustment_inner(data) {
        Ok(v) => ValidationResult::Success(v),
        Err(e) => ValidationResult::Error(e),
    }
}

fn validate_float_adjustment_inner(data: &Value) -> Result<FloatAdjustmentInput, String> {
    let obj = expect_object(data)?;
    let amount = expect_number(obj, "amount")?;
    if amount < 1.0 {
        return Err("Jumlah minimal Rp 1".into());
    }
    if amount > MAX_FLOAT_AMOUNT {
        return Err("Jumlah terlalu besar".into());
    }
    let entry_type = obj
        .get("entry_type")
        .and_then(Value::as_str)
        .filter(|t| {
            matches!(
                *t,
                "deposit_in" | "deposit_out" | "commission_earned" | "fee_deducted"
            )
        })
        .ok_or_else(|| "Tipe entry tidak valid".to_string())?;
    let note = match expect_opt_string(obj, "note")? {
        Some(n) if utf16_len(n) > 500 => return Err("Catatan maksimal 500 karakter".into()),
        Some(n) => Some(n.to_string()),
        None => None,
    };
    Ok(FloatAdjustmentInput {
        amount,
        entry_type: entry_type.to_string(),
        note,
    })
}

/// Port of `productFields.safeParse(data)` (`lib/product-write.ts:4`).
pub fn validate_product_fields(data: &Value) -> ValidationResult<ProductFieldsInput> {
    match validate_product_fields_inner(data) {
        Ok(v) => ValidationResult::Success(v),
        Err(e) => ValidationResult::Error(e),
    }
}

fn extract_iso_date_prefix(val: &str) -> Option<String> {
    let b = val.as_bytes();
    if b.len() < 10 {
        return None;
    }
    let ok = b[0..4].iter().all(u8::is_ascii_digit)
        && b[4] == b'-'
        && b[5..7].iter().all(u8::is_ascii_digit)
        && b[7] == b'-'
        && b[8..10].iter().all(u8::is_ascii_digit);
    ok.then(|| val[..10].to_string())
}

fn validate_product_fields_inner(data: &Value) -> Result<ProductFieldsInput, String> {
    let obj = expect_object(data)?;

    // `barcode: z.string().trim().min(1).max(64)` -> trims BEFORE length check.
    let barcode = trim_js(expect_string(obj, "barcode")?);
    if utf16_len(barcode) < 1 {
        return Err("Too small: expected string to have >=1 characters".into());
    }
    if utf16_len(barcode) > 64 {
        return Err("Too big: expected string to have <=64 characters".into());
    }

    let name = trim_js(expect_string(obj, "name")?);
    if utf16_len(name) < 1 {
        return Err("Too small: expected string to have >=1 characters".into());
    }
    if utf16_len(name) > 200 {
        return Err("Too big: expected string to have <=200 characters".into());
    }

    let category = match expect_nullable_opt_string(obj, "category")? {
        Some(s) if utf16_len(s) > 100 => {
            return Err("Too big: expected string to have <=100 characters".into());
        }
        Some(s) => Some(s.to_string()),
        None => None,
    };
    let unit = match expect_nullable_opt_string(obj, "unit")? {
        Some(s) if utf16_len(s) > 20 => {
            return Err("Too big: expected string to have <=20 characters".into());
        }
        Some(s) => Some(s.to_string()),
        None => None,
    };

    let cost_price = expect_number(obj, "cost_price")?;
    if !(0.0..=MAX_PRICE).contains(&cost_price) {
        return Err(if cost_price < 0.0 {
            "Too small: expected number to be >=0".into()
        } else {
            "Too big: expected number to be <=1000000000".into()
        });
    }

    let sell_price = expect_number(obj, "sell_price")?;
    if !(0.0..=MAX_PRICE).contains(&sell_price) {
        return Err(if sell_price < 0.0 {
            "Too small: expected number to be >=0".into()
        } else {
            "Too big: expected number to be <=1000000000".into()
        });
    }

    let stock_qty = expect_number(obj, "stock_qty")?;
    if !(0.0..=MAX_STOCK).contains(&stock_qty) {
        return Err(if stock_qty < 0.0 {
            "Too small: expected number to be >=0".into()
        } else {
            "Too big: expected number to be <=1000000".into()
        });
    }

    let reorder_threshold = match expect_nullable_opt_number(obj, "reorder_threshold")? {
        Some(v) if v < 0.0 => return Err("Too small: expected number to be >=0".into()),
        Some(v) if v > MAX_STOCK => return Err("Too big: expected number to be <=1000000".into()),
        other => other,
    };

    let is_consignment = expect_nullable_opt_bool(obj, "is_consignment")?;
    let consignment_supplier_name =
        match expect_nullable_opt_string(obj, "consignment_supplier_name")? {
            Some(s) if utf16_len(s) > 100 => {
                return Err("Too big: expected string to have <=100 characters".into());
            }
            Some(s) => Some(s.to_string()),
            None => None,
        };
    let consignment_cost_share = match expect_nullable_opt_number(obj, "consignment_cost_share")? {
        Some(v) if v < 0.0 => return Err("Too small: expected number to be >=0".into()),
        Some(v) if v > MAX_PRICE => {
            return Err("Too big: expected number to be <=1000000000".into());
        }
        other => other,
    };

    let nearest_expiry_date = match expect_nullable_opt_string(obj, "nearest_expiry_date")? {
        Some(s) if !s.is_empty() => extract_iso_date_prefix(s),
        _ => None,
    };

    Ok(ProductFieldsInput {
        barcode: barcode.to_string(),
        name: name.to_string(),
        category,
        unit,
        cost_price,
        sell_price,
        stock_qty,
        reorder_threshold,
        is_consignment,
        consignment_supplier_name,
        consignment_cost_share,
        nearest_expiry_date,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn matches_zod_v4_validation_messages_and_edge_cases() {
        assert_eq!(
            validate_login(&json!({})),
            ValidationResult::Error("Invalid input: expected string, received undefined".into())
        );
        assert_eq!(
            validate_login(&Value::Null),
            ValidationResult::Error("Invalid input: expected object, received null".into())
        );
        assert_eq!(
            validate_login(&json!({ "username": "ab", "pin": "1234" })),
            ValidationResult::Error("Username minimal 3 karakter".into())
        );
        assert_eq!(
            validate_login(&json!({ "username": "a b c", "pin": "1234" })),
            ValidationResult::Error(
                "Username hanya boleh huruf, angka, underscore dan dash".into()
            )
        );
        assert_eq!(
            validate_login(&json!({ "username": "admin", "pin": "123" })),
            ValidationResult::Error("Password/PIN minimal 4 karakter".into())
        );

        // productCreateSchema checks min(1) BEFORE trim()!
        let spaces = validate_product_create(&json!({
            "barcode": "123",
            "name": "   ",
            "cost_price": 0,
            "sell_price": 0,
            "stock_qty": 0
        }))
        .into_result()
        .unwrap();
        assert_eq!(spaces.name, "");

        // UUID validation matches Zod v4 RFC 9562 rules.
        assert!(
            validate_sale_item(&json!({
                "product_id": "00000000-0000-0000-0000-000000000000",
                "qty": 1,
                "unit_price": 100
            }))
            .into_result()
            .is_ok()
        );
        assert_eq!(
            validate_sale_item(&json!({
                "product_id": "12345678-1234-1234-1234-1234567890ab",
                "qty": 1,
                "unit_price": 100
            })),
            ValidationResult::Error("Product ID tidak valid".into())
        );

        // productFields trims before min(1) and slices YYYY-MM-DD expiry prefix.
        let pf = validate_product_fields(&json!({
            "barcode": " 123 ",
            "name": " Mie ",
            "cost_price": 2500,
            "sell_price": 3000,
            "stock_qty": 10,
            "nearest_expiry_date": "2027-01-15T00:00:00Z"
        }))
        .into_result()
        .unwrap();
        assert_eq!(pf.barcode, "123");
        assert_eq!(pf.nearest_expiry_date.as_deref(), Some("2027-01-15"));

        assert_eq!(
            validate_product_fields(&json!({
                "barcode": "   ",
                "name": "Mie",
                "cost_price": 2500,
                "sell_price": 3000,
                "stock_qty": 10
            })),
            ValidationResult::Error("Too small: expected string to have >=1 characters".into())
        );
    }
}
