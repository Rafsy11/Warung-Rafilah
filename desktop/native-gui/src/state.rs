use crate::paths::AppPaths;
use crate::receipt::{build_offline_receipt, ReceiptStoreInfo, ThermalReceiptPreview};
use crate::renderer::{
    clear_renderer_sentinel, configure_backend_before_boot_with_sentinel, RendererBackend,
    RendererDecision,
};
use crate::scanner::{
    hardware_barcode_subscription, wedge_subscription, HardwareScannerConfig, HotkeyAction,
    RawKeyPress, RootScannerPipeline, ScannerAction, SCANNER_IDLE_RESET_MS,
};
use crate::theme::ThemeMode;
use iced::widget::text_input;
use iced::{Subscription, Task};
use pos_core::config::{
    save_config_to_path, BarcodeCaptureMode, CustomerDisplayMode, DesktopConfig, LowSpecMode,
    PrinterTransport, ScaleProtocol as ConfigScaleProtocol,
};
use pos_core::currency::{format_rp, parse_rp};
use pos_core::kiosk_pin::KioskPinManager;
use pos_core::logging::{LogDiagnostics, RotatingFileLogger};
use pos_core::offline_catalog::{
    LocalCustomerRecord, LocalDailyReportSummary, LocalDiscountRecord, LocalLoyaltyProgramRecord,
    LocalProductRecord, LocalScopeRecord, OfflineBootstrapPayload, OfflineCashCheckoutInput,
    OfflineCashCheckoutResult, OfflineCatalogStore, DEFAULT_SCOPE_KEY,
    MAX_OFFLINE_MANUAL_DISCOUNT_PCT,
};
use pos_core::offline_sync::{
    OfflineLogoutResult, OfflineSyncEngine, OfflineSyncLoginResult, OfflineSyncReport,
    OfflineSyncStatus,
};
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
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

pub const VIRTUAL_SLICE_SIZE: usize = 24;
pub const LOW_STOCK_THRESHOLD: i64 = 5;
const MAX_CATALOG_FETCH: usize = 1000;
const BACKGROUND_SYNC_TICK_SECS: u64 = 45;
const BARCODE_DEDUP_WINDOW_MS: u64 = 400;
pub const SEARCH_DEBOUNCE_MS: u64 = 220;
const RENDERER_SETTLE_SECS: u64 = 2;
const PERCENT_DIVISOR: f64 = 100.0;

pub fn search_input_id() -> text_input::Id {
    text_input::Id::new("warung-search-input")
}

pub fn payment_input_id() -> text_input::Id {
    text_input::Id::new("warung-payment-input")
}

pub fn manual_name_input_id() -> text_input::Id {
    text_input::Id::new("warung-manual-name-input")
}

