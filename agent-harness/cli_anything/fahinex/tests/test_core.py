"""Offline unit tests for cli-anything-fahinex core modules, session locking, and Click CLI."""

from __future__ import annotations

import json
import os
import tempfile
import uuid

import httpx
import pytest
from click.testing import CliRunner

from cli_anything.fahinex.core import (
    ai as ai_ops,
    auth as auth_ops,
    discounts as discount_ops,
    outlets as outlet_ops,
    products as product_ops,
    reports as report_ops,
    sales as sales_ops,
    settings as settings_ops,
    shift as shift_ops,
    staff as staff_ops,
    stock as stock_ops,
)
from cli_anything.fahinex.fahinex_cli import cli
from cli_anything.fahinex.utils.api_backend import (
    FahinexApiError,
    FahinexClient,
    extract_error_payload,
)
from cli_anything.fahinex.utils.session import FahinexSession


def _make_client(tmp_path: str, handler) -> tuple[FahinexSession, FahinexClient]:
    session_file = os.path.join(tmp_path, "session.json")
    session = FahinexSession(path=session_file, base_url="http://fahinex.local:3000")
    client = FahinexClient(session, transport=httpx.MockTransport(handler))
    return session, client


def test_session_locked_save_and_reload():
    with tempfile.TemporaryDirectory() as tmp:
        path = os.path.join(tmp, "nested", "session.json")
        s1 = FahinexSession(path=path, base_url="http://localhost:3000/")
        s1.set_auth("pos_session", "tok-abc-123", {"id": "u1", "username": "admin", "role": "owner"})
        s1.record_action("ops health")

        s2 = FahinexSession(path=path)
        assert s2.base_url == "http://localhost:3000"
        assert s2.session_token == "tok-abc-123"
        assert s2.user == {"id": "u1", "username": "admin", "role": "owner"}
        assert s2.public_summary()["authenticated"] is True
        assert s2.public_summary()["history_count"] == 1

        s2.clear_auth()
        s3 = FahinexSession(path=path)
        assert s3.session_token is None
        assert s3.public_summary()["authenticated"] is False


def test_extract_error_payload_formats():
    code, msg, details = extract_error_payload(
        {"error": {"code": "forbidden", "message": "Akses ditolak.", "details": {"role": "cashier"}}},
        403,
    )
    assert code == "forbidden"
    assert msg == "Akses ditolak."
    assert details == {"role": "cashier"}

    code2, msg2, _ = extract_error_payload({"error": "Legacy string"}, 400)
    assert code2 == "http_400"
    assert msg2 == "Legacy string"


def test_auth_login_persists_cookie_and_sends_it_on_whoami():
    seen_cookies: list[str] = []

    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.path == "/api/auth/login" and req.method == "POST":
            return httpx.Response(
                200,
                json={"user": {"id": "u1", "username": "admin", "full_name": "Pemilik Toko", "role": "owner"}},
                headers={"set-cookie": "pos_session=signed-jwt-value; Path=/; HttpOnly"},
            )
        if req.url.path == "/api/auth/me":
            seen_cookies.append(req.headers.get("cookie", ""))
            return httpx.Response(
                200,
                json={"id": "u1", "username": "admin", "full_name": "Pemilik Toko", "role": "owner"},
            )
        if req.url.path == "/api/auth/logout":
            return httpx.Response(200, json={"ok": True})
        return httpx.Response(404, json={"error": {"code": "not_found", "message": "Not found"}})

    with tempfile.TemporaryDirectory() as tmp:
        session, client = _make_client(tmp, handler)
        login_res = auth_ops.login(client, "admin", "123456")
        assert login_res["authenticated"] is True
        assert session.session_token == "signed-jwt-value"

        me_res = auth_ops.whoami(client)
        assert me_res["user"]["full_name"] == "Pemilik Toko"
        assert "pos_session=signed-jwt-value" in seen_cookies[0]

        logout_res = auth_ops.logout(client)
        assert logout_res["authenticated"] is False
        assert session.session_token is None


def test_401_error_includes_actionable_login_hint():
    def handler(_req: httpx.Request) -> httpx.Response:
        return httpx.Response(401, json={"error": {"code": "unauthorized", "message": "Sesi berakhir."}})

    with tempfile.TemporaryDirectory() as tmp:
        _, client = _make_client(tmp, handler)
        with pytest.raises(FahinexApiError) as exc_info:
            settings_ops.get_settings(client)
        assert exc_info.value.status_code == 401
        assert "auth login" in str(exc_info.value)


