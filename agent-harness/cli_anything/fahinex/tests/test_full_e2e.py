"""End-to-end subprocess and HTTP contract tests for installed `cli-anything-fahinex`."""

from __future__ import annotations

import http.server
import json
import os
import shutil
import socketserver
import subprocess
import sys
import tempfile
import threading
import uuid
from pathlib import Path
from typing import Any

import pytest


def _resolve_cli(name: str) -> list[str]:
    """Resolve installed CLI executable; fail loudly when CLI_ANYTHING_FORCE_INSTALLED=1."""
    force = os.environ.get("CLI_ANYTHING_FORCE_INSTALLED", "").strip() == "1"
    path = shutil.which(name)
    if path:
        print(f"[_resolve_cli] Using installed binary: {path}")
        return [path]
    if force:
        raise RuntimeError(
            f"{name} not found in PATH while CLI_ANYTHING_FORCE_INSTALLED=1. "
            "Install with: pip install -e agent-harness (or uv tool install -e agent-harness)."
        )
    module = "cli_anything.fahinex"
    print(f"[_resolve_cli] Falling back to module: {sys.executable} -m {module}")
    return [sys.executable, "-m", module]


class _FahinexTestServerHandler(http.server.BaseHTTPRequestHandler):
    """Lightweight local HTTP server mirroring Fahinex POS wire protocol for deterministic subprocess E2E."""

    VALID_COOKIE = "pos_session=e2e-signed-token"

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        return

    def _send_json(self, status: int, body: dict[str, Any], headers: dict[str, str] | None = None) -> None:
        raw = json.dumps(body).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(raw)

    def _is_authed(self) -> bool:
        return self.VALID_COOKIE in (self.headers.get("Cookie") or "")

    def do_GET(self) -> None:
        path = self.path.split("?", 1)[0]
        if path == "/api/health":
            self._send_json(200, {"status": "ok", "uptime_seconds": 42.5})
            return
        if path == "/api/store-settings/public":
            self._send_json(200, {"store_name": "Fahinex Test Mart", "store_phone": "08123456789"})
            return
        if not self._is_authed():
            self._send_json(401, {"error": {"code": "unauthorized", "message": "Sesi tidak valid."}})
            return
        if path == "/api/auth/me":
            self._send_json(200, {"id": "owner-uuid", "username": "admin", "full_name": "Owner E2E", "role": "owner"})
            return
        if path == "/api/products":
            self._send_json(
                200,
                {
                    "total": 2,
                    "items": [
                        {
                            "id": str(uuid.uuid4()),
                            "barcode": "89910001",
                            "name": "Kopi Hitam #1",
                            "category": "Minuman",
                            "unit": "pcs",
                            "cost_price": 1200,
                            "sell_price": 2000,
                            "stock_qty": 40,
                            "effective_stock": 40,
                            "reorder_threshold": 10,
                        },
                        {
                            "id": str(uuid.uuid4()),
                            "barcode": "89910002",
                            "name": "=FORMULA_CHECK",
                            "category": "Snack",
                            "unit": "pcs",
                            "cost_price": 3000,
                            "sell_price": 4500,
                            "stock_qty": 15,
                            "effective_stock": 15,
                            "reorder_threshold": 5,
                        },
                    ],
                },
            )
            return
        if path == "/api/reports/net-profit":
            self._send_json(
                200,
                {
                    "startDate": "2026-05-01",
                    "endDate": "2026-05-31",
                    "gross_revenue": 2_400_000,
                    "total_cogs": 1_700_000,
                    "total_discounts": 50_000,
                    "gross_margin": 650_000,
                    "shrinkage_loss": 20_000,
                    "consignment_cost": 100_000,
                    "net_profit": 630_000,
                    "balance_sheet": {
                        "total_inventory_valuation": 8_000_000,
                        "total_store_wealth": 8_000_000,
                    },
                },
            )
            return
        if path == "/api/outlets":
            self._send_json(
                200,
                {
                    "active_outlet_id": "00000000-0000-4000-8000-000000000002",
                    "items": [
                        {"id": "00000000-0000-4000-8000-000000000002", "name": "Cabang Utama", "is_default": True, "is_active": True},
                        {"id": "00000000-0000-4000-8000-000000000099", "name": "Cabang Kedua", "is_default": False, "is_active": True},
                    ],
                },
            )
            return
        if path == "/api/tenant/export":
            self._send_json(
                200,
                {
                    "exported_at": "2026-12-17T09:00:00Z",
                    "schema_version": "fahinex-export-v1",
                    "tenant": {"id": "t-e2e", "slug": "fahinex-e2e"},
                    "outlets": [{"id": "00000000-0000-4000-8000-000000000002", "name": "Cabang Utama"}],
                    "products": [{"id": "p-1", "name": "Kopi Hitam #1"}],
                    "sales": [],
                },
            )
            return
        if path in ("/api/exports/products", "/api/exports/daily-report", "/api/exports/financial"):
            raw = b"PK\x03\x04fahinex-e2e-xlsx"
            self.send_response(200)
            self.send_header("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)
            return
        self._send_json(404, {"error": {"code": "not_found", "message": "Route not found"}})

    def do_POST(self) -> None:
        length = int(self.headers.get("Content-Length") or "0")
        raw = self.rfile.read(length) if length > 0 else b"{}"
        body = json.loads(raw.decode("utf-8") or "{}")
        path = self.path.split("?", 1)[0]

        if path == "/api/auth/login":
            if body.get("username") == "admin" and body.get("pin") == "123456":
                self._send_json(
                    200,
                    {"user": {"id": "owner-uuid", "username": "admin", "full_name": "Owner E2E", "role": "owner"}},
                    headers={"Set-Cookie": f"{self.VALID_COOKIE}; Path=/; HttpOnly"},
                )
            else:
                self._send_json(401, {"error": {"code": "invalid_credentials", "message": "Username atau password salah."}})
            return

        if path == "/api/auth/logout":
            self._send_json(200, {"ok": True}, headers={"Clear-Site-Data": '"cookies", "storage", "cache"'})
            return

        if path in ("/api/exports/products", "/api/exports/daily-report", "/api/exports/financial"):
            raw = b"PK\x03\x04fahinex-e2e-xlsx"
            self.send_response(200)
            self.send_header("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)
            return
        self._send_json(404, {"error": {"code": "not_found", "message": "Route not found"}})


@pytest.fixture(scope="module")
def e2e_server_url():
    with socketserver.TCPServer(("127.0.0.1", 0), _FahinexTestServerHandler) as httpd:
        port = httpd.server_address[1]
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()
        yield f"http://127.0.0.1:{port}"
        httpd.shutdown()


class TestCLISubprocessE2E:
    CLI_BASE = _resolve_cli("cli-anything-fahinex")

    def _run(self, args: list[str], *, input_text: str | None = None) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            [*self.CLI_BASE, *args],
            input=input_text,
            text=True,
            capture_output=True,
            timeout=30,
            check=False,
        )

    def test_version_help_and_repl_exit(self):
        ver = self._run(["--version"])
        assert ver.returncode == 0
        assert "1.0.0" in ver.stdout

        repl = self._run([], input_text="help\nquit\n")
        assert repl.returncode == 0
        assert "fahinex" in repl.stdout.lower()

    def test_full_auth_catalog_and_csv_export_workflow(self, e2e_server_url: str):
        with tempfile.TemporaryDirectory() as tmp:
            session_file = os.path.join(tmp, "e2e-session.json")
            base_args = ["--json", "--base-url", e2e_server_url, "--session", session_file]

            # 1. Health check
            health = self._run([*base_args, "ops", "health"])
            assert health.returncode == 0, health.stderr
            assert json.loads(health.stdout)["status"] == "ok"

            # 2. Unauthenticated request fails loudly with structured JSON
            unauth = self._run([*base_args, "auth", "whoami"])
            assert unauth.returncode != 0
            err_payload = json.loads(unauth.stdout)
            assert err_payload["ok"] is False
            assert err_payload["error"]["status"] == 401

            # 3. Login persists cookie
            login = self._run([*base_args, "auth", "login", "--username", "admin", "--pin", "123456"])
            assert login.returncode == 0, login.stderr
            assert json.loads(login.stdout)["authenticated"] is True

            # 4. Authenticated whoami & product list
            whoami = self._run([*base_args, "auth", "whoami"])
            assert whoami.returncode == 0, whoami.stderr
            assert json.loads(whoami.stdout)["user"]["full_name"] == "Owner E2E"

            # 5. Real CSV catalog export + programmatic artifact verification
            catalog_csv = os.path.join(tmp, "fahinex-catalog.csv")
            export_cat = self._run([*base_args, "product", "export-csv", catalog_csv])
            assert export_cat.returncode == 0, export_cat.stderr
            cat_meta = json.loads(export_cat.stdout)
            assert cat_meta["rows_exported"] == 2
            assert os.path.exists(catalog_csv)
            raw_cat = Path(catalog_csv).read_bytes()
            assert raw_cat.startswith(b"\xef\xbb\xbf")
            decoded_cat = raw_cat.decode("utf-8-sig")
            assert "Kopi Hitam #1" in decoded_cat
            assert "'=FORMULA_CHECK" in decoded_cat
            print(f"\n  Catalog CSV artifact: {catalog_csv} ({len(raw_cat)} bytes)")

            # 6. Real P&L CSV export + verification
            pnl_csv = os.path.join(tmp, "fahinex-pnl.csv")
            export_pnl = self._run(
                [*base_args, "report", "export-net-profit-csv", pnl_csv, "--start-date", "2026-05-01", "--end-date", "2026-05-31"]
            )
            assert export_pnl.returncode == 0, export_pnl.stderr
            pnl_meta = json.loads(export_pnl.stdout)
            assert pnl_meta["net_profit"] == 630_000
            raw_pnl = Path(pnl_csv).read_bytes()
            assert raw_pnl.startswith(b"\xef\xbb\xbf")
            pnl_decoded = raw_pnl.decode("utf-8-sig")
            assert "630000" in pnl_decoded
            assert "Piutang" not in pnl_decoded
            print(f"  Net-Profit CSV artifact: {pnl_csv} ({len(raw_pnl)} bytes)")

            # 6b. Dry-run settings update with payment toggles & paper width
            settings_dry = self._run(
                [
                    *base_args,
                    "settings",
                    "update",
                    "--split-payment",
                    "--transfer-payment",
                    "--paper-width",
                    "80",
                    "--dry-run",
                ]
            )
            assert settings_dry.returncode == 0, settings_dry.stderr
            settings_payload = json.loads(settings_dry.stdout)
            assert settings_payload["dry_run"] is True
            assert settings_payload["payload"] == {
                "receipt_paper_width": 80,
                "split_payment_enabled": True,
                "transfer_payment_enabled": True,
            }

            # 6c. Outlet list & tenant JSON snapshot export
            outlets_res = self._run([*base_args, "outlet", "list"])
            assert outlets_res.returncode == 0, outlets_res.stderr
            assert len(json.loads(outlets_res.stdout)["items"]) == 2

            export_json = os.path.join(tmp, "tenant-snapshot.json")
            export_res = self._run([*base_args, "tenant", "export", export_json])
            assert export_res.returncode == 0, export_res.stderr
            export_meta = json.loads(export_res.stdout)
            assert export_meta["ok"] is True
            assert os.path.exists(export_json)
            snap_data = json.loads(Path(export_json).read_text(encoding="utf-8"))
            assert snap_data["schema_version"] == "fahinex-export-v1"
            print(f"  Tenant JSON snapshot artifact: {export_json} ({export_meta['file_size']} bytes)")

            # 6d. Custom category + expiry-date dry-run & future-date CLI rejection
            prod_dry = self._run(
                [
                    *base_args,
                    "product",
                    "create",
                    "--barcode",
                    "89988001",
                    "--name",
                    "Sosis Frozen",
                    "--category",
                    "Frozen Food",
                    "--cost-price",
                    "18000",
                    "--sell-price",
                    "24000",
                    "--stock-qty",
                    "15",
                    "--expiry-date",
                    "2026-12-31",
                    "--dry-run",
                ]
            )
            assert prod_dry.returncode == 0, prod_dry.stderr
            prod_dry_json = json.loads(prod_dry.stdout)
            assert prod_dry_json["payload"]["category"] == "Frozen Food"
            assert prod_dry_json["payload"]["nearest_expiry_date"] == "2026-12-31"

            future_rep = self._run([*base_args, "report", "net-profit", "--start-date", "2099-01-01"])
            assert future_rep.returncode != 0
            future_err = json.loads(future_rep.stdout)
            assert future_err["ok"] is False
            assert "tidak boleh melebihi hari ini" in future_err["error"]["message"]

            # 6e. Native Excel (.xlsx) exports via subprocess
            prod_xlsx = os.path.join(tmp, "catalog.xlsx")
            daily_xlsx = os.path.join(tmp, "daily.xlsx")
            fin_xlsx = os.path.join(tmp, "financial.xlsx")
            res_px = self._run([*base_args, "product", "export-xlsx", prod_xlsx])
            res_dx = self._run([*base_args, "report", "export-daily-xlsx", daily_xlsx, "--date", "2026-05-01"])
            res_fx = self._run([*base_args, "report", "export-financial-xlsx", fin_xlsx, "--start-date", "2026-05-01", "--end-date", "2026-05-31"])
            for res, path in ((res_px, prod_xlsx), (res_dx, daily_xlsx), (res_fx, fin_xlsx)):
                assert res.returncode == 0, res.stderr
                assert json.loads(res.stdout)["format"] == "xlsx"
                assert Path(path).read_bytes().startswith(b"PK\x03\x04")

            # 6f. Refined commands subprocess dry-run verification (checkout, discount, ai, stock convert, staff)
            co_sub = self._run(
                [
                    *base_args,
                    "sales",
                    "checkout",
                    "--manual",
                    "Kopi Hitam:2:6000",
                    "--method",
                    "CASH",
                    "--received",
                    "15000",
                    "--dry-run",
                ]
            )
            assert co_sub.returncode == 0, co_sub.stderr
            assert json.loads(co_sub.stdout)["payload"]["change_given"] == 3000.0

            disc_sub = self._run(
                [
                    *base_args,
                    "discount",
                    "create",
                    "--name",
                    "Promo Akhir Pekan",
                    "--type",
                    "global",
                    "--value-type",
                    "percentage",
                    "--value",
                    "10",
                    "--dry-run",
                ]
            )
            assert disc_sub.returncode == 0, disc_sub.stderr
            assert json.loads(disc_sub.stdout)["payload"]["name"] == "Promo Akhir Pekan"

            ai_sub = self._run([*base_args, "ai", "ask", "jam tutup shift terakhir?", "--dry-run"])
            assert ai_sub.returncode == 0, ai_sub.stderr
            assert json.loads(ai_sub.stdout)["path"] == "/api/ai/command"

            # 6g. Loyalty Stamp CRM & OPEX subprocess dry-run verification
            cust_sub = self._run(
                [
                    *base_args,
                    "customer",
                    "create",
                    "--phone",
                    "081234567890",
                    "--dry-run",
                ]
            )
            assert cust_sub.returncode == 0, cust_sub.stderr
            assert json.loads(cust_sub.stdout)["payload"]["phone"] == "081234567890"

            loy_sub = self._run(
                [
                    *base_args,
                    "loyalty",
                    "update",
                    "--stamps-target",
                    "10",
                    "--reward-amount",
                    "5000",
                    "--dry-run",
                ]
            )
            assert loy_sub.returncode == 0, loy_sub.stderr
            loy_json = json.loads(loy_sub.stdout)
            assert loy_json["payload"]["stamps_target"] == 10
            assert loy_json["payload"]["reward_discount_amount"] == 5000.0

            exp_sub = self._run(
                [
                    *base_args,
                    "expense",
                    "create",
                    "--category",
                    "listrik_air",
                    "--description",
                    "Token Listrik",
                    "--amount",
                    "100000",
                    "--dry-run",
                ]
            )
            assert exp_sub.returncode == 0, exp_sub.stderr
            exp_json = json.loads(exp_sub.stdout)
            assert exp_json["payload"]["category"] == "listrik_air"
            assert exp_json["payload"]["amount"] == 100000.0

            # 7. Logout revokes session
            logout = self._run([*base_args, "auth", "logout"])
            assert logout.returncode == 0
            assert json.loads(logout.stdout)["authenticated"] is False
