# Laporan Audit Keamanan Workspace — Fahinex POS (`Warung-Rafilah`)

**Tanggal Audit:** 26 Desember 2026  
**Skill yang Digunakan:** `security-best-practices` (OpenAI), `web-security-review` (OWASP Top 10 / ASVS v5.0), `sharp-edges` (Trail of Bits), `security-and-hardening` (Addy Osmani), dan `modern-web-guidance` (`security`).  
**Catatan Tooling:** `sonar` CLI belum terpasang di mesin lokal sehingga pemindaian SonarQube dilewati dan dapat disetup terpisah via `sonar-integrate` / `sonar-onboard`.

## 1. Ringkasan Eksekutif

| Domain | Critical | High | Medium | Low | Fokus Utama |
|---|---:|---:|---:|---:|---|
| Desktop Rust / Tauri v2 | 3 | 2 | 4 | 1 | Override updater key via IPC, eksfiltrasi `pos_session`, wildcard `*.ts.net`, TCP SSRF |
| Dependensi (`npm audit --omit=dev`) | 1 | 5 | 2 | 0 | `next@16.3.5` (17 advisory), `zod < 4.6.6`, `sharp < 0.35.5`, `source-map-js`, `exceljs`→`unzipper`/`uuid` |
| Backend Next.js, Auth, AI & RLS | 0 | 5 | 5 | 4 | Proxy header trust, `local_master_products`, `warehouse` price, mismatch ENV diskon, Velo AI replay |
| Infra, Docker, CI/CD & Python CLI | 0 | 2 | 3 | 2 | Unpinned GitHub Actions + `$GITHUB_ENV` signing secrets, systemd root, CLI HTTP/cookie replay |
| Frontend React & Browser | 0 | 0 | 1 | 1 | 0 DOM XSS sink; perbaikan HSTS dev, `base-uri`, & dev origins Tailscale |

## 2. Daftar Lengkap Temuan Terverifikasi

### Critical (P0)

| ID | Temuan | Lokasi | Dampak | Status |
|---|---|---|---|---|
| **CRIT-01** | Override `updater_endpoints` & `updater_pubkey` via IPC (`save_desktop_config`) | `desktop/crates/pos-core/src/updater_config.rs:84-146`, `desktop/src-tauri/src/lib.rs:478-540`, `updater.rs:64-116` | Penulisan config atau XSS dapat mengganti kunci verifikasi updater dan menjalankan biner sewenang-wenang. | **Selesai** (Tahap 2 — compile-time only di release, sanitasi di `save_desktop_config`) |
| **CRIT-02** | Eksfiltrasi `pos_session` vault via `server_url` bebas di `offline_sync_logout` | `desktop/src-tauri/src/lib.rs:1071-1078`, `desktop/crates/pos-core/src/offline_sync.rs:417-480` | WebView dapat mengirim cookie sesi live dari OS Vault ke host penyerang. | **Selesai** (Tahap 2 — origin-bound ke `saved_meta.server_url`) |
| **CRIT-03** | Capability remote terlalu luas (`https://*.ts.net/*`) & 45 perintah IPC ke HTTP LAN | `desktop/src-tauri/capabilities/desktop-pos.json`, `desktop-pos-local.json`, `desktop/src-tauri/src/lib.rs` | Seluruh domain publik Tailscale atau origin HTTP LAN yang di-MITM mendapat akses IPC native penuh. | **Selesai** (Tahap 2 — split `desktop-pos-local.json`, hapus `*.ts.net`, allowlist operasional dinamis, lock `server_url`/`autostart_enabled` ke origin lokal) |
| **CRIT-04** | Kerentanan kritis dependensi produksi (`next@16.3.5`, `zod`, `sharp`, `source-map-js`) | `app/package.json` (`npm audit --omit=dev`) | RCE/SSRF/cache poisoning di `next@16.3.5` dan memory DoS di `zod < 4.6.6`. | **Selesai** (`next@16.5.3`, `zod@4.6.7`, `sharp@0.35.6`; sisa 3 transitif `exceljs`→`unzipper`/`uuid` dimitigasi `inspectXlsxZipSafety`) |

### High (P1)

