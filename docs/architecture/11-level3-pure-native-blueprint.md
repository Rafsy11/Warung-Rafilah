# 11 — Level 3 Pure Native Rust GUI Architecture Blueprint

> [!NOTE]
> **Diarsipkan (2026-12-22):** `desktop/native-gui` (`fahinex-native`) tidak lagi dibangun maupun didistribusikan pada CI/CD rilis. Klien desktop resmi Fahinex POS adalah **`fahinex-desktop`** (`desktop/src-tauri/` + `desktop/ui/`). Dokumen ini disimpan sebagai referensi arsitektur historis.

## 1. Architectural Vision & Scope Guardrails

Level 3 transitions Fahinex POS from a Tauri v2 WebView shell (`desktop/`) into a **100% pure native Rust desktop application** powered by `iced` (`wgpu` + `tiny-skia` software fallback). By removing Chromium/WebView2 and WebKitGTK, Fahinex POS executes inside a single native OS process across **Windows**, **macOS** (`x86_64` + `aarch64`), and **Linux** (`X11` + `Wayland`) while preserving identical domain parity with the Next.js + PostgreSQL backend (`app/`, `db/`).

### 1.1 Non-Negotiable Product & Domain Invariants

1. **Permanent Retirement of Bon/Kasbon & Agen PPOB / AmarthaFin**: Consistent with commit `65033ff`, `app/app/api/sales/route.ts`, and `app/lib/pos/mode.ts`, **Bon/Kasbon** (`BON`, `KASBON`, `DEBT`) and **Agen PPOB / AmarthaFin** workflows remain **permanently retired** and must never be reintroduced in UI, CLI, SQLite, or native Rust modules.
   - **Online mode** supports strictly **`CASH`**, **`QRIS`**, **`TRANSFER`**, and **`SPLIT`** (with `TRANSFER` and `SPLIT` gated by `StoreSettings` flags from migration `029_payment_and_device_settings.sql`), across active workspace modes `Warung POS` and `Admin & Warehouse` (`app/lib/pos/mode.ts`: `'warung' | 'admin' | 'warehouse'`).
   - **Offline cold-start mode & SQLite WAL outbox** support **`CASH` ONLY** (`OutboxSalePayload.payment_method == "CASH"`) across `Warung POS`, `Stock` (read-only), `Local Reports`, `Outbox Sync`, and `Settings/Hardware`.
   - Zero Bon/Kasbon or Agen PPOB / AmarthaFin UI screens, debt/float ledgers, SQLite columns, or API calls may exist in Level 3.
2. **Offline Privilege Safety**: Because local SQLite never stores plaintext PINs or JWT secrets, offline cold-start manual discounts are capped at `MAX_OFFLINE_MANUAL_DISCOUNT_PCT = 25%` (matching `DEFAULT_MAX_CASHIER_DISCOUNT_PCT` in `app/app/api/sales/route.ts`) or active synced `local_discounts` global promos.
3. **Low-Spec Hardware First**: Designed around `desktop/src-tauri/src/system.rs` (`total_ram_mb <= 4096 || cpu_cores <= 2`: 2–4 GB RAM, Intel Celeron / older i3, HDD, legacy integrated GPUs).

---

## 2. Shared Cargo Workspace Layout (Level 2 -> Level 3 Crate Reuse)

Instead of rewriting battle-tested Level 1/2 Rust modules from `desktop/src-tauri/src/`, Level 3 extracts Tauri-agnostic logic into a shared Cargo workspace so **both** Level 2 (`desktop/src-tauri`) and Level 3 (`desktop-native/`) compile against the exact same core crates during migration:

