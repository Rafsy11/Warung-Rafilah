# Fahinex POS (Warung Rafilah)

Aplikasi Point of Sales (POS) ritel-digital hibrida berbasis **Next.js 16**, **PostgreSQL 16**, **Docker Compose**, dan migrasi backend bertahap ke **Rust (Axum + SQLx)**.

## Struktur Workspace

```text
Warung-Rafilah/
├── app/                     # Aplikasi utama Next.js 16, API routes, migrasi SQL, dan crate Rust (app/rust/)
├── db/                      # Inisialisasi schema PostgreSQL, postgresql.conf, dan test-hooks
├── docs/                    # Dokumentasi terpusat
│   ├── architecture/        # Blueprint arsitektur sistem, schema DB, API, dan keamanan
│   ├── audits/              # Laporan audit operasional dan teknis
│   ├── operations/          # Panduan deployment lokal, upgrade aman, dan security guidelines
│   └── plans/               # Rencana scale-up SaaS/AaaS
├── infra/                   # Konfigurasi infrastruktur
│   ├── docker/              # Override Docker Compose khusus Linux (CUPS printer)
│   └── ssl/                 # Konfigurasi Nginx HTTPS lokal (sertifikat .pem dibuat otomatis)
├── scripts/                 # Skrip operasional (backup, deploy aman, TLS, security check)
│   ├── linux/               # Launcher CLI & desktop shortcut untuk PC Kasir Linux Mint
│   └── windows/             # Launcher lokal Windows (gitignored)
├── docker-compose.yml       # Stack Docker utama (PostgreSQL, Next.js, n8n, WAHA, Nginx, Cloudflared)
├── deploy-update.sh         # Entrypoint update aman produksi (wrapper ke scripts/deploy-safe.sh)
├── PRODUCT.md               # Konteks produk dan prinsip desain
├── DESIGN.md                # Spesifikasi sistem desain Fahinex
└── .env.example             # Template environment variable root
```

## Quick Start

### Development Lokal

1. Salin template environment dan isi kredensial lokal:
   ```bash
   cp .env.example .env
   cp app/.env.example app/.env
   ```
2. Jalankan database PostgreSQL (via Docker Compose):
   ```bash
   docker compose up -d postgres
   ```
3. Jalankan migrasi dan server development Next.js:
   ```bash
   npm --prefix app install
   npm --prefix app run migrate
   npm --prefix app run dev
   ```

### Pengujian dan Validasi

```bash
npm --prefix app run typecheck
npm --prefix app run lint -- --quiet
npm --prefix app test
npm --prefix app run build
```

### Operasional PC Kasir (Linux Mint)

- **Mulai POS:** `bash scripts/linux/start-pos.sh`
- **Matikan POS:** `bash scripts/linux/stop-pos.sh`
- **Pasang shortcut Desktop:** `bash scripts/linux/desktop/install-desktop-launchers.sh`
- **Update aman (dengan backup mirror USB):**
  ```bash
  export BACKUP_MIRROR_DIR="/media/$USER/NAMA_USB/backup-pos"
  bash deploy-update.sh
  ```

## Aplikasi Desktop (Tauri v2 — Level 1 & Level 2 Offline)

Wrapper native ringan lintas platform (**Windows NSIS**, **macOS Universal DMG**, **Linux `.deb` / AppImage**) dengan identifier `com.fahinex.pos`, dukungan cetak thermal ESC/POS native (`spooler` / `tcp` / `serial`), pembuka laci kasir, serta deteksi otomatis PC spesifikasi rendah (*potato-PC mode* untuk RAM 2–4 GB / Celeron / HDD).

### Level 1 — Hardening Operasional Kasir

- **Outbox SQLite WAL Kebal Mati Listrik (`sqlite_wal.rs`, `outbox.rs`)**: Database lokal `fahinex-pos.db` (`PRAGMA journal_mode = WAL`, `synchronous = FULL`, `cache_size = -4000`, `BEGIN IMMEDIATE`) menyimpan antrean transaksi **Tunai (`CASH`) saja** (Bon/Kasbon tetap nonaktif permanen) dengan pemulihan crash otomatis, antrean FIFO ketat, backoff eksponensial hingga `dead_letter`, dan pemangkasan retensi `synced` (7 hari / 500 baris per scope).
- **Auto-Updater Bertanda Tangan (`updater.rs`)**: Menggunakan `tauri-plugin-updater` dengan verifikasi tanda tangan Minisign/Ed25519 dan endpoint HTTPS wajib pada build rilis. Public key & endpoint dikonfigurasi melalui `desktop-config.json` atau environment/CI (`TAURI_SIGNING_PUBLIC_KEY`, `FAHINEX_UPDATER_ENDPOINTS`) tanpa secret hardcoded; private key (`TAURI_SIGNING_PRIVATE_KEY`) hanya dibaca oleh workflow rilis `.github/workflows/build-desktop.yml`.
- **Mode Kiosk / Fullscreen (`kiosk.rs`)**: Mendukung `kiosk_mode`, `kiosk_always_on_top`, `kiosk_hide_decorations`, dan `kiosk_shortcut_guard` (memblokir `F5`, `Ctrl/Cmd+R`, `F12`, `Ctrl/Cmd+Shift+I` dengan tetap menjaga hotkey kasir & scanner HID), dilengkapi escape hatch `Ctrl+Shift+K` (`Cmd+Shift+K` di macOS) serta toggle di tray dan UI.