| ID | Temuan | Lokasi | Dampak | Status |
|---|---|---|---|---|
| **HIGH-01** | Rantai kepercayaan proxy header (`CF-Connecting-IP` & `X-Forwarded-Host`) | `docker-compose.yml:58-59`, `infra/ssl/nginx.conf:44-50`, `app/lib/rate-limiter.ts:152-159`, `audit-logger.ts:104-110`, `password-reset.ts:144-156` | Bypass rate-limit, spoofing IP audit, dan host poisoning tautan reset password. | **Selesai** (Tahap 1) |
| **HIGH-02** | Cross-tenant poisoning pada tabel global `warung.local_master_products` (tanpa RLS) | `app/migrations/028_rls_policies.sql:35`, `quick-add/route.ts:97-105`, `check-master-product/route.ts:143-151` | Kasir/owner tenant mana pun dapat menimpa nama/kategori kamus produk global semua toko. | **Selesai** (Tahap 1 — `ON CONFLICT DO NOTHING`) |
| **HIGH-03** | Role `warehouse` dapat mengatur `sell_price`/`cost_price` & reaktivasi SKU | `app/app/api/products/warehouse-receive/route.ts:53-54,124-156` | Staf Gudang dapat menetapkan harga jual Rp 1 / HPP palsu pada barang baru atau reaktivasi SKU. | **Selesai** (Tahap 1 — 403 + UI harga disembunyikan) |
| **HIGH-04** | Mismatch ENV `MAX_CASHIER_DISCOUNT_PCT` vs `PERCENT` + global promo kedaluwarsa membuka cap diskon | `docker-compose.yml:62`, `app/app/api/sales/route.ts:116-122,482-491`, `products/lookup/route.ts:38-48` | Pengaturan batas diskon kasir di ENV diabaikan diam-diam; promo kedaluwarsa masih membuka diskon manual. | **Selesai** (Tahap 1) |
| **HIGH-05** | Replay token konfirmasi Velo AI & mutasi tanpa konfirmasi/audit (`SET_PRICING_TIER`, `EDIT_PRODUCT_REORDER`) | `app/lib/ai/confirmation.ts:27-94`, `app/app/api/ai/command/route.ts:1111-1164` | Token konfirmasi AI dapat dipakai ulang lintas cabang; harga grosir hingga 50 SKU bisa berubah tanpa konfirmasi/audit. | **Selesai** (Tahap 1 — `jti` sekali-pakai + binding tenant/outlet + konfirmasi + audit) |
| **HIGH-06** | Tauri `csp` kosong, `withGlobalTauri: true`, & `--disable-site-isolation-trials` | `desktop/src-tauri/tauri.conf.json`, `desktop/ui/{pos,customer-display}.html`, `desktop/src-tauri/src/lib.rs` | WebView lokal tanpa CSP dan isolasi proses renderer melemah. | **Selesai** (Tahap 2 — CSP ketat `script-src 'self'`, script eksternal `theme-init.js`/`customer-display.js`, hapus `--disable-site-isolation-trials`; `withGlobalTauri` dipertahankan untuk UI lokal) |
| **HIGH-07** | Raw TCP SSRF di `print_raw_escpos` & redirect SSRF di `check_server_health` | `desktop/src-tauri/src/lib.rs`, `desktop/crates/pos-core/src/printer.rs` | WebView dapat mengirim 256 KB bytes ke host/port internal mana saja. | **Selesai** (Tahap 2 — batasi IPv4 privat RFC1918 + port `9100..=9109` & `.redirects(0)`) |
| **HIGH-08** | GitHub Actions tak di-pin SHA + signing secrets di `$GITHUB_ENV` + Docker image `:latest` | `.github/workflows/build-desktop.yml`, `verify.yml`, `docker-compose.yml` | Risiko eksfiltrasi sertifikat code signing & auto-deploy image mutable. | **Selesai** (Tahap 2 — SHA-pinned actions via `git ls-remote`, Apple secrets step-scoped, `JWT_SECRET` CI 48 char, pinned Docker tags `n8n`/`waha`/`nginx`/`cloudflared`) |
| **HIGH-09** | Privilege escalation systemd backup (root) & cleartext/cross-host replay di Python CLI | `infra/systemd/fahinex-db-backup.service`, `scripts/install-backup-cron.sh`, `agent-harness/.../session.py`, `api_backend.py` | User non-root dapat eskalasi ke root; CLI mengirim secret via HTTP polos & replay cookie lintas host. | **Selesai** (Tahap 2 — `User=fahinex-backup` + sandbox systemd, validasi `$ROOT`, HTTPS enforcement + cookie terikat origin di CLI) |

