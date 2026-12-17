# TEST.md — cli-anything-fahinex Test Plan & Verification Log

## Test Architecture

1. **Unit Tests (`test_core.py`)** — Fast, deterministic offline tests covering:
   - Locked session JSON persistence (`_locked_save_json`, `FahinexSession`, auth cookie persistence/clearing, history capping).
   - Error normalization (`extract_error_payload` for structured `{ error: { code, message } }` and legacy `{ error: string }`, 401 actionable hints).
   - Domain modules (`auth`, `products`, `stock`, `sales`, `shift`, `reports`, `outlets`, `settings`) via `httpx.MockTransport` — zero live network required.
   - Dry-run safety (`--dry-run` returns exact HTTP method/path/payload without firing HTTP writes, including `settings update` payment toggles & paper width, and `outlet create`).
   - Cookie rotation on `outlet switch` and JSON artifact verification for `tenant export`.
   - CSV formula neutralization and UTF-8 BOM export integrity (without retired debt/receivable lines).
   - Custom category + `--expiry-date` payload validation, WIB future-date rejection on historical reports/summaries, and native `.xlsx` workbook downloads (`PK\x03\x04` signature check).
   - Click `CliRunner` invocation for `--json`, `--version`, and `--help` across all 10 command groups.

2. **End-to-End & Installed CLI Subprocess Tests (`test_full_e2e.py`)** — Verifies:
   - `_resolve_cli("cli-anything-fahinex")` resolution (`CLI_ANYTHING_FORCE_INSTALLED=1` enforces installed `PATH` entry point).
   - Real subprocess execution of `cli-anything-fahinex --version`, `--help`, `ops status --json`, `stock adjust --dry-run --json`, `sales cancel --dry-run --json`, and REPL startup/exit via stdin (`help\nquit\n`).
   - Full round-trip HTTP workflow via subprocess (`ops health` -> `auth login` -> `auth whoami` -> `product list` -> `product export-csv` -> `report net-profit` -> `report export-net-profit-csv` -> `auth logout`), programmatically verifying generated UTF-8 BOM CSV artifacts on disk (magic BOM bytes, header columns, formula neutralization, non-zero byte size) and printing artifact paths.

## Execution Commands

```bash
# Unit suite
pytest -v agent-harness/cli_anything/fahinex/tests/test_core.py

# Full E2E + installed CLI subprocess suite
CLI_ANYTHING_FORCE_INSTALLED=1 pytest -v -s agent-harness/cli_anything/fahinex/tests/test_full_e2e.py
```