```text
Cargo.toml                          # Workspace root ([workspace.members])
├── crates/
│   ├── pos-core/                   # Pure domain types, pricing, config, system probe, hotkeys
│   │   ├── src/config.rs           # DesktopConfig, RFC1918/HTTPS URL validation, atomic save
│   │   ├── src/system.rs           # LowSpecMode (auto|on|off) & sysinfo hardware probe
│   │   ├── src/pricing.rs          # Rust port of app/lib/pos/cart-stock.ts (computeUnitPrice, tiers, promos)
│   │   ├── src/currency.rs         # id-ID "Rp 12.500" integer/decimal formatter & parser
│   │   ├── src/scanner.rs          # <35ms HID inter-keystroke state machine & hotkey router
│   │   └── src/models.rs           # PaymentMethod (CASH|QRIS|TRANSFER|SPLIT), CartItem, StoreSettings
│   │
│   ├── pos-sqlite-wal/             # Reused from Level 1/2 sqlite_wal.rs + outbox.rs + offline_catalog.rs
│   │   ├── src/wal.rs              # SqliteWalDb (rusqlite bundled, WAL, synchronous=FULL, cache_size=-4000)
│   │   ├── src/migrations.rs       # PRAGMA user_version v1 (offline_outbox) + v2 (local_scopes/products/discounts)
│   │   ├── src/outbox.rs           # OutboxStore (FIFO head deferral, shift/auth pause, dead_letter, 7d/500-row prune)
│   │   └── src/catalog.rs          # Local product search, barcode lookup, atomic BEGIN IMMEDIATE checkout
│   │
│   ├── pos-printer-escpos/         # Reused from Level 1/2 printer.rs + app/lib/print/escpos.ts
│   │   ├── src/builder.rs          # Native 58mm (32-col) / 80mm (48-col) ESC/POS command builder + drawer kick
│   │   ├── src/transport.rs        # Spooler (printers), TCP:9100, Serial (serialport)
│   │   └── src/preview.rs          # Structured line-by-line thermal preview model for UI canvas
│   │
│   ├── pos-sync/                   # Reused from Level 1/2 offline_sync.rs + online REST client
│   │   ├── src/session.rs          # SessionVault / OsKeyringVault (OS Credential Vault) + legacy sync-session.dat migration (zero PIN/JWT/session in SQLite)
│   │   ├── src/client.rs           # ureq (rustls-tls) client for /api/auth/login, /api/sales, /api/cashier-sessions
│   │   ├── src/engine.rs           # Single-flight FIFO push + catalog pull + pending stock subtraction
│   │   └── src/updater.rs          # Ed25519/Minisign signed self-updater via HTTPS endpoints
│   │
│   └── pos-desktop-native/         # Level 3 iced GUI binary (replaces Tauri WebView host)
│       ├── assets/fonts/           # Embedded PlusJakartaSans, Inter, JetBrainsMono (.ttf)
│       ├── src/main.rs             # Single-instance lock, renderer probing, iced::application boot
│       ├── src/renderer.rs         # Auto GPU -> tiny-skia/softbuffer fallback policy
│       ├── src/theme.rs            # DESIGN.md Obsidian Black & Neutral Slate Light tokens
│       ├── src/state.rs            # Unidirectional Elm AppModel + Msg + Update
│       ├── src/subscriptions.rs    # HID scanner <35ms, hotkeys, 45s background sync tick, kiosk guard
│       ├── src/tray_kiosk.rs       # Native tray icon (tray-icon) + fullscreen/always-on-top + Ctrl+Shift+K
│       └── src/views/              # Login, WarungWorkspace, StockView, LocalReportsView, OutboxSyncView, SettingsHardware
│
└── desktop/src-tauri/              # Level 2 Tauri v2 thin IPC adapter calling pos-core/sqlite/printer/sync
```

### 2.1 Zero-Duplication Crate Boundary Rules

- `pos-core`, `pos-sqlite-wal`, `pos-printer-escpos`, and `pos-sync` MUST have **zero dependency** on `iced`, `winit`, or `tauri`.
- All SQLite WAL operations run off the UI thread via bounded worker tasks (`tokio::task::spawn_blocking` or dedicated single-writer DB thread) so frame rendering never blocks on HDD disk `fsync`.

---

## 3. Rendering Pipeline & Automatic GPU-to-Software Fallback