def test_dry_run_never_calls_http_backend():
    called = False

    def handler(_req: httpx.Request) -> httpx.Response:
        nonlocal called
        called = True
        return httpx.Response(500)

    with tempfile.TemporaryDirectory() as tmp:
        _, client = _make_client(tmp, handler)
        pid = str(uuid.uuid4())
        r1 = stock_ops.adjust_stock(client, product_id=pid, movement_type="restock", qty_change=10, dry_run=True)
        r2 = product_ops.bulk_delete_products(client, [pid], dry_run=True)
        r3 = sales_ops.cancel_sale(client, pid, dry_run=True)
        r4 = shift_ops.close_shift(client, actual_cash=250_000, dry_run=True)
        r5 = settings_ops.update_settings(
            client,
            {"split_payment_enabled": True, "transfer_payment_enabled": True, "receipt_paper_width": 80},
            dry_run=True,
        )
        r6 = sales_ops.checkout_sale(
            client,
            items=[{"is_manual": True, "custom_name": "Kopi", "quantity": 1, "unit_price": 15000, "subtotal": 15000}],
            payment_method="TRANSFER",
            payment_received=15000,
            dry_run=True,
        )
        r7 = outlet_ops.create_outlet(
            client,
            name="Cabang Kemang",
            receipt_paper_width=80,
            split_payment_enabled=True,
            dry_run=True,
        )
        assert called is False
        assert all(r["dry_run"] is True for r in (r1, r2, r3, r4, r5, r6, r7))
        assert r1["payload"]["qtyChange"] == 10
        assert r2["path"] == "/api/products/bulk-delete"
        assert r5["payload"]["receipt_paper_width"] == 80
        assert r6["payload"]["payment_method"] == "TRANSFER"
        assert r7["path"] == "/api/outlets"
        assert r7["payload"]["name"] == "Cabang Kemang"

        with pytest.raises(ValueError, match="Unsupported payment_method"):
            sales_ops.checkout_sale(
                client,
                items=[{"is_manual": True, "custom_name": "Kopi", "quantity": 1, "unit_price": 15000, "subtotal": 15000}],
                payment_method="DEBT",
                payment_received=0,
                dry_run=True,
            )


def test_csv_exports_write_utf8_bom_and_neutralize_formulas():
    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.path == "/api/products":
            return httpx.Response(
                200,
                json={
                    "total": 2,
                    "items": [
                        {
                            "barcode": "899001",
                            "name": "=CMD() Kopi #1",
                            "category": "Minuman",
                            "unit": "pcs",
                            "cost_price": 1500,
                            "sell_price": 2500,
                            "stock_qty": 20,
                            "effective_stock": 20,
                            "reorder_threshold": 5,
                        },
                        {
                            "barcode": "899002",
                            "name": "Air Mineral, 600ml",
                            "category": "Minuman",
                            "unit": "botol",
                            "cost_price": 2000,
                            "sell_price": 3500,
                            "stock_qty": 12,
                            "effective_stock": 24,
                            "reorder_threshold": 6,
                        },
                    ],
                },
            )
        if req.url.path == "/api/reports/net-profit":
            return httpx.Response(
                200,
                json={
                    "startDate": "2026-05-01",
                    "endDate": "2026-05-31",
                    "gross_revenue": 1_500_000,
                    "total_cogs": 1_000_000,
                    "total_discounts": 25_000,
                    "gross_margin": 475_000,
                    "shrinkage_loss": 15_000,
                    "consignment_cost": 50_000,
                    "net_profit": 460_000,
                    "balance_sheet": {
                        "total_inventory_valuation": 5_000_000,
                        "total_store_wealth": 5_000_000,
                    },
                },
            )
        return httpx.Response(404)

    with tempfile.TemporaryDirectory() as tmp:
        _, client = _make_client(tmp, handler)
        prod_csv = os.path.join(tmp, "catalog.csv")
        res1 = product_ops.export_products_csv(client, prod_csv)
        assert res1["rows_exported"] == 2
        raw_bytes = open(prod_csv, "rb").read()
        assert raw_bytes.startswith(b"\xef\xbb\xbf")
        text = raw_bytes.decode("utf-8-sig")
        assert "'=CMD() Kopi #1" in text
        assert '"Air Mineral, 600ml"' in text

        pnl_csv = os.path.join(tmp, "pnl.csv")
        res2 = report_ops.export_net_profit_csv(client, pnl_csv, start_date="2026-05-01", end_date="2026-05-31")
        assert res2["net_profit"] == 460_000
        pnl_raw = open(pnl_csv, "rb").read()
        assert pnl_raw.startswith(b"\xef\xbb\xbf")
        assert "Piutang" not in pnl_raw.decode("utf-8-sig")


