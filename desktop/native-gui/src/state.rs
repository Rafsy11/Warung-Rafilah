use crate::paths::AppPaths;
use crate::receipt::{build_offline_receipt, ReceiptStoreInfo, ThermalReceiptPreview};
use crate::renderer::{configure_backend_before_boot, RendererDecision};
use crate::scanner::{
    hardware_barcode_subscription, wedge_subscription, HardwareScannerConfig, HotkeyAction,
    RawKeyPress, RootScannerPipeline, ScannerAction,
};
use crate::theme::ThemeMode;
use iced::{Subscription, Task};
use pos_core::config::{
    save_config_to_path, BarcodeCaptureMode, CustomerDisplayMode, DesktopConfig, LowSpecMode,
    PrinterTransport, ScaleProtocol as ConfigScaleProtocol,
};
use pos_core::currency::{format_rp, parse_rp};
use pos_core::logging::{LogDiagnostics, RotatingFileLogger};
use pos_core::offline_catalog::{
    LocalCustomerRecord, LocalDailyReportSummary, LocalDiscountRecord, LocalLoyaltyProgramRecord,
    LocalProductRecord, LocalScopeRecord, OfflineBootstrapPayload, OfflineCashCheckoutInput,
    OfflineCashCheckoutResult, OfflineCatalogStore, DEFAULT_SCOPE_KEY,
    MAX_OFFLINE_MANUAL_DISCOUNT_PCT,
};
use pos_core::offline_sync::{OfflineSyncEngine, OfflineSyncLoginResult, OfflineSyncReport};
use pos_core::outbox::{OutboxEntryRecord, OutboxSaleItemPayload, OutboxStore, OutboxSummary};
use pos_core::pricing::compute_unit_price;
use pos_core::printer::{
    list_system_printers_sync, open_cash_drawer_sync, print_raw_bytes, NativePrintersResponse,
};
use pos_core::sqlite_wal::SqliteWalDb;
use pos_core::system::SystemProfile;
use pos_core::vault::SessionVault;
use pos_hardware::barcode_hid::{list_barcode_devices, BarcodeDeviceInfo, BarcodeEvent};
use pos_hardware::pole_display::{
    clear_pole_display_serial, write_pole_display_serial, CustomerDisplayPayload,
};
use pos_hardware::scale::{
    read_scale_weight_serial, tare_scale_serial, ScaleProtocol as HwScaleProtocol, ScaleReading,
};
use std::sync::Arc;
use std::time::{Duration, Instant};

pub const VIRTUAL_SLICE_SIZE: usize = 24;
pub const LOW_STOCK_THRESHOLD: i64 = 5;
const MAX_CATALOG_FETCH: usize = 1000;
const BACKGROUND_SYNC_TICK_SECS: u64 = 45;
const BARCODE_DEDUP_WINDOW_MS: u64 = 400;
const PERCENT_DIVISOR: f64 = 100.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum ActiveRoute {
    #[default]
    WarungPos,
    Stock,
    LocalReports,
    OutboxSync,
    HardwareSettings,
}

#[derive(Debug, Clone, PartialEq)]
pub struct CartLine {
    pub product_id: Option<String>,
    pub is_manual: bool,
    pub name: String,
    pub barcode: String,
    pub unit: String,
    pub base_price: f64,
    pub unit_price: f64,
    pub active_tier_name: Option<String>,
    pub quantity: f64,
    pub max_stock: Option<i64>,
    pub pricing_tiers: Vec<pos_core::offline_catalog::PricingTierDto>,
    pub active_discount: Option<pos_core::offline_catalog::ProductDiscountDto>,
}

impl CartLine {
    pub fn subtotal(&self) -> f64 {
        (self.unit_price * self.quantity).round()
    }

