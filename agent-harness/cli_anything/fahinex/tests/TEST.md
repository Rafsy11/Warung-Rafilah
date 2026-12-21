# TEST.md — cli-anything-fahinex Test Plan & Verification Log

## Part 1: Test Plan & Coverage Architecture

1. **Unit Tests (`test_core.py`)** — Fast, deterministic offline tests covering:
   - Locked session JSON persistence (`_locked_save_json`, `FahinexSession`, auth cookie persistence/clearing, history capping).
   - Error normalization (`extract_error_payload` for structured `{ error: { code, message } }` and legacy `{ error: string }`, 401 actionable hints).
   - All 18 domain groups (`auth`, `product`, `stock`, `sales`, `shift`, `report`, `outlet`, `settings`, `staff`, `discount`, `customer`, `loyalty`, `expense`, `ai`, `tenant`, `ops`, `desktop`, `platform`) via `httpx.MockTransport` — zero live network required.
   - Platform admin group (`platform tenants list/update/reset-link`): Bearer `FAHINEX_PLATFORM_ADMIN_SECRET` validation (`>= 24` chars), query/PATCH payload serialization, reset link issuance, and `--dry-run` safety.
   - Desktop shell group (`desktop doctor`, `desktop config show`, `desktop config set`): OS config path resolution with `FAHINEX_DESKTOP_CONFIG_DIR` isolation, strict server URL validation (`https://` mandatory for remote hosts; `http://` restricted to `localhost`, `127.0.0.1`, `::1`, and RFC1918 IPv4), atomic write validation (`printer_tcp_port`, `printer_baud_rate`, unknown keys), and toolchain/WebView2 doctor output.
   - Dry-run safety (`--dry-run` returns exact HTTP method/path/payload without firing HTTP writes across `product create/update/import-csv`, `stock adjust/convert`, `sales checkout/cancel`, `discount create/update/delete`, `customer create/update/delete`, `loyalty update`, `expense create/delete`, `staff create/update`, `outlet create`, `settings update`).
   - Product refinement parity: `product update`, `product tiers`, `product price-history`, `product import-csv` (including dry-run & CSV payload serialization), custom category + `--expiry-date` payload validation.
   - Stock conversion & checkout parity: `stock convert` (parent -> child bulk unit unpacking) and `sales checkout` (multi-item JSON payload + idempotency key support).
   - Discount CRUD (`discount list/create/update/delete`), Velo AI 2-step HMAC confirmation guard (`ai ask --confirmed --confirm-token`), and `staff create/update` (including `WAREHOUSE` role & `outlet_id` assignment + cookie tuple unpack fix).
   - Cookie rotation on `outlet switch`, WIB future-date rejection on historical reports/summaries, native `.xlsx` workbook magic signature (`PK\x03\x04`), JSON artifact verification for `tenant export`, and CSV formula neutralization with UTF-8 BOM integrity (without retired debt/receivable lines).
   - Click `CliRunner` invocation for `--json`, `--version`, and `--help` across all 18 command groups (including `customer`, `loyalty`, `expense`, `desktop`, `platform`, and `sales checkout --customer-id --redeem-loyalty`).

2. **End-to-End & Installed CLI Subprocess Tests (`test_full_e2e.py`)** — Verifies:
   - `_resolve_cli("cli-anything-fahinex")` resolution (`CLI_ANYTHING_FORCE_INSTALLED=1` enforces installed `PATH` entry point).
   - Real subprocess execution of `cli-anything-fahinex --version`, `--help`, `ops status --json`, `stock adjust --dry-run --json`, `stock convert --dry-run --json`, `sales checkout --dry-run --json`, `sales cancel --dry-run --json`, `discount create --dry-run --json`, `customer create --dry-run --json`, `loyalty update --dry-run --json`, `expense create --dry-run --json`, `product update --dry-run --json`, and REPL startup/exit via stdin (`help\nquit\n`).
   - Full round-trip HTTP workflow via subprocess (`ops health` -> `auth login` -> `auth whoami` -> `product list` -> `product export-csv` -> `report net-profit` -> `report export-net-profit-csv` -> `report export-net-profit-xlsx` -> `tenant export` -> `auth logout`), programmatically verifying generated UTF-8 BOM CSV, XLSX (`PK\x03\x04`), and JSON artifacts on disk (magic bytes, headers, formula neutralization, non-zero byte size) and printing artifact paths.

