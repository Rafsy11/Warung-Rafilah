---
name: cli-anything-fahinex
description: "Agent-native CLI harness for Fahinex POS. Manage products, stock adjustments, retail sales, cashier shifts, P&L reports, CSV exports, payment method toggles, and store/printer settings via deterministic --json commands or an interactive REPL."
---

# cli-anything-fahinex

Programmatic CLI harness wrapping the live **Fahinex POS** HTTP API (`FAHINEX_API_URL`, default `http://localhost:3000`).

## Prerequisites

- Running Fahinex POS backend with PostgreSQL migrated to `031_warehouse_role_and_session_policy.sql`.
- Installed CLI entry point: `cli-anything-fahinex` (`cd agent-harness && uv tool install -e .` or `pip install -e .`).

## Global Flags

- `--json` — Emit machine-parseable JSON for every command (always pass `--json` in agent workflows).
- `--base-url <URL>` — Override target server URL (or set `FAHINEX_API_URL`).
- `--session <PATH>` — Override persistent locked session JSON path (or set `FAHINEX_SESSION_FILE`).

## Command Groups

| Group | Purpose | Example |
| --- | --- | --- |
| `ops` | Health & local session status | `cli-anything-fahinex --json ops health` |
| `auth` | Sign in, inspect session, logout | `cli-anything-fahinex --json auth whoami` |
| `product` | Catalog CRUD (`--expiry-date`, custom `--category`, `update`, `tiers`, `price-history`, `import-csv`), barcode lookup, expiry, procurement, CSV & Excel (`.xlsx`) export | `cli-anything-fahinex --json product export-xlsx ./katalog.xlsx` |
| `stock` | Adjust stock, view audit movements, bulk-to-retail `convert`, shrinkage | `cli-anything-fahinex --json stock adjust --product-id <UUID> --type restock --qty 12 --dry-run` |
| `sales` | Retail `checkout` (`--item`, `--manual`), list/inspect sales, daily summary, performance, cancel/confirm | `cli-anything-fahinex --json sales checkout --manual "Kopi:2:5000" --method CASH --received 10000 --dry-run` |
| `shift` | Active shift, open/close shift, real-time drawer cash status | `cli-anything-fahinex --json shift cash-status` |
| `report` | Operational P&L, balance sheet, consignment ledger, CSV & Excel (`.xlsx`) exports (WIB future dates rejected) | `cli-anything-fahinex --json report export-financial-xlsx ./pnl.xlsx` |
| `outlet` | List tenant branches, create new branch (`--dry-run`), switch active branch | `cli-anything-fahinex --json outlet list` |
| `tenant` | Export sanitized full-tenant JSON snapshot across all outlets | `cli-anything-fahinex --json tenant export ./snapshot.json` |
| `discount` | List/create/update/delete global & product discount rules | `cli-anything-fahinex --json discount list --active-only` |
| `ai` | Velo AI natural-language queries & 2-step HMAC confirmed commands | `cli-anything-fahinex --json ai ask "jam tutup shift terakhir?"` |
| `staff` | List/create/update staff (`owner`, `cashier`, `warehouse`) and branch assignments | `cli-anything-fahinex --json staff list` |
| `settings` | Inspect/update store profile, payment toggles, bounded login session duration (`--session-hours 1..72`, `--no-remember-me`), printer mode, and paper width (`58`/`80`) | `cli-anything-fahinex --json settings update --session-hours 12 --no-remember-me --dry-run` |

## Agent Guidance

1. Always verify reachability with `cli-anything-fahinex --json ops health` before running write workflows.
2. Check auth state via `cli-anything-fahinex --json auth whoami`; on HTTP `401`, authenticate once with `auth login`.
3. Use `--dry-run` first on destructive or balance-changing commands (`product delete`, `product bulk-delete`, `stock adjust`, `sales cancel`, `shift close`) to validate the exact request payload.
4. On any error, the CLI exits non-zero and prints `{ "ok": false, "error": { "code": "...", "message": "...", "status": <HTTP> } }`.