def test_outlet_switch_rotates_cookie_and_tenant_export_writes_json():
    outlet_b_id = str(uuid.uuid4())

    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.path == "/api/auth/switch-outlet" and req.method == "POST":
            return httpx.Response(
                200,
                json={"ok": True, "outlet_id": outlet_b_id, "outlet_name": "Cabang Selatan"},
                headers={"set-cookie": "pos_session=rotated-outlet-b-token; Path=/; HttpOnly"},
            )
        if req.url.path == "/api/tenant/export" and req.method == "GET":
            return httpx.Response(
                200,
                json={
                    "exported_at": "2026-12-17T09:00:00Z",
                    "tenant": {"id": "t-1", "slug": "kopi-senja"},
                    "outlets": [{"id": outlet_b_id, "name": "Cabang Selatan"}],
                    "products": [{"id": "p-1", "name": "Espresso"}],
                    "sales": [],
                },
            )
        return httpx.Response(404)

    with tempfile.TemporaryDirectory() as tmp:
        session, client = _make_client(tmp, handler)
        session.set_auth("pos_session", "initial-token", {"id": "u1", "username": "owner", "role": "owner"})

        switched = outlet_ops.switch_outlet(client, outlet_b_id)
        assert switched["outlet_id"] == outlet_b_id
        assert session.session_token == "rotated-outlet-b-token"
        assert session.user["outlet_id"] == outlet_b_id

        export_path = os.path.join(tmp, "tenant-export.json")
        exported = outlet_ops.export_tenant_json(client, export_path)
        assert exported["ok"] is True
        assert exported["outlets"] == 1
        assert exported["products"] == 1
        loaded = json.loads(open(export_path, encoding="utf-8").read())
        assert loaded["tenant"]["slug"] == "kopi-senja"


def test_click_cli_runner_help_and_dry_run_json():
    runner = CliRunner()
    help_res = runner.invoke(cli, ["--help"])
    assert help_res.exit_code == 0
    for group in ("ops", "auth", "product", "stock", "sales", "shift", "report", "outlet", "tenant", "discount", "ai", "staff", "settings"):
        assert group in help_res.output
    assert "customer" not in help_res.output

    with tempfile.TemporaryDirectory() as tmp:
        sess = os.path.join(tmp, "sess.json")
        res = runner.invoke(
            cli,
            [
                "--json",
                "--session",
                sess,
                "stock",
                "adjust",
                "--product-id",
                str(uuid.uuid4()),
                "--type",
                "restock",
                "--qty",
                "12",
                "--dry-run",
            ],
        )
        assert res.exit_code == 0
        parsed = json.loads(res.output)
        assert parsed["dry_run"] is True
        assert parsed["payload"]["movementType"] == "restock"
        assert parsed["payload"]["qtyChange"] == 12.0

        settings_res = runner.invoke(
            cli,
            [
                "--json",
                "--session",
                sess,
                "settings",
                "update",
                "--split-payment",
                "--no-transfer-payment",
                "--paper-width",
                "80",
                "--dry-run",
            ],
        )
        assert settings_res.exit_code == 0
        settings_parsed = json.loads(settings_res.output)
        assert settings_parsed["dry_run"] is True
        assert settings_parsed["payload"] == {
            "receipt_paper_width": 80,
            "split_payment_enabled": True,
            "transfer_payment_enabled": False,
        }


