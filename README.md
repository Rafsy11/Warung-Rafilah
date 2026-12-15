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

## Dokumentasi Terkait

- [Panduan Upgrade Aman](docs/operations/upgrade-safe.md)
- [Panduan Deployment Lokal POS](docs/operations/deployment-local-pos.md)
- [Pedoman Keamanan](docs/operations/security.md)
- [Arsitektur Sistem](docs/architecture/00-master-brief.md)
- [Rencana Scale-Up SaaS & AaaS](docs/plans/saas-aaas-scaleup-plan.md)
- [Laporan Audit POS](docs/audits/audit-pos-2026-09-19.md)
- [Spesifikasi Desain Fahinex](DESIGN.md)
- [Konteks Produk](PRODUCT.md)