Legacy counter hardware often ships with Intel HD Graphics 2000/3000/4000, Windows 7/10 basic display drivers, or Linux Mesa drivers without Vulkan compute support. Level 3 prevents startup black screens or driver crashes with a deterministic startup probe before constructing the `iced` window:

```text
  [Startup]
      │
      ▼
  pos_core::system::collect_system_profile(config.low_spec_mode)
      │
      ├── LowSpecMode::On ────────────────────────────────────────┐
      │                                                           │
      ├── LowSpecMode::Auto && is_low_spec_hardware() ────────────┤
      │     (RAM <= 4096 MB OR CPU cores <= 2)                    │
      │     (Optional: probe wgpu::Instance adapter presence)     ▼
      │                                             Force ICED_BACKEND=tiny-skia
      │                                             (CPU rasterizer + softbuffer)
      │                                             Zero VRAM, zero GPU driver risk
      └── Capable GPU detected & adapter valid ────► Use iced_wgpu
                                                     (DX12 / Metal / Vulkan / GLES3)
                                                     On surface/device-lost panic ->
                                                     persist fallback flag & relaunch tiny-skia
```

### 3.1 Rendering Optimizations for Low-Spec Hardware

- **Event-Driven Dirty Redraws Only**: Unlike `egui` games/immediate loops, `iced` executes `view()` and rasterizes only when `Msg` mutates state or cursor/scroll events arrive. At an idle cash register, CPU usage stays at `~0%`.
- **Virtual List Slicing**: Product search grids (`local_products`) and transaction/outbox tables render only `[first_visible .. last_visible + overscan]` rows using fixed row height (`48 px` touch-safe rows), keeping layout time `O(1)` regardless of catalog size (10,000+ SKUs from `019_real_kamus_produk_indonesia.sql`).
- **Pre-Embedded Fonts (`include_bytes!`)**: `Plus Jakarta Sans` (`600`, `700`), `Inter` (`400`, `500`, `600`), and `JetBrains Mono` (`400`, `700`) are compiled into the binary and loaded once into `cosmic-text`, avoiding HDD font-discovery scans on Windows/Linux startup.

---

## 4. POS Screen & Unidirectional State Architecture

Level 3 implements The Elm Architecture (`Model -> Msg -> Update -> Task -> View -> Subscription`) with strict unidirectional state ownership.

### 4.1 Core State Tree (`AppModel`)

```rust
pub struct AppModel {
    pub route: ActiveRoute,               // BootSplash | Login | WarungPos | Stock | LocalReports | OutboxSync | Settings
    pub connectivity: ConnectivityState,  // Online | OfflineColdStart | Syncing
    pub theme_mode: ThemeMode,            // ObsidianDark (default) | NeutralSlateLight
    pub system_profile: SystemProfile,    // LowSpecMode status & RAM/CPU metadata
    pub active_scope: Option<LocalScopeRecord>,
    pub active_shift: Option<CashierSessionSummary>,
    pub store_settings: StoreSettings,    // split_payment_enabled, transfer_payment_enabled, receipt_paper_width

    // Warung Retail & Stock State
    pub warung: WarungPosState,           // cart, search_query, search_results, payment_modal, manual_discount
    pub stock: StockViewState,            // read-only local stock & low-stock monitor
    pub reports: LocalReportsState,       // today's WIB offline Z-report & summary
    // Shared Offline Resilience & Hardware
    pub outbox: OutboxPanelState,         // queued/conflict/dead_letter counts & entries
    pub scanner: HidScannerState,         // <35ms inter-keystroke state machine
    pub kiosk: KioskState,                // kiosk_mode, always_on_top, hide_decorations, shortcut_guard
    pub updater: UpdaterState,            // available version, signed download progress
    pub receipt_preview: Option<ReceiptPreview>,
    pub toasts: VecDeque<ToastMessage>,
}
```

### 4.2 Payment State Machine (Zero Bon/Kasbon)