pub fn kiosk_pin_input_id() -> text_input::Id {
    text_input::Id::new("kiosk-exit-pin-input")
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum InputField {
    SearchQuery,
    DiscountInput,
    PaymentReceived,
    ManualName,
    ManualPrice,
    ManualQty,
    CustomerQuery,
    StockQuery,
    LoginUsername,
    LoginPin,
    ShiftStartingCash,
    KioskPin,
}

#[derive(Debug, Clone)]
pub struct TextEditSnapshot {
    pub field: InputField,
    pub previous_value: String,
    pub at: Instant,
}

#[derive(Debug, Clone)]
pub struct KioskExitModal {
    pub window_id: Option<iced::window::Id>,
    pub pin_configured: bool,
    pub pin_input: String,
    pub error: Option<String>,
}

enum VfdCommand {
    Write {
        port: String,
        baud_rate: u32,
        payload: CustomerDisplayPayload,
    },
    Clear {
        port: String,
        baud_rate: u32,
    },
}

struct VfdSlot {
    pending: Option<VfdCommand>,
    shutdown: bool,
}

/// Coalescing background worker for serial 2x20 VFD pole display updates.
/// Rapid cart edits overwrite the single pending slot so stale writes never queue.
#[derive(Clone)]
pub struct VfdWorker {
    shared: Arc<(Mutex<VfdSlot>, Condvar)>,
}

impl VfdWorker {
    pub fn spawn(logger: Option<RotatingFileLogger>) -> Self {
        let shared = Arc::new((
            Mutex::new(VfdSlot {
                pending: None,
                shutdown: false,
            }),
            Condvar::new(),
        ));
        let worker_shared = Arc::clone(&shared);
        let _ = std::thread::Builder::new()
            .name("fahinex-vfd-worker".to_string())
            .spawn(move || {
                let (lock, cvar) = &*worker_shared;
                loop {
                    let cmd = {
                        let Ok(mut slot) = lock.lock() else {
                            break;
                        };
                        while slot.pending.is_none() && !slot.shutdown {
                            slot = match cvar.wait(slot) {
                                Ok(s) => s,
                                Err(_) => return,
                            };
                        }
                        if slot.shutdown && slot.pending.is_none() {
                            break;
                        }
                        slot.pending.take()
                    };
                    if let Some(cmd) = cmd {
                        let res = match cmd {
                            VfdCommand::Write {
                                port,
                                baud_rate,
                                payload,
                            } => write_pole_display_serial(&port, baud_rate, &payload).map(|_| ()),
                            VfdCommand::Clear { port, baud_rate } => {
                                clear_pole_display_serial(&port, baud_rate)
                            }
                        };
                        if let Err(err) = res {
                            if let Some(ref log) = logger {
                                log.warn("pole-display", &err);
                            }
                        }
                    }
                }
            });
        Self { shared }
    }

    pub fn enqueue_write(&self, port: String, baud_rate: u32, payload: CustomerDisplayPayload) {
        let (lock, cvar) = &*self.shared;
        if let Ok(mut slot) = lock.lock() {
            slot.pending = Some(VfdCommand::Write {
                port,
                baud_rate,
                payload,
            });
            cvar.notify_one();
        }
    }

    pub fn enqueue_clear(&self, port: String, baud_rate: u32) {
        let (lock, cvar) = &*self.shared;
        if let Ok(mut slot) = lock.lock() {
            slot.pending = Some(VfdCommand::Clear { port, baud_rate });
            cvar.notify_one();
        }
    }

    pub fn shutdown(&self) {
        let (lock, cvar) = &*self.shared;
        if let Ok(mut slot) = lock.lock() {
            slot.shutdown = true;
            cvar.notify_all();
        }
    }
}

impl Drop for AppState {
    fn drop(&mut self) {
        self.vfd_worker.shutdown();
    }
}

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
    WindowCloseRequested(iced::window::Id),
    RendererBootStable,

    // Global scanner & hotkeys
    RawKeyPressed(RawKeyPress),
    HardwareBarcodeEvent(BarcodeEvent),
    HardwareBarcodeError(String),

    // Warung POS catalog & search
    SearchQueryChanged(String),
    DebouncedCatalogSearch(u64),
    SubmitSearchOrBarcode,
    FocusPaymentInput,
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
    DebouncedCustomerSearch(u64),
    SelectCustomer(String),
    ClearSelectedCustomer,

    // Scale integration on POS
    ScalePricePerKgChanged(String),
    ScaleItemLabelChanged(String),
    ReadScaleWeight,
    ScaleReadCompleted(Result<ScaleReading, String>),
    AddWeighedItemToCart,

    // Receipt preview & ESC/POS printer (non-blocking)
    ToggleAutoPrint(bool),
    CloseReceiptPreview,
    PrintPreviewReceipt,
    ReprintLastReceipt,
    PrintCompleted(Result<String, String>),
    OpenCashDrawer,
    CashDrawerCompleted(Result<String, String>),

    // Stock view
    StockQueryChanged(String),
    DebouncedStockSearch(u64),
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
    RequestLogout,
    ConfirmLogout,
    CancelLogout,
    SubmitLogout,
    LogoutCompleted(Result<OfflineLogoutResult, String>),
    ShiftStartingCashChanged(String),
    SubmitOpenShift,
    OpenShiftCompleted(Result<String, String>),
    TriggerSyncNow,
    BackgroundSyncTick,
    SyncCompleted(Result<OfflineSyncReport, String>),
    BackgroundSyncCompleted(Result<OfflineSyncReport, String>),
    ToggleIncludeSynced(bool),
    RequeueOutboxEntry(String),
    DeleteOutboxEntry(String),

    // Kiosk exit PIN modal
    KioskPinInputChanged(String),
    SubmitKioskPinExit,
    CloseKioskPinModal,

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
    HardwareInventoryCompleted(NativePrintersResponse, Vec<BarcodeDeviceInfo>),
    TestPrintEscPos,
    TestPoleDisplay,
    ClearPoleDisplay,
    PoleDisplayCompleted(Result<String, String>),
    TestScaleTare,
    ScaleTareCompleted(Result<bool, String>),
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
    pub boot_low_spec_mode: LowSpecMode,
    pub boot_renderer_backend: RendererBackend,
    pub restart_required_notice: bool,
    pub renderer_boot_settled: bool,
    pub logger: Option<RotatingFileLogger>,

    pub db: SqliteWalDb,
    pub outbox: OutboxStore,
    pub catalog: OfflineCatalogStore,
    pub sync: OfflineSyncEngine,
    pub kiosk_pin: KioskPinManager,
    pub vfd_worker: VfdWorker,

    pub route: ActiveRoute,
    pub theme: ThemeMode,
    pub scanner_pipeline: RootScannerPipeline,
    pub last_barcode_scan: Option<(String, Instant)>,
    pub last_text_edit: Option<TextEditSnapshot>,
    pub burst_suppress_until: Option<Instant>,
    pub banner: Option<StatusBanner>,

    // Modals & confirmations
    pub kiosk_exit_modal: Option<KioskExitModal>,
    pub logout_confirm_pending_count: Option<usize>,

    // Cached scope & bootstrap state
    pub bootstrap: OfflineBootstrapPayload,
    pub active_scope_key: String,
    pub active_scope: Option<LocalScopeRecord>,
    pub active_discounts: Vec<LocalDiscountRecord>,
    pub store_info: ReceiptStoreInfo,

    // Warung POS state
    pub search_query: String,
    pub search_debounce_seq: u64,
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
    pub print_busy: bool,
    pub receipt_preview: Option<ThermalReceiptPreview>,
    pub last_receipt: Option<ThermalReceiptPreview>,

    // Loyalty attach-to-earn state
    pub customer_query: String,
    pub customer_debounce_seq: u64,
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
    pub stock_debounce_seq: u64,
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
    pub bg_sync_in_flight: bool,
    pub bg_sync_paused_for_subscription: bool,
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
        let kiosk_pin = KioskPinManager::new(Arc::clone(sync.vault()));
        let vfd_worker = VfdWorker::spawn(logger.clone());
        let boot_low_spec_mode = config.low_spec_mode;
        let boot_renderer_backend = renderer_decision.backend;
        let initial_banner = if renderer_decision.fallback_triggered {
            Some(StatusBanner {
                text: renderer_decision.reason.clone(),
                is_error: false,
            })
        } else if recovered > 0 {
            Some(StatusBanner {
                text: format!(
                    "{recovered} transaksi sinkronisasi tertunda dipulihkan kembali ke antrean."
                ),
                is_error: false,
            })
        } else {
            None
        };

        let mut state = Self {
            paths,
            config,
            system_profile,
            renderer_decision,
            boot_low_spec_mode,
            boot_renderer_backend,
            restart_required_notice: false,
            renderer_boot_settled: false,
            logger,
            db,
            outbox,
            catalog,
            sync,
            kiosk_pin,
            vfd_worker,
            route: ActiveRoute::WarungPos,
            theme: ThemeMode::ObsidianDark,
            scanner_pipeline: RootScannerPipeline::new(),
            last_barcode_scan: None,
            last_text_edit: None,
            burst_suppress_until: None,
            banner: initial_banner,
            kiosk_exit_modal: None,
            logout_confirm_pending_count: None,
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
                total_pending_outbox_all_scopes: 0,
            },
            active_scope_key: DEFAULT_SCOPE_KEY.to_string(),
            active_scope: None,
            active_discounts: Vec::new(),
            store_info: ReceiptStoreInfo::default(),
            search_query: String::new(),
            search_debounce_seq: 0,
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
            print_busy: false,
            receipt_preview: None,
            last_receipt: None,
            customer_query: String::new(),
            customer_debounce_seq: 0,
            customers: Vec::new(),
            selected_customer: None,
            loyalty_program: None,
            last_scale_reading: None,
            scale_price_per_kg: String::new(),
            scale_item_label: "Item Timbangan".to_string(),
            scale_busy: false,
            stock_query: String::new(),
            stock_debounce_seq: 0,
            stock_low_only: false,
            stock_products: Vec::new(),
            stock_page: 0,
            local_report: None,
            login_username: String::new(),
            login_pin: String::new(),
            shift_starting_cash: "0".to_string(),
            sync_busy: false,
            bg_sync_in_flight: false,
            bg_sync_paused_for_subscription: false,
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
    #[cfg(test)]
    pub fn submit_offline_checkout(
        &mut self,
        payment_method: &str,
        redeem_loyalty_reward: bool,
    ) -> Result<OfflineCashCheckoutResult, String> {
        self.submit_offline_checkout_inner(payment_method, redeem_loyalty_reward, true)
    }

    fn submit_offline_checkout_inner(
        &mut self,
        payment_method: &str,
        redeem_loyalty_reward: bool,
        dispatch_inline_print: bool,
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

        if dispatch_inline_print && self.auto_print_receipt {
            let bytes = preview.raw_escpos_bytes.clone();
            let cfg = self.config.clone();
            let receipt_code = result.entry.offline_receipt_code.clone();
            let logger = self.logger.clone();
            std::thread::spawn(move || {
                if let Err(err) = print_raw_bytes(&bytes, &cfg) {
                    if let Some(ref log) = logger {
                        log.warn(
                            "printer",
                            &format!("Auto-print struk {receipt_code} gagal: {err}"),
                        );
                    }
                }
            });
        }

        self.cart.clear();
        self.discount_input.clear();
        self.payment_received_input.clear();
        self.selected_customer = None;
        self.reload_all_local_data();

        Ok(result)
    }

    fn pending_outbox_all_scopes_count(&self) -> usize {
        self.outbox
            .count_pending_all_scopes()
            .map(|c| c.max(0) as usize)
            .unwrap_or_else(|_| self.bootstrap.total_pending_outbox_all_scopes.max(0) as usize)
    }

    fn should_suppress_input_at(&self, now: Instant) -> bool {
        self.scanner_pipeline.is_rapid_sequence()
            || self.burst_suppress_until.is_some_and(|until| now <= until)
    }

    fn get_input_value(&self, field: InputField) -> &str {
        match field {
            InputField::SearchQuery => &self.search_query,
            InputField::DiscountInput => &self.discount_input,
            InputField::PaymentReceived => &self.payment_received_input,
            InputField::ManualName => &self.manual_name,
            InputField::ManualPrice => &self.manual_price,
            InputField::ManualQty => &self.manual_qty,
            InputField::CustomerQuery => &self.customer_query,
            InputField::StockQuery => &self.stock_query,
            InputField::LoginUsername => &self.login_username,
            InputField::LoginPin => &self.login_pin,
            InputField::ShiftStartingCash => &self.shift_starting_cash,
            InputField::KioskPin => self
                .kiosk_exit_modal
                .as_ref()
                .map(|m| m.pin_input.as_str())
                .unwrap_or(""),
        }
    }

    fn set_input_value(&mut self, field: InputField, value: String) {
        match field {
            InputField::SearchQuery => self.search_query = value,
            InputField::DiscountInput => self.discount_input = value,
            InputField::PaymentReceived => self.payment_received_input = value,
            InputField::ManualName => self.manual_name = value,
            InputField::ManualPrice => self.manual_price = value,
            InputField::ManualQty => self.manual_qty = value,
            InputField::CustomerQuery => self.customer_query = value,
            InputField::StockQuery => self.stock_query = value,
            InputField::LoginUsername => self.login_username = value,
            InputField::LoginPin => self.login_pin = value,
            InputField::ShiftStartingCash => self.shift_starting_cash = value,
            InputField::KioskPin => {
                if let Some(ref mut modal) = self.kiosk_exit_modal {
                    modal.pin_input = value;
                }
            }
        }
    }

    /// Captures pre-edit value before mutating any field, and drops edits that arrive
    /// during an active `<35ms` HID scanner burst so payment/discount/PIN fields stay clean.
    fn apply_guarded_input(&mut self, field: InputField, next: String, now: Instant) -> bool {
        if self.should_suppress_input_at(now) {
            return false;
        }
        let prev = self.get_input_value(field).to_string();
        if prev != next {
            self.last_text_edit = Some(TextEditSnapshot {
                field,
                previous_value: prev,
                at: now,
            });
            self.set_input_value(field, next);
        }
        true
    }

    fn rollback_leaked_burst_char(&mut self, now: Instant) {
        let Some(snapshot) = self.last_text_edit.clone() else {
            return;
        };
        if now.saturating_duration_since(snapshot.at)
            <= Duration::from_millis(SCANNER_IDLE_RESET_MS + 15)
        {
            self.set_input_value(snapshot.field, snapshot.previous_value);
            self.last_text_edit = None;
        }
    }

    fn strip_leaked_barcode_from_fields(&mut self, code: &str) {
        if code.is_empty() {
            return;
        }
        let first_char = code.chars().next();
        let search_trimmed = self.search_query.clone();
        if search_trimmed == code {
            self.search_query.clear();
        } else if let Some(stripped) = search_trimmed.strip_suffix(code) {
            self.search_query = stripped.to_string();
        } else if let Some(ch) = first_char {
            if search_trimmed.len() == 1 && search_trimmed.starts_with(ch) {
                self.search_query.clear();
            } else if search_trimmed.ends_with(ch)
                && self
                    .last_text_edit
                    .as_ref()
                    .is_some_and(|s| s.field == InputField::SearchQuery)
            {
                let prev = self
                    .last_text_edit
                    .as_ref()
                    .map(|s| s.previous_value.clone())
                    .unwrap_or_default();
                self.search_query = prev;
            }
        }
    }

    fn schedule_print_task(&mut self, bytes: Vec<u8>, label: String) -> Task<Message> {
        let cfg = self.config.clone();
        self.print_busy = true;
        run_blocking(
            move || {
                print_raw_bytes(&bytes, &cfg).map(|res| {
                    format!(
                        "{label} dikirim ke printer {} ({} byte).",
                        res.target, res.bytes_written
                    )
                })
            },
            Message::PrintCompleted,
        )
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
        // Non-blocking coalescing worker: rapid cart edits overwrite the latest slot
        self.vfd_worker.enqueue_write(
            self.config.customer_display_port.clone(),
            self.config.customer_display_baud_rate,
            payload,
        );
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
            Message::RendererBootStable => {
                if !self.renderer_boot_settled {
                    self.renderer_boot_settled = true;
                    clear_renderer_sentinel(&self.paths.renderer_sentinel_path);
                }
                Task::none()
            }
            Message::WindowCloseRequested(window_id) => {
                let pin_configured = self.kiosk_pin.is_configured_best_effort();
                if pin_configured {
                    self.kiosk_exit_modal = Some(KioskExitModal {
                        window_id: Some(window_id),
                        pin_configured: true,
                        pin_input: String::new(),
                        error: None,
                    });
                    text_input::focus(kiosk_pin_input_id())
                } else {
                    if let Err(err) = self.db.checkpoint_truncate() {
                        if let Some(ref log) = self.logger {
                            log.warn("sqlite", &format!("Checkpoint saat tutup gagal: {err}"));
                        }
                    }
                    clear_renderer_sentinel(&self.paths.renderer_sentinel_path);
                    iced::window::close(window_id)
                }
            }
            Message::KioskPinInputChanged(v) => {
                let now = Instant::now();
                if !self.should_suppress_input_at(now) {
                    if let Some(ref mut modal) = self.kiosk_exit_modal {
                        self.last_text_edit = Some(TextEditSnapshot {
                            field: InputField::KioskPin,
                            previous_value: modal.pin_input.clone(),
                            at: now,
                        });
                        modal.pin_input = v;
                        modal.error = None;
                    }
                }
                Task::none()
            }
            Message::CloseKioskPinModal => {
                self.kiosk_exit_modal = None;
                Task::none()
            }
            Message::SubmitKioskPinExit => {
                let Some(modal) = self.kiosk_exit_modal.as_ref() else {
                    return Task::none();
                };
                if modal.pin_configured {
                    let pin = modal.pin_input.clone();
                    if let Err(err) = self.kiosk_pin.verify_for_exit(&pin) {
                        if let Some(ref mut m) = self.kiosk_exit_modal {
                            m.pin_input.clear();
                            m.error = Some(err);
                        }
                        return text_input::focus(kiosk_pin_input_id());
                    }
                }
                let target_window = modal.window_id;
                self.kiosk_exit_modal = None;
                if let Err(err) = self.db.checkpoint_truncate() {
                    if let Some(ref log) = self.logger {
                        log.warn("sqlite", &format!("Checkpoint saat keluar gagal: {err}"));
                    }
                }
                clear_renderer_sentinel(&self.paths.renderer_sentinel_path);
                if let Some(win_id) = target_window {
                    iced::window::close(win_id)
                } else {
                    iced::exit()
                }
            }
            Message::RawKeyPressed(raw) => {
                let was_rapid = self.scanner_pipeline.is_rapid_sequence();
                let maybe_action = self.scanner_pipeline.process_key_at(
                    &raw.key,
                    raw.text.as_deref(),
                    raw.modifiers,
                    raw.captured,
                    raw.at,
                );
                let is_rapid_now = self.scanner_pipeline.is_rapid_sequence();

                // As soon as key #2 arrives <35ms after key #1, freeze input mutations
                // and roll back leaked Char #1 BEFORE payment/discount/PIN fields stay polluted.
                if is_rapid_now {
                    self.burst_suppress_until =
                        Some(raw.at + Duration::from_millis(SCANNER_IDLE_RESET_MS + 30));
                    if !was_rapid && self.config.barcode_hid_mode == BarcodeCaptureMode::Wedge {
                        self.rollback_leaked_burst_char(raw.at);
                    }
                }

                let Some(action) = maybe_action else {
                    return Task::none();
                };
                match action {
                    ScannerAction::BarcodeScanned { code, source } => {
                        self.burst_suppress_until = None;
                        if self.config.barcode_hid_mode != BarcodeCaptureMode::Wedge {
                            return Task::none();
                        }
                        self.strip_leaked_barcode_from_fields(&code);
                        self.last_text_edit = None;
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
                        HotkeyAction::FocusSearch => {
                            self.route = ActiveRoute::WarungPos;
                            text_input::focus(search_input_id())
                        }
                        HotkeyAction::FocusPaymentOrSync => {
                            if self.route == ActiveRoute::OutboxSync {
                                self.update(Message::TriggerSyncNow)
                            } else {
                                self.route = ActiveRoute::WarungPos;
                                text_input::focus(payment_input_id())
                            }
                        }
                        HotkeyAction::ReprintLastReceipt => {
                            self.update(Message::ReprintLastReceipt)
                        }
                        HotkeyAction::OpenManualItem => {
                            self.route = ActiveRoute::WarungPos;
                            self.show_manual_entry = true;
                            text_input::focus(manual_name_input_id())
                        }
                        HotkeyAction::ClearCart => self.update(Message::ClearCart),
                        HotkeyAction::OpenCashDrawer => self.update(Message::OpenCashDrawer),
                        HotkeyAction::EscapeModal => {
                            if self.kiosk_exit_modal.is_some() {
                                self.kiosk_exit_modal = None;
                            } else if self.logout_confirm_pending_count.is_some() {
                                self.logout_confirm_pending_count = None;
                            } else if self.receipt_preview.is_some() {
                                self.receipt_preview = None;
                            } else if self.show_manual_entry {
                                self.show_manual_entry = false;
                            }
                            Task::none()
                        }
                        HotkeyAction::ToggleKiosk => {
                            if self.kiosk_exit_modal.is_some() {
                                self.kiosk_exit_modal = None;
                                Task::none()
                            } else {
                                let pin_configured = self.kiosk_pin.is_configured_best_effort();
                                self.kiosk_exit_modal = Some(KioskExitModal {
                                    window_id: None,
                                    pin_configured,
                                    pin_input: String::new(),
                                    error: None,
                                });
                                if pin_configured {
                                    text_input::focus(kiosk_pin_input_id())
                                } else {
                                    Task::none()
                                }
                            }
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
                let now = Instant::now();
                if !self.apply_guarded_input(InputField::SearchQuery, q, now) {
                    return Task::none();
                }
                self.grid_page = 0;
                self.search_debounce_seq = self.search_debounce_seq.wrapping_add(1);
                let seq = self.search_debounce_seq;
                schedule_debounce(SEARCH_DEBOUNCE_MS, seq, Message::DebouncedCatalogSearch)
            }
            Message::DebouncedCatalogSearch(seq) => {
                if seq == self.search_debounce_seq {
                    self.refresh_products();
                }
                Task::none()
            }
            Message::FocusPaymentInput => text_input::focus(payment_input_id()),
            Message::SubmitSearchOrBarcode => {
                let query = self.search_query.trim().to_string();
                if query.is_empty() {
                    return Task::none();
                }
                // Cancel pending debounce and refresh immediately for Enter submits
                self.search_debounce_seq = self.search_debounce_seq.wrapping_add(1);
                self.refresh_products();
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
                self.apply_guarded_input(InputField::ManualName, v, Instant::now());
                Task::none()
            }
            Message::ManualPriceChanged(v) => {
                self.apply_guarded_input(InputField::ManualPrice, v, Instant::now());
                Task::none()
            }
            Message::ManualQtyChanged(v) => {
                self.apply_guarded_input(InputField::ManualQty, v, Instant::now());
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
                self.apply_guarded_input(InputField::DiscountInput, v, Instant::now());
                Task::none()
            }
            Message::PaymentReceivedChanged(v) => {
                self.apply_guarded_input(InputField::PaymentReceived, v, Instant::now());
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
                match self.submit_offline_checkout_inner("CASH", false, false) {
                    Ok(res) => {
                        self.set_info(format!(
                            "Checkout TUNAI berhasil ({}). Kembalian: {}",
                            res.entry.offline_receipt_code,
                            format_rp(res.entry.receipt_snapshot.change)
                        ));
                        if self.auto_print_receipt {
                            if let Some(preview) = self.last_receipt.clone() {
                                let label = format!("Struk {}", preview.receipt_code);
                                return self.schedule_print_task(preview.raw_escpos_bytes, label);
                            }
                        }
                        Task::none()
                    }
                    Err(err) => {
                        self.set_error(err);
                        Task::none()
                    }
                }
            }
            Message::CustomerQueryChanged(q) => {
                let now = Instant::now();
                if !self.apply_guarded_input(InputField::CustomerQuery, q, now) {
                    return Task::none();
                }
                self.customer_debounce_seq = self.customer_debounce_seq.wrapping_add(1);
                let seq = self.customer_debounce_seq;
                schedule_debounce(SEARCH_DEBOUNCE_MS, seq, Message::DebouncedCustomerSearch)
            }
            Message::DebouncedCustomerSearch(seq) => {
                if seq == self.customer_debounce_seq {
                    self.refresh_customers();
                }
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
                let label = format!("Struk {}", preview.receipt_code);
                self.schedule_print_task(preview.raw_escpos_bytes, label)
            }
            Message::ReprintLastReceipt => {
                let Some(preview) = self.last_receipt.clone() else {
                    self.set_error("Belum ada struk terakhir untuk dicetak ulang.");
                    return Task::none();
                };
                let label = format!("Cetak ulang struk {}", preview.receipt_code);
                self.schedule_print_task(preview.raw_escpos_bytes, label)
            }
            Message::PrintCompleted(res) => {
                self.print_busy = false;
                match res {
                    Ok(msg) => self.set_info(msg),
                    Err(err) => self.set_error(format!("Cetak struk gagal: {err}")),
                }
                Task::none()
            }
            Message::OpenCashDrawer => {
                let cfg = self.config.clone();
                run_blocking(
                    move || {
                        open_cash_drawer_sync(&cfg)
                            .map(|res| format!("Laci kasir dibuka via {}.", res.target))
                    },
                    Message::CashDrawerCompleted,
                )
            }
            Message::CashDrawerCompleted(res) => {
                match res {
                    Ok(msg) => self.set_info(msg),
                    Err(err) => self.set_error(err),
                }
                Task::none()
            }
            Message::StockQueryChanged(q) => {
                let now = Instant::now();
                if !self.apply_guarded_input(InputField::StockQuery, q, now) {
                    return Task::none();
                }
                self.stock_page = 0;
                self.stock_debounce_seq = self.stock_debounce_seq.wrapping_add(1);
                let seq = self.stock_debounce_seq;
                schedule_debounce(SEARCH_DEBOUNCE_MS, seq, Message::DebouncedStockSearch)
            }
            Message::DebouncedStockSearch(seq) => {
                if seq == self.stock_debounce_seq {
                    self.refresh_stock_products();
                }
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
                self.apply_guarded_input(InputField::LoginUsername, v, Instant::now());
                Task::none()
            }
            Message::LoginPinChanged(v) => {
                self.apply_guarded_input(InputField::LoginPin, v, Instant::now());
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
                        self.bg_sync_paused_for_subscription = false;
                        self.reload_all_local_data();
                        self.set_info(login_res.message);
                    }
                    Err(err) => self.set_error(err),
                }
                Task::none()
            }
            Message::RequestLogout => {
                let pending = self.pending_outbox_all_scopes_count();
                if pending > 0 {
                    self.logout_confirm_pending_count = Some(pending);
                    Task::none()
                } else {
                    self.update(Message::SubmitLogout)
                }
            }
            Message::CancelLogout => {
                self.logout_confirm_pending_count = None;
                Task::none()
            }
            Message::ConfirmLogout => {
                self.logout_confirm_pending_count = None;
                self.update(Message::SubmitLogout)
            }
            Message::SubmitLogout => {
                if self.sync_busy {
                    return Task::none();
                }
                self.sync_busy = true;
                let sync = self.sync.clone();
                let server_url = self.config.server_url.clone();
                run_blocking(
                    move || {
                        let srv = server_url.trim();
                        sync.logout(if srv.is_empty() { None } else { Some(srv) })
                    },
                    Message::LogoutCompleted,
                )
            }
            Message::LogoutCompleted(res) => {
                self.sync_busy = false;
                self.bg_sync_paused_for_subscription = false;
                match res {
                    Ok(logout_res) => {
                        self.cart.clear();
                        self.selected_customer = None;
                        self.reload_all_local_data();
                        if let Some(warning) = logout_res.warning {
                            self.set_error(warning);
                        } else if logout_res.pending_outbox_remaining > 0 {
                            self.set_info(format!(
                                "Logout berhasil. Sesi & PII member dihapus; {} transaksi outbox tetap terjaga di perangkat ini.",
                                logout_res.pending_outbox_remaining
                            ));
                        } else {
                            self.set_info(
                                "Logout berhasil. Sesi & PII member dihapus.",
                            );
                        }
                    }
                    Err(err) => self.set_error(err),
                }
                Task::none()
            }
            Message::ShiftStartingCashChanged(v) => {
                self.apply_guarded_input(InputField::ShiftStartingCash, v, Instant::now());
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
                self.bg_sync_paused_for_subscription = false;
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
                if self.bg_sync_in_flight
                    || self.sync_busy
                    || self.bg_sync_paused_for_subscription
                    || !self.sync.has_sync_session()
                {
                    return Task::none();
                }
                self.bg_sync_in_flight = true;
                let sync = self.sync.clone();
                let server = self.config.server_url.clone();
                run_blocking(
                    move || match sync.try_sync_background(&server)? {
                        Some(report) => Ok(report),
                        None => Ok(OfflineSyncReport {
                            status: OfflineSyncStatus::Idle,
                            synced_count: 0,
                            conflict_count: 0,
                            retried_count: 0,
                            catalog_refreshed: false,
                            message: String::new(),
                        }),
                    },
                    Message::BackgroundSyncCompleted,
                )
            }
            Message::BackgroundSyncCompleted(res) => {
                self.bg_sync_in_flight = false;
                match res {
                    Ok(report) => {
                        if report.status == OfflineSyncStatus::SubscriptionExpired {
                            self.bg_sync_paused_for_subscription = true;
                            let msg = if report.message.trim().is_empty() {
                                "Langganan toko berakhir. Sinkronisasi otomatis dijeda hingga langganan diperbarui — transaksi offline tetap tersimpan aman di outbox lokal.".to_string()
                            } else {
                                report.message
                            };
                            self.set_error(msg);
                        } else if report.status != OfflineSyncStatus::Idle {
                            // Skip heavy reload_all_local_data() when background tick is Idle
                            self.reload_all_local_data();
                            if !report.message.is_empty() {
                                if is_sync_error_status(report.status) {
                                    self.set_error(report.message);
                                } else {
                                    self.set_info(report.message);
                                }
                            }
                        }
                    }
                    Err(err) => self.set_error(err),
                }
                Task::none()
            }
            Message::SyncCompleted(res) => {
                self.sync_busy = false;
                match res {
                    Ok(report) => {
                        if report.status == OfflineSyncStatus::SubscriptionExpired {
                            self.bg_sync_paused_for_subscription = true;
                            let msg = if report.message.trim().is_empty() {
                                "Langganan toko berakhir. Sinkronisasi otomatis dijeda hingga langganan diperbarui — transaksi offline tetap tersimpan aman di outbox lokal.".to_string()
                            } else {
                                report.message
                            };
                            self.set_error(msg);
                        } else {
                            if report.status != OfflineSyncStatus::Idle {
                                self.reload_all_local_data();
                            }
                            if !report.message.is_empty() {
                                if is_sync_error_status(report.status) {
                                    self.set_error(report.message);
                                } else {
                                    self.set_info(report.message);
                                }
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
                match self
                    .build_config_from_draft()
                    .and_then(|cfg| save_config_to_path(&self.paths.config_path, &cfg))
                {
                    Ok(saved) => {
                        let low_spec_changed = saved.low_spec_mode != self.boot_low_spec_mode;
                        self.config = saved.clone();
                        self.settings_draft = HardwareSettingsDraft::from(&saved);
                        let (profile, decision) = configure_backend_before_boot_with_sentinel(
                            saved.low_spec_mode,
                            env!("CARGO_PKG_VERSION"),
                            &self.paths.renderer_sentinel_path,
                        );
                        let renderer_changed =
                            low_spec_changed || decision.backend != self.boot_renderer_backend;
                        self.system_profile = profile;
                        if !renderer_changed {
                            self.renderer_decision = decision;
                        }
                        self.restart_required_notice = renderer_changed;
                        if renderer_changed {
                            self.set_info(
                                "Pengaturan disimpan. Restart diperlukan untuk menerapkan perubahan mode renderer.",
                            );
                        } else {
                            self.set_info("Pengaturan perangkat & server disimpan.");
                        }
                    }
                    Err(err) => self.set_error(err),
                }
                Task::none()
            }
            Message::RefreshHardwareInventory => {
                let (tx, rx) = iced::futures::channel::oneshot::channel();
                std::thread::spawn(move || {
                    let printers = list_system_printers_sync();
                    let scanners = list_barcode_devices();
                    let _ = tx.send((printers, scanners));
                });
                Task::perform(async move { rx.await }, |res| match res {
                    Ok((printers, scanners)) => {
                        Message::HardwareInventoryCompleted(printers, scanners)
                    }
                    Err(_) => Message::HardwareBarcodeError(
                        "Worker deteksi perangkat berhenti tak terduga.".to_string(),
                    ),
                })
            }
            Message::HardwareInventoryCompleted(printers, scanners) => {
                self.printers_inventory = Some(printers);
                self.barcode_devices = scanners;
                self.set_info("Daftar printer, port serial, dan scanner diperbarui.");
                Task::none()
            }
            Message::TestPrintEscPos => {
                let test_bytes =
                    b"\x1B@\x1Ba\x01FAHINEX POS NATIVE\nTEST PRINT OK\n\n\n\x1DV\x00".to_vec();
                self.schedule_print_task(test_bytes, "Test print".to_string())
            }
            Message::TestPoleDisplay => {
                let port = self.config.customer_display_port.clone();
                let baud = self.config.customer_display_baud_rate;
                let payload = CustomerDisplayPayload {
                    line1: "FAHINEX POS NATIVE".to_string(),
                    line2: "POLE DISPLAY OK".to_string(),
                    ..CustomerDisplayPayload::default()
                };
                run_blocking(
                    move || {
                        write_pole_display_serial(&port, baud, &payload)
                            .map(|n| format!("Pole display test terkirim ({n} byte)."))
                    },
                    Message::PoleDisplayCompleted,
                )
            }
            Message::ClearPoleDisplay => {
                if self.config.customer_display_port.trim().is_empty() {
                    self.set_error("Port pole display belum dikonfigurasi.");
                    return Task::none();
                }
                self.vfd_worker.enqueue_clear(
                    self.config.customer_display_port.clone(),
                    self.config.customer_display_baud_rate,
                );
                self.set_info("Permintaan bersihkan pole display dijadwalkan.");
                Task::none()
            }
            Message::PoleDisplayCompleted(res) => {
                match res {
                    Ok(msg) => self.set_info(msg),
                    Err(err) => self.set_error(err),
                }
                Task::none()
            }
            Message::TestScaleTare => {
                let port = self.config.scale_port.clone();
                let baud = self.config.scale_baud_rate;
                run_blocking(
                    move || tare_scale_serial(&port, baud),
                    Message::ScaleTareCompleted,
                )
            }
            Message::ScaleTareCompleted(res) => {
                match res {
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
        let close_req = iced::window::close_requests().map(Message::WindowCloseRequested);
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
        let settle = if self.renderer_boot_settled {
            Subscription::none()
        } else {
            iced::time::every(Duration::from_secs(RENDERER_SETTLE_SECS))
                .map(|_| Message::RendererBootStable)
        };

        Subscription::batch([wedge, close_req, hw_scanner, bg_sync, settle])
    }
}

fn is_sync_error_status(status: OfflineSyncStatus) -> bool {
    matches!(
        status,
        OfflineSyncStatus::Error
            | OfflineSyncStatus::AuthRequired
            | OfflineSyncStatus::ShiftRequired
            | OfflineSyncStatus::SubscriptionExpired
    )
}

fn schedule_debounce(delay_ms: u64, seq: u64, map: fn(u64) -> Message) -> Task<Message> {
    let (tx, rx) = iced::futures::channel::oneshot::channel();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(delay_ms));
        let _ = tx.send(seq);
    });
    Task::perform(async move { rx.await }, move |res| match res {
        Ok(s) => map(s),
        Err(_) => map(0),
    })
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
                    is_active: true,
                    user_email: None,
                    plan_tier: None,
                    plan_label: None,
                    subscription_state: None,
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
                    is_active: true,
                    user_email: None,
                    plan_tier: None,
                    plan_label: None,
                    subscription_state: None,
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

    #[test]
    fn isolates_hid_burst_from_payment_discount_pin_and_strips_leaked_search_char() {
        let (dir, mut state) = seeded_state("burst-isolation");
        state.payment_received_input = "50000".to_string();
        state.discount_input = "1000".to_string();
        state.login_pin = "4321".to_string();

        // Simulate Char #1 ('8') leaking into search_query just before key #2 arrives (<35ms)
        let t0 = Instant::now();
        let _ = state.update(Message::RawKeyPressed(RawKeyPress {
            key: iced::keyboard::Key::Character("8".into()),
            text: Some("8".to_string()),
            modifiers: iced::keyboard::Modifiers::empty(),
            captured: true,
            at: t0,
        }));
        state.apply_guarded_input(InputField::SearchQuery, "8".to_string(), t0);
        assert_eq!(state.search_query, "8");

        let mut t = t0;
        for ch in "9910021".chars() {
            t += Duration::from_millis(6);
            let s = ch.to_string();
            let _ = state.update(Message::RawKeyPressed(RawKeyPress {
                key: iced::keyboard::Key::Character(s.clone().into()),
                text: Some(s.clone()),
                modifiers: iced::keyboard::Modifiers::empty(),
                captured: true,
                at: t,
            }));
            // Simulate iced forwarding on_input events to sensitive fields during burst
            state.apply_guarded_input(InputField::PaymentReceived, "500009".to_string(), t);
            state.apply_guarded_input(InputField::DiscountInput, "10009".to_string(), t);
            state.apply_guarded_input(InputField::LoginPin, "43219".to_string(), t);
        }

        // Complete burst with Enter
        t += Duration::from_millis(6);
        let _ = state.update(Message::RawKeyPressed(RawKeyPress {
            key: iced::keyboard::Key::Named(iced::keyboard::key::Named::Enter),
            text: None,
            modifiers: iced::keyboard::Modifiers::empty(),
            captured: true,
            at: t,
        }));

        // Product scanned, leaked Char #1 stripped, and sensitive fields untouched!
        assert_eq!(state.cart.len(), 1);
        assert_eq!(state.cart[0].barcode, "89910021");
        assert_eq!(state.search_query, "");
        assert_eq!(state.payment_received_input, "50000");
        assert_eq!(state.discount_input, "1000");
        assert_eq!(state.login_pin, "4321");

        drop(state);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn debounces_catalog_search_and_ignores_stale_sequence() {
        let (dir, mut state) = seeded_state("search-debounce");
        assert_eq!(state.products.len(), 1);

        let _ = state.update(Message::SearchQueryChanged("tidak-ada".to_string()));
        let seq1 = state.search_debounce_seq;
        // Synchronous SQLite search must NOT have run yet
        assert_eq!(state.products.len(), 1);

        let _ = state.update(Message::SearchQueryChanged("Beras".to_string()));
        let seq2 = state.search_debounce_seq;
        assert!(seq2 > seq1);

        // Stale seq1 must be ignored
        state.products.clear();
        let _ = state.update(Message::DebouncedCatalogSearch(seq1));
        assert!(state.products.is_empty());

        // Latest seq2 executes refresh_products()
        let _ = state.update(Message::DebouncedCatalogSearch(seq2));
        assert_eq!(state.products.len(), 1);

        drop(state);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn background_sync_uses_separate_flag_and_warns_before_logout_with_pending_outbox() {
        let (dir, mut state) = seeded_state("bg-sync-logout");
        state.sync_busy = true;
        state.bg_sync_in_flight = true;

        // Idle background completion clears bg_sync_in_flight only, never sync_busy
        let _ = state.update(Message::BackgroundSyncCompleted(Ok(OfflineSyncReport {
            status: OfflineSyncStatus::Idle,
            synced_count: 0,
            conflict_count: 0,
            retried_count: 0,
            catalog_refreshed: false,
            message: String::new(),
        })));
        assert!(!state.bg_sync_in_flight);
        assert!(state.sync_busy);
        state.sync_busy = false;

        // Enqueue 1 offline cash sale -> RequestLogout MUST warn instead of logging out silently
        state.handle_barcode_scan("89910021");
        state.payment_received_input = "70000".to_string();
        state
            .submit_offline_checkout("CASH", false)
            .expect("checkout queued");
        assert_eq!(state.pending_outbox_all_scopes_count(), 1);

        let _ = state.update(Message::RequestLogout);
        assert_eq!(state.logout_confirm_pending_count, Some(1));

        let _ = state.update(Message::CancelLogout);
        assert_eq!(state.logout_confirm_pending_count, None);

        drop(state);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn kiosk_pin_blocks_window_close_and_ctrl_shift_k_opens_modal() {
        let (dir, mut state) = seeded_state("kiosk-close-guard");
        state
            .kiosk_pin
            .set_pin(None, "2580", false)
            .expect("configure kiosk PIN");

        let win_id = iced::window::Id::unique();
        let _ = state.update(Message::WindowCloseRequested(win_id));
        assert!(state.kiosk_exit_modal.is_some());
        assert!(state.kiosk_exit_modal.as_ref().unwrap().pin_configured);

        // Wrong PIN keeps modal open with error
        let _ = state.update(Message::KioskPinInputChanged("0000".to_string()));
        let _ = state.update(Message::SubmitKioskPinExit);
        assert!(state.kiosk_exit_modal.is_some());
        assert!(state.kiosk_exit_modal.as_ref().unwrap().error.is_some());

        // Escape closes modal
        let _ = state.update(Message::RawKeyPressed(RawKeyPress {
            key: iced::keyboard::Key::Named(iced::keyboard::key::Named::Escape),
            text: None,
            modifiers: iced::keyboard::Modifiers::empty(),
            captured: false,
            at: Instant::now(),
        }));
        assert!(state.kiosk_exit_modal.is_none());

        // Ctrl+Shift+K opens modal again
        let _ = state.update(Message::RawKeyPressed(RawKeyPress {
            key: iced::keyboard::Key::Character("k".into()),
            text: None,
            modifiers: iced::keyboard::Modifiers::CTRL | iced::keyboard::Modifiers::SHIFT,
            captured: false,
            at: Instant::now(),
        }));
        assert!(state.kiosk_exit_modal.is_some());

        // Correct PIN closes modal & clears checkpoint cleanly
        let _ = state.update(Message::KioskPinInputChanged("2580".to_string()));
        let _ = state.update(Message::SubmitKioskPinExit);
        assert!(state.kiosk_exit_modal.is_none());

        drop(state);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn saving_changed_low_spec_mode_sets_restart_required_notice() {
        let (dir, mut state) = seeded_state("restart-notice");
        assert!(!state.restart_required_notice);
        let target = match state.boot_low_spec_mode {
            LowSpecMode::On => LowSpecMode::Off,
            _ => LowSpecMode::On,
        };
        state.settings_draft.low_spec_mode = target;
        let _ = state.update(Message::SaveHardwareSettings);
        assert!(state.restart_required_notice);
        assert!(state
            .banner
            .as_ref()
            .is_some_and(|b| b.text.contains("Restart diperlukan")));

        drop(state);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn handles_subscription_expired_without_retry_storm_or_dead_letter_framing() {
        let (dir, mut state) = seeded_state("sub-expired");
        state.bg_sync_in_flight = true;

        let _ = state.update(Message::BackgroundSyncCompleted(Ok(OfflineSyncReport {
            status: OfflineSyncStatus::SubscriptionExpired,
            synced_count: 0,
            conflict_count: 0,
            retried_count: 0,
            catalog_refreshed: false,
            message: String::new(),
        })));

        assert!(!state.bg_sync_in_flight);
        assert!(state.bg_sync_paused_for_subscription);
        let banner = state.banner.as_ref().expect("warning banner shown");
        assert!(banner.is_error);
        assert!(banner.text.contains("Langganan"));
        assert!(!banner.text.to_ascii_lowercase().contains("dead-letter"));

        // Further background ticks must not start while paused
        let _ = state.update(Message::BackgroundSyncTick);
        assert!(!state.bg_sync_in_flight);

        // Logout clears pause state cleanly
        let _ = state.update(Message::LogoutCompleted(Ok(OfflineLogoutResult {
            remote_revoked: false,
            vault_cleared: true,
            pii_cleared: true,
            pending_outbox_remaining: 0,
            warning: None,
        })));
        assert!(!state.bg_sync_paused_for_subscription);

        drop(state);
        let _ = fs::remove_dir_all(&dir);
    }
}