### Level 2 — Cold-Start 100% Offline Terintegrasi

- **Frontend Bundled (`desktop/ui/`)**: Aset statis POS (`index.html`, `pos.html`, `pos-app.js`, `escpos-lite.js`) dibundel langsung via `frontendDist: "../ui"`. Jika server unreachable saat startup, aplikasi otomatis masuk ke POS offline tanpa memerlukan Node.js atau PostgreSQL lokal.
- **Katalog Lokal & Atomic Checkout (`offline_catalog.rs`)**: Mendukung mode *unpaired* (`scope_key = "default"` untuk item manual `CASH`) maupun *paired* (`"{tenant_id}:{outlet_id}"`), paritas harga grosir/diskon, batas diskon manual kasir offline maksimal `25%` (atau promo global aktif), serta pengurangan `effective_stock` atomik dalam transaksi `BEGIN IMMEDIATE` yang sama dengan enqueue outbox.
- **Sinkronisasi Single-Flight Otoritatif (`offline_sync.rs`)**: Menggunakan `ureq` dengan lock single-flight (dipanggil manual via `offline_sync_now` dan loop latar belakang setiap 45 detik saat ada antrean + sesi aktif). Cookie sesi `pos_session` disimpan terpisah di file OS-private `sync-session.dat` (`0600` di Unix), tidak pernah di SQLite dan tanpa menyimpan PIN. Memeriksa shift aktif (`/api/cashier-sessions/active`), mendukung buka shift (`/api/cashier-sessions/open`), dan menyinkronkan antrean FIFO ke `/api/sales` sebelum menarik katalog terbaru.

### Prasyarat & Build Lokal

- **Rust stable** (`rustc` & `cargo`) dan **Node.js 22+**.
- **Windows:** MSVC Build Tools + WebView2 Runtime (otomatis via `embedBootstrapper`).
- **macOS:** Xcode Command Line Tools + target `aarch64-apple-darwin` & `x86_64-apple-darwin`.
- **Linux (Debian/Ubuntu):** `libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf xdg-utils libcups2-dev libudev-dev`.

```bash
cargo check --manifest-path desktop/src-tauri/Cargo.toml
cargo test --manifest-path desktop/src-tauri/Cargo.toml
cd desktop && npm ci && npm run build
```

Build lintas platform otomatis berjalan di GitHub Actions melalui workflow `.github/workflows/build-desktop.yml` saat push tag `desktop-v*` atau `workflow_dispatch`.

### Konfigurasi & Diagnostik CLI

Konfigurasi lokal disimpan pada `desktop-config.json` di direktori konfigurasi OS (`%APPDATA%\com.fahinex.pos\` di Windows, `~/Library/Application Support/com.fahinex.pos/` di macOS, `$XDG_CONFIG_HOME/com.fahinex.pos/` atau `~/.config/com.fahinex.pos/` di Linux). Host remote wajib menggunakan `https://`; `http://` hanya diizinkan untuk `localhost`, `127.0.0.1`, `::1`, atau IP LAN privat RFC1918.

```bash
cli-anything-fahinex --json desktop doctor
cli-anything-fahinex --json desktop config show
cli-anything-fahinex --json desktop config set --server-url https://app.fahinex.com --low-spec-mode auto --printer-transport spooler --kiosk-mode
```

## Dokumentasi Terkait

- [Panduan Upgrade Aman](docs/operations/upgrade-safe.md)
- [Panduan Deployment Lokal POS](docs/operations/deployment-local-pos.md)
- [Pedoman Keamanan](docs/operations/security.md)
- [Arsitektur Sistem](docs/architecture/00-master-brief.md)
- [Riset Framework GUI Rust Murni (Level 3)](docs/architecture/10-level3-pure-native-rust-gui-research.md)
- [Cetak Biru Arsitektur Pure Native Rust (Level 3)](docs/architecture/11-level3-pure-native-blueprint.md)
- [Rencana Scale-Up SaaS & AaaS](docs/plans/saas-aaas-scaleup-plan.md)
- [Laporan Audit POS](docs/audits/audit-pos-2026-09-19.md)
- [Spesifikasi Desain Fahinex](DESIGN.md)
- [Konteks Produk](PRODUCT.md)