| Mode | Allowed `PaymentMethod` | Stock & Ledger Behavior |
|---|---|---|
| **Online (`connectivity == Online`)** | `CASH`, `QRIS`, `TRANSFER` (if `transfer_payment_enabled`), `SPLIT` (if `split_payment_enabled`) | Calls `POST /api/sales` with UUID `checkout_key`; falls back to offline `CASH` prompt if server unreachable. |
| **Offline (`connectivity == OfflineColdStart`)** | **`CASH` ONLY** | Atomic `pos_sqlite_wal` `BEGIN IMMEDIATE` transaction: validates/decrements `effective_stock`, enforces `<= 25%` manual discount cap, inserts `offline_outbox` (`status = 'queued'`), prints `OFF-YYMMDD-XXXX` (`[OFFLINE - MENUNGGU SINKRON]`), kicks RJ-11 cash drawer. |
| **Retired Methods (`BON`, `KASBON`, `DEBT`)** | **Unrepresentable in Rust `enum PaymentMethod`** | Compile-time impossibility in UI; `pos-sqlite-wal` rejects `"BON"`/`"KASBON"`/`"DEBT"` at deserialization/validation boundary. |

### 4.3 HID Barcode Scanner (`<35 ms`) & Keyboard-First Subscription

Replicating `app/lib/keyboard/useGlobalHotkeys.ts` at the `iced::event::listen_with` root boundary:

1. **Global Function & Modifier Keys (Always Active, Even Inside Focused Inputs)**:
   - `F1`: Switch to `WarungPos`
   - `F2`: Switch to `Stock` (local read-only stock monitor; `Admin & Warehouse` controls when online)
   - `F3` / `F4`: Reports (owner-gated) / Clear Cart (with confirmation modal)
   - `F6`–`F10`: Quick-pick focus, Hold/Recall Cart, Outbox Drawer, Sync Now, Printer/Settings
   - `Alt+1` / `Alt+2` / `Alt+3` / `Alt+4`: Select `CASH` / `QRIS` / `TRANSFER` / `SPLIT` (ignoring disabled online methods when offline)
   - `Alt+A`, `Alt+C`, `Alt+N`, `Alt+P`: Manual item entry, Open/Close Shift modal, New Cart, Reprint Last Receipt
   - `*` (outside text inputs): `open_cash_drawer` (`[0x1B, 0x70, 0x00, 0x19, 0x19]`)
   - `Escape`: Close top modal / drawer (`OutboxDrawer`, `PaymentModal`, `ConfirmDialog`)
   - `Ctrl+Shift+K` (`Cmd+Shift+K` on macOS): **Mandatory Kiosk Escape Hatch** toggling `kiosk_mode` off immediately
2. **HID Scanner Interception (`pos_core::scanner`)**:
   - Tracks `Instant::now()` between printable non-modifier `KeyPressed` events (skipping `is_repeat` and active IME preedit composition).
   - If `elapsed < 35 ms`: marks `is_scanning = true`; if focus was inside a search/cash `text_input`, emits a `StripSlippedChar(last_char)` command and diverts subsequent characters into `scanner.buffer`.
   - If no key arrives for `50 ms`: flushes/resets scanner buffer so slow human typing is never swallowed.
   - On `Enter` while `is_scanning && !buffer.is_empty()`: emits `Msg::BarcodeScanned(barcode)` directly to `pos_sqlite_wal::lookup_barcode` (offline) or `/api/products/lookup` (online), completing scan-to-cart in `< 5 ms` locally.

### 4.4 `DESIGN.md` Token Mapping & Indonesian `Rp` Ergonomics

- **Exact Color Tokens**:
  - Dark Mode (default Obsidian Black): Canvas `#070709`, Card `#101114`, Surface Low `#15171C`, Surface High `#1D2027`, Outline `#262932`, Primary CTA `#008080` (white text `4.77:1`), Accent Text `#2DD4BF`, Focus Ring `#14B8A6`, Success `#34D399`, Warning `#FBBF24`, Error `#F87171`.
  - Light Mode (Neutral Slate toggle for daylight semi-open warung glare): Canvas `#F8FAFC`, Card `#FFFFFF`, Surface Low `#F1F5F9`, Surface High `#E2E8F0`, Outline `#E2E8F0`, On-Surface `#0F172A`, Accent Text `#006B6B`, Focus Ring `#008080`, Success `#047857`, Warning `#B45309`, Error `#DC2626`.