    pub fn recompute_price(&mut self) {
        if self.is_manual {
            return;
        }
        let (price, tier_name) = compute_unit_price(
            self.quantity,
            self.base_price,
            &self.pricing_tiers,
            self.active_discount.as_ref(),
        );
        self.unit_price = price;
        self.active_tier_name = tier_name.map(str::to_string);
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StatusBanner {
    pub text: String,
    pub is_error: bool,
}

#[derive(Debug, Clone)]
pub enum Message {
    Navigate(ActiveRoute),
    ToggleTheme,

    // Global scanner & hotkeys
    RawKeyPressed(RawKeyPress),
    HardwareBarcodeEvent(BarcodeEvent),
    HardwareBarcodeError(String),

    // Warung POS catalog & search
    SearchQueryChanged(String),
    SubmitSearchOrBarcode,
    GridPrevPage,
    GridNextPage,
    AddProductToCart(String),

    // Manual item entry
    ToggleManualPanel,
    ManualNameChanged(String),
    ManualPriceChanged(String),
    ManualQtyChanged(String),
    AddManualItem,

    // Cart controls
    IncrementCartItem(usize),
    DecrementCartItem(usize),
    RemoveCartItem(usize),
    ClearCart,

    // Discount & Cash Payment (CASH ONLY offline)
    DiscountInputChanged(String),
    PaymentReceivedChanged(String),
    SetExactCash,
    AddCashPreset(f64),
    SubmitCashCheckout,

    // Loyalty member attach-to-earn (redemption online-only)
    CustomerQueryChanged(String),
    SelectCustomer(String),
    ClearSelectedCustomer,

    // Scale integration on POS
    ScalePricePerKgChanged(String),
    ScaleItemLabelChanged(String),
    ReadScaleWeight,
    ScaleReadCompleted(Result<ScaleReading, String>),
    AddWeighedItemToCart,

    // Receipt preview & ESC/POS printer
    ToggleAutoPrint(bool),
    CloseReceiptPreview,
    PrintPreviewReceipt,
    OpenCashDrawer,

    // Stock view
    StockQueryChanged(String),
    ToggleLowStockOnly(bool),
    StockPrevPage,
    StockNextPage,

    // Local Reports
    RefreshLocalReport,

    // Outbox & Sync
    LoginUsernameChanged(String),
    LoginPinChanged(String),
    SubmitLogin,
    LoginCompleted(Result<OfflineSyncLoginResult, String>),
    SubmitLogout,
    LogoutCompleted(Result<(), String>),
    ShiftStartingCashChanged(String),
    SubmitOpenShift,
    OpenShiftCompleted(Result<String, String>),
    TriggerSyncNow,
    BackgroundSyncTick,
    SyncCompleted(Result<OfflineSyncReport, String>),
    ToggleIncludeSynced(bool),
    RequeueOutboxEntry(String),
    DeleteOutboxEntry(String),

    // Hardware & Settings
    SettingsServerUrlChanged(String),
    SettingsLowSpecModeSelected(LowSpecMode),
    SettingsPrinterTransportSelected(PrinterTransport),
    SettingsPrinterNameChanged(String),
    SettingsPrinterTcpHostChanged(String),
    SettingsPrinterTcpPortChanged(String),
    SettingsPrinterSerialPortChanged(String),
    SettingsPrinterBaudChanged(String),
    SettingsScaleEnabledToggled(bool),
    SettingsScalePortChanged(String),
    SettingsScaleBaudChanged(String),
    SettingsScaleProtocolSelected(ConfigScaleProtocol),
    SettingsPoleModeSelected(CustomerDisplayMode),
    SettingsPolePortChanged(String),
    SettingsPoleBaudChanged(String),
    SettingsBarcodeModeSelected(BarcodeCaptureMode),
    SettingsBarcodePortChanged(String),
    SettingsBarcodeBaudChanged(String),
    SettingsBarcodeVidPidChanged(String),
    SaveHardwareSettings,
    RefreshHardwareInventory,
    TestPrintEscPos,
    TestPoleDisplay,
    ClearPoleDisplay,
    TestScaleTare,
    RefreshLogDiagnostics,
}

#[derive(Debug, Clone)]
pub struct HardwareSettingsDraft {
    pub server_url: String,
    pub low_spec_mode: LowSpecMode,
    pub printer_transport: PrinterTransport,
    pub printer_name: String,
    pub printer_tcp_host: String,
    pub printer_tcp_port: String,
    pub printer_serial_port: String,
    pub printer_baud_rate: String,
    pub scale_enabled: bool,
    pub scale_port: String,
    pub scale_baud_rate: String,
    pub scale_protocol: ConfigScaleProtocol,
    pub customer_display_mode: CustomerDisplayMode,
    pub customer_display_port: String,
    pub customer_display_baud_rate: String,
    pub barcode_hid_mode: BarcodeCaptureMode,
    pub barcode_serial_port: String,
    pub barcode_baud_rate: String,
    pub barcode_hid_vid_pid: String,
}

impl From<&DesktopConfig> for HardwareSettingsDraft {
    fn from(cfg: &DesktopConfig) -> Self {
        Self {
            server_url: cfg.server_url.clone(),
            low_spec_mode: cfg.low_spec_mode,
            printer_transport: cfg.printer_transport,
            printer_name: cfg.printer_name.clone(),
            printer_tcp_host: cfg.printer_tcp_host.clone(),
            printer_tcp_port: cfg.printer_tcp_port.to_string(),
            printer_serial_port: cfg.printer_serial_port.clone(),
            printer_baud_rate: cfg.printer_baud_rate.to_string(),
            scale_enabled: cfg.scale_enabled,
            scale_port: cfg.scale_port.clone(),
            scale_baud_rate: cfg.scale_baud_rate.to_string(),
            scale_protocol: cfg.scale_protocol,
            customer_display_mode: cfg.customer_display_mode,
            customer_display_port: cfg.customer_display_port.clone(),
            customer_display_baud_rate: cfg.customer_display_baud_rate.to_string(),
            barcode_hid_mode: cfg.barcode_hid_mode,
            barcode_serial_port: cfg.barcode_serial_port.clone(),
            barcode_baud_rate: cfg.barcode_baud_rate.to_string(),
            barcode_hid_vid_pid: cfg.barcode_hid_vid_pid.clone(),
        }
    }
}

pub struct AppState {
    pub paths: AppPaths,
    pub config: DesktopConfig,
    pub system_profile: SystemProfile,
    pub renderer_decision: RendererDecision,
    pub logger: Option<RotatingFileLogger>,

    pub outbox: OutboxStore,
    pub catalog: OfflineCatalogStore,
    pub sync: OfflineSyncEngine,

    pub route: ActiveRoute,
    pub theme: ThemeMode,
    pub scanner_pipeline: RootScannerPipeline,
    pub last_barcode_scan: Option<(String, Instant)>,
    pub banner: Option<StatusBanner>,

    // Cached scope & bootstrap state
    pub bootstrap: OfflineBootstrapPayload,
    pub active_scope_key: String,
    pub active_scope: Option<LocalScopeRecord>,
    pub active_discounts: Vec<LocalDiscountRecord>,
    pub store_info: ReceiptStoreInfo,

    // Warung POS state
    pub search_query: String,
    pub products: Vec<LocalProductRecord>,
    pub grid_page: usize,
    pub cart: Vec<CartLine>,
    pub show_manual_entry: bool,
    pub manual_name: String,
    pub manual_price: String,
    pub manual_qty: String,
    pub discount_input: String,
    pub payment_received_input: String,
    pub auto_print_receipt: bool,
    pub receipt_preview: Option<ThermalReceiptPreview>,
    pub last_receipt: Option<ThermalReceiptPreview>,

    // Loyalty attach-to-earn state
    pub customer_query: String,
    pub customers: Vec<LocalCustomerRecord>,
    pub selected_customer: Option<LocalCustomerRecord>,
    pub loyalty_program: Option<LocalLoyaltyProgramRecord>,

    // Scale state
    pub last_scale_reading: Option<ScaleReading>,
    pub scale_price_per_kg: String,
    pub scale_item_label: String,
    pub scale_busy: bool,

    // Stock monitor state
    pub stock_query: String,
    pub stock_low_only: bool,
    pub stock_products: Vec<LocalProductRecord>,
    pub stock_page: usize,

    // Local Reports state
    pub local_report: Option<LocalDailyReportSummary>,

    // Outbox & Sync state
    pub login_username: String,
    pub login_pin: String,
    pub shift_starting_cash: String,
    pub sync_busy: bool,
    pub include_synced_outbox: bool,
    pub outbox_entries: Vec<OutboxEntryRecord>,
    pub outbox_summary: OutboxSummary,

    // Settings & Hardware state
    pub settings_draft: HardwareSettingsDraft,
    pub printers_inventory: Option<NativePrintersResponse>,
    pub barcode_devices: Vec<BarcodeDeviceInfo>,
    pub log_diagnostics: Option<LogDiagnostics>,
}

impl AppState {
    pub fn boot(
        paths: AppPaths,
        config: DesktopConfig,
        system_profile: SystemProfile,
        renderer_decision: RendererDecision,
        logger: Option<RotatingFileLogger>,
    ) -> Result<Self, String> {
        Self::init_with_vault(
            paths,
            config,
            system_profile,
            renderer_decision,
            logger,
            None,
        )
    }

    pub fn init_with_vault(
        paths: AppPaths,
        config: DesktopConfig,
        system_profile: SystemProfile,
        renderer_decision: RendererDecision,
        logger: Option<RotatingFileLogger>,
        vault_override: Option<Arc<dyn SessionVault>>,
    ) -> Result<Self, String> {
        let db = SqliteWalDb::open(&paths.db_path)?;
        let outbox = OutboxStore::new(db.clone());
        let recovered = outbox.recover_interrupted_syncing().unwrap_or(0);
        let catalog = OfflineCatalogStore::new(db.clone(), outbox.clone());

        let sync = match vault_override {
            Some(v) => OfflineSyncEngine::with_vault(
                catalog.clone(),
                paths.legacy_session_path.clone(),
                v,
            ),
            None => OfflineSyncEngine::new(catalog.clone(), paths.legacy_session_path.clone()),
        };

        let settings_draft = HardwareSettingsDraft::from(&config);

        let mut state = Self {
            paths,
            config,
            system_profile,
            renderer_decision,
            logger,
            outbox,
            catalog,
            sync,
            route: ActiveRoute::WarungPos,
            theme: ThemeMode::ObsidianDark,
            scanner_pipeline: RootScannerPipeline::new(),
            last_barcode_scan: None,
            banner: if recovered > 0 {
                Some(StatusBanner {
                    text: format!(
                        "{recovered} transaksi sinkronisasi tertunda dipulihkan kembali ke antrean."
                    ),
                    is_error: false,
                })
            } else {
                None
            },
            bootstrap: OfflineBootstrapPayload {
                paired: false,
                has_sync_session: false,
                active_scope: None,
                store_settings: None,
                products_count: 0,
                discounts_count: 0,
                outbox_summary: OutboxSummary {
                    scope_key: DEFAULT_SCOPE_KEY.to_string(),
                    queued_count: 0,
                    syncing_count: 0,
                    conflict_count: 0,
                    dead_letter_count: 0,
                    synced_count: 0,
                },
            },
            active_scope_key: DEFAULT_SCOPE_KEY.to_string(),
            active_scope: None,
            active_discounts: Vec::new(),
            store_info: ReceiptStoreInfo::default(),
            search_query: String::new(),
            products: Vec::new(),
            grid_page: 0,
            cart: Vec::new(),
            show_manual_entry: false,
            manual_name: String::new(),
            manual_price: String::new(),
            manual_qty: "1".to_string(),
            discount_input: String::new(),
            payment_received_input: String::new(),
            auto_print_receipt: false,
            receipt_preview: None,
            last_receipt: None,
            customer_query: String::new(),
            customers: Vec::new(),
            selected_customer: None,
            loyalty_program: None,
            last_scale_reading: None,
            scale_price_per_kg: String::new(),
            scale_item_label: "Item Timbangan".to_string(),
            scale_busy: false,
            stock_query: String::new(),
            stock_low_only: false,
            stock_products: Vec::new(),
            stock_page: 0,
            local_report: None,
            login_username: String::new(),
            login_pin: String::new(),
            shift_starting_cash: "0".to_string(),
            sync_busy: false,
            include_synced_outbox: false,
            outbox_entries: Vec::new(),
            outbox_summary: OutboxSummary {
                scope_key: DEFAULT_SCOPE_KEY.to_string(),
                queued_count: 0,
                syncing_count: 0,
                conflict_count: 0,
                dead_letter_count: 0,
                synced_count: 0,
            },
            settings_draft,
            printers_inventory: None,
            barcode_devices: Vec::new(),
            log_diagnostics: None,
        };

        state.reload_all_local_data();
        Ok(state)
    }

    pub fn reload_all_local_data(&mut self) {
        let has_session = self.sync.has_sync_session();
        if let Ok(boot) = self.catalog.get_bootstrap(None, has_session) {
            self.active_scope = boot.active_scope.clone();
            self.active_scope_key = boot
                .active_scope
                .as_ref()
                .map(|s| s.scope_key.clone())
                .unwrap_or_else(|| DEFAULT_SCOPE_KEY.to_string());
            let fallback_name = boot
                .active_scope
                .as_ref()
                .map(|s| {
                    if !s.outlet_name.trim().is_empty() {
                        s.outlet_name.clone()
                    } else {
                        s.tenant_name.clone()
                    }
                })
                .unwrap_or_else(|| "FAHINEX POS".to_string());
            self.store_info =
                ReceiptStoreInfo::from_settings_json(boot.store_settings.as_ref(), &fallback_name);
            self.outbox_summary = boot.outbox_summary.clone();
            self.bootstrap = boot;
        }

        self.refresh_products();
        self.refresh_stock_products();
        self.active_discounts = self
            .catalog
            .list_discounts(&self.active_scope_key)
            .unwrap_or_default();
        self.loyalty_program = self
            .catalog
            .get_loyalty_program(&self.active_scope_key)
            .unwrap_or(None);
        self.refresh_customers();
        self.refresh_outbox();
        self.refresh_local_report();
    }

    pub fn refresh_products(&mut self) {
        self.products = self
            .catalog
            .search_products(
                &self.active_scope_key,
                &self.search_query,
                Some(MAX_CATALOG_FETCH),
            )
            .unwrap_or_default();
        let max_page = self.total_grid_pages().saturating_sub(1);
        if self.grid_page > max_page {
            self.grid_page = max_page;
        }
    }

    pub fn refresh_stock_products(&mut self) {
        let mut items = self
            .catalog
            .search_products(
                &self.active_scope_key,
                &self.stock_query,
                Some(MAX_CATALOG_FETCH),
            )
            .unwrap_or_default();
        if self.stock_low_only {
            items.retain(|p| p.effective_stock <= LOW_STOCK_THRESHOLD);
        }
        self.stock_products = items;
        let max_page = self.total_stock_pages().saturating_sub(1);
        if self.stock_page > max_page {
            self.stock_page = max_page;
        }
    }

    pub fn refresh_customers(&mut self) {
        self.customers = self
            .catalog
            .search_customers(&self.active_scope_key, &self.customer_query, Some(25))
            .unwrap_or_default();
    }

    pub fn refresh_outbox(&mut self) {
        self.outbox_entries = self
            .outbox
            .list_sales(&self.active_scope_key, self.include_synced_outbox)
            .unwrap_or_default();
        if let Ok(summary) = self.outbox.summary(&self.active_scope_key) {
            self.outbox_summary = summary;
        }
    }

    pub fn refresh_local_report(&mut self) {
        self.local_report = self
            .catalog
            .get_local_daily_report(&self.active_scope_key)
            .ok();
    }

    pub fn visible_product_slice(&self) -> &[LocalProductRecord] {
        slice_page(&self.products, self.grid_page, VIRTUAL_SLICE_SIZE)
    }

    pub fn total_grid_pages(&self) -> usize {
        page_count(self.products.len(), VIRTUAL_SLICE_SIZE)
    }

    pub fn visible_stock_slice(&self) -> &[LocalProductRecord] {
        slice_page(&self.stock_products, self.stock_page, VIRTUAL_SLICE_SIZE)
    }

    pub fn total_stock_pages(&self) -> usize {
        page_count(self.stock_products.len(), VIRTUAL_SLICE_SIZE)
    }

    pub fn cart_subtotal(&self) -> f64 {
        self.cart.iter().map(CartLine::subtotal).sum()
    }

    pub fn max_offline_discount(&self) -> f64 {
        let subtotal = self.cart_subtotal();
        if subtotal <= 0.0 {
            return 0.0;
        }
        let pct_cap =
            ((subtotal * MAX_OFFLINE_MANUAL_DISCOUNT_PCT / PERCENT_DIVISOR) * 100.0).round()
                / 100.0;
        let mut max_allowed = pct_cap;
        for disc in &self.active_discounts {
            if !disc.is_active || disc.discount_type != "global" {
                continue;
            }
            if disc.min_purchase_amount > subtotal {
                continue;
            }
            let promo = if disc.value_type == "percentage" {
                ((subtotal * disc.discount_value / PERCENT_DIVISOR) * 100.0).round() / 100.0
            } else {
                disc.discount_value
            };
            if promo > max_allowed {
                max_allowed = promo;
            }
        }
        max_allowed.min(subtotal)
    }

    pub fn parsed_discount(&self) -> Result<f64, String> {
        let trimmed = self.discount_input.trim();
        if trimmed.is_empty() {
            return Ok(0.0);
        }
        if trimmed.starts_with('-') {
            return Err("Diskon tidak boleh negatif.".to_string());
        }
        let val = parse_rp(trimmed)
            .ok_or_else(|| "Nominal diskon harus berupa angka valid.".to_string())?;
        if val < 0.0 || !val.is_finite() {
            return Err("Diskon tidak boleh negatif.".to_string());
        }
        Ok(val)
    }

    pub fn cart_payable(&self) -> f64 {
        let subtotal = self.cart_subtotal();
        let disc = self.parsed_discount().unwrap_or(0.0).min(subtotal);
        (subtotal - disc).max(0.0)
    }

    pub fn parsed_payment_received(&self) -> f64 {
        parse_rp(self.payment_received_input.trim()).unwrap_or(0.0)
    }

    pub fn cashier_display_name(&self) -> String {
        self.active_scope
            .as_ref()
            .and_then(|s| {
                if !s.full_name.trim().is_empty() {
                    Some(s.full_name.clone())
                } else if !s.username.trim().is_empty() {
                    Some(s.username.clone())
                } else {
                    None
                }
            })
            .unwrap_or_else(|| "Kasir Offline".to_string())
    }

    pub fn set_info(&mut self, msg: impl Into<String>) {
        let text = msg.into();
        if let Some(logger) = &self.logger {
            logger.info("native-gui", &text);
        }
        self.banner = Some(StatusBanner {
            text,
            is_error: false,
        });
    }

    pub fn set_error(&mut self, msg: impl Into<String>) {
        let text = msg.into();
        if let Some(logger) = &self.logger {
            logger.warn("native-gui", &text);
        }
        self.banner = Some(StatusBanner {
            text,
            is_error: true,
        });
    }

    fn is_duplicate_barcode_at(&self, code: &str, now: Instant) -> bool {
        let Some((ref prev_code, prev_at)) = self.last_barcode_scan else {
            return false;
        };
        prev_code == code
            && now.saturating_duration_since(prev_at)
                < Duration::from_millis(BARCODE_DEDUP_WINDOW_MS)
    }

    pub fn handle_barcode_scan(&mut self, code: &str) {
        self.handle_barcode_scan_at(code, Instant::now());
    }

    pub fn handle_barcode_scan_at(&mut self, code: &str, now: Instant) -> bool {
        let trimmed = code.trim();
        if trimmed.is_empty() {
            return false;
        }
        if self.is_duplicate_barcode_at(trimmed, now) {
            return false;
        }
        self.last_barcode_scan = Some((trimmed.to_string(), now));

        match self.catalog.lookup_barcode(&self.active_scope_key, trimmed) {
            Ok(Some(product)) => {
                if let Err(err) = self.add_catalog_product(&product) {
                    self.set_error(err);
                    false
                } else {
                    self.search_query.clear();
                    self.refresh_products();
                    true
                }
            }
            Ok(None) => {
                self.search_query = trimmed.to_string();
                self.grid_page = 0;
                self.refresh_products();
                self.set_error(format!(
                    "Barcode '{trimmed}' tidak ditemukan di katalog lokal."
                ));
                false
            }
            Err(err) => {
                self.set_error(err);
                false
            }
        }
    }

    pub fn add_catalog_product(&mut self, product: &LocalProductRecord) -> Result<(), String> {
        if product.effective_stock <= 0 {
            return Err(format!(
                "Stok lokal \"{}\" habis (0 tersedia).",
                product.name
            ));
        }

        if let Some(existing) = self
            .cart
            .iter_mut()
            .find(|line| !line.is_manual && line.product_id.as_deref() == Some(product.id.as_str()))
        {
            let next_qty = existing.quantity + 1.0;
            if next_qty > product.effective_stock as f64 {
                return Err(format!(
                    "Stok lokal \"{}\" maksimal {} {}.",
                    product.name, product.effective_stock, product.unit
                ));
            }
            existing.quantity = next_qty;
            existing.recompute_price();
            let item_name = existing.name.clone();
            let item_price = existing.unit_price;
            self.push_pole_display(Some(item_name), Some(item_price), None, None);
            self.set_info(format!("+1 {} ({}x)", product.name, next_qty));
            return Ok(());
        }

        let base_price = product.sell_price.trim().parse::<f64>().unwrap_or(0.0);
        let mut line = CartLine {
            product_id: Some(product.id.clone()),
            is_manual: false,
            name: product.name.clone(),
            barcode: product.barcode.clone(),
            unit: product.unit.clone(),
            base_price,
            unit_price: base_price,
            active_tier_name: None,
            quantity: 1.0,
            max_stock: Some(product.effective_stock),
            pricing_tiers: product.pricing_tiers.clone(),
            active_discount: product.active_discount.clone(),
        };
        line.recompute_price();
        let item_name = line.name.clone();
        let item_price = line.unit_price;
        self.cart.push(line);
        self.push_pole_display(Some(item_name), Some(item_price), None, None);
        self.set_info(format!("Ditambahkan: {}", product.name));
        Ok(())
    }

    pub fn add_manual_cart_item(
        &mut self,
        name: &str,
        price: f64,
        qty: f64,
    ) -> Result<(), String> {
        let trimmed_name = name.trim();
        if trimmed_name.is_empty() {
            return Err("Nama item manual wajib diisi.".to_string());
        }
        if !price.is_finite() || price <= 0.0 {
            return Err("Harga item manual harus lebih dari Rp 0.".to_string());
        }
        if !qty.is_finite() || qty < 1.0 || (qty - qty.round()).abs() > 1e-6 {
            return Err("Kuantitas item manual harus bilangan bulat >= 1.".to_string());
        }

        let unit_price = price.round();
        self.cart.push(CartLine {
            product_id: None,
            is_manual: true,
            name: trimmed_name.to_string(),
            barcode: String::new(),
            unit: "pcs".to_string(),
            base_price: unit_price,
            unit_price,
            active_tier_name: None,
            quantity: qty.round(),
            max_stock: None,
            pricing_tiers: Vec::new(),
            active_discount: None,
        });
        self.push_pole_display(Some(trimmed_name.to_string()), Some(unit_price), None, None);
        self.set_info(format!("Item manual ditambahkan: {trimmed_name}"));
        Ok(())
    }

    pub fn update_cart_qty(&mut self, idx: usize, delta: f64) {
        if idx >= self.cart.len() {
            return;
        }
        let next_qty = self.cart[idx].quantity + delta;
        if next_qty <= 0.0 {
            self.cart.remove(idx);
            self.push_pole_display(None, None, None, None);
            return;
        }
        if let Some(max_stock) = self.cart[idx].max_stock {
            if next_qty > max_stock as f64 {
                self.set_error(format!(
                    "Stok lokal \"{}\" hanya tersedia {}.",
                    self.cart[idx].name, max_stock
                ));
                return;
            }
        }
        self.cart[idx].quantity = next_qty;
        self.cart[idx].recompute_price();
        let name = self.cart[idx].name.clone();
        let price = self.cart[idx].unit_price;
        self.push_pole_display(Some(name), Some(price), None, None);
    }

    /// Executes an offline `CASH`-only checkout via `pos_core::offline_catalog::OfflineCatalogStore::checkout_cash`.
    /// Strictly rejects non-CASH methods (including retired Bon/Kasbon) and offline loyalty redemption.
    pub fn submit_offline_checkout(
        &mut self,
        payment_method: &str,
        redeem_loyalty_reward: bool,
    ) -> Result<OfflineCashCheckoutResult, String> {
        if payment_method != "CASH" {
            return Err(format!(
                "Mode offline hanya mendukung pembayaran TUNAI (CASH). Metode '{payment_method}' tidak diizinkan."
            ));
        }
        if redeem_loyalty_reward {
            return Err("Penukaran hadiah stempel hanya tersedia saat online.".to_string());
        }
        if self.cart.is_empty() {
            return Err("Keranjang belanja masih kosong.".to_string());
        }

        let total_amount = self.cart_subtotal();
        let discount = self.parsed_discount()?;
        let max_disc = self.max_offline_discount();
        if discount - max_disc > 0.01 {
            return Err(format!(
                "Diskon offline melebihi batas maksimal ({MAX_OFFLINE_MANUAL_DISCOUNT_PCT}% = {}).",
                format_rp(max_disc)
            ));
        }

        let payable = (total_amount - discount).max(0.0);
        let payment_received = if self.payment_received_input.trim().is_empty() {
            payable
        } else {
            self.parsed_payment_received()
        };
        if payment_received + 0.005 < payable {
            return Err(format!(
                "Uang tunai diterima ({}) kurang dari total tagihan ({}).",
                format_rp(payment_received),
                format_rp(payable)
            ));
        }
        let change_given = ((payment_received - payable).max(0.0) * 100.0).round() / 100.0;

        let items: Vec<OutboxSaleItemPayload> = self
            .cart
            .iter()
            .map(|line| OutboxSaleItemPayload {
                product_id: line.product_id.clone(),
                is_manual: line.is_manual,
                custom_name: if line.is_manual {
                    Some(line.name.clone())
                } else {
                    None
                },
                quantity: line.quantity,
                unit_price: line.unit_price,
                subtotal: line.subtotal(),
                barcode: if line.barcode.is_empty() {
                    None
                } else {
                    Some(line.barcode.clone())
                },
                name: Some(line.name.clone()),
            })
            .collect();

        let input = OfflineCashCheckoutInput {
            scope_key: self.active_scope_key.clone(),
            checkout_key: None,
            offline_receipt_code: None,
            cashier_name: self.cashier_display_name(),
            total_amount,
            discount,
            payment_received,
            change_given,
            items,
            customer_id: self.selected_customer.as_ref().map(|c| c.id.clone()),
            redeem_loyalty_reward: false,
        };

        let result = self.catalog.checkout_cash(input)?;
        let preview = build_offline_receipt(&result.entry, &self.store_info, true);
        self.last_receipt = Some(preview.clone());
        self.receipt_preview = Some(preview.clone());

        self.push_pole_display(None, None, Some(payment_received), Some(change_given));

        if self.auto_print_receipt {
            if let Err(err) = print_raw_bytes(&preview.raw_escpos_bytes, &self.config) {
                self.set_error(format!(
                    "Transaksi {} tersimpan, namun cetak struk gagal: {err}",
                    result.entry.offline_receipt_code
                ));
            }
        }

        self.cart.clear();
        self.discount_input.clear();
        self.payment_received_input.clear();
        self.selected_customer = None;
        self.reload_all_local_data();

        Ok(result)
    }

    fn push_pole_display(
        &self,
        item_name: Option<String>,
        item_price: Option<f64>,
        paid: Option<f64>,
        change: Option<f64>,
    ) {
        if self.config.customer_display_mode != CustomerDisplayMode::SerialVfd
            || self.config.customer_display_port.trim().is_empty()
        {
            return;
        }
        let payload = CustomerDisplayPayload {
            item_name,
            item_price,
            total: if paid.is_some() {
                None
            } else {
                Some(self.cart_payable())
            },
            paid,
            change,
            status: if self.cart.is_empty() && paid.is_none() {
                Some("SIAP MELAYANI".to_string())
            } else {
                None
            },
            ..CustomerDisplayPayload::default()
        };
        if let Err(err) = write_pole_display_serial(
            &self.config.customer_display_port,
            self.config.customer_display_baud_rate,
            &payload,
        ) {
            if let Some(logger) = &self.logger {
                logger.warn("pole-display", &err);
            }
        }
    }

    pub fn update(&mut self, message: Message) -> Task<Message> {
        match message {
            Message::Navigate(route) => {
                self.route = route;
                match route {
                    ActiveRoute::Stock => self.refresh_stock_products(),
                    ActiveRoute::LocalReports => self.refresh_local_report(),
                    ActiveRoute::OutboxSync => self.refresh_outbox(),
                    ActiveRoute::HardwareSettings => {
                        self.log_diagnostics = self
                            .logger
                            .as_ref()
                            .and_then(|l| l.get_diagnostics(Some(80)).ok());
                    }
                    ActiveRoute::WarungPos => {}
                }
                Task::none()
            }
            Message::ToggleTheme => {
                self.theme = self.theme.toggle();
                Task::none()
            }
            Message::RawKeyPressed(raw) => {
                let Some(action) = self.scanner_pipeline.process_key_at(
                    &raw.key,
                    raw.text.as_deref(),
                    raw.modifiers,
                    raw.captured,
                    raw.at,
                ) else {
                    return Task::none();
                };
                match action {
                    ScannerAction::BarcodeScanned { code, source } => {
                        if self.config.barcode_hid_mode != BarcodeCaptureMode::Wedge {
                            return Task::none();
                        }
                        if self.route != ActiveRoute::WarungPos {
                            self.route = ActiveRoute::WarungPos;
                        }
                        if self.handle_barcode_scan_at(&code, raw.at) {
                            if let Some(logger) = &self.logger {
                                logger.info("scanner", &format!("Barcode '{code}' via {source}"));
                            }
                        }
                        Task::none()
                    }
                    ScannerAction::Hotkey(hotkey) => match hotkey {
                        HotkeyAction::RouteWarung => {
                            self.update(Message::Navigate(ActiveRoute::WarungPos))
                        }
                        HotkeyAction::RouteStock => {
                            self.update(Message::Navigate(ActiveRoute::Stock))
                        }
                        HotkeyAction::RouteReports => {
                            self.update(Message::Navigate(ActiveRoute::LocalReports))
                        }
                        HotkeyAction::RouteOutbox => {
                            self.update(Message::Navigate(ActiveRoute::OutboxSync))
                        }
                        HotkeyAction::RouteSettings => {
                            self.update(Message::Navigate(ActiveRoute::HardwareSettings))
                        }
                        HotkeyAction::SyncNow => self.update(Message::TriggerSyncNow),
                        HotkeyAction::ClearCart => self.update(Message::ClearCart),
                        HotkeyAction::OpenCashDrawer => self.update(Message::OpenCashDrawer),
                        HotkeyAction::EscapeModal => {
                            if self.receipt_preview.is_some() {
                                self.receipt_preview = None;
                            } else if self.show_manual_entry {
                                self.show_manual_entry = false;
                            }
                            Task::none()
                        }
                        HotkeyAction::ToggleKiosk => {
                            self.set_info("Shortcut kiosk (Ctrl+Shift+K) terdeteksi.");
                            Task::none()
                        }
                    },
                }
            }
            Message::HardwareBarcodeEvent(ev) => {
                if self.route != ActiveRoute::WarungPos {
                    self.route = ActiveRoute::WarungPos;
                }
                self.handle_barcode_scan(&ev.code);
                Task::none()
            }
            Message::HardwareBarcodeError(err) => {
                self.set_error(format!("Scanner hardware: {err}"));
                Task::none()
            }
            Message::SearchQueryChanged(q) => {
                self.search_query = q;
                self.grid_page = 0;
                self.refresh_products();
                Task::none()
            }
            Message::SubmitSearchOrBarcode => {
                let query = self.search_query.trim().to_string();
                if query.is_empty() {
                    return Task::none();
                }
                let now = Instant::now();
                if self.is_duplicate_barcode_at(&query, now) {
                    self.search_query.clear();
                    self.refresh_products();
                    return Task::none();
                }
                if let Ok(Some(_)) = self.catalog.lookup_barcode(&self.active_scope_key, &query) {
                    let _ = self.handle_barcode_scan_at(&query, now);
                } else if self.products.len() == 1 {
                    let only = self.products[0].clone();
                    if let Err(err) = self.add_catalog_product(&only) {
                        self.set_error(err);
                    }
                }
                Task::none()
            }
            Message::GridPrevPage => {
                self.grid_page = self.grid_page.saturating_sub(1);
                Task::none()
            }
            Message::GridNextPage => {
                let total = self.total_grid_pages();
                if self.grid_page + 1 < total {
                    self.grid_page += 1;
                }
                Task::none()
            }
            Message::AddProductToCart(product_id) => {
                if let Some(prod) = self
                    .products
                    .iter()
                    .find(|p| p.id == product_id)
                    .cloned()
                {
                    if let Err(err) = self.add_catalog_product(&prod) {
                        self.set_error(err);
                    }
                }
                Task::none()
            }
            Message::ToggleManualPanel => {
                self.show_manual_entry = !self.show_manual_entry;
                Task::none()
            }
            Message::ManualNameChanged(v) => {
                self.manual_name = v;
                Task::none()
            }
            Message::ManualPriceChanged(v) => {
                self.manual_price = v;
                Task::none()
            }
            Message::ManualQtyChanged(v) => {
                self.manual_qty = v;
                Task::none()
            }
            Message::AddManualItem => {
                let price = parse_rp(self.manual_price.trim()).unwrap_or(0.0);
                let qty = self.manual_qty.trim().parse::<f64>().unwrap_or(1.0);
                let name = self.manual_name.clone();
                match self.add_manual_cart_item(&name, price, qty) {
                    Ok(()) => {
                        self.manual_name.clear();
                        self.manual_price.clear();
                        self.manual_qty = "1".to_string();
                        self.show_manual_entry = false;
                    }
                    Err(err) => self.set_error(err),
                }
                Task::none()
            }
            Message::IncrementCartItem(idx) => {
                self.update_cart_qty(idx, 1.0);
                Task::none()
            }
            Message::DecrementCartItem(idx) => {
                self.update_cart_qty(idx, -1.0);
                Task::none()
            }
            Message::RemoveCartItem(idx) => {
                if idx < self.cart.len() {
                    self.cart.remove(idx);
                    self.push_pole_display(None, None, None, None);
                }
                Task::none()
            }
            Message::ClearCart => {
                self.cart.clear();
                self.discount_input.clear();
                self.payment_received_input.clear();
                self.selected_customer = None;
                self.push_pole_display(None, None, None, None);
                self.set_info("Keranjang dikosongkan.");
                Task::none()
            }
            Message::DiscountInputChanged(v) => {
                self.discount_input = v;
                Task::none()
            }
            Message::PaymentReceivedChanged(v) => {
                self.payment_received_input = v;
                Task::none()
            }
            Message::SetExactCash => {
                let payable = self.cart_payable().round() as i64;
                self.payment_received_input = payable.to_string();
                Task::none()
            }
            Message::AddCashPreset(amount) => {
                let current = self.parsed_payment_received();
                let next = (current + amount).round() as i64;
                self.payment_received_input = next.to_string();
                Task::none()
            }
            Message::SubmitCashCheckout => {
                match self.submit_offline_checkout("CASH", false) {
                    Ok(res) => {
                        self.set_info(format!(
                            "Checkout TUNAI berhasil ({}). Kembalian: {}",
                            res.entry.offline_receipt_code,
                            format_rp(res.entry.receipt_snapshot.change)
                        ));
                    }
                    Err(err) => self.set_error(err),
                }
                Task::none()
            }
            Message::CustomerQueryChanged(q) => {
                self.customer_query = q;
                self.refresh_customers();
                Task::none()
            }
            Message::SelectCustomer(id) => {
                if let Some(cust) = self.customers.iter().find(|c| c.id == id).cloned() {
                    self.set_info(format!(
                        "Member '{}' ({} stempel) ditautkan (attach-to-earn).",
                        cust.name, cust.stamp_balance
                    ));
                    self.selected_customer = Some(cust);
                }
                Task::none()
            }
            Message::ClearSelectedCustomer => {
                self.selected_customer = None;
                Task::none()
            }
            Message::ScalePricePerKgChanged(v) => {
                self.scale_price_per_kg = v;
                Task::none()
            }
            Message::ScaleItemLabelChanged(v) => {
                self.scale_item_label = v;
                Task::none()
            }
            Message::ReadScaleWeight => {
                if !self.config.scale_enabled || self.config.scale_port.trim().is_empty() {
                    self.set_error("Timbangan RS-232 belum diaktifkan/dikonfigurasi di Pengaturan.");
                    return Task::none();
                }
                if self.scale_busy {
                    return Task::none();
                }
                self.scale_busy = true;
                let port = self.config.scale_port.clone();
                let baud = self.config.scale_baud_rate;
                let proto = to_hw_scale_protocol(self.config.scale_protocol);
                run_blocking(
                    move || read_scale_weight_serial(&port, baud, proto),
                    Message::ScaleReadCompleted,
                )
            }
            Message::ScaleReadCompleted(res) => {
                self.scale_busy = false;
                match res {
                    Ok(reading) => {
                        self.set_info(format!(
                            "Timbangan terbaca: {:.3} kg ({})",
                            reading.weight_kg,
                            if reading.stable { "stabil" } else { "belum stabil" }
                        ));
                        self.last_scale_reading = Some(reading);
                    }
                    Err(err) => self.set_error(err),
                }
                Task::none()
            }
            Message::AddWeighedItemToCart => {
                let Some(reading) = self.last_scale_reading.clone() else {
                    self.set_error("Baca berat timbangan terlebih dahulu.");
                    return Task::none();
                };
                if reading.weight_kg <= 0.0 {
                    self.set_error("Berat timbangan harus > 0 kg.");
                    return Task::none();
                }
                let price_per_kg = parse_rp(self.scale_price_per_kg.trim()).unwrap_or(0.0);
                if price_per_kg <= 0.0 {
                    self.set_error("Masukkan harga per kg yang valid.");
                    return Task::none();
                }
                let total_price = (reading.weight_kg * price_per_kg).round();
                let base_label = if self.scale_item_label.trim().is_empty() {
                    "Item Timbangan"
                } else {
                    self.scale_item_label.trim()
                };
                let label = format!("{base_label} ({:.3} kg)", reading.weight_kg);
                if let Err(err) = self.add_manual_cart_item(&label, total_price, 1.0) {
                    self.set_error(err);
                }
                Task::none()
            }
            Message::ToggleAutoPrint(val) => {
                self.auto_print_receipt = val;
                Task::none()
            }
            Message::CloseReceiptPreview => {
                self.receipt_preview = None;
                Task::none()
            }
            Message::PrintPreviewReceipt => {
                let Some(preview) = self
                    .receipt_preview
                    .as_ref()
                    .or(self.last_receipt.as_ref())
                    .cloned()
                else {
                    self.set_error("Belum ada struk transaksi untuk dicetak.");
                    return Task::none();
                };
                match print_raw_bytes(&preview.raw_escpos_bytes, &self.config) {
                    Ok(res) => self.set_info(format!(
                        "Struk {} dikirim ke printer {} ({} byte).",
                        preview.receipt_code, res.target, res.bytes_written
                    )),
                    Err(err) => self.set_error(err),
                }
                Task::none()
            }
            Message::OpenCashDrawer => {
                match open_cash_drawer_sync(&self.config) {
                    Ok(res) => self.set_info(format!("Laci kasir dibuka via {}.", res.target)),
                    Err(err) => self.set_error(err),
                }
                Task::none()
            }
            Message::StockQueryChanged(q) => {
                self.stock_query = q;
                self.stock_page = 0;
                self.refresh_stock_products();
                Task::none()
            }
            Message::ToggleLowStockOnly(val) => {
                self.stock_low_only = val;
                self.stock_page = 0;
                self.refresh_stock_products();
                Task::none()
            }
            Message::StockPrevPage => {
                self.stock_page = self.stock_page.saturating_sub(1);
                Task::none()
            }
            Message::StockNextPage => {
                let total = self.total_stock_pages();
                if self.stock_page + 1 < total {
                    self.stock_page += 1;
                }
                Task::none()
            }
            Message::RefreshLocalReport => {
                self.refresh_local_report();
                self.set_info("Laporan harian WIB diperbarui.");
                Task::none()
            }
            Message::LoginUsernameChanged(v) => {
                self.login_username = v;
                Task::none()
            }
            Message::LoginPinChanged(v) => {
                self.login_pin = v;
                Task::none()
            }
            Message::SubmitLogin => {
                if self.sync_busy {
                    return Task::none();
                }
                self.sync_busy = true;
                let sync = self.sync.clone();
                let server = self.config.server_url.clone();
                let user = self.login_username.clone();
                let pin = self.login_pin.clone();
                run_blocking(
                    move || sync.login(&server, &user, &pin),
                    Message::LoginCompleted,
                )
            }
            Message::LoginCompleted(res) => {
                self.sync_busy = false;
                self.login_pin.clear();
                match res {
                    Ok(login_res) => {
                        self.reload_all_local_data();
                        self.set_info(login_res.message);
                    }
                    Err(err) => self.set_error(err),
                }
                Task::none()
            }
            Message::SubmitLogout => {
                if self.sync_busy {
                    return Task::none();
                }
                self.sync_busy = true;
                let sync = self.sync.clone();
                run_blocking(move || sync.logout(), Message::LogoutCompleted)
            }
            Message::LogoutCompleted(res) => {
                self.sync_busy = false;
                match res {
                    Ok(()) => {
                        self.cart.clear();
                        self.selected_customer = None;
                        self.reload_all_local_data();
                        self.set_info(
                            "Logout berhasil. Sesi & PII member dihapus, antrean outbox tetap terjaga.",
                        );
                    }
                    Err(err) => self.set_error(err),
                }
                Task::none()
            }
            Message::ShiftStartingCashChanged(v) => {
                self.shift_starting_cash = v;
                Task::none()
            }
            Message::SubmitOpenShift => {
                if self.sync_busy {
                    return Task::none();
                }
                let starting_cash = parse_rp(self.shift_starting_cash.trim()).unwrap_or(0.0);
                self.sync_busy = true;
                let sync = self.sync.clone();
                let server = self.config.server_url.clone();
                run_blocking(
                    move || {
                        sync.open_shift(&server, starting_cash)
                            .map(|_| format!("Shift kasir dibuka (modal {}).", format_rp(starting_cash)))
                    },
                    Message::OpenShiftCompleted,
                )
            }
            Message::OpenShiftCompleted(res) => {
                self.sync_busy = false;
                match res {
                    Ok(msg) => self.set_info(msg),
                    Err(err) => self.set_error(err),
                }
                Task::none()
            }
            Message::TriggerSyncNow => {
                if self.sync_busy {
                    return Task::none();
                }
                self.sync_busy = true;
                let sync = self.sync.clone();
                let server = self.config.server_url.clone();
                let scope_key = self.active_scope_key.clone();
                run_blocking(
                    move || sync.sync_now(&server, Some(&scope_key)),
                    Message::SyncCompleted,
                )
            }
            Message::BackgroundSyncTick => {
                if self.sync_busy || !self.sync.has_sync_session() {
                    return Task::none();
                }
                let sync = self.sync.clone();
                let server = self.config.server_url.clone();
                run_blocking(
                    move || match sync.try_sync_background(&server)? {
                        Some(report) => Ok(report),
                        None => Ok(OfflineSyncReport {
                            status: pos_core::offline_sync::OfflineSyncStatus::Idle,
                            synced_count: 0,
                            conflict_count: 0,
                            retried_count: 0,
                            catalog_refreshed: false,
                            message: String::new(),
                        }),
                    },
                    Message::SyncCompleted,
                )
            }
            Message::SyncCompleted(res) => {
                self.sync_busy = false;
                match res {
                    Ok(report) => {
                        self.reload_all_local_data();
                        if !report.message.is_empty() {
                            let is_err = matches!(
                                report.status,
                                pos_core::offline_sync::OfflineSyncStatus::Error
                                    | pos_core::offline_sync::OfflineSyncStatus::AuthRequired
                                    | pos_core::offline_sync::OfflineSyncStatus::ShiftRequired
                            );
                            if is_err {
                                self.set_error(report.message);
                            } else {
                                self.set_info(report.message);
                            }
                        }
                    }
                    Err(err) => self.set_error(err),
                }
                Task::none()
            }
            Message::ToggleIncludeSynced(val) => {
                self.include_synced_outbox = val;
                self.refresh_outbox();
                Task::none()
            }
            Message::RequeueOutboxEntry(key) => {
                match self.outbox.requeue_entry(&key) {
                    Ok(_) => {
                        self.refresh_outbox();
                        self.set_info("Entri outbox dijadwalkan ulang ke antrean.");
                    }
                    Err(err) => self.set_error(err),
                }
                Task::none()
            }
            Message::DeleteOutboxEntry(key) => {
                match self.outbox.delete_sale(&key) {
                    Ok(true) => {
                        self.refresh_outbox();
                        self.refresh_local_report();
                        self.set_info("Entri outbox dihapus.");
                    }
                    Ok(false) => self.set_error("Entri outbox tidak ditemukan."),
                    Err(err) => self.set_error(err),
                }
                Task::none()
            }
            Message::SettingsServerUrlChanged(v) => {
                self.settings_draft.server_url = v;
                Task::none()
            }
            Message::SettingsLowSpecModeSelected(m) => {
                self.settings_draft.low_spec_mode = m;
                Task::none()
            }
            Message::SettingsPrinterTransportSelected(t) => {
                self.settings_draft.printer_transport = t;
                Task::none()
            }
            Message::SettingsPrinterNameChanged(v) => {
                self.settings_draft.printer_name = v;
                Task::none()
            }
            Message::SettingsPrinterTcpHostChanged(v) => {
                self.settings_draft.printer_tcp_host = v;
                Task::none()
            }
            Message::SettingsPrinterTcpPortChanged(v) => {
                self.settings_draft.printer_tcp_port = v;
                Task::none()
            }
            Message::SettingsPrinterSerialPortChanged(v) => {
                self.settings_draft.printer_serial_port = v;
                Task::none()
            }
            Message::SettingsPrinterBaudChanged(v) => {
                self.settings_draft.printer_baud_rate = v;
                Task::none()
            }
            Message::SettingsScaleEnabledToggled(v) => {
                self.settings_draft.scale_enabled = v;
                Task::none()
            }
            Message::SettingsScalePortChanged(v) => {
                self.settings_draft.scale_port = v;
                Task::none()
            }
            Message::SettingsScaleBaudChanged(v) => {
                self.settings_draft.scale_baud_rate = v;
                Task::none()
            }
            Message::SettingsScaleProtocolSelected(p) => {
                self.settings_draft.scale_protocol = p;
                Task::none()
            }
            Message::SettingsPoleModeSelected(m) => {
                self.settings_draft.customer_display_mode = m;
                Task::none()
            }
            Message::SettingsPolePortChanged(v) => {
                self.settings_draft.customer_display_port = v;
                Task::none()
            }
            Message::SettingsPoleBaudChanged(v) => {
                self.settings_draft.customer_display_baud_rate = v;
                Task::none()
            }
            Message::SettingsBarcodeModeSelected(m) => {
                self.settings_draft.barcode_hid_mode = m;
                Task::none()
            }
            Message::SettingsBarcodePortChanged(v) => {
                self.settings_draft.barcode_serial_port = v;
                Task::none()
            }
            Message::SettingsBarcodeBaudChanged(v) => {
                self.settings_draft.barcode_baud_rate = v;
                Task::none()
            }
            Message::SettingsBarcodeVidPidChanged(v) => {
                self.settings_draft.barcode_hid_vid_pid = v;
                Task::none()
            }
            Message::SaveHardwareSettings => {
                match self.build_config_from_draft()
                    .and_then(|cfg| save_config_to_path(&self.paths.config_path, &cfg))
                {
                    Ok(saved) => {
                        self.config = saved.clone();
                        self.settings_draft = HardwareSettingsDraft::from(&saved);
                        let (profile, decision) = configure_backend_before_boot(
                            saved.low_spec_mode,
                            env!("CARGO_PKG_VERSION"),
                        );
                        self.system_profile = profile;
                        self.renderer_decision = decision;
                        self.set_info("Pengaturan perangkat & server disimpan.");
                    }
                    Err(err) => self.set_error(err),
                }
                Task::none()
            }
            Message::RefreshHardwareInventory => {
                self.printers_inventory = Some(list_system_printers_sync());
                self.barcode_devices = list_barcode_devices();
                self.set_info("Daftar printer, port serial, dan scanner diperbarui.");
                Task::none()
            }
            Message::TestPrintEscPos => {
                let test_bytes = b"\x1B@\x1Ba\x01FAHINEX POS NATIVE\nTEST PRINT OK\n\n\n\x1DV\x00";
                match print_raw_bytes(test_bytes, &self.config) {
                    Ok(res) => self.set_info(format!("Test print berhasil ke {}.", res.target)),
                    Err(err) => self.set_error(err),
                }
                Task::none()
            }
            Message::TestPoleDisplay => {
                let payload = CustomerDisplayPayload {
                    line1: "FAHINEX POS NATIVE".to_string(),
                    line2: "POLE DISPLAY OK".to_string(),
                    ..CustomerDisplayPayload::default()
                };
                match write_pole_display_serial(
                    &self.config.customer_display_port,
                    self.config.customer_display_baud_rate,
                    &payload,
                ) {
                    Ok(n) => self.set_info(format!("Pole display test terkirim ({n} byte).")),
                    Err(err) => self.set_error(err),
                }
                Task::none()
            }
            Message::ClearPoleDisplay => {
                match clear_pole_display_serial(
                    &self.config.customer_display_port,
                    self.config.customer_display_baud_rate,
                ) {
                    Ok(()) => self.set_info("Pole display dibersihkan."),
                    Err(err) => self.set_error(err),
                }
                Task::none()
            }
            Message::TestScaleTare => {
                match tare_scale_serial(&self.config.scale_port, self.config.scale_baud_rate) {
                    Ok(_) => self.set_info("Perintah tare timbangan terkirim."),
                    Err(err) => self.set_error(err),
                }
                Task::none()
            }
            Message::RefreshLogDiagnostics => {
                self.log_diagnostics = self
                    .logger
                    .as_ref()
                    .and_then(|l| l.get_diagnostics(Some(80)).ok());
                self.set_info("Log diagnostik diperbarui.");
                Task::none()
            }
        }
    }

    fn build_config_from_draft(&self) -> Result<DesktopConfig, String> {
        let mut cfg = self.config.clone();
        cfg.server_url = self.settings_draft.server_url.clone();
        cfg.low_spec_mode = self.settings_draft.low_spec_mode;
        cfg.printer_transport = self.settings_draft.printer_transport;
        cfg.printer_name = self.settings_draft.printer_name.clone();
        cfg.printer_tcp_host = self.settings_draft.printer_tcp_host.clone();
        cfg.printer_tcp_port = self
            .settings_draft
            .printer_tcp_port
            .trim()
            .parse::<u16>()
            .map_err(|_| "Port TCP printer harus angka 1..65535.".to_string())?;
        cfg.printer_serial_port = self.settings_draft.printer_serial_port.clone();
        cfg.printer_baud_rate = self
            .settings_draft
            .printer_baud_rate
            .trim()
            .parse::<u32>()
            .map_err(|_| "Baud rate printer harus angka > 0.".to_string())?;

        cfg.scale_enabled = self.settings_draft.scale_enabled;
        cfg.scale_port = self.settings_draft.scale_port.clone();
        cfg.scale_baud_rate = self
            .settings_draft
            .scale_baud_rate
            .trim()
            .parse::<u32>()
            .map_err(|_| "Baud rate timbangan harus angka > 0.".to_string())?;
        cfg.scale_protocol = self.settings_draft.scale_protocol;

        cfg.customer_display_mode = self.settings_draft.customer_display_mode;
        cfg.customer_display_port = self.settings_draft.customer_display_port.clone();
        cfg.customer_display_baud_rate = self
            .settings_draft
            .customer_display_baud_rate
            .trim()
            .parse::<u32>()
            .map_err(|_| "Baud rate customer display harus angka > 0.".to_string())?;

        cfg.barcode_hid_mode = self.settings_draft.barcode_hid_mode;
        cfg.barcode_serial_port = self.settings_draft.barcode_serial_port.clone();
        cfg.barcode_baud_rate = self
            .settings_draft
            .barcode_baud_rate
            .trim()
            .parse::<u32>()
            .map_err(|_| "Baud rate barcode scanner harus angka > 0.".to_string())?;
        cfg.barcode_hid_vid_pid = self.settings_draft.barcode_hid_vid_pid.clone();

        Ok(cfg)
    }

    pub fn subscription(&self) -> Subscription<Message> {
        let wedge = wedge_subscription(Message::RawKeyPressed);
        let hw_cfg = HardwareScannerConfig {
            mode: self.config.barcode_hid_mode,
            serial_port: self.config.barcode_serial_port.clone(),
            baud_rate: self.config.barcode_baud_rate,
            vid_pid: self.config.barcode_hid_vid_pid.clone(),
        };
        let hw_scanner = hardware_barcode_subscription(
            hw_cfg,
            Message::HardwareBarcodeEvent,
            Message::HardwareBarcodeError,
        );
        let bg_sync = iced::time::every(Duration::from_secs(BACKGROUND_SYNC_TICK_SECS))
            .map(|_| Message::BackgroundSyncTick);

        Subscription::batch([wedge, hw_scanner, bg_sync])
    }
}

fn to_hw_scale_protocol(proto: ConfigScaleProtocol) -> HwScaleProtocol {
    match proto {
        ConfigScaleProtocol::Auto => HwScaleProtocol::Auto,
        ConfigScaleProtocol::Cas => HwScaleProtocol::Cas,
        ConfigScaleProtocol::Toledo => HwScaleProtocol::Toledo,
        ConfigScaleProtocol::Generic => HwScaleProtocol::GenericAscii,
    }
}

fn slice_page<T>(items: &[T], page: usize, page_size: usize) -> &[T] {
    if items.is_empty() || page_size == 0 {
        return &[];
    }
    let start = page.saturating_mul(page_size).min(items.len());
    let end = (start + page_size).min(items.len());
    &items[start..end]
}

fn page_count(len: usize, page_size: usize) -> usize {
    if len == 0 || page_size == 0 {
        1
    } else {
        len.div_ceil(page_size)
    }
}

fn run_blocking<F, T>(work: F, map: fn(Result<T, String>) -> Message) -> Task<Message>
where
    F: FnOnce() -> Result<T, String> + Send + 'static,
    T: Send + 'static,
{
    let (tx, rx) = iced::futures::channel::oneshot::channel();
    std::thread::spawn(move || {
        let _ = tx.send(work());
    });
    Task::perform(async move { rx.await }, move |res| match res {
        Ok(inner) => map(inner),
        Err(_) => map(Err("Worker background berhenti tak terduga.".to_string())),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::renderer::resolve_renderer_backend;
    use pos_core::offline_catalog::{
        LocalCustomerInput, LocalProductInput, LocalScopeInput, PricingTierDto,
    };
    use pos_core::system::collect_system_profile;
    use pos_core::vault::MemorySessionVault;
    use std::fs;
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};
    use uuid::Uuid;

    fn unique_temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("time")
            .as_nanos();
        std::env::temp_dir().join(format!(
            "fahinex-native-state-{label}-{}-{nanos}",
            std::process::id()
        ))
    }

    fn seeded_state(label: &str) -> (PathBuf, AppState) {
        let dir = unique_temp_dir(label);
        fs::create_dir_all(&dir).unwrap();
        let paths = AppPaths::in_temp_dir(dir.clone());
        let cfg = DesktopConfig::default();
        let profile = collect_system_profile(LowSpecMode::Auto, "0.1.0");
        let decision = resolve_renderer_backend(&profile, None, None);
        let vault: Arc<dyn SessionVault> = Arc::new(MemorySessionVault::new());

        let mut state = AppState::init_with_vault(paths, cfg, profile, decision, None, Some(vault))
            .expect("state boots cleanly");

        let prod_id = Uuid::new_v4().to_string();
        let cust_id = Uuid::new_v4().to_string();
        state
            .catalog
            .cache_full_snapshot(
                LocalScopeInput {
                    scope_key: "t1:o1".to_string(),
                    tenant_id: "t1".to_string(),
                    outlet_id: "o1".to_string(),
                    tenant_name: "Warung Rafilah".to_string(),
                    outlet_name: "Cabang Utama".to_string(),
                    user_id: "u1".to_string(),
                    username: "kasir1".to_string(),
                    full_name: "Kasir Rafilah".to_string(),
                    user_role: "cashier".to_string(),
                    last_synced_at: None,
                },
                vec![LocalProductInput {
                    id: prod_id,
                    barcode: "89910021".to_string(),
                    name: "Beras Pandan Wangi 5kg".to_string(),
                    category: "Sembako".to_string(),
                    unit: "sak".to_string(),
                    sell_price: "70000".to_string(),
                    stock_qty: "10".to_string(),
                    auto_convert_stock: 0,
                    effective_stock: 10,
                    pricing_tiers: vec![PricingTierDto {
                        id: None,
                        product_id: None,
                        min_qty: 3.0,
                        tier_price: 68000.0,
                        name: "Grosir 3+".to_string(),
                    }],
                    active_discount: None,
                    updated_at: None,
                }],
                vec![],
                vec![LocalCustomerInput {
                    id: cust_id,
                    name: "Bu Siti".to_string(),
                    phone: "08123456789".to_string(),
                    phone_normalized: "628123456789".to_string(),
                    stamp_balance: 4,
                    lifetime_stamps: 14,
                    total_visits: 6,
                    updated_at: None,
                }],
                None,
                None,
            )
            .expect("seed snapshot");

        state.reload_all_local_data();
        (dir, state)
    }

    #[test]
    fn offline_cash_checkout_updates_stock_enqueues_outbox_and_builds_receipt() {
        let (dir, mut state) = seeded_state("cash-checkout");

        // Scan barcode -> adds 1 unit (Rp 70.000)
        state.handle_barcode_scan("89910021");
        assert_eq!(state.cart.len(), 1);
        assert_eq!(state.cart_subtotal(), 70_000.0);

        // Increment to 3 -> triggers Grosir 3+ tier (Rp 68.000 x 3 = Rp 204.000)
        state.update_cart_qty(0, 1.0);
        state.update_cart_qty(0, 1.0);
        assert_eq!(state.cart[0].quantity, 3.0);
        assert_eq!(state.cart[0].unit_price, 68_000.0);
        assert_eq!(state.cart_subtotal(), 204_000.0);

        // Attach loyalty member (attach-to-earn)
        let cid = state.customers[0].id.clone();
        state.selected_customer = Some(state.customers[0].clone());

        // Apply Rp 4.000 discount (within 25% cap), pay Rp 210.000 -> change Rp 10.000
        state.discount_input = "4000".to_string();
        state.payment_received_input = "210000".to_string();

        let res = state
            .submit_offline_checkout("CASH", false)
            .expect("CASH checkout succeeds");
        assert_eq!(res.entry.payload.payment_method, "CASH");
        assert_eq!(res.entry.payload.customer_id.as_deref(), Some(cid.as_str()));
        assert!(!res.entry.payload.redeem_loyalty_reward);
        assert_eq!(res.entry.receipt_snapshot.total, 200_000.0);
        assert_eq!(res.entry.receipt_snapshot.change, 10_000.0);
        assert_eq!(res.updated_stocks[0].effective_stock, 7);

        assert!(state.cart.is_empty());
        assert_eq!(state.outbox_summary.queued_count, 1);
        assert!(state.last_receipt.is_some());

        let report = state.local_report.as_ref().expect("daily report populated");
        assert_eq!(report.tx_count, 1);
        assert_eq!(report.total_cash_sales, 200_000.0);

        drop(state);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn rejects_retired_bon_kasbon_non_cash_loyalty_redemption_and_over_25pct_discount() {
        let (dir, mut state) = seeded_state("reject-invalid");
        state.handle_barcode_scan("89910021");
        state.payment_received_input = "100000".to_string();

        for forbidden in ["BON", "KASBON", "DEBT", "QRIS", "TRANSFER", "SPLIT"] {
            let err = state
                .submit_offline_checkout(forbidden, false)
                .expect_err("non-CASH payment must fail");
            assert!(err.contains("CASH"));
        }

        let loyalty_err = state
            .submit_offline_checkout("CASH", true)
            .expect_err("offline loyalty reward redemption must fail");
        assert!(loyalty_err.contains("online"));

        // 25% of 70.000 = 17.500 -> 20.000 must fail
        state.discount_input = "20000".to_string();
        let disc_err = state
            .submit_offline_checkout("CASH", false)
            .expect_err("discount > 25% must fail");
        assert!(disc_err.contains("25%"));

        // Outbox remains untouched
        assert_eq!(state.outbox_summary.queued_count, 0);

        drop(state);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn virtual_slice_and_low_stock_filter_bound_rendered_items() {
        let dir = unique_temp_dir("virtual-slice");
        fs::create_dir_all(&dir).unwrap();
        let paths = AppPaths::in_temp_dir(dir.clone());
        let cfg = DesktopConfig::default();
        let profile = collect_system_profile(LowSpecMode::Auto, "0.1.0");
        let decision = resolve_renderer_backend(&profile, None, None);
        let vault: Arc<dyn SessionVault> = Arc::new(MemorySessionVault::new());

        let mut state = AppState::init_with_vault(paths, cfg, profile, decision, None, Some(vault))
            .expect("state boots cleanly");

        let products: Vec<LocalProductInput> = (0..60)
            .map(|i| LocalProductInput {
                id: Uuid::new_v4().to_string(),
                barcode: format!("899000{i:02}"),
                name: format!("Produk {i:02}"),
                category: "Umum".to_string(),
                unit: "pcs".to_string(),
                sell_price: "5000".to_string(),
                stock_qty: if i < 5 { "2" } else { "20" }.to_string(),
                auto_convert_stock: 0,
                effective_stock: if i < 5 { 2 } else { 20 },
                pricing_tiers: vec![],
                active_discount: None,
                updated_at: None,
            })
            .collect();

        state
            .catalog
            .cache_full_snapshot(
                LocalScopeInput {
                    scope_key: "t1:o1".to_string(),
                    tenant_id: "t1".to_string(),
                    outlet_id: "o1".to_string(),
                    tenant_name: "Warung Rafilah".to_string(),
                    outlet_name: "Pusat".to_string(),
                    user_id: "u1".to_string(),
                    username: "kasir".to_string(),
                    full_name: "Kasir".to_string(),
                    user_role: "cashier".to_string(),
                    last_synced_at: None,
                },
                products,
                vec![],
                vec![],
                None,
                None,
            )
            .unwrap();

        state.reload_all_local_data();
        assert_eq!(state.products.len(), 60);
        assert_eq!(state.total_grid_pages(), 3);
        assert_eq!(state.visible_product_slice().len(), VIRTUAL_SLICE_SIZE);

        state.grid_page = 2;
        assert_eq!(state.visible_product_slice().len(), 60 - 2 * VIRTUAL_SLICE_SIZE);

        state.stock_low_only = true;
        state.refresh_stock_products();
        assert_eq!(state.stock_products.len(), 5);

        drop(state);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn raw_hid_mode_ignores_wedge_barcode_and_dedups_within_400ms() {
        let (dir, mut state) = seeded_state("dedup-raw-hid");
        state.config.barcode_hid_mode = BarcodeCaptureMode::RawHid;

        // Simulate rapid wedge burst while BarcodeCaptureMode::RawHid is active
        let mut t = Instant::now();
        for (idx, ch) in "89910021".chars().enumerate() {
            if idx > 0 {
                t += Duration::from_millis(6);
            }
            let s = ch.to_string();
            let _ = state.update(Message::RawKeyPressed(RawKeyPress {
                key: iced::keyboard::Key::Character(s.clone().into()),
                text: Some(s),
                modifiers: iced::keyboard::Modifiers::empty(),
                captured: false,
                at: t,
            }));
        }
        t += Duration::from_millis(6);
        let _ = state.update(Message::RawKeyPressed(RawKeyPress {
            key: iced::keyboard::Key::Named(iced::keyboard::key::Named::Enter),
            text: None,
            modifiers: iced::keyboard::Modifiers::empty(),
            captured: false,
            at: t,
        }));

        // Wedge barcode scan MUST be ignored in RawHid mode
        assert!(state.cart.is_empty());

        // Hotkeys MUST still work in RawHid mode
        let _ = state.update(Message::RawKeyPressed(RawKeyPress {
            key: iced::keyboard::Key::Named(iced::keyboard::key::Named::F2),
            text: None,
            modifiers: iced::keyboard::Modifiers::empty(),
            captured: false,
            at: t + Duration::from_millis(10),
        }));
        assert_eq!(state.route, ActiveRoute::Stock);

        // HardwareBarcodeEvent adds item normally
        let _ = state.update(Message::HardwareBarcodeEvent(BarcodeEvent {
            code: "89910021".to_string(),
            source: "raw_hid".to_string(),
            vid_pid: Some("05e0:1200".to_string()),
        }));
        assert_eq!(state.route, ActiveRoute::WarungPos);
        assert_eq!(state.cart.len(), 1);
        assert_eq!(state.cart[0].quantity, 1.0);

        // Duplicate scan within 400ms (via SubmitSearchOrBarcode or handle_barcode_scan_at) is ignored
        state.search_query = "89910021".to_string();
        let _ = state.update(Message::SubmitSearchOrBarcode);
        assert_eq!(state.cart[0].quantity, 1.0);

        let base = Instant::now() + Duration::from_secs(2);
        assert!(state.handle_barcode_scan_at("89910021", base));
        assert_eq!(state.cart[0].quantity, 2.0);
        assert!(!state.handle_barcode_scan_at("89910021", base + Duration::from_millis(150)));
        assert_eq!(state.cart[0].quantity, 2.0);
        assert!(state.handle_barcode_scan_at("89910021", base + Duration::from_millis(450)));
        assert_eq!(state.cart[0].quantity, 3.0);

        drop(state);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn rejects_negative_discount_input() {
        let (dir, mut state) = seeded_state("neg-discount");
        state.handle_barcode_scan("89910021");
        state.discount_input = "-500".to_string();

        let err = state
            .parsed_discount()
            .expect_err("negative discount string must fail");
        assert!(err.contains("negatif"));

        let checkout_err = state
            .submit_offline_checkout("CASH", false)
            .expect_err("checkout with negative discount must fail");
        assert!(checkout_err.contains("negatif"));

        drop(state);
        let _ = fs::remove_dir_all(&dir);
    }
}
