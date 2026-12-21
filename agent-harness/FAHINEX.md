# Fahinex POS — Agent Harness Architecture (`cli-anything-fahinex`)

## 1. Target Software Analysis

Fahinex POS is a full-stack retail Point-of-Sale and UMKM inventory/accounting system built on Next.js App Router (`app/`) backed by PostgreSQL (`warung.*` and `core.*` schemas).

- **Real Software Backend:** Running Fahinex POS HTTP server (default `http://localhost:3000`, override via `FAHINEX_API_URL` or `--base-url`).
- **Authentication:** `POST /api/auth/login` issues an `HttpOnly` signed session cookie (`pos_session` or `SESSION_COOKIE_NAME`) verified server-side against `core.sessions` and `core.users`.
- **RBAC Enforcement:** `owner` (full catalog, reports, profit, pricing, staff, settings, Velo AI), `cashier` (POS checkout, shift management, barcode lookup, own shift receipts), and `warehouse` (strictly read-only stock status & expiring products without cost columns).
- **Error Envelope:** Standardized `{ "error": { "code": "...", "message": "...", "details": ... } }` across all hardened API routes.

## 2. Backend-to-CLI Command Group Mapping

| CLI Group | Subcommands | Fahinex POS API Endpoints |
| --- | --- | --- |
| `ops` | `health`, `status` | `GET /api/health`, `GET /api/store-settings/public` |
| `auth` | `login`, `logout`, `whoami`, `session` | `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me` |
| `product` | `list`, `lookup`, `create` (`--expiry-date`, custom `--category`), `update`, `tiers`, `price-history`, `import-csv`, `delete`, `bulk-delete`, `expiring`, `procurement`, `export-csv`, `export-xlsx` | `/api/products`, `/api/products/lookup`, `/api/products/[id]`, `/api/products/[id]/tiers`, `/api/products/[id]/price-history`, `/api/products/import-csv`, `/api/products/bulk-delete`, `/api/products/expiring-soon`, `/api/products/procurement-list`, `/api/exports/products` |
| `stock` | `adjust`, `movements`, `convert`, `shrinkage` | `/api/products/adjust-stock`, `/api/products/stock-movements`, `/api/products/convert-stock`, `/api/products/shrinkage-summary` |
| `sales` | `list`, `get`, `summary`, `performance`, `checkout` (`--customer-id`, `--redeem-loyalty`), `cancel`, `confirm-manual` | `/api/sales`, `/api/sales/[id]`, `/api/sales/daily-summary`, `/api/sales/product-performance`, `/api/sales/cancel`, `/api/sales/confirm-manual` |
| `shift` | `active`, `open`, `close`, `cash-status`, `history` | `/api/cashier-sessions/active`, `/api/cashier-sessions/open`, `/api/cashier-sessions/close`, `/api/cashier-sessions/cash-status`, `/api/cashier-sessions` |
| `report` | `net-profit`, `consignment`, `export-net-profit-csv`, `export-daily-xlsx`, `export-financial-xlsx` (WIB future-date guarded) | `/api/reports/net-profit`, `/api/consignment/ledger`, `/api/exports/daily-report`, `/api/exports/financial` |
| `outlet` | `list`, `create`, `switch` | `/api/outlets`, `/api/auth/switch-outlet` |
| `tenant` | `export` | `/api/tenant/export` |
| `discount` | `list`, `create`, `update`, `delete` | `/api/discounts`, `/api/discounts/[id]` |
| `customer` | `list`, `get`, `create`, `update` (`--stamp-delta`, `--stamp-note`), `delete` | `/api/customers`, `/api/customers/[id]` |
| `loyalty` | `get`, `update` (`--enabled/--disabled`, `--stamps-target`, `--min-spend`, `--reward-amount`, `--earn-on-redemption`) | `/api/loyalty/settings` |
| `expense` | `list`, `create` (`--category`, `--description`, `--amount`, `--date`, `--source`), `delete` | `/api/expenses`, `/api/expenses/[id]` |
| `ai` | `ask` (supports 2-step `--confirmed --confirm-token`) | `/api/ai/command` |
| `staff` | `list`, `create` (`--role`, `--outlet-id`), `update` (`--outlet-id`) | `/api/staff`, `/api/staff/[id]` |
| `settings` | `get`, `public`, `update` (`--split-payment`, `--transfer-payment`, `--paper-width`, `--session-hours`, `--remember-me`) | `/api/store-settings`, `/api/store-settings/public` |
| `desktop` | `doctor`, `config show`, `config set` (`--server-url`, `--low-spec-mode`, `--printer-transport`, `--printer-name`, `--printer-tcp-host`, `--printer-tcp-port`, `--printer-serial-port`, `--printer-baud-rate`) | Local OS `desktop-config.json` (`com.fahinex.pos`) & toolchain check (`rustc`, `cargo`, `node`, WebView2/`tauri.conf.json`) |
| `platform` | `tenants list`, `tenants update` (`--plan-tier`, `--status`, `--extend-days`, `--grace-days`, `--billing-note`), `tenants reset-link` | `/api/platform/tenants`, `/api/platform/tenants/[id]`, `/api/platform/tenants/[id]/reset-link` (`Authorization: Bearer FAHINEX_PLATFORM_ADMIN_SECRET`) |

## 3. Agent-Native Design Guarantees

1. **Dual-mode execution:** Invoking `cli-anything-fahinex` without arguments starts an interactive `ReplSkin` REPL; invoking with subcommands executes deterministically for agent tool use.
2. **Global `--json` flag:** Every command outputs clean machine-parseable JSON on stdout and actionable error objects on non-zero exit.
3. **Safe mutations with `--dry-run`:** Destructive/state-mutating commands (`product delete`, `product bulk-delete`, `stock adjust`, `sales cancel`, `shift close`) support `--dry-run` to preview the exact API request before execution.
4. **Locked session persistence:** `~/.cli-anything-fahinex/session.json` stores `base_url`, active cookie, and authenticated profile metadata using locked JSON writes (`_locked_save_json`).
5. **No reimplementation:** Every operational query, checkout, stock mutation, and financial calculation executes directly against the real Fahinex POS backend and its PostgreSQL transaction guarantees.
