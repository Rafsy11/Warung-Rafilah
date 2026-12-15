# Fahinex POS — Web Application (`app/`)

Paket aplikasi web Next.js 16 (App Router) untuk Fahinex POS. Lihat panduan lengkap workspace dan deployment di [README.md](../README.md).

## Struktur Internal

- `app/` — Halaman App Router (`/`, `/login`, `/mobile`, `/pos/reports`) dan API route handlers (`app/api/`).
- `components/` — Komponen UI modular (`auth/`, `brand/`, `layout/`, `mobile/`, `pos/`, `providers/`, `pwa/`, `ui/`).
- `lib/` — Utilitas bisnis, database pool, autentikasi, sanitasi, validasi, print proxy, dan caching.
- `migrations/` — Migrasi skema SQL berurutan (`004`–`024+`).
- `scripts/` — Skrip runtime Node.js (`assert-schema.mjs`, `migrate.mjs`, `reset-admin-pin.mjs`, `verify-upgrade.mjs`).
- `tests/` — Pengujian integrasi PostgreSQL/PGlite, backup, dan UI helpers.
- `rust/` — Port backend Rust bertahap (Axum + SQLx) dikelola oleh `rust-anything`.

## Perintah Utama

Jalankan dari folder `app/` (atau dengan `npm --prefix app run <script>` dari root):

```bash
npm run dev        # Server development lokal (http://localhost:3000)
npm run migrate    # Terapkan migrasi SQL ke PostgreSQL
npm run typecheck  # Validasi TypeScript ketat
npm run lint       # Pemeriksaan ESLint
npm test           # Jalankan seluruh suite pengujian
npm run build      # Build produksi standalone
```
