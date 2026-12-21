# cli-anything-fahinex

Agent-native CLI harness and interactive REPL for **Fahinex POS**.

## Prerequisites

1. **Fahinex POS backend** running (default `http://localhost:3000`, or set `FAHINEX_API_URL`) backed by PostgreSQL migrated through `033_saas_commercial_p0.sql`.
2. **Python 3.10+** (`py` / `python3`) or `uv`.

## Installation

```bash
cd agent-harness
uv tool install --editable .
# or with pip:
python -m pip install -e .
```

Verify installation:

```bash
cli-anything-fahinex --version
cli-anything-fahinex --help
```

## Quick Usage

```bash
# Interactive REPL (default mode)
cli-anything-fahinex

# Check server health as JSON
cli-anything-fahinex --json ops health

# Authenticate (persists HttpOnly session cookie in ~/.cli-anything-fahinex/session.json)
cli-anything-fahinex --json auth login --username admin --pin <PIN>

# Inspect catalog, shifts, and operational P&L
cli-anything-fahinex --json product list --limit 25
cli-anything-fahinex --json product export-xlsx ./katalog-produk.xlsx
cli-anything-fahinex --json shift cash-status
cli-anything-fahinex --json report net-profit --start-date 2026-05-01 --end-date 2026-05-31
cli-anything-fahinex --json report export-financial-xlsx ./laporan-keuangan.xlsx --start-date 2026-05-01 --end-date 2026-05-31
cli-anything-fahinex --json report export-daily-xlsx ./laporan-harian.xlsx --date 2026-05-31

# Preview mutating actions safely with --dry-run
cli-anything-fahinex --json sales checkout --manual "Kopi Hitam:2:6000" --method CASH --received 15000 --dry-run
cli-anything-fahinex --json customer create --phone 081234567890 --name "Budi" --dry-run
cli-anything-fahinex --json loyalty update --stamps-target 10 --min-spend 10000 --reward-amount 5000 --dry-run
cli-anything-fahinex --json expense create --category listrik_air --description "Token Listrik" --amount 150000 --dry-run
cli-anything-fahinex --json discount create --name "Promo Akhir Pekan" --type global --value-type percentage --value 10 --dry-run
cli-anything-fahinex --json stock adjust --product-id <UUID> --type restock --qty 10 --dry-run
cli-anything-fahinex --json stock convert --source-id <SRC_UUID> --dest-id <DST_UUID> --source-qty 1 --ratio 24 --dry-run
cli-anything-fahinex --json ai ask "jam tutup shift terakhir?" --dry-run
cli-anything-fahinex --json settings update --split-payment --transfer-payment --paper-width 80 --session-hours 12 --no-remember-me --dry-run
cli-anything-fahinex --json staff create --username gudang1 --full-name "Staf Gudang" --role warehouse --pin 123456 --outlet-id <OUTLET_UUID> --dry-run
cli-anything-fahinex --json outlet create --name "Cabang Selatan" --paper-width 80 --dry-run
cli-anything-fahinex --json tenant export ./backup-toko.json

# Inspect Tauri v2 desktop build toolchain and local desktop-config.json (com.fahinex.pos)
cli-anything-fahinex --json desktop doctor
cli-anything-fahinex --json desktop config show
cli-anything-fahinex --json desktop config set --server-url https://app.fahinex.com --low-spec-mode auto --printer-transport spooler

# Founder platform admin SaaS control plane (requires FAHINEX_PLATFORM_ADMIN_SECRET >= 24 chars)
cli-anything-fahinex --json platform tenants list --status trial
cli-anything-fahinex --json platform tenants update <TENANT_UUID> --plan-tier pro --extend-days 30 --dry-run
cli-anything-fahinex --json platform tenants reset-link <TENANT_UUID> --dry-run
```

## Running Tests

```bash
# Fast offline unit tests
pytest -v cli_anything/fahinex/tests/test_core.py

# Full E2E + installed CLI subprocess verification
CLI_ANYTHING_FORCE_INSTALLED=1 pytest -v -s cli_anything/fahinex/tests/test_full_e2e.py
```