- **Anti-AI-Slop & Accessibility Rules**: Single Core Teal `#008080` primary CTA per screen, active tabs/payment pills styled in monochrome `Surface High`, flat `1px` hairline dividers, minimum `11 px` text, and `>= 44 px` touch hit targets.
- **Currency & Thermal Preview**: `pos_core::currency::format_rp` formats integer/rounded amounts with Indonesian dot grouping (`Rp 15.000`) rendered in `JetBrains Mono` (`tabular_nums` alignment). `pos_printer_escpos::preview` renders a crisp 32-column (58mm) or 48-column (80mm) receipt preview alongside direct ESC/POS printing.

---

## 5. Performance & Resource Budgets

| Metric | Level 2 (Tauri WebView) | Level 3 Budget (Hard Target) | Enforcement Mechanism |
|---|---|---|---|
| **Cold Start to Interactive POS** | 1.2–3.5 s | **< 300 ms** | Embedded fonts, zero JS/DOM boot, deferred background health check, SQLite WAL open `< 10 ms` |
| **Idle RSS Memory** | 140–280 MB | **< 50 MB** | Single process, `cache_size = -4000` (~4 MiB SQLite cap), virtualized lists, no GC heap |
| **Peak RSS (10k SKUs + Sync)** | 280–450 MB | **< 90 MB** | Bounded SQLite `LIMIT 50` search queries, streaming `ureq` JSON parse, `7d / 500-row` synced outbox pruning |
| **Release Binary Size** | ~12–18 MB + WebView2 | **< 25 MB** | `opt-level = "s"`, `lto = true`, `codegen-units = 1`, `panic = "abort"`, `strip = true`, `rustls` (no OpenSSL) |
| **Child WebView Processes** | 4–8 processes | **0** | Pure native `iced` (`wgpu` / `tiny-skia`) |
| **Background Sync Polling** | >= 45 s | **>= 45 s** | Event-driven sync on connectivity recovery + manual trigger + `>= 45 s` idle tick only when `queued > 0` |
| **Barcode Scan-to-Cart Latency** | < 150 ms (LAN) | **< 15 ms** (local WAL) | Indexed `idx_local_products_scope_barcode` lookup in `< 2 ms` + immediate UI state update |

---

## 6. Security, Durability & Operational Controls

### 6.1 Crash & Power-Loss Durability (`pos-sqlite-wal`)

- Opens `fahinex-pos.db` with `PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON; PRAGMA wal_autocheckpoint = 200;`.
- All stock decrements + outbox enqueues execute inside `BEGIN IMMEDIATE` (`TransactionBehavior::Immediate`), guaranteeing atomicity if power cuts mid-checkout.
- Startup calls `OutboxStore::recover_interrupted_syncing()` (resetting interrupted `'syncing'` rows back to `'queued'` with zero attempt penalty) and `integrity_check()`.
- Strict FIFO queue head (`next_fifo_candidate`): if the earliest `'queued'` row has `next_retry_at > now`, later sales wait rather than jumping ahead and corrupting inventory deduction order. `401`/`403` and `shift_required` pause the queue without burning `MAX_OUTBOX_ATTEMPTS = 10`.

### 6.2 Credential & Transport Security