def test_product_custom_category_expiry_and_future_date_guards():
    called = False

    def handler(req: httpx.Request) -> httpx.Response:
        nonlocal called
        called = True
        if req.url.path in ("/api/exports/products", "/api/exports/daily-report", "/api/exports/financial"):
            return httpx.Response(
                200,
                content=b"PK\x03\x04mock-xlsx-payload",
                headers={"content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"},
            )
        return httpx.Response(404)

    with tempfile.TemporaryDirectory() as tmp:
        _, client = _make_client(tmp, handler)
        # 1. Custom category + expiry-date dry-run never hits backend
        prod_dry = product_ops.create_product(
            client,
            barcode="89977001",
            name="Nugget Ayam 500g",
            category="Frozen Food",
            cost_price=28_000,
            sell_price=35_000,
            stock_qty=10,
            nearest_expiry_date="2026-12-31",
            dry_run=True,
        )
        assert prod_dry["dry_run"] is True
        assert prod_dry["payload"]["category"] == "Frozen Food"
        assert prod_dry["payload"]["nearest_expiry_date"] == "2026-12-31"

        # 2. Future WIB dates are rejected client-side before sending any HTTP request
        with pytest.raises(ValueError, match="tidak boleh melebihi hari ini"):
            report_ops.net_profit(client, start_date="2099-01-01", end_date="2099-01-05")
        with pytest.raises(ValueError, match="tidak boleh melebihi hari ini"):
            report_ops.export_daily_report_xlsx(client, os.path.join(tmp, "future.xlsx"), date="2099-01-01")
        with pytest.raises(ValueError, match="tidak boleh melebihi hari ini"):
            report_ops.export_financial_xlsx(client, os.path.join(tmp, "future-fin.xlsx"), start_date="2026-05-01", end_date="2099-01-01")
        with pytest.raises(ValueError, match="tidak boleh melebihi hari ini"):
            sales_ops.daily_summary(client, date="2099-01-01")
        assert called is False

        # 3. Native Excel (.xlsx) exports write valid PK zip bytes
        p_xlsx = os.path.join(tmp, "catalog.xlsx")
        d_xlsx = os.path.join(tmp, "daily.xlsx")
        f_xlsx = os.path.join(tmp, "financial.xlsx")
        r_p = product_ops.export_products_xlsx(client, p_xlsx)
        r_d = report_ops.export_daily_report_xlsx(client, d_xlsx, date="2026-05-01")
        r_f = report_ops.export_financial_xlsx(client, f_xlsx, start_date="2026-05-01", end_date="2026-05-31")
        assert called is True
        for path, meta in ((p_xlsx, r_p), (d_xlsx, r_d), (f_xlsx, r_f)):
            assert meta["ok"] is True
            assert meta["format"] == "xlsx"
            assert open(path, "rb").read().startswith(b"PK\x03\x04")


def test_staff_branch_assignment_warehouse_role_and_session_policy():
    outlet_all = str(uuid.uuid4())
    staff_id = str(uuid.uuid4())
    called = False

    def handler(_req: httpx.Request) -> httpx.Response:
        nonlocal called
        called = True
        return httpx.Response(500)

    with tempfile.TemporaryDirectory() as tmp:
        _, client = _make_client(tmp, handler)
        # 1. Warehouse/cashier without outlet_id is rejected before HTTP
        with pytest.raises(ValueError, match="outlet-id"):
            staff_ops.create_staff(
                client,
                username="gudang1",
                full_name="Budi Gudang",
                role="warehouse",
                pin="123456",
                outlet_id=None,
                dry_run=True,
            )

        # 2. Warehouse with explicit outlet_id succeeds in dry-run
        created = staff_ops.create_staff(
            client,
            username="gudang1",
            full_name="Budi Gudang",
            role="warehouse",
            pin="123456",
            outlet_id=outlet_all,
            dry_run=True,
        )
        assert created["dry_run"] is True
        assert created["payload"]["role"] == "warehouse"
        assert created["payload"]["outlet_id"] == outlet_all

        # 3. Reassign branch dry-run
        moved = staff_ops.update_staff(client, staff_id, {"outlet_id": outlet_all}, dry_run=True)
        assert moved["path"] == f"/api/staff/{staff_id}"
        assert moved["payload"]["outlet_id"] == outlet_all

        # 4. Bounded session_duration_hours (1..72) enforced client-side
        with pytest.raises(ValueError, match="session_duration_hours"):
            settings_ops.update_settings(client, {"session_duration_hours": 0}, dry_run=True)
        with pytest.raises(ValueError, match="session_duration_hours"):
            settings_ops.update_settings(client, {"session_duration_hours": 73}, dry_run=True)

        valid_policy = settings_ops.update_settings(
            client,
            {"session_duration_hours": 8, "remember_me_enabled": False},
            dry_run=True,
        )
        assert valid_policy["dry_run"] is True
        assert valid_policy["payload"] == {
            "session_duration_hours": 8,
            "remember_me_enabled": False,
        }
        assert called is False

        # 5. Click CLI dry-run for staff create & settings session policy
        runner = CliRunner()
        sess = os.path.join(tmp, "sess.json")
        cli_staff = runner.invoke(
            cli,
            [
                "--json",
                "--session",
                sess,
                "staff",
                "create",
                "--username",
                "kasir_makhau",
                "--full-name",
                "Kasir Makhau",
                "--role",
                "cashier",
                "--pin",
                "654321",
                "--outlet-id",
                outlet_all,
                "--dry-run",
            ],
        )
        assert cli_staff.exit_code == 0
        assert json.loads(cli_staff.output)["payload"]["outlet_id"] == outlet_all

        cli_sess = runner.invoke(
            cli,
            [
                "--json",
                "--session",
                sess,
                "settings",
                "update",
                "--session-hours",
                "12",
                "--no-remember-me",
                "--dry-run",
            ],
        )
        assert cli_sess.exit_code == 0
        assert json.loads(cli_sess.output)["payload"] == {
            "session_duration_hours": 12,
            "remember_me_enabled": False,
        }