### Medium (P2)

| ID | Temuan | Lokasi | Status |
|---|---|---|---|
| **MED-01** | Fail-open fallback ke `DEFAULT_TENANT_ID` saat `REQUIRE_EXPLICIT_TENANT_HEADER` tidak diset | `app/lib/tenant.ts:58-77`, `docker-compose.yml` | **Selesai** (Tahap 1 — fail-closed di `production`) |
| **MED-02** | Belum ada RLS di `core.users`/`core.store_settings`; `n8n` berbagi superuser Postgres + `N8N_MCP_ACCESS_ENABLED=true` | `app/migrations/028_rls_policies.sql:18`, `docker-compose.yml` | **Parsial** (Tahap 2 — `N8N_MCP_ACCESS_ENABLED=false` default + env `N8N_DB_USER`/`N8N_DB_PASSWORD`; migrasi RLS `core.users`/`core.store_settings` ditunda) |
| **MED-03** | Endpoint CUPS/Cash-Drawer host-level terbuka ke semua tenant & meneruskan `...process.env` ke `lp` | `app/app/api/print/route.ts:175-218`, `app/app/api/cash-drawer/route.ts:24-45` | **Selesai** (Tahap 1 — gate `ENABLE_LOCAL_CUPS_PRINT` + minimal env) |
| **MED-04** | Upload `.xlsx` belum memeriksa ukuran uncompressed ZIP (risiko zip bomb pada heap 180 MB) | `app/app/api/products/parse-spreadsheet/route.ts:46-60` | **Selesai** (Tahap 1 — `inspectXlsxZipSafety`) |
| **MED-05** | `/api/store-settings/public` mengekspos `session_duration_hours` & enumerasi slug tanpa rate-limit | `app/app/api/store-settings/public/route.ts`, `app/lib/store-settings.ts:152-182` | **Selesai** (Tahap 1) |
| **MED-06** | Desktop hardening: Kiosk PIN fail-open saat keyring gagal, `offline_sync_exchange_grant` `server_url` eksternal, `RIDEV_INPUTSINK` tanpa filter `VID:PID`, SQLite lokal unencrypted, `VACUUM INTO` string | `desktop/src-tauri/src/lib.rs`, `kiosk_pin.rs`, `barcode_hid.rs`, `sqlite_wal.rs` | **Selesai (kecuali enkripsi SQLite)** (Tahap 2 — fail-closed via `kiosk_pin_enabled`, PBKDF2 `600_000` round backward-compatible, grant origin match, wajib filter `VID:PID`, `// SAFETY:`, parameterized `VACUUM INTO ?1`, Unix `0700`/`0600`) |
| **MED-07** | Nginx open redirect `497` (`$http_host`), duplikat HSTS & `X-XSS-Protection`, HSTS di `isDev`, hardcode Tailscale di `next.config.ts` | `infra/ssl/nginx.conf:32-40`, `app/lib/security-headers.ts:21-43`, `app/next.config.ts:9` | **Selesai** (Tahap 1) |

### Low (P3)