- **Zero Secrets in SQLite**: SQLite WAL stores only non-sensitive operational snapshots (`local_scopes`, `local_products`, `local_discounts`, `local_store_settings`, `offline_outbox`). Plaintext PINs, passwords, and JWT secrets are **never** written to SQLite.
- **OS Credential Vault (`SessionVault` / `OsKeyringVault`)**: Sync `pos_session` cookie and PBKDF2 kiosk exit PIN hash live exclusively in the OS Credential Vault (`"com.fahinex.pos"` via Windows Credential Manager, macOS Keychain, or Linux Secret Service) or in-memory test vault (`MemorySessionVault`). Any legacy `sync-session.dat` file is automatically migrated once into `OsKeyringVault` and wiped/deleted. Logout (`offline_sync_logout`) deletes the vault `pos_session` entry (plus any lingering `sync-session.dat`) and wipes catalog/customer PII tables inside `BEGIN IMMEDIATE` while preserving unsynced `offline_outbox` entries.
- **Strict URL & TLS Policy**: `pos_core::config` enforces `https://` for remote POS servers and all release updater endpoints (`http://` allowed solely for `localhost`, `127.0.0.1`, `::1`, or RFC1918 LAN IPv4 for local server deployments), rejecting embedded `user:pass@` URLs.
- **Signed Auto-Updater (`pos-updater`)**: Verifies Ed25519/Minisign signatures (`TAURI_SIGNING_PUBLIC_KEY` / `FAHINEX_UPDATER_PUBKEY` format compatibility) over `https://` before atomic binary replacement. Private keys live strictly in CI secrets.

### 6.3 Kiosk Lockdown & Operator Safety

- Uses `winit` window flags (`fullscreen`, `decorations`, `window_level: AlwaysOnTop`) plus close-request interception when `kiosk_mode && kiosk_shortcut_guard`, allowing exit via System Tray `"Keluar"` or the mandatory **`Ctrl+Shift+K`** (`Cmd+Shift+K`) escape hatch and visible in-app toggle button.

---

## 7. Phased Migration Roadmap (Level 2 -> Level 3)

| Phase | Scope & Deliverables | Exit Criteria & Verification |
|---|---|---|
| **Phase 0: Workspace & Crate Extraction** | Split `desktop/src-tauri/src/{config,system,sqlite_wal,outbox,offline_catalog,offline_sync,printer,updater}.rs` into `crates/pos-core`, `pos-sqlite-wal`, `pos-printer-escpos`, `pos-sync`. Keep `desktop/src-tauri` as a thin Tauri IPC wrapper. | `cargo test --workspace` passes; zero regression in Level 2 Tauri builds on Win/macOS/Linux. |
| **Phase 1: Core Domain Parity** | Port `computeUnitPrice` (`cart-stock.ts`), `id-ID` `Rp` formatter, 25% offline discount cap, `<35ms` HID scanner state machine, and native ESC/POS builder (`escpos.ts`) into `pos-core` & `pos-printer-escpos`. | Golden-vector unit tests confirm 100% numeric/byte parity between TypeScript and Rust (`0` `409 price_mismatch` on sync). |
| **Phase 2: `iced` Shell & Offline Cash MVP** | Build `crates/pos-desktop-native` with auto `wgpu` -> `tiny-skia` fallback, `DESIGN.md` Obsidian/Light themes, embedded fonts, `WarungPos` offline `CASH` checkout, Outbox drawer, and thermal preview. | Cold start `< 300 ms`, idle RSS `< 50 MB`, binary `< 25 MB` measured on 2–4 GB Celeron test rig; full keyboard-only offline sale + print verified. |
| **Phase 3: Online Modes, Admin & Warehouse** | Implement online `CASH`/`QRIS`/`TRANSFER`/`SPLIT` checkout (`POST /api/sales`), shift open/close (`/api/cashier-sessions/open`), QRIS modal, and online `Admin & Warehouse` views. Confirm retired Bon/Kasbon and Agen PPOB / AmarthaFin remain non-existent. | End-to-end integration tests against Next.js/PostgreSQL verify online payment parity and zero retired module codepaths. |
| **Phase 4: Kiosk, Updater & Canary Rollout** | Wire `tray-icon`, `Ctrl+Shift+K` kiosk mode, and Ed25519 signed self-updater; ship parallel Level 3 canary installers (`nsis`, `dmg`, `deb`, `appimage`) alongside Level 2 before retiring WebView builds. | Signed update roundtrip succeeds on Win/macOS/Linux; 7-day counter soak test shows zero memory leaks or outbox loss. |