## Execution Commands

```bash
# Unit suite
pytest -v agent-harness/cli_anything/fahinex/tests/test_core.py

# Full E2E + installed CLI subprocess suite
CLI_ANYTHING_FORCE_INSTALLED=1 pytest -v -s agent-harness/cli_anything/fahinex/tests/test_full_e2e.py
```

## Part 2: Verified Execution Results & 8-Category Validation Summary

### Latest Test Run (`2026-12-21`)
- **Command:** `$env:CLI_ANYTHING_FORCE_INSTALLED='1'; py -W error::ResourceWarning -m pytest -v cli_anything/fahinex/tests/`
- **Resolved Installed Binary:** `C:\Users\lenov\.local\bin\cli-anything-fahinex.EXE`
- **Result:** **16 passed, 0 failed** (`test_core.py`: 14 passed, `test_full_e2e.py`: 2 passed)
- **Verified Disk Artifacts:**
  - `fahinex-catalog.csv` (206 bytes) — UTF-8 BOM (`\xef\xbb\xbf`), formula-neutralized cells (`'=FORMULA_CHECK`), valid column headers.
  - `fahinex-pnl.csv` (385 bytes) — UTF-8 BOM (`\xef\xbb\xbf`), operational P&L rows (no retired Kasbon/PPOB rows).
  - `catalog.xlsx`, `daily.xlsx`, `financial.xlsx` — Valid OOXML ZIP magic signature (`PK\x03\x04`), non-zero size.
  - `tenant-snapshot.json` (378 bytes) — Valid structured JSON tenant backup.

### CLI-Anything 8-Category Validation Audit
1. **Directory & Packaging Structure:** Pass — PEP 420 namespace package (`cli_anything/` has no `__init__.py`; `cli_anything/fahinex/` has `__init__.py`), `pyproject.toml` exposes `cli-anything-fahinex = "cli_anything.fahinex.fahinex_cli:main"`, editable install verified on `PATH`.
2. **Core Architecture & Backend Integration:** Pass — Full web-API adapter architecture (`utils/api_backend.py`, `utils/session.py`, `core/{auth,products,stock,sales,shift,reports,outlets,settings,staff,discounts,customers,expenses,ai,tenant,ops}.py`) replacing desktop-file `project.py`/`export.py` cleanly for HTTP+cookie SaaS POS backend.
3. **Click CLI & Dual-Mode REPL:** Pass — Root Click group with `--json`, `--version`, `--url`, `--session`; bare invocation enters `ReplSkin("fahinex")` interactive loop; all 18 command groups support `--help` and machine-readable `--json`.
4. **Safety & Idempotency Guards:** Pass — Destructive/mutating commands (`product create/update/import-csv`, `stock adjust/convert`, `sales checkout/cancel`, `discount create/update/delete`, `customer create/update/delete`, `loyalty update`, `expense create/delete`, `staff create/update`, `outlet create`, `settings update`) support `--dry-run`; `ai ask` requires explicit `--confirmed --confirm-token` for write intents.
5. **Session & Auth Isolation:** Pass — File-locked atomic JSON session storage (`_locked_save_json`), cookie rotation on `outlet switch`, actionable 401 re-auth hints, clean cookie clearing on `auth logout`.
6. **Output & Artifact Verification:** Pass — CSV UTF-8 BOM + spreadsheet formula injection neutralization, OOXML `.xlsx` signature verification, JSON tenant export integrity.
7. **Test Suite & Installed Binary Enforcement:** Pass — 15/15 unit + subprocess E2E tests pass under `CLI_ANYTHING_FORCE_INSTALLED=1` with `-W error::ResourceWarning`.
8. **Documentation & Skill Sync:** Pass — `FAHINEX.md`, `README.md`, `TEST.md`, `cli_anything/fahinex/skills/SKILL.md`, and `skills/cli-anything-fahinex/SKILL.md` updated and verified byte-identical.
