"""Offline unit tests for cli-anything-fahinex core modules, session locking, and Click CLI."""

from __future__ import annotations

import json
import os
import tempfile
import uuid
from pathlib import Path

import httpx
import pytest
from click.testing import CliRunner

from cli_anything.fahinex.core import (
    ai as ai_ops,
    auth as auth_ops,
    customers as customer_ops,
    desktop as desktop_ops,
    discounts as discount_ops,
    expenses as expense_ops,
    outlets as outlet_ops,
    platform as platform_ops,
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
    session = FahinexSession(path=session_file, base_url="https://fahinex.local:3000")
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
        raw_bytes = Path(prod_csv).read_bytes()
        assert raw_bytes.startswith(b"\xef\xbb\xbf")
        text = raw_bytes.decode("utf-8-sig")
        assert "'=CMD() Kopi #1" in text
        assert '"Air Mineral, 600ml"' in text

        pnl_csv = os.path.join(tmp, "pnl.csv")
        res2 = report_ops.export_net_profit_csv(client, pnl_csv, start_date="2026-05-01", end_date="2026-05-31")
        assert res2["net_profit"] == 460_000
        pnl_raw = Path(pnl_csv).read_bytes()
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
        assert session.user is not None
        assert session.user["outlet_id"] == outlet_b_id

        export_path = os.path.join(tmp, "tenant-export.json")
        exported = outlet_ops.export_tenant_json(client, export_path)
        assert exported["ok"] is True
        assert exported["outlets"] == 1
        assert exported["products"] == 1
        loaded = json.loads(Path(export_path).read_text(encoding="utf-8"))
        assert loaded["tenant"]["slug"] == "kopi-senja"


def test_click_cli_runner_help_and_dry_run_json():
    runner = CliRunner()
    help_res = runner.invoke(cli, ["--help"])
    assert help_res.exit_code == 0
    expected_groups = (
        "ops",
        "auth",
        "product",
        "stock",
        "sales",
        "shift",
        "report",
        "outlet",
        "tenant",
        "discount",
        "customer",
        "loyalty",
        "expense",
        "ai",
        "staff",
        "settings",
        "desktop",
        "platform",
    )
    assert len(expected_groups) == 18
    for group in expected_groups:
        assert group in help_res.output
    assert len(cli.commands) == 18
    assert "debt" not in help_res.output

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
            assert Path(path).read_bytes().startswith(b"PK\x03\x04")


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


def test_loyalty_customer_and_opex_commands():
    cust_id = str(uuid.uuid4())
    exp_id = str(uuid.uuid4())
    called = False

    def handler(_req: httpx.Request) -> httpx.Response:
        nonlocal called
        called = True
        return httpx.Response(500)

    with tempfile.TemporaryDirectory() as tmp:
        _, client = _make_client(tmp, handler)

        # Customer create, update, invalid delta, delete
        c_create = customer_ops.create_customer(client, phone="081234567890", name="Budi", dry_run=True)
        assert c_create["dry_run"] is True
        assert c_create["method"] == "POST"
        assert c_create["path"] == "/api/customers"
        assert c_create["payload"] == {"phone": "081234567890", "name": "Budi"}

        c_upd = customer_ops.update_customer(
            client,
            cust_id,
            {"stamp_delta": 2, "stamp_note": "Bonus"},
            dry_run=True,
        )
        assert c_upd["dry_run"] is True
        assert c_upd["method"] == "PATCH"
        assert c_upd["path"] == f"/api/customers/{cust_id}"
        assert c_upd["payload"] == {"stamp_delta": 2, "stamp_note": "Bonus"}

        with pytest.raises(ValueError, match="stamp_delta"):
            customer_ops.update_customer(client, cust_id, {"stamp_delta": 0}, dry_run=True)

        c_del = customer_ops.delete_customer(client, cust_id, dry_run=True)
        assert c_del["dry_run"] is True
        assert c_del["method"] == "DELETE"
        assert c_del["path"] == f"/api/customers/{cust_id}"

        # Loyalty settings update & validation
        l_upd = customer_ops.update_loyalty_settings(
            client,
            {
                "stamps_target": 10,
                "min_spend_per_stamp": 10000,
                "reward_discount_amount": 5000,
            },
            dry_run=True,
        )
        assert l_upd["dry_run"] is True
        assert l_upd["method"] == "PATCH"
        assert l_upd["path"] == "/api/loyalty/settings"
        assert l_upd["payload"]["stamps_target"] == 10

        with pytest.raises(ValueError, match="stamps_target"):
            customer_ops.update_loyalty_settings(client, {"stamps_target": 1}, dry_run=True)

        # Expense create, future WIB date rejection, delete
        e_create = expense_ops.create_expense(
            client,
            category="listrik_air",
            description="Token listrik",
            amount=150000,
            dry_run=True,
        )
        assert e_create["dry_run"] is True
        assert e_create["method"] == "POST"
        assert e_create["path"] == "/api/expenses"
        assert e_create["payload"]["category"] == "listrik_air"
        assert e_create["payload"]["amount"] == 150000.0

        with pytest.raises(ValueError, match="tidak boleh melebihi hari ini"):
            expense_ops.create_expense(
                client,
                category="listrik_air",
                description="Masa depan",
                amount=50000,
                expense_date="2099-01-01",
                dry_run=True,
            )

        e_del = expense_ops.delete_expense(client, exp_id, dry_run=True)
        assert e_del["dry_run"] is True
        assert e_del["method"] == "DELETE"
        assert e_del["path"] == f"/api/expenses/{exp_id}"

        assert called is False

        # Click CLI dry-run JSON invocations
        runner = CliRunner()
        sess = os.path.join(tmp, "sess.json")

        r_cust = runner.invoke(
            cli,
            ["--json", "--session", sess, "customer", "create", "--phone", "081234567890", "--name", "Siti", "--dry-run"],
        )
        assert r_cust.exit_code == 0, r_cust.output
        assert json.loads(r_cust.output)["payload"] == {"phone": "081234567890", "name": "Siti"}

        r_loy = runner.invoke(
            cli,
            [
                "--json", "--session", sess, "loyalty", "update",
                "--stamps-target", "10", "--reward-amount", "5000", "--dry-run",
            ],
        )
        assert r_loy.exit_code == 0, r_loy.output
        assert json.loads(r_loy.output)["payload"]["stamps_target"] == 10
        assert json.loads(r_loy.output)["payload"]["reward_discount_amount"] == 5000.0

        r_exp = runner.invoke(
            cli,
            [
                "--json", "--session", sess, "expense", "create",
                "--category", "listrik_air", "--description", "Token listrik", "--amount", "150000", "--dry-run",
            ],
        )
        assert r_exp.exit_code == 0, r_exp.output
        assert json.loads(r_exp.output)["payload"]["amount"] == 150000.0

        r_sale = runner.invoke(
            cli,
            [
                "--json", "--session", sess, "sales", "checkout",
                "--manual", "Kopi:2:6000", "--method", "CASH", "--received", "15000",
                "--customer-id", cust_id, "--redeem-loyalty", "--dry-run",
            ],
        )
        assert r_sale.exit_code == 0, r_sale.output
        sale_payload = json.loads(r_sale.output)["payload"]
        assert sale_payload["customer_id"] == cust_id
        assert sale_payload["redeem_loyalty_reward"] is True
        assert called is False


def test_desktop_url_validation_config_and_doctor(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("FAHINEX_DESKTOP_CONFIG_DIR", str(tmp_path))

    # 1. Config path honors FAHINEX_DESKTOP_CONFIG_DIR override
    cfg_path = desktop_ops.default_desktop_config_path()
    assert cfg_path == tmp_path / "desktop-config.json"

    # 2. Server URL validation contract
    assert desktop_ops.validate_server_url("https://app.fahinex.com/") == "https://app.fahinex.com"
    assert desktop_ops.validate_server_url("https://pos.tailnet.ts.net///") == "https://pos.tailnet.ts.net"
    assert desktop_ops.validate_server_url("http://localhost:3000/") == "http://localhost:3000"
    assert desktop_ops.validate_server_url("http://127.0.0.1:3000") == "http://127.0.0.1:3000"
    assert desktop_ops.validate_server_url("http://[::1]:3000/") == "http://[::1]:3000"
    assert desktop_ops.validate_server_url("http://192.168.1.50:3000/") == "http://192.168.1.50:3000"
    assert desktop_ops.validate_server_url("http://10.0.0.5:3000") == "http://10.0.0.5:3000"
    assert desktop_ops.validate_server_url("http://172.16.10.2:3000") == "http://172.16.10.2:3000"
    assert desktop_ops.validate_server_url("http://172.31.255.1:3000") == "http://172.31.255.1:3000"

    for bad_url in (
        "",
        "ftp://app.fahinex.com",
        "http://example.com",
        "http://app.fahinex.com:3000",
        "http://172.15.0.1:3000",
        "http://172.32.0.1:3000",
        "http://8.8.8.8:3000",
        "http://[2001:db8::1]:3000",
        "https://user:pass@app.fahinex.com",
        "http://admin:secret@localhost:3000",
        "https://token@app.fahinex.com",
    ):
        with pytest.raises(ValueError):
            desktop_ops.validate_server_url(bad_url)

    # 3. Default config read before file exists
    defaults = desktop_ops.read_desktop_config()
    assert defaults == {
        "server_url": "http://localhost:3000",
        "low_spec_mode": "auto",
        "printer_transport": "spooler",
        "printer_name": "",
        "printer_tcp_host": "",
        "printer_tcp_port": 9100,
        "printer_serial_port": "",
        "printer_baud_rate": 9600,
        "kiosk_mode": False,
        "kiosk_always_on_top": False,
        "kiosk_hide_decorations": False,
        "kiosk_shortcut_guard": True,
        "auto_update_enabled": True,
        "updater_endpoints": [],
        "updater_pubkey": "",
        "autostart_enabled": False,
        "scale_enabled": False,
        "scale_port": "",
        "scale_baud_rate": 9600,
        "scale_protocol": "auto",
        "customer_display_mode": "off",
        "customer_display_port": "",
        "customer_display_baud_rate": 9600,
        "barcode_hid_mode": "wedge",
        "barcode_serial_port": "",
        "barcode_baud_rate": 9600,
        "barcode_hid_vid_pid": "",
    }
    assert not cfg_path.exists()

    # 3b. Legacy 8-key config migrates cleanly with kiosk, updater & hardware defaults
    cfg_path.write_text(
        json.dumps(
            {
                "server_url": "https://legacy.fahinex.com",
                "low_spec_mode": "on",
                "printer_transport": "spooler",
                "printer_name": "POS-58",
                "printer_tcp_host": "",
                "printer_tcp_port": 9100,
                "printer_serial_port": "",
                "printer_baud_rate": 9600,
            }
        ),
        encoding="utf-8",
    )
    migrated = desktop_ops.read_desktop_config(cfg_path)
    assert migrated["server_url"] == "https://legacy.fahinex.com"
    assert migrated["kiosk_mode"] is False
    assert migrated["kiosk_shortcut_guard"] is True
    assert migrated["auto_update_enabled"] is True
    assert migrated["updater_endpoints"] == []
    assert migrated["autostart_enabled"] is False
    assert migrated["scale_enabled"] is False
    assert migrated["scale_protocol"] == "auto"
    assert migrated["customer_display_mode"] == "off"
    assert migrated["barcode_hid_mode"] == "wedge"
    cfg_path.unlink()

    # 3c. Legacy 15-key config migrates cleanly with autostart & hardware defaults
    cfg_path.write_text(
        json.dumps(
            {
                "server_url": "https://legacy15.fahinex.com",
                "low_spec_mode": "off",
                "printer_transport": "tcp",
                "printer_name": "TM-T82",
                "printer_tcp_host": "192.168.1.99",
                "printer_tcp_port": 9100,
                "printer_serial_port": "",
                "printer_baud_rate": 9600,
                "kiosk_mode": True,
                "kiosk_always_on_top": True,
                "kiosk_hide_decorations": False,
                "kiosk_shortcut_guard": True,
                "auto_update_enabled": False,
                "updater_endpoints": ["https://releases.fahinex.com/latest.json"],
                "updater_pubkey": "abc",
            }
        ),
        encoding="utf-8",
    )
    migrated_15 = desktop_ops.read_desktop_config(cfg_path)
    assert migrated_15["server_url"] == "https://legacy15.fahinex.com"
    assert migrated_15["kiosk_mode"] is True
    assert migrated_15["auto_update_enabled"] is False
    assert migrated_15["autostart_enabled"] is False
    assert migrated_15["scale_baud_rate"] == 9600
    assert migrated_15["customer_display_baud_rate"] == 9600
    assert migrated_15["barcode_baud_rate"] == 9600
    assert migrated_15["barcode_hid_vid_pid"] == ""
    cfg_path.unlink()

    # 4. Atomic write + validation guards via Click CLI
    runner = CliRunner()
    sess = str(tmp_path / "sess.json")

    res_show_initial = runner.invoke(cli, ["--json", "--session", sess, "desktop", "config", "show"])
    assert res_show_initial.exit_code == 0, res_show_initial.output
    initial_data = json.loads(res_show_initial.output)
    assert initial_data["exists"] is False
    assert initial_data["config_path"] == str(cfg_path)
    assert initial_data["config"]["low_spec_mode"] == "auto"

    res_bad_url = runner.invoke(
        cli,
        ["--json", "--session", sess, "desktop", "config", "set", "--server-url", "http://example.com"],
    )
    assert res_bad_url.exit_code != 0
    assert json.loads(res_bad_url.output)["ok"] is False

    res_set = runner.invoke(
        cli,
        [
            "--json",
            "--session",
            sess,
            "desktop",
            "config",
            "set",
            "--server-url",
            "https://app.fahinex.com/",
            "--low-spec-mode",
            "on",
            "--printer-transport",
            "tcp",
            "--printer-tcp-host",
            "192.168.1.80",
            "--printer-tcp-port",
            "9100",
            "--printer-baud-rate",
            "115200",
        ],
    )
    assert res_set.exit_code == 0, res_set.output
    saved = json.loads(res_set.output)["config"]
    assert saved["server_url"] == "https://app.fahinex.com"
    assert saved["low_spec_mode"] == "on"
    assert saved["printer_transport"] == "tcp"
    assert saved["printer_tcp_host"] == "192.168.1.80"
    assert saved["printer_tcp_port"] == 9100
    assert saved["printer_baud_rate"] == 115200

    res_show_after = runner.invoke(cli, ["--json", "--session", sess, "desktop", "config", "show"])
    assert res_show_after.exit_code == 0, res_show_after.output
    after_data = json.loads(res_show_after.output)
    assert after_data["exists"] is True
    assert after_data["config"] == saved

    with pytest.raises(ValueError):
        desktop_ops.write_desktop_config({"printer_tcp_port": 70000})
    with pytest.raises(ValueError):
        desktop_ops.write_desktop_config({"printer_baud_rate": 100})
    with pytest.raises(ValueError):
        desktop_ops.write_desktop_config({"unknown_field": "x"})
    with pytest.raises(ValueError):
        desktop_ops.write_desktop_config({"updater_endpoints": ["http://example.com/latest.json"]})
    with pytest.raises(ValueError):
        desktop_ops.write_desktop_config({"updater_endpoints": ["https://user:pass@example.com/latest.json"]})
    with pytest.raises(ValueError, match="kredensial"):
        desktop_ops.write_desktop_config({"server_url": "https://user:pass@app.fahinex.com"})
    with pytest.raises(ValueError):
        desktop_ops.write_desktop_config({"scale_baud_rate": 0})
    with pytest.raises(ValueError):
        desktop_ops.write_desktop_config({"customer_display_baud_rate": 0})
    with pytest.raises(ValueError):
        desktop_ops.write_desktop_config({"barcode_baud_rate": 0})

    # 4b. Kiosk & Updater options via Click CLI preserve existing fields
    res_kiosk_upd = runner.invoke(
        cli,
        [
            "--json",
            "--session",
            sess,
            "desktop",
            "config",
            "set",
            "--kiosk-mode",
            "--kiosk-always-on-top",
            "--kiosk-hide-decorations",
            "--no-kiosk-shortcut-guard",
            "--no-auto-update",
            "--updater-endpoint",
            "https://releases.fahinex.com/latest.json",
            "--updater-pubkey",
            "dW50cnVzdGVkIGNvbW1lbnQ6",
        ],
    )
    assert res_kiosk_upd.exit_code == 0, res_kiosk_upd.output
    kiosk_cfg = json.loads(res_kiosk_upd.output)["config"]
    assert kiosk_cfg["server_url"] == "https://app.fahinex.com"
    assert kiosk_cfg["kiosk_mode"] is True
    assert kiosk_cfg["kiosk_always_on_top"] is True
    assert kiosk_cfg["kiosk_hide_decorations"] is True
    assert kiosk_cfg["kiosk_shortcut_guard"] is False
    assert kiosk_cfg["auto_update_enabled"] is False
    assert kiosk_cfg["updater_endpoints"] == ["https://releases.fahinex.com/latest.json"]
    assert kiosk_cfg["updater_pubkey"] == "dW50cnVzdGVkIGNvbW1lbnQ6"

    # 4c. Autostart, scale, customer display, barcode HID & COM collision checks
    res_hw = runner.invoke(
        cli,
        [
            "--json",
            "--session",
            sess,
            "desktop",
            "config",
            "set",
            "--autostart",
            "--scale-enabled",
            "--scale-port",
            "COM4",
            "--scale-baud-rate",
            "9600",
            "--scale-protocol",
            "cas",
            "--customer-display-mode",
            "serial_vfd",
            "--customer-display-port",
            "COM5",
            "--customer-display-baud-rate",
            "9600",
            "--barcode-hid-mode",
            "raw_hid",
            "--barcode-hid-vid-pid",
            " 05E0:1200 ",
        ],
    )
    assert res_hw.exit_code == 0, res_hw.output
    hw_cfg = json.loads(res_hw.output)["config"]
    assert hw_cfg["autostart_enabled"] is True
    assert hw_cfg["scale_enabled"] is True
    assert hw_cfg["scale_port"] == "COM4"
    assert hw_cfg["scale_protocol"] == "cas"
    assert hw_cfg["customer_display_mode"] == "serial_vfd"
    assert hw_cfg["customer_display_port"] == "COM5"
    assert hw_cfg["barcode_hid_mode"] == "raw_hid"
    assert hw_cfg["barcode_hid_vid_pid"] == "05e0:1200"

    # Disabled serial transport sharing COM4 does not collide with active scale on COM4
    no_collision = desktop_ops.write_desktop_config(
        {"printer_transport": "spooler", "printer_serial_port": "COM4"}
    )
    assert no_collision["printer_serial_port"] == "COM4"

    # Enabling a second active serial device on the same COM port (case-insensitive) fails
    with pytest.raises(ValueError, match="Port serial"):
        desktop_ops.write_desktop_config(
            {"printer_transport": "serial", "printer_serial_port": "com4"}
        )
    with pytest.raises(ValueError, match="Port serial"):
        desktop_ops.write_desktop_config(
            {"barcode_hid_mode": "serial", "barcode_serial_port": "com5"}
        )

    res_cli_collision = runner.invoke(
        cli,
        [
            "--json",
            "--session",
            sess,
            "desktop",
            "config",
            "set",
            "--barcode-hid-mode",
            "serial",
            "--barcode-serial-port",
            "COM4",
        ],
    )
    assert res_cli_collision.exit_code != 0
    assert json.loads(res_cli_collision.output)["ok"] is False

    res_cli_creds = runner.invoke(
        cli,
        [
            "--json",
            "--session",
            sess,
            "desktop",
            "config",
            "set",
            "--server-url",
            "https://cashier:1234@app.fahinex.com",
        ],
    )
    assert res_cli_creds.exit_code != 0
    assert json.loads(res_cli_creds.output)["ok"] is False

    # 5. Desktop doctor returns structured diagnostic output
    fake_workspace = tmp_path / "workspace"
    conf_dir = fake_workspace / "desktop" / "src-tauri"
    conf_dir.mkdir(parents=True)
    (conf_dir / "tauri.conf.json").write_text(
        json.dumps({"productName": "Fahinex POS", "identifier": "com.fahinex.pos"}),
        encoding="utf-8",
    )
    res_doc = runner.invoke(
        cli,
        ["--json", "--session", sess, "desktop", "doctor", "--workspace-root", str(fake_workspace)],
    )
    assert res_doc.exit_code == 0, res_doc.output
    doc = json.loads(res_doc.output)
    assert doc["app_identifier"] == "com.fahinex.pos"
    assert set(doc["tools"].keys()) == {"rustc", "cargo", "node"}
    assert doc["tauri_config"]["exists"] is True
    assert doc["tauri_config"]["identifier_matches"] is True
    assert "platform_runtime" in doc
    assert doc["config_path"] == str(cfg_path)
    assert doc["config_exists"] is True


def test_platform_admin_commands_bearer_auth_and_dry_run(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    secret = "fahinex-platform-admin-cli-secret-2026-ok"
    tenant_id = str(uuid.uuid4())
    captured: list[tuple[str, str, str, str, dict | None]] = []

    def handler(req: httpx.Request) -> httpx.Response:
        body = json.loads(req.content.decode("utf-8")) if req.content else None
        captured.append(
            (req.method, req.url.path, str(req.url.query), req.headers.get("authorization", ""), body)
        )
        if req.method == "GET" and req.url.path == "/api/platform/tenants":
            return httpx.Response(
                200,
                json={
                    "tenants": [
                        {
                            "id": tenant_id,
                            "name": "Kopi Maju",
                            "plan_tier": "pro",
                            "status": "active",
                            "outlet_count": 2,
                            "staff_count": 5,
                            "subscription": {"state": "active", "expires_at": "2027-01-30T00:00:00.000Z"},
                        }
                    ],
                    "kpis": {
                        "total_tenants": 1,
                        "active_tenants": 1,
                        "trial_and_grace_tenants": 0,
                        "expired_or_suspended_tenants": 0,
                        "estimated_mrr_idr": 199000,
                    },
                },
            )
        if req.method == "PATCH" and req.url.path == f"/api/platform/tenants/{tenant_id}":
            return httpx.Response(200, json={"ok": True, "tenant": {"id": tenant_id, **body}, "revoked_sessions": 0})
        if req.method == "POST" and req.url.path == f"/api/platform/tenants/{tenant_id}/reset-link":
            return httpx.Response(
                200,
                json={
                    "reset_url": "https://app.fahinex.test/reset-password?token=tok123",
                    "expires_at": "2026-12-21T10:15:00.000Z",
                    "owner_email": "owner@kopimaju.id",
                    "owner_username": "owner_kopi",
                },
            )
        return httpx.Response(404)

    _, client = _make_client(str(tmp_path), handler)

    # Validation checks before network
    monkeypatch.delenv("FAHINEX_PLATFORM_ADMIN_SECRET", raising=False)
    with pytest.raises(ValueError, match="FAHINEX_PLATFORM_ADMIN_SECRET"):
        platform_ops.list_tenants(client)
    with pytest.raises(ValueError, match="minimal 24"):
        platform_ops.list_tenants(client, admin_secret="too-short")
    with pytest.raises(ValueError, match="extend_days"):
        platform_ops.update_tenant(client, tenant_id, admin_secret=secret, extend_days=999)
    with pytest.raises(ValueError, match="grace_days"):
        platform_ops.update_tenant(client, tenant_id, admin_secret=secret, grace_days=31)
    assert captured == []

    # List tenants uses Bearer auth header & query params
    listed = platform_ops.list_tenants(client, admin_secret=secret, search="kopi", status="active")
    assert listed["kpis"]["estimated_mrr_idr"] == 199000
    assert captured[-1][0] == "GET"
    assert captured[-1][1] == "/api/platform/tenants"
    assert "search=kopi" in captured[-1][2]
    assert "status=active" in captured[-1][2]
    assert captured[-1][3] == f"Bearer {secret}"

    # Update tenant sends PATCH JSON payload
    updated = platform_ops.update_tenant(
        client,
        tenant_id,
        admin_secret=secret,
        plan_tier="enterprise",
        extend_days=30,
        grace_days=5,
        billing_note="Transfer BCA",
    )
    assert updated["ok"] is True
    assert captured[-1][0] == "PATCH"
    assert captured[-1][4] == {
        "plan_tier": "enterprise",
        "extend_days": 30,
        "grace_days": 5,
        "billing_note": "Transfer BCA",
    }

    # Reset link sends POST with Bearer header
    reset = platform_ops.create_owner_reset_link(client, tenant_id, admin_secret=secret)
    assert reset["owner_email"] == "owner@kopimaju.id"
    assert captured[-1][0] == "POST"
    assert captured[-1][1] == f"/api/platform/tenants/{tenant_id}/reset-link"
    assert captured[-1][3] == f"Bearer {secret}"

    # Dry-run never calls backend
    count_before = len(captured)
    dry_upd = platform_ops.update_tenant(
        client,
        tenant_id,
        plan_tier="pro",
        status="suspended",
        dry_run=True,
    )
    dry_rst = platform_ops.create_owner_reset_link(client, tenant_id, dry_run=True)
    assert len(captured) == count_before
    assert dry_upd["dry_run"] is True
    assert dry_upd["method"] == "PATCH"
    assert dry_rst["dry_run"] is True
    assert dry_rst["method"] == "POST"

    # Click CLI runner invocation with --dry-run and --json
    runner = CliRunner()
    sess = str(tmp_path / "cli-session.json")
    res_upd = runner.invoke(
        cli,
        [
            "--json",
            "--session",
            sess,
            "platform",
            "tenants",
            "update",
            tenant_id,
            "--plan-tier",
            "pro",
            "--extend-days",
            "30",
            "--dry-run",
        ],
    )
    assert res_upd.exit_code == 0, res_upd.output
    parsed_upd = json.loads(res_upd.output)
    assert parsed_upd["dry_run"] is True
    assert parsed_upd["payload"] == {"plan_tier": "pro", "extend_days": 30}

    res_rst = runner.invoke(
        cli,
        ["--json", "--session", sess, "platform", "tenants", "reset-link", tenant_id, "--dry-run"],
    )
    assert res_rst.exit_code == 0, res_rst.output
    assert json.loads(res_rst.output)["dry_run"] is True


def test_stage2_security_session_https_origin_binding_and_path_encoding(tmp_path: Path):
    from cli_anything.fahinex.utils.session import validate_base_url

    # Public cleartext HTTP is rejected; HTTPS, loopback, and RFC1918 LAN HTTP are allowed.
    for bad in ("http://example.com", "http://pos.fahinex.com", "ftp://pos.fahinex.com", "https://u:p@pos.fahinex.com"):
        with pytest.raises(ValueError):
            validate_base_url(bad)

    for good in (
        "https://pos.fahinex.com/",
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://192.168.1.25:3000",
    ):
        assert validate_base_url(good).startswith(("https://", "http://"))

    # Cookie must never be replayed to a different origin after base_url changes.
    seen_cookies: list[str] = []

    def handler(req: httpx.Request) -> httpx.Response:
        seen_cookies.append(req.headers.get("cookie", ""))
        return httpx.Response(200, json={"ok": True, "url": str(req.url)})

    sess = FahinexSession(path=str(tmp_path / "s.json"), base_url="https://store-a.fahinex.com")
    sess.set_auth("pos_session", "secret-tok", {"id": "u1", "role": "owner"})
    sess.record_action("auth login --pin 123456 --password mypass --admin-secret supersecret")
    saved_cmd = sess.data["history"][-1]["command"]
    assert "123456" not in saved_cmd
    assert "mypass" not in saved_cmd
    assert "supersecret" not in saved_cmd

    client = FahinexClient(sess, transport=httpx.MockTransport(handler))
    client.get("/api/health")
    assert "pos_session=secret-tok" in seen_cookies[-1]

    sess.base_url = "https://attacker.example"
    assert sess.auth_origin_matches() is False
    client.get("/api/health")
    assert seen_cookies[-1] == ""

    # Resource IDs with path traversal sequences must be percent-encoded across core modules.
    traversal_id = "../admin/secret?x=1"
    expected_encoded = "..%2Fadmin%2Fsecret%3Fx%3D1"
    assert expected_encoded in customer_ops.update_customer(client, traversal_id, {"name": "A"}, dry_run=True)["path"]
    assert expected_encoded in customer_ops.delete_customer(client, traversal_id, dry_run=True)["path"]
    assert expected_encoded in discount_ops.update_discount(client, traversal_id, {"is_active": False}, dry_run=True)["path"]
    assert expected_encoded in discount_ops.delete_discount(client, traversal_id, dry_run=True)["path"]
    assert expected_encoded in expense_ops.delete_expense(client, traversal_id, dry_run=True)["path"]
    assert expected_encoded in product_ops.update_product(client, traversal_id, {"name": "X"}, dry_run=True)["path"]
    assert expected_encoded in product_ops.delete_product(client, traversal_id, dry_run=True)["path"]
    assert expected_encoded in staff_ops.update_staff(client, traversal_id, {"full_name": "B"}, dry_run=True)["path"]
    assert expected_encoded in sales_ops.get_sale(client, traversal_id)["url"]
    assert expected_encoded in customer_ops.get_customer(client, traversal_id)["url"]
    assert expected_encoded in product_ops.list_pricing_tiers(client, traversal_id)["url"]
    assert expected_encoded in product_ops.price_history(client, traversal_id)["url"]