def test_full_refine_commands_discounts_ai_checkout_convert_and_csv_import():
    prod_id = str(uuid.uuid4())
    dest_id = str(uuid.uuid4())
    disc_id = str(uuid.uuid4())
    called = False

    def handler(_req: httpx.Request) -> httpx.Response:
        nonlocal called
        called = True
        return httpx.Response(500)

    with tempfile.TemporaryDirectory() as tmp:
        _, client = _make_client(tmp, handler)
        runner = CliRunner()
        sess = os.path.join(tmp, "sess.json")

        # 1. Discounts validation & dry-run
        with pytest.raises(ValueError, match="100%"):
            discount_ops.create_discount(
                client, name="Bad", discount_type="global", value_type="percentage", discount_value=150, dry_run=True
            )
        d_dry = discount_ops.create_discount(
            client, name="Jumat Berkah", discount_type="global", value_type="percentage", discount_value=10, dry_run=True
        )
        assert d_dry["dry_run"] is True
        assert d_dry["payload"]["discount_value"] == 10

        # 2. Velo AI confirmation guard & dry-run
        with pytest.raises(ValueError, match="confirm-token"):
            ai_ops.ask_velo(client, "restok kopi 10", confirmed=True, dry_run=True)
        ai_dry = ai_ops.ask_velo(
            client, "jam tutup shift terakhir?", confirmed=True, confirmation_token="hmac-tok-1", dry_run=True
        )
        assert ai_dry["payload"]["confirmationToken"] == "hmac-tok-1"

        # 3. Local CSV import dry-run parsing
        csv_file = os.path.join(tmp, "import.csv")
        with open(csv_file, "w", encoding="utf-8", newline="") as f:
            f.write("barcode,name,category,unit,cost_price,sell_price,stock_qty\n")
            f.write("8999001,Kopi Susu Gula Aren,Minuman,cup,9000,15000,25\n")
        imp_dry = product_ops.import_products_csv(client, csv_file, dry_run=True)
        assert imp_dry["dry_run"] is True
        assert imp_dry["rows_count"] == 1
        assert imp_dry["payload"]["rows"][0]["barcode"] == "8999001"

        # 4. Click CLI dry-run invocations for refined commands
        r_checkout = runner.invoke(
            cli,
            [
                "--json", "--session", sess, "sales", "checkout",
                "--item", f"{prod_id}:2:5000",
                "--manual", "Es Batu:1:2000",
                "--method", "CASH",
                "--received", "15000",
                "--dry-run",
            ],
        )
        assert r_checkout.exit_code == 0, r_checkout.output
        co_data = json.loads(r_checkout.output)
        assert co_data["payload"]["total_amount"] == 12000.0
        assert co_data["payload"]["change_given"] == 3000.0
        assert len(co_data["payload"]["items"]) == 2

        r_conv = runner.invoke(
            cli,
            [
                "--json", "--session", sess, "stock", "convert",
                "--source-id", prod_id, "--dest-id", dest_id,
                "--source-qty", "2", "--ratio", "24", "--dry-run",
            ],
        )
        assert r_conv.exit_code == 0, r_conv.output
        assert json.loads(r_conv.output)["payload"]["ratio"] == 24.0

        r_disc = runner.invoke(
            cli,
            [
                "--json", "--session", sess, "discount", "update", disc_id,
                "--inactive", "--dry-run",
            ],
        )
        assert r_disc.exit_code == 0, r_disc.output
        assert json.loads(r_disc.output)["method"] == "PUT"
        assert json.loads(r_disc.output)["payload"]["is_active"] is False

        r_ai = runner.invoke(
            cli,
            ["--json", "--session", sess, "ai", "ask", "jam tutup shift terakhir?", "--dry-run"],
        )
        assert r_ai.exit_code == 0, r_ai.output
        assert json.loads(r_ai.output)["path"] == "/api/ai/command"

        r_upd = runner.invoke(
            cli,
            ["--json", "--session", sess, "product", "update", prod_id, "--sell-price", "18000", "--dry-run"],
        )
        assert r_upd.exit_code == 0, r_upd.output
        assert json.loads(r_upd.output)["payload"]["sell_price"] == 18000.0
        assert called is False