| ID | Temuan | Lokasi | Status |
|---|---|---|---|
| **LOW-01** | `getJwtSecret()` tidak menolak panjang < 32 atau placeholder di produksi | `app/lib/runtime-env.ts:14-25` | **Selesai** (Tahap 1) |
| **LOW-02** | Missing rate-limit di `/api/tenant/close-account` & `/api/auth/desktop-grant` | `close-account/route.ts`, `desktop-grant/route.ts` | **Selesai** (Tahap 1) |
| **LOW-03** | Null-as-skip `membership_outlet_id` di `POST /api/auth/switch-outlet` | `app/app/api/auth/switch-outlet/route.ts:75-80` | **Selesai** (Tahap 1) |
| **LOW-04** | Validasi magic bytes pada data URL gambar bukti & QRIS | `app/lib/pos/validate-proof-image.ts`, `app/lib/store-settings-types.ts` | **Selesai** (Tahap 1) |
| **LOW-05** | Path param URL tanpa `quote()` & race izin `session.json` di Python `agent-harness` + elevasi Admin di `Mulai_POS.bat` | `agent-harness/cli_anything/fahinex/**`, `scripts/windows/*.bat` | **Selesai** (Tahap 2 — `quote(..., safe="")` di 6 modul `core/*.py`, atomic `os.open` `0o600` + redaksi history + `repl_skin` `0o700`/`0o600`, hapus paksa Admin di `.bat`) |

## 3. Kontrol Positif Terverifikasi

- **0 SQL Injection** di seluruh 76 route API Next.js dan query SQLite `pos-core`.
- **0 DOM XSS Sink** (`innerHTML`, `dangerouslySetInnerHTML`, `eval`, `document.write`) di frontend React & desktop UI; HTML struk di `app/lib/print/receipt.ts` ter-escape penuh; `Clear-Site-Data` aktif di logout.
- **`FORCE ROW LEVEL SECURITY`** + `SET LOCAL ROLE pos_app` + `security_invoker = true` aktif di 17 tabel operasional; CSRF `Sec-Fetch-Site` + `Origin` aktif di `app/proxy.ts`.
- **Formula Injection Defense** pada ekspor CSV/Excel (`sanitizeExcelText`, `escapeCsvCell`).
- **OS Credential Vault** (`keyring` v3) untuk token sesi desktop & Kiosk PIN; `offline_sync.rs` melakukan binding origin & `/api/auth/me` saat sync.
- **Zero shell injection** pada pencetakan ESC/POS (`printers` crate / `execFile('lp', ...)`) dan Python `agent-harness`.

## 4. Log Verifikasi Tahap 1

- `npm audit fix` (tanpa `--force`): **PASS** — `next` `16.3.5` → `16.5.3`, `zod` → `4.6.7`, `sharp` → `0.35.6`, `source-map-js` & `semver` diperbarui; kerentanan produksi `npm audit --omit=dev` turun dari **8 (1 Critical, 5 High, 2 Moderate)** menjadi **3 transitif (`exceljs`→`unzipper`/`uuid`, tanpa downgrade paksa; dimitigasi oleh `inspectXlsxZipSafety`)**.
- `npm run typecheck`: **PASS** (`0` error).
- `npm run lint`: **PASS** (`0` error, `0` warning).
- PGlite integration tests (`security-audit-stage1`, `post-update-qa-wave1`, `qa-1hour-remediation`, `password-reset`, `hardening-phase-a`, `integrity`, `store-settings`): **PASS** (`38/38` lolos, `1` skipped setelah pembaruan ekspektasi `store-settings.test.ts`).
- `graphify update .`: dijalankan ulang setelah seluruh perbaikan Tahap 1.

## 5. Log Verifikasi Tahap 2

- `cargo test --manifest-path desktop/crates/pos-core/Cargo.toml`: **PASS** (`65 passed`, `0 failed`, `1 ignored` smoke test keyring OS).
- `cargo test --manifest-path desktop/crates/pos-hardware/Cargo.toml`: **PASS** (`17 passed`, `0 failed`, `0 ignored`).
- `cargo test --manifest-path desktop/src-tauri/Cargo.toml --lib`: **PASS** (`10 passed`, `0 failed`, `0 ignored` — termasuk `build_rs_capabilities_and_lib_commands_are_100_percent_synced`).
- `py -m pytest agent-harness/cli_anything/fahinex/tests/test_core.py -v`: **PASS** (`15 passed`, `0 failed` dalam `1.32s`).
- Item ditunda (di luar cakupan Tahap 2): migrasi RLS `core.users`/`core.store_settings`, enkripsi SQLite at-rest (SQLCipher), dan pin tag `app/Dockerfile`.
- `graphify update .`: dijalankan ulang setelah seluruh perbaikan Tahap 2.
