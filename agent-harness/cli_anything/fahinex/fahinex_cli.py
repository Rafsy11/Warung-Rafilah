"""Agent-native Click CLI and interactive ReplSkin REPL for Fahinex POS."""

from __future__ import annotations

import json
import shlex
import sys
from dataclasses import dataclass
from typing import Any

import click

from cli_anything.fahinex import __version__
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
from cli_anything.fahinex.utils.api_backend import FahinexApiError, FahinexClient
from cli_anything.fahinex.utils.repl_skin import ReplSkin
from cli_anything.fahinex.utils.session import FahinexSession


@dataclass
class CliContext:
    as_json: bool
    session: FahinexSession
    client: FahinexClient
    skin: ReplSkin


def _emit(ctx: CliContext, data: Any, *, title: str | None = None) -> None:
    if ctx.as_json:
        click.echo(json.dumps(data, indent=2, ensure_ascii=False, default=str))
        return
    if title:
        ctx.skin.section(title)
    if isinstance(data, dict):
        if data.get("dry_run"):
            ctx.skin.warning("DRY-RUN MODE — tidak ada data yang diubah di server.")
        for key, value in data.items():
            if isinstance(value, (dict, list)):
                ctx.skin.status(str(key), json.dumps(value, ensure_ascii=False, default=str))
            else:
                ctx.skin.status(str(key), str(value))
    else:
        click.echo(str(data))


def _emit_table(ctx: CliContext, data: dict[str, Any], headers: list[str], rows: list[list[str]], *, title: str | None = None) -> None:
    if ctx.as_json:
        click.echo(json.dumps(data, indent=2, ensure_ascii=False, default=str))
        return
    if title:
        ctx.skin.section(title)
    if not rows:
        ctx.skin.info("Tidak ada data.")
        return
    ctx.skin.table(headers, rows)


def _handle_error(ctx: CliContext, err: Exception) -> None:
    if isinstance(err, FahinexApiError):
        if ctx.as_json:
            click.echo(json.dumps(err.to_dict(), indent=2, ensure_ascii=False))
        else:
            ctx.skin.error(f"[{err.code}] {err}")
        sys.exit(1)
    if ctx.as_json:
        click.echo(
            json.dumps(
                {"ok": False, "error": {"code": "cli_error", "message": str(err)}},
                indent=2,
                ensure_ascii=False,
            )
        )
    else:
        ctx.skin.error(str(err))
    sys.exit(1)


REPL_COMMANDS = {
    "ops health": "Check backend DB & migration readiness",
    "ops status": "Inspect local CLI session & public store info",
    "auth login": "Sign in with username and PIN",
    "auth whoami": "Show currently authenticated user",
    "auth logout": "Revoke server session & clear local cookie",
    "product list": "List or search active products",
    "product lookup": "Lookup product by barcode",
    "product expiring": "List products expiring within N days",
    "product procurement": "List low-stock reorder items (owner)",
    "product export-csv": "Export live catalog to UTF-8 BOM CSV",
    "product export-xlsx": "Export styled multi-sheet catalog workbook (.xlsx)",
    "stock adjust": "Adjust inventory stock (--dry-run supported)",
    "stock movements": "List recent stock movements (owner)",
    "sales list": "List completed sales for a date",
    "sales summary": "Daily sales summary",
    "shift active": "Inspect active cashier shift",
    "shift cash-status": "Inspect real-time cash drawer balance",
    "report net-profit": "Operational P&L & balance sheet (owner)",
    "report export-daily-xlsx": "Export 4-sheet daily POS report (.xlsx)",
    "report export-financial-xlsx": "Export 3-sheet financial P&L workbook (.xlsx)",
    "outlet list": "List tenant outlets/branches",
    "outlet create": "Create a new outlet branch (owner, --dry-run)",
    "outlet switch": "Switch active session to another outlet branch",
    "tenant export": "Export full tenant JSON data snapshot (owner)",
    "settings get": "Inspect store settings",
    "settings update": "Update store profile, payment toggles, and paper width",
    "desktop doctor": "Check Tauri v2 desktop build toolchain and runtime",
    "desktop config show": "Show local desktop-config.json for com.fahinex.pos",
    "desktop config set": "Update local desktop-config.json safely",
    "platform tenants list": "List SaaS tenants & KPIs (Bearer PLATFORM_ADMIN_SECRET)",
    "platform tenants update": "Update tenant plan/status/extend/grace/note",
    "platform tenants reset-link": "Issue one-time owner password reset link",
    "help": "Show command reference",
    "quit / exit": "Leave interactive REPL",
}


def _run_repl(cli_ctx: CliContext) -> None:
    skin = cli_ctx.skin
    skin.print_banner()
    is_tty = bool(hasattr(sys.stdin, "isatty") and sys.stdin.isatty() and hasattr(sys.stdout, "isatty") and sys.stdout.isatty())
    pt_session = skin.create_prompt_session() if is_tty else None

    while True:
        user_label = (cli_ctx.session.user or {}).get("username") or "guest"
        try:
            line = skin.get_input(
                pt_session,
                project_name=user_label,
                context=cli_ctx.session.base_url.replace("http://", "").replace("https://", ""),
            )
        except (EOFError, KeyboardInterrupt):
            skin.print_goodbye()
            return

        stripped = line.strip()
        if not stripped:
            continue
        if stripped.lower() in ("quit", "exit", "q"):
            skin.print_goodbye()
            return
        if stripped.lower() in ("help", "?"):
            skin.help(REPL_COMMANDS)
            continue

        try:
            tokens = shlex.split(stripped)
        except ValueError as parse_err:
            skin.error(f"Syntax error: {parse_err}")
            continue

        args: list[str] = ["--base-url", cli_ctx.session.base_url, "--session", cli_ctx.session.path]
        if cli_ctx.as_json:
            args.append("--json")
        args.extend(tokens)

        try:
            cli.main(args=args, prog_name="cli-anything-fahinex", standalone_mode=False)
        except SystemExit:
            # Keep REPL alive after subcommand error or --help
            pass
        except click.ClickException as ce:
            ce.show()
        except Exception as exc:  # noqa: BLE001
            skin.error(str(exc))


@click.group(invoke_without_command=True)
@click.version_option(__version__, prog_name="cli-anything-fahinex")
@click.option("--json", "as_json", is_flag=True, default=False, help="Output structured JSON for agents/scripts.")
@click.option("--base-url", default=None, envvar="FAHINEX_API_URL", help="Fahinex POS server URL (default http://localhost:3000).")
@click.option("--session", "session_path", default=None, envvar="FAHINEX_SESSION_FILE", help="Path to persistent CLI session JSON.")
@click.pass_context
def cli(ctx: click.Context, as_json: bool, base_url: str | None, session_path: str | None) -> None:
    """Agent-native CLI harness for Fahinex POS."""
    session = FahinexSession(path=session_path, base_url=base_url)
    client = FahinexClient(session)
    skin = ReplSkin("fahinex", version=__version__)
    ctx.obj = CliContext(as_json=as_json, session=session, client=client, skin=skin)

    if ctx.invoked_subcommand is None:
        _run_repl(ctx.obj)


# ── OPS GROUP ─────────────────────────────────────────────────────────────────

@cli.group()
def ops() -> None:
    """Server health and CLI session inspection."""


@ops.command("health")
@click.pass_obj
def ops_health(ctx: CliContext) -> None:
    """Check GET /api/health readiness."""
    try:
        data = settings_ops.health_check(ctx.client)
        _emit(ctx, data, title="Fahinex POS Health")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@ops.command("status")
@click.pass_obj
def ops_status(ctx: CliContext) -> None:
    """Show local CLI session summary (base URL, auth status, session path)."""
    _emit(ctx, ctx.session.public_summary(), title="CLI Session Status")


# ── AUTH GROUP ────────────────────────────────────────────────────────────────

@cli.group()
def auth() -> None:
    """Authentication and session cookie management."""


@auth.command("login")
@click.option("--username", "-u", required=True, help="Fahinex POS username.")
@click.option("--pin", "-p", prompt=True, hide_input=True, help="Account password or PIN.")
@click.option("--remember/--no-remember", default=True, help="Request 30-day session cookie.")
@click.pass_obj
def auth_login(ctx: CliContext, username: str, pin: str, remember: bool) -> None:
    """Sign in to Fahinex POS and persist the signed session cookie."""
    try:
        data = auth_ops.login(ctx.client, username, pin, remember_me=remember)
        _emit(ctx, data, title="Login Berhasil")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@auth.command("logout")
@click.pass_obj
def auth_logout(ctx: CliContext) -> None:
    """Revoke server session and clear local auth token."""
    try:
        data = auth_ops.logout(ctx.client)
        _emit(ctx, data, title="Logout")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@auth.command("whoami")
@click.pass_obj
def auth_whoami(ctx: CliContext) -> None:
    """Verify active session via GET /api/auth/me."""
    try:
        data = auth_ops.whoami(ctx.client)
        _emit(ctx, data, title="Akun Aktif")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


# ── PRODUCT GROUP ─────────────────────────────────────────────────────────────

@cli.group()
def product() -> None:
    """Product catalog, barcode lookup, procurement, and CSV export."""


@product.command("list")
@click.option("--search", "-s", default=None, help="Filter by name or barcode.")
@click.option("--limit", "-l", type=int, default=50, help="Maximum products returned (1-1000).")
@click.pass_obj
def product_list(ctx: CliContext, search: str | None, limit: int) -> None:
    """List active products."""
    try:
        data = product_ops.list_products(ctx.client, search=search, limit=limit)
        items = data.get("items") or []
        rows = [
            [
                str(p.get("barcode", "")),
                str(p.get("name", "")),
                str(p.get("sell_price", "")),
                str(p.get("effective_stock", p.get("stock_qty", ""))),
                str(p.get("unit", "")),
            ]
            for p in items
        ]
        _emit_table(ctx, data, ["Barcode", "Nama", "Harga Jual", "Stok Efektif", "Satuan"], rows, title=f"Produk ({len(items)}/{data.get('total', len(items))})")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@product.command("lookup")
@click.argument("barcode")
@click.pass_obj
def product_lookup(ctx: CliContext, barcode: str) -> None:
    """Lookup active product by exact barcode."""
    try:
        data = product_ops.lookup_barcode(ctx.client, barcode)
        _emit(ctx, data, title=f"Lookup Barcode: {barcode}")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@product.command("create")
@click.option("--barcode", required=True)
@click.option("--name", required=True)
@click.option("--category", default="Umum", help="Preset or custom category (max 50 chars).")
@click.option("--unit", default="pcs")
@click.option("--cost-price", type=float, required=True)
@click.option("--sell-price", type=float, required=True)
@click.option("--stock-qty", type=int, default=0)
@click.option("--reorder-threshold", type=int, default=5)
@click.option("--expiry-date", default=None, help="Nearest expiry date YYYY-MM-DD.")
@click.option("--dry-run", is_flag=True, default=False, help="Preview payload without writing.")
@click.pass_obj
def product_create(
    ctx: CliContext,
    barcode: str,
    name: str,
    category: str,
    unit: str,
    cost_price: float,
    sell_price: float,
    stock_qty: int,
    reorder_threshold: int,
    expiry_date: str | None,
    dry_run: bool,
) -> None:
    """Create a catalog product (owner-only)."""
    try:
        data = product_ops.create_product(
            ctx.client,
            barcode=barcode,
            name=name,
            category=category,
            unit=unit,
            cost_price=cost_price,
            sell_price=sell_price,
            stock_qty=stock_qty,
            reorder_threshold=reorder_threshold,
            nearest_expiry_date=expiry_date,
            dry_run=dry_run,
        )
        _emit(ctx, data, title="Buat Produk")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@product.command("update")
@click.argument("product_id")
@click.option("--name", default=None)
@click.option("--category", default=None)
@click.option("--unit", default=None)
@click.option("--cost-price", type=float, default=None)
@click.option("--sell-price", type=float, default=None)
@click.option("--stock-qty", type=float, default=None)
@click.option("--reorder-threshold", type=float, default=None)
@click.option("--expiry-date", default=None, help="Nearest expiry YYYY-MM-DD.")
@click.option("--dry-run", is_flag=True, default=False)
@click.pass_obj
def product_update(
    ctx: CliContext,
    product_id: str,
    name: str | None,
    category: str | None,
    unit: str | None,
    cost_price: float | None,
    sell_price: float | None,
    stock_qty: float | None,
    reorder_threshold: float | None,
    expiry_date: str | None,
    dry_run: bool,
) -> None:
    """Update fields on an existing product by UUID (owner-only)."""
    patch: dict[str, Any] = {}
    if name is not None:
        patch["name"] = name.strip()
    if category is not None:
        patch["category"] = category.strip()
    if unit is not None:
        patch["unit"] = unit.strip()
    if cost_price is not None:
        patch["cost_price"] = cost_price
    if sell_price is not None:
        patch["sell_price"] = sell_price
    if stock_qty is not None:
        patch["stock_qty"] = stock_qty
    if reorder_threshold is not None:
        patch["reorder_threshold"] = reorder_threshold
    if expiry_date is not None:
        patch["nearest_expiry_date"] = expiry_date.strip() or None
    if not patch:
        _handle_error(ctx, ValueError("Sertakan minimal satu field untuk diperbarui."))
    try:
        data = product_ops.update_product(ctx.client, product_id, patch, dry_run=dry_run)
        _emit(ctx, data, title="Perbarui Produk")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@product.command("tiers")
@click.argument("product_id")
@click.pass_obj
def product_tiers(ctx: CliContext, product_id: str) -> None:
    """List wholesale pricing tiers for a product UUID."""
    try:
        data = product_ops.list_pricing_tiers(ctx.client, product_id)
        items = data.get("tiers") or []
        rows = [[str(t.get("name", "")), str(t.get("min_qty", "")), str(t.get("tier_price", ""))] for t in items]
        _emit_table(ctx, data, ["Nama Tier", "Min Qty", "Harga Tier"], rows, title="Harga Grosir Produk")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@product.command("price-history")
@click.argument("product_id")
@click.pass_obj
def product_price_history(ctx: CliContext, product_id: str) -> None:
    """Inspect historical price changes for a product UUID (owner-only)."""
    try:
        data = product_ops.price_history(ctx.client, product_id)
        _emit(ctx, data, title="Riwayat Perubahan Harga")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@product.command("import-csv")
@click.argument("csv_path")
@click.option("--dry-run", is_flag=True, default=False)
@click.pass_obj
def product_import_csv(ctx: CliContext, csv_path: str, dry_run: bool) -> None:
    """Batch-upsert products from a local CSV file (max 500 rows, owner-only)."""
    try:
        data = product_ops.import_products_csv(ctx.client, csv_path, dry_run=dry_run)
        _emit(ctx, data, title="Impor Katalog CSV")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@product.command("delete")
@click.argument("product_id")
@click.option("--dry-run", is_flag=True, default=False)
@click.pass_obj
def product_delete(ctx: CliContext, product_id: str, dry_run: bool) -> None:
    """Soft-delete a product by UUID (owner-only)."""
    try:
        data = product_ops.delete_product(ctx.client, product_id, dry_run=dry_run)
        _emit(ctx, data, title="Nonaktifkan Produk")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@product.command("bulk-delete")
@click.argument("product_ids", nargs=-1, required=True)
@click.option("--dry-run", is_flag=True, default=False)
@click.pass_obj
def product_bulk_delete(ctx: CliContext, product_ids: tuple[str, ...], dry_run: bool) -> None:
    """Batch soft-delete multiple product UUIDs (owner-only)."""
    try:
        data = product_ops.bulk_delete_products(ctx.client, list(product_ids), dry_run=dry_run)
        _emit(ctx, data, title="Nonaktifkan Produk Massal")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@product.command("expiring")
@click.option("--days", type=int, default=7, help="Lookahead window in days (1-365).")
@click.pass_obj
def product_expiring(ctx: CliContext, days: int) -> None:
    """List products nearing expiry."""
    try:
        data = product_ops.expiring_soon(ctx.client, days=days)
        items = data.get("items") or []
        rows = [
            [str(p.get("name", "")), str(p.get("stock_qty", "")), str(p.get("nearest_expiry_date", "")), str(p.get("days_until_expiry", ""))]
            for p in items
        ]
        _emit_table(ctx, data, ["Nama", "Stok", "Tanggal Exp", "Sisa Hari"], rows, title=f"Produk Kadaluarsa <= {days} Hari")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@product.command("procurement")
@click.pass_obj
def product_procurement(ctx: CliContext) -> None:
    """Show low-stock reorder procurement list (owner-only)."""
    try:
        data = product_ops.procurement_list(ctx.client)
        items = data.get("items") or []
        rows = [
            [str(p.get("name", "")), str(p.get("stock_qty", "")), str(p.get("suggested_qty", "")), str(p.get("estimated_cost", ""))]
            for p in items
        ]
        _emit_table(ctx, data, ["Nama", "Stok", "Saran Beli", "Estimasi Biaya"], rows, title="Daftar Pengadaan Stok")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@product.command("export-csv")
@click.argument("output_path")
@click.option("--search", "-s", default=None)
@click.option("--limit", "-l", type=int, default=1000)
@click.pass_obj
def product_export_csv(ctx: CliContext, output_path: str, search: str | None, limit: int) -> None:
    """Export live product catalog to UTF-8 BOM RFC 4180 CSV."""
    try:
        data = product_ops.export_products_csv(ctx.client, output_path, search=search, limit=limit)
        _emit(ctx, data, title="Ekspor Katalog CSV")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@product.command("export-xlsx")
@click.argument("output_path")
@click.pass_obj
def product_export_xlsx(ctx: CliContext, output_path: str) -> None:
    """Export styled multi-sheet product catalog workbook (.xlsx) from server (owner-only)."""
    try:
        data = product_ops.export_products_xlsx(ctx.client, output_path)
        _emit(ctx, data, title="Ekspor Katalog Excel (.xlsx)")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


# ── STOCK GROUP ───────────────────────────────────────────────────────────────

@cli.group()
def stock() -> None:
    """Inventory adjustments, movements, conversion, and shrinkage."""


@stock.command("adjust")
@click.option("--product-id", required=True, help="Product UUID.")
@click.option("--type", "movement_type", type=click.Choice(stock_ops.VALID_MOVEMENT_TYPES), required=True)
@click.option("--qty", type=float, required=True, help="Quantity change.")
@click.option("--note", default="", help="Audit note.")
@click.option("--dry-run", is_flag=True, default=False)
@click.pass_obj
def stock_adjust(ctx: CliContext, product_id: str, movement_type: str, qty: float, note: str, dry_run: bool) -> None:
    """Adjust stock quantity (owner-only)."""
    try:
        data = stock_ops.adjust_stock(
            ctx.client,
            product_id=product_id,
            movement_type=movement_type,
            qty_change=qty,
            note=note,
            dry_run=dry_run,
        )
        _emit(ctx, data, title="Penyesuaian Stok")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@stock.command("movements")
@click.pass_obj
def stock_movements(ctx: CliContext) -> None:
    """List latest 100 stock movements (owner-only)."""
    try:
        data = stock_ops.list_movements(ctx.client)
        items = data.get("items") or []
        rows = [
            [str(m.get("created_at", ""))[:19], str(m.get("product_name", "")), str(m.get("movement_type", "")), str(m.get("qty_change", "")), str(m.get("note", ""))]
            for m in items[:25]
        ]
        _emit_table(ctx, data, ["Waktu", "Produk", "Tipe", "Delta", "Catatan"], rows, title="Riwayat Mutasi Stok")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@stock.command("convert")
@click.option("--source-id", required=True, help="Bulk source product UUID.")
@click.option("--dest-id", required=True, help="Retail destination product UUID.")
@click.option("--source-qty", type=float, required=True, help="Quantity of source units to unpack.")
@click.option("--ratio", type=float, required=True, help="Retail units produced per 1 source unit.")
@click.option("--note", default="", help="Optional conversion note.")
@click.option("--dry-run", is_flag=True, default=False)
@click.pass_obj
def stock_convert(
    ctx: CliContext,
    source_id: str,
    dest_id: str,
    source_qty: float,
    ratio: float,
    note: str,
    dry_run: bool,
) -> None:
    """Unpack bulk stock into retail units (owner-only)."""
    try:
        data = stock_ops.convert_stock(
            ctx.client,
            source_product_id=source_id,
            dest_product_id=dest_id,
            source_qty=source_qty,
            ratio=ratio,
            note=note,
            dry_run=dry_run,
        )
        _emit(ctx, data, title="Konversi Stok")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@stock.command("shrinkage")
@click.pass_obj
def stock_shrinkage(ctx: CliContext) -> None:
    """Show damaged/expired/stolen shrinkage summary (owner-only)."""
    try:
        data = stock_ops.shrinkage_summary(ctx.client)
        _emit(ctx, data, title="Ringkasan Shrinkage")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


# ── SALES GROUP ───────────────────────────────────────────────────────────────

@cli.group()
def sales() -> None:
    """Retail transactions, summaries, checkout, and cancellation."""


@sales.command("list")
@click.option("--date", default=None, help="Calendar date YYYY-MM-DD (WIB).")
@click.option("--limit", type=int, default=50)
@click.pass_obj
def sales_list(ctx: CliContext, date: str | None, limit: int) -> None:
    """List completed sales."""
    try:
        data = sales_ops.list_sales(ctx.client, date=date, limit=limit)
        items = data.get("items") or []
        rows = [
            [str(s.get("transaction_code", "")), str(s.get("payment_method", "")), str(s.get("total_amount", "")), str(s.get("status", ""))]
            for s in items
        ]
        _emit_table(ctx, data, ["Kode Transaksi", "Metode", "Total", "Status"], rows, title="Daftar Transaksi")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@sales.command("get")
@click.argument("sale_id")
@click.pass_obj
def sales_get(ctx: CliContext, sale_id: str) -> None:
    """Get full sale details and receipt payload."""
    try:
        data = sales_ops.get_sale(ctx.client, sale_id)
        _emit(ctx, data, title=f"Detail Transaksi {sale_id}")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@sales.command("summary")
@click.option("--date", default=None, help="Calendar date YYYY-MM-DD.")
@click.pass_obj
def sales_summary(ctx: CliContext, date: str | None) -> None:
    """Daily sales summary."""
    try:
        data = sales_ops.daily_summary(ctx.client, date=date)
        _emit(ctx, data, title="Ringkasan Penjualan Harian")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@sales.command("performance")
@click.option("--date", default=None, help="Calendar date YYYY-MM-DD.")
@click.pass_obj
def sales_performance(ctx: CliContext, date: str | None) -> None:
    """Per-product sales performance (owner-only)."""
    try:
        data = sales_ops.product_performance(ctx.client, date=date)
        items = data.get("items") or []
        rows = [
            [str(i.get("name", "")), str(i.get("total_qty", "")), str(i.get("total_revenue", "")), str(i.get("total_margin", ""))]
            for i in items
        ]
        _emit_table(ctx, data, ["Produk", "Terjual", "Omset", "Margin"], rows, title="Kinerja Produk")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


def _parse_checkout_items(
    catalog_specs: tuple[str, ...],
    manual_specs: tuple[str, ...],
) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    for raw in catalog_specs:
        parts = [p.strip() for p in raw.split(":")]
        if len(parts) != 3:
            raise ValueError(f"Format --item harus '<product_uuid>:<qty>:<unit_price>', diterima: '{raw}'")
        pid, qty_s, price_s = parts
        qty = int(qty_s)
        unit_price = float(price_s)
        if qty <= 0 or unit_price < 0:
            raise ValueError(f"Kuantitas & harga --item harus valid: '{raw}'")
        items.append(
            {
                "product_id": pid,
                "is_manual": False,
                "quantity": qty,
                "unit_price": unit_price,
                "subtotal": round(qty * unit_price, 2),
            }
        )
    for raw in manual_specs:
        parts = [p.strip() for p in raw.split(":")]
        if len(parts) != 3:
            raise ValueError(f"Format --manual harus '<nama>:<qty>:<unit_price>', diterima: '{raw}'")
        name, qty_s, price_s = parts
        qty = int(qty_s)
        unit_price = float(price_s)
        if not name or qty <= 0 or unit_price < 0:
            raise ValueError(f"Format --manual tidak valid: '{raw}'")
        items.append(
            {
                "is_manual": True,
                "custom_name": name,
                "quantity": qty,
                "unit_price": unit_price,
                "subtotal": round(qty * unit_price, 2),
            }
        )
    if not items:
        raise ValueError("Sertakan minimal satu --item atau --manual untuk checkout.")
    return items


@sales.command("checkout")
@click.option("--item", "catalog_items", multiple=True, help="Catalog item as '<product_uuid>:<qty>:<unit_price>'.")
@click.option("--manual", "manual_items", multiple=True, help="Manual item as '<name>:<qty>:<unit_price>'.")
@click.option("--method", type=click.Choice(["CASH", "QRIS", "TRANSFER", "SPLIT"], case_sensitive=False), default="CASH")
@click.option("--received", type=float, required=True, help="Payment received amount (IDR).")
@click.option("--discount", type=float, default=0.0, help="Transaction discount (IDR).")
@click.option("--split-cash", type=float, default=None, help="Cash portion for SPLIT payment.")
@click.option("--split-qris", type=float, default=None, help="QRIS portion for SPLIT payment.")
@click.option("--customer-id", default=None, help="Optional Loyalty Stamp member UUID.")
@click.option("--redeem-loyalty", is_flag=True, default=False, help="Redeem eligible member stamps for reward discount.")
@click.option("--checkout-key", default=None, help="Optional idempotent UUID checkout key.")
@click.option("--dry-run", is_flag=True, default=False)
@click.pass_obj
def sales_checkout(
    ctx: CliContext,
    catalog_items: tuple[str, ...],
    manual_items: tuple[str, ...],
    method: str,
    received: float,
    discount: float,
    split_cash: float | None,
    split_qris: float | None,
    customer_id: str | None,
    redeem_loyalty: bool,
    checkout_key: str | None,
    dry_run: bool,
) -> None:
    """Create a retail POS sale transaction (requires open cashier shift)."""
    try:
        items = _parse_checkout_items(catalog_items, manual_items)
        data = sales_ops.checkout_sale(
            ctx.client,
            items=items,
            payment_method=method.upper(),
            payment_received=received,
            discount=discount,
            split_cash_amount=split_cash,
            split_qris_amount=split_qris,
            customer_id=customer_id,
            redeem_loyalty_reward=redeem_loyalty,
            checkout_key=checkout_key,
            dry_run=dry_run,
        )
        _emit(ctx, data, title="Checkout Transaksi Kasir")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@sales.command("cancel")
@click.argument("sale_id")
@click.option("--dry-run", is_flag=True, default=False)
@click.pass_obj
def sales_cancel(ctx: CliContext, sale_id: str, dry_run: bool) -> None:
    """Cancel a pending QRIS/SPLIT sale and restore stock."""
    try:
        data = sales_ops.cancel_sale(ctx.client, sale_id, dry_run=dry_run)
        _emit(ctx, data, title="Batalkan Transaksi")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@sales.command("confirm-manual")
@click.argument("sale_id")
@click.option("--dry-run", is_flag=True, default=False)
@click.pass_obj
def sales_confirm_manual(ctx: CliContext, sale_id: str, dry_run: bool) -> None:
    """Manually confirm a pending QRIS/SPLIT transaction."""
    try:
        data = sales_ops.confirm_manual(ctx.client, sale_id, dry_run=dry_run)
        _emit(ctx, data, title="Konfirmasi Manual Transaksi")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


# ── SHIFT GROUP ───────────────────────────────────────────────────────────────

@cli.group()
def shift() -> None:
    """Cashier shift management and cash drawer monitoring."""


@shift.command("active")
@click.pass_obj
def shift_active(ctx: CliContext) -> None:
    """Inspect active shift for current user."""
    try:
        data = shift_ops.active_shift(ctx.client)
        _emit(ctx, data, title="Shift Aktif")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@shift.command("open")
@click.option("--starting-cash", type=float, required=True, help="Starting cash drawer balance (IDR).")
@click.option("--dry-run", is_flag=True, default=False)
@click.pass_obj
def shift_open(ctx: CliContext, starting_cash: float, dry_run: bool) -> None:
    """Open a new cashier shift."""
    try:
        data = shift_ops.open_shift(ctx.client, starting_cash=starting_cash, dry_run=dry_run)
        _emit(ctx, data, title="Buka Shift Kasir")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@shift.command("close")
@click.option("--actual-cash", type=float, required=True, help="Counted physical cash in drawer (IDR).")
@click.option("--notes", default="", help="Optional shift closing notes.")
@click.option("--dry-run", is_flag=True, default=False)
@click.pass_obj
def shift_close(ctx: CliContext, actual_cash: float, notes: str, dry_run: bool) -> None:
    """Close active cashier shift."""
    try:
        data = shift_ops.close_shift(ctx.client, actual_cash=actual_cash, notes=notes, dry_run=dry_run)
        _emit(ctx, data, title="Tutup Shift Kasir")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@shift.command("cash-status")
@click.pass_obj
def shift_cash_status(ctx: CliContext) -> None:
    """Inspect expected cash drawer balance and critical-cash alerts."""
    try:
        data = shift_ops.cash_status(ctx.client)
        _emit(ctx, data, title="Status Kas Laci")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@shift.command("history")
@click.pass_obj
def shift_history(ctx: CliContext) -> None:
    """List shift history."""
    try:
        data = shift_ops.shift_history(ctx.client)
        items = data.get("items") or []
        rows = [
            [str(s.get("cashier_name", "")), str(s.get("status", "")), str(s.get("starting_cash", "")), str(s.get("expected_cash", "")), str(s.get("cash_difference", ""))]
            for s in items[:25]
        ]
        _emit_table(ctx, data, ["Kasir", "Status", "Modal", "Ekspektasi", "Selisih"], rows, title="Riwayat Shift")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


# ── REPORT GROUP ──────────────────────────────────────────────────────────────

@cli.group()
def report() -> None:
    """Owner accounting reports, P&L, consignment, and CSV exports."""


@report.command("net-profit")
@click.option("--start-date", default=None, help="YYYY-MM-DD (WIB).")
@click.option("--end-date", default=None, help="YYYY-MM-DD (WIB).")
@click.pass_obj
def report_net_profit(ctx: CliContext, start_date: str | None, end_date: str | None) -> None:
    """Operational net-profit & balance sheet report (owner-only)."""
    try:
        data = report_ops.net_profit(ctx.client, start_date=start_date, end_date=end_date)
        _emit(ctx, data, title="Laporan Laba Rugi Operasional")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@report.command("consignment")
@click.option("--logs/--summary", "show_logs", default=False, help="Show detailed logs instead of supplier summary.")
@click.pass_obj
def report_consignment(ctx: CliContext, show_logs: bool) -> None:
    """Consignment supplier payable summary or logs (owner-only)."""
    try:
        data = report_ops.consignment_ledger(ctx.client, summary=not show_logs)
        _emit(ctx, data, title="Buku Besar Konsinyasi")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@report.command("export-net-profit-csv")
@click.argument("output_path")
@click.option("--start-date", default=None)
@click.option("--end-date", default=None)
@click.pass_obj
def report_export_net_profit_csv(
    ctx: CliContext,
    output_path: str,
    start_date: str | None,
    end_date: str | None,
) -> None:
    """Export operational P&L report to UTF-8 BOM CSV."""
    try:
        data = report_ops.export_net_profit_csv(ctx.client, output_path, start_date=start_date, end_date=end_date)
        _emit(ctx, data, title="Ekspor Laporan Laba Rugi CSV")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@report.command("export-daily-xlsx")
@click.argument("output_path")
@click.option("--date", default=None, help="Calendar date YYYY-MM-DD (WIB, max today).")
@click.pass_obj
def report_export_daily_xlsx(ctx: CliContext, output_path: str, date: str | None) -> None:
    """Export styled 4-sheet daily POS report workbook (.xlsx) (owner-only)."""
    try:
        data = report_ops.export_daily_report_xlsx(ctx.client, output_path, date=date)
        _emit(ctx, data, title="Ekspor Laporan Harian Excel (.xlsx)")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@report.command("export-financial-xlsx")
@click.argument("output_path")
@click.option("--start-date", default=None, help="YYYY-MM-DD (WIB, max today).")
@click.option("--end-date", default=None, help="YYYY-MM-DD (WIB, max today).")
@click.pass_obj
def report_export_financial_xlsx(
    ctx: CliContext,
    output_path: str,
    start_date: str | None,
    end_date: str | None,
) -> None:
    """Export styled 3-sheet financial P&L workbook (.xlsx) (owner-only)."""
    try:
        data = report_ops.export_financial_xlsx(ctx.client, output_path, start_date=start_date, end_date=end_date)
        _emit(ctx, data, title="Ekspor Laporan Keuangan Excel (.xlsx)")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


# ── OUTLET GROUP ──────────────────────────────────────────────────────────────

@cli.group()
def outlet() -> None:
    """Multi-outlet branch listing, creation, and active-branch switching."""


@outlet.command("list")
@click.option("--include-inactive", is_flag=True, default=False, help="Include deactivated branches (owner-only).")
@click.pass_obj
def outlet_list(ctx: CliContext, include_inactive: bool) -> None:
    """List outlet branches in the active tenant."""
    try:
        data = outlet_ops.list_outlets(ctx.client, include_inactive=include_inactive)
        active_id = data.get("active_outlet_id")
        items = data.get("items") or []
        rows = [
            [
                str(o.get("id", "")),
                str(o.get("name", "")),
                "Aktif" if o.get("id") == active_id else ("Utama" if o.get("is_default") else "-"),
                "Ya" if o.get("is_active") else "Tidak",
            ]
            for o in items
        ]
        _emit_table(ctx, data, ["Outlet ID", "Nama Cabang", "Status Sesi", "Aktif"], rows, title="Daftar Cabang")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@outlet.command("create")
@click.option("--name", required=True, help="Branch display name.")
@click.option("--subtitle", default="", help="Optional branch subtitle.")
@click.option("--address", default="", help="Optional branch address.")
@click.option("--phone", default="", help="Optional branch phone number.")
@click.option("--paper-width", type=click.Choice(["58", "80"]), default=None, help="Thermal paper width (58 or 80).")
@click.option("--split-payment/--no-split-payment", "split_payment", default=None)
@click.option("--transfer-payment/--no-transfer-payment", "transfer_payment", default=None)
@click.option("--dry-run", is_flag=True, default=False)
@click.pass_obj
def outlet_create(
    ctx: CliContext,
    name: str,
    subtitle: str,
    address: str,
    phone: str,
    paper_width: str | None,
    split_payment: bool | None,
    transfer_payment: bool | None,
    dry_run: bool,
) -> None:
    """Create a new outlet branch inside the tenant (owner-only)."""
    try:
        data = outlet_ops.create_outlet(
            ctx.client,
            name=name,
            subtitle=subtitle,
            address=address,
            phone=phone,
            receipt_paper_width=int(paper_width) if paper_width is not None else None,
            split_payment_enabled=split_payment,
            transfer_payment_enabled=transfer_payment,
            dry_run=dry_run,
        )
        _emit(ctx, data, title="Tambah Cabang Baru")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@outlet.command("switch")
@click.argument("outlet_id")
@click.pass_obj
def outlet_switch(ctx: CliContext, outlet_id: str) -> None:
    """Switch active session to another active outlet branch and persist rotated cookie."""
    try:
        data = outlet_ops.switch_outlet(ctx.client, outlet_id)
        _emit(ctx, data, title="Pindah Cabang Aktif")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


# ── TENANT GROUP ──────────────────────────────────────────────────────────────

@cli.group()
def tenant() -> None:
    """Tenant-level data export and governance commands."""


@tenant.command("export")
@click.argument("output_path")
@click.pass_obj
def tenant_export(ctx: CliContext, output_path: str) -> None:
    """Export a sanitized JSON snapshot of all tenant data across outlets (owner-only)."""
    try:
        data = outlet_ops.export_tenant_json(ctx.client, output_path)
        _emit(ctx, data, title="Ekspor Snapshot Data Tenant")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


# ── DISCOUNT GROUP ────────────────────────────────────────────────────────────

@cli.group()
def discount() -> None:
    """Promotional global and per-product discount management."""


@discount.command("list")
@click.option("--active-only", is_flag=True, default=False, help="Return only active discounts.")
@click.pass_obj
def discount_list(ctx: CliContext, active_only: bool) -> None:
    """List discount rules."""
    try:
        data = discount_ops.list_discounts(ctx.client, active_only=active_only)
        items = data.get("items") or []
        rows = [
            [
                str(d.get("id", "")),
                str(d.get("name", "")),
                str(d.get("discount_type", "")),
                f"{d.get('discount_value', '')}{'%' if d.get('value_type') == 'percentage' else ' IDR'}",
                "Aktif" if d.get("is_active") else "Nonaktif",
            ]
            for d in items
        ]
        _emit_table(ctx, data, ["ID", "Nama Promo", "Tipe", "Nilai", "Status"], rows, title="Daftar Diskon")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@discount.command("create")
@click.option("--name", required=True)
@click.option("--type", "discount_type", type=click.Choice(discount_ops.VALID_DISCOUNT_TYPES), default="global")
@click.option("--value-type", type=click.Choice(discount_ops.VALID_VALUE_TYPES), default="percentage")
@click.option("--value", "discount_value", type=float, required=True)
@click.option("--product-id", default=None, help="Product UUID (required when --type product).")
@click.option("--min-purchase", type=float, default=0.0)
@click.option("--inactive", is_flag=True, default=False)
@click.option("--dry-run", is_flag=True, default=False)
@click.pass_obj
def discount_create(
    ctx: CliContext,
    name: str,
    discount_type: str,
    value_type: str,
    discount_value: float,
    product_id: str | None,
    min_purchase: float,
    inactive: bool,
    dry_run: bool,
) -> None:
    """Create a global or product discount (owner-only)."""
    try:
        data = discount_ops.create_discount(
            ctx.client,
            name=name,
            discount_type=discount_type,
            value_type=value_type,
            discount_value=discount_value,
            product_id=product_id,
            min_purchase_amount=min_purchase,
            is_active=not inactive,
            dry_run=dry_run,
        )
        _emit(ctx, data, title="Buat Diskon")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@discount.command("update")
@click.argument("discount_id")
@click.option("--name", default=None)
@click.option("--value", "discount_value", type=float, default=None)
@click.option("--min-purchase", type=float, default=None)
@click.option("--active/--inactive", "is_active", default=None)
@click.option("--dry-run", is_flag=True, default=False)
@click.pass_obj
def discount_update(
    ctx: CliContext,
    discount_id: str,
    name: str | None,
    discount_value: float | None,
    min_purchase: float | None,
    is_active: bool | None,
    dry_run: bool,
) -> None:
    """Update an existing discount rule (owner-only)."""
    patch: dict[str, Any] = {}
    if name is not None:
        patch["name"] = name.strip()
    if discount_value is not None:
        patch["discount_value"] = discount_value
    if min_purchase is not None:
        patch["min_purchase_amount"] = min_purchase
    if is_active is not None:
        patch["is_active"] = is_active
    try:
        data = discount_ops.update_discount(ctx.client, discount_id, patch, dry_run=dry_run)
        _emit(ctx, data, title="Perbarui Diskon")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@discount.command("delete")
@click.argument("discount_id")
@click.option("--dry-run", is_flag=True, default=False)
@click.pass_obj
def discount_delete(ctx: CliContext, discount_id: str, dry_run: bool) -> None:
    """Delete a discount rule by UUID (owner-only)."""
    try:
        data = discount_ops.delete_discount(ctx.client, discount_id, dry_run=dry_run)
        _emit(ctx, data, title="Hapus Diskon")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


# ── AI (VELO) GROUP ───────────────────────────────────────────────────────────

@cli.group()
def ai() -> None:
    """Velo AI operational command assistant (owner-only, 2-step HMAC confirmation)."""


@ai.command("ask")
@click.argument("prompt")
@click.option("--confirmed", is_flag=True, default=False, help="Commit a previously proposed mutation using --confirm-token.")
@click.option("--confirm-token", default=None, help="Signed HMAC confirmation token returned by Velo AI.")
@click.option("--product-id", default=None, help="Optional clarification product UUID.")
@click.option("--action", default=None, help="Optional clarification action (RESTOCK / REDUCE).")
@click.option("--quantity", type=float, default=None, help="Optional clarification quantity.")
@click.option("--dry-run", is_flag=True, default=False)
@click.pass_obj
def ai_ask(
    ctx: CliContext,
    prompt: str,
    confirmed: bool,
    confirm_token: str | None,
    product_id: str | None,
    action: str | None,
    quantity: float | None,
    dry_run: bool,
) -> None:
    """Query Velo AI or commit a confirmed stock/price command (owner-only)."""
    try:
        data = ai_ops.ask_velo(
            ctx.client,
            prompt,
            confirmed=confirmed,
            confirmation_token=confirm_token,
            product_id=product_id,
            action=action,
            quantity=quantity,
            dry_run=dry_run,
        )
        _emit(ctx, data, title="Velo AI")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


# ── STAFF GROUP ───────────────────────────────────────────────────────────────

@cli.group()
def staff() -> None:
    """Staff accounts, roles (owner/cashier/warehouse), and branch assignments."""


@staff.command("list")
@click.pass_obj
def staff_list(ctx: CliContext) -> None:
    """List all staff accounts and assigned branches in the active tenant (owner-only)."""
    try:
        data = staff_ops.list_staff(ctx.client)
        items = data.get("items") or []
        rows = [
            [
                str(m.get("id", "")),
                str(m.get("username", "")),
                str(m.get("full_name", "")),
                str(m.get("role", "")),
                str(m.get("outlet_name") or ("Semua Cabang" if m.get("role") == "owner" else "-")),
                "Aktif" if m.get("is_active") else "Nonaktif",
            ]
            for m in items
        ]
        _emit_table(ctx, data, ["ID", "Username", "Nama", "Role", "Cabang", "Status"], rows, title="Daftar Karyawan")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@staff.command("create")
@click.option("--username", required=True, help="Login username (3-32 lowercase chars).")
@click.option("--full-name", required=True, help="Display full name.")
@click.option("--role", type=click.Choice(staff_ops.VALID_STAFF_ROLES), required=True)
@click.option("--pin", required=True, help="Initial password / PIN (min 6 chars).")
@click.option("--outlet-id", default=None, help="Target outlet UUID (required for cashier & warehouse).")
@click.option("--dry-run", is_flag=True, default=False)
@click.pass_obj
def staff_create(
    ctx: CliContext,
    username: str,
    full_name: str,
    role: str,
    pin: str,
    outlet_id: str | None,
    dry_run: bool,
) -> None:
    """Create a staff account with explicit branch placement (owner-only)."""
    try:
        data = staff_ops.create_staff(
            ctx.client,
            username=username,
            full_name=full_name,
            role=role,
            pin=pin,
            outlet_id=outlet_id,
            dry_run=dry_run,
        )
        _emit(ctx, data, title="Buat Akun Karyawan")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@staff.command("update")
@click.argument("staff_id")
@click.option("--full-name", default=None)
@click.option("--role", type=click.Choice(staff_ops.VALID_STAFF_ROLES), default=None)
@click.option("--outlet-id", default=None, help="Reassign staff to another active branch UUID (revokes sessions).")
@click.option("--all-outlets", is_flag=True, default=False, help="Clear pinned branch (owner-only).")
@click.option("--pin", default=None, help="Reset password / PIN (min 6 chars).")
@click.option("--active/--inactive", "is_active", default=None)
@click.option("--dry-run", is_flag=True, default=False)
@click.pass_obj
def staff_update(
    ctx: CliContext,
    staff_id: str,
    full_name: str | None,
    role: str | None,
    outlet_id: str | None,
    all_outlets: bool,
    pin: str | None,
    is_active: bool | None,
    dry_run: bool,
) -> None:
    """Update staff profile, role, active flag, PIN, or branch placement (owner-only)."""
    patch: dict[str, Any] = {}
    if full_name is not None:
        patch["full_name"] = full_name
    if role is not None:
        patch["role"] = role
    if all_outlets:
        patch["outlet_id"] = None
    elif outlet_id is not None:
        patch["outlet_id"] = outlet_id
    if pin is not None:
        patch["pin"] = pin
    if is_active is not None:
        patch["is_active"] = is_active
    try:
        data = staff_ops.update_staff(ctx.client, staff_id, patch, dry_run=dry_run)
        _emit(ctx, data, title="Perbarui Karyawan")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


# ── CUSTOMER (LOYALTY STAMP CRM) GROUP ────────────────────────────────────────

@cli.group()
def customer() -> None:
    """Loyalty Stamp member directory, enrollment, and stamp audit ledger (non-bon)."""


@customer.command("list")
@click.option("--search", default=None, help="Search by member name, phone, or last 4 digits.")
@click.option("--limit", type=int, default=50)
@click.pass_obj
def customer_list(ctx: CliContext, search: str | None, limit: int) -> None:
    """List active loyalty members."""
    try:
        data = customer_ops.list_customers(ctx.client, search=search, limit=limit)
        items = data.get("items") or []
        rows = [
            [
                str(c.get("name", "")),
                str(c.get("phone", "") or ""),
                str(c.get("stamp_balance", 0)),
                str(c.get("total_visits", 0)),
            ]
            for c in items[:30]
        ]
        _emit_table(ctx, data, ["Nama", "No. HP", "Stempel", "Kunjungan"], rows, title="Daftar Member Stempel")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@customer.command("get")
@click.argument("customer_id")
@click.pass_obj
def customer_get(ctx: CliContext, customer_id: str) -> None:
    """Inspect a member profile and stamp audit ledger."""
    try:
        data = customer_ops.get_customer(ctx.client, customer_id)
        _emit(ctx, data, title="Detail & Riwayat Stempel Member")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@customer.command("create")
@click.option("--phone", required=True, help="Indonesian phone/WhatsApp number (e.g. 081234567890).")
@click.option("--name", default=None, help="Optional member display name.")
@click.option("--dry-run", is_flag=True, default=False)
@click.pass_obj
def customer_create(ctx: CliContext, phone: str, name: str | None, dry_run: bool) -> None:
    """Enroll a new Loyalty Stamp member."""
    try:
        data = customer_ops.create_customer(ctx.client, phone=phone, name=name, dry_run=dry_run)
        _emit(ctx, data, title="Daftar Member Baru")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@customer.command("update")
@click.argument("customer_id")
@click.option("--name", default=None)
@click.option("--phone", default=None)
@click.option("--stamp-delta", type=int, default=None, help="Owner-only manual stamp delta (-50..50, non-zero).")
@click.option("--stamp-note", default=None, help="Audit note for manual stamp adjustment.")
@click.option("--dry-run", is_flag=True, default=False)
@click.pass_obj
def customer_update(
    ctx: CliContext,
    customer_id: str,
    name: str | None,
    phone: str | None,
    stamp_delta: int | None,
    stamp_note: str | None,
    dry_run: bool,
) -> None:
    """Update member profile or adjust stamps (stamp adjustment is owner-only)."""
    patch: dict[str, Any] = {}
    if name is not None:
        patch["name"] = name
    if phone is not None:
        patch["phone"] = phone
    if stamp_delta is not None:
        patch["stamp_delta"] = stamp_delta
    if stamp_note is not None:
        patch["stamp_note"] = stamp_note
    try:
        data = customer_ops.update_customer(ctx.client, customer_id, patch, dry_run=dry_run)
        _emit(ctx, data, title="Perbarui Member")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@customer.command("delete")
@click.argument("customer_id")
@click.option("--dry-run", is_flag=True, default=False)
@click.pass_obj
def customer_delete(ctx: CliContext, customer_id: str, dry_run: bool) -> None:
    """Soft-deactivate a member (owner-only)."""
    try:
        data = customer_ops.delete_customer(ctx.client, customer_id, dry_run=dry_run)
        _emit(ctx, data, title="Nonaktifkan Member")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


# ── LOYALTY PROGRAM GROUP ─────────────────────────────────────────────────────

@cli.group()
def loyalty() -> None:
    """Tenant Loyalty Stamp program rules configuration."""


@loyalty.command("get")
@click.pass_obj
def loyalty_get(ctx: CliContext) -> None:
    """Read active Loyalty Stamp program configuration."""
    try:
        data = customer_ops.get_loyalty_settings(ctx.client)
        _emit(ctx, data, title="Aturan Program Stempel")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@loyalty.command("update")
@click.option("--enabled/--disabled", "enabled", default=None)
@click.option("--program-name", default=None)
@click.option("--stamps-target", type=int, default=None, help="Stamps required for reward (2-50).")
@click.option("--min-spend", type=float, default=None, help="Minimum purchase amount per stamp (IDR).")
@click.option("--reward-amount", type=float, default=None, help="Discount value when redeeming reward (IDR).")
@click.option("--earn-on-redemption/--no-earn-on-redemption", "earn_on_redemption", default=None)
@click.option("--dry-run", is_flag=True, default=False)
@click.pass_obj
def loyalty_update(
    ctx: CliContext,
    enabled: bool | None,
    program_name: str | None,
    stamps_target: int | None,
    min_spend: float | None,
    reward_amount: float | None,
    earn_on_redemption: bool | None,
    dry_run: bool,
) -> None:
    """Update tenant Loyalty Stamp program rules (owner-only)."""
    patch: dict[str, Any] = {}
    if enabled is not None:
        patch["enabled"] = enabled
    if program_name is not None:
        patch["program_name"] = program_name
    if stamps_target is not None:
        patch["stamps_target"] = stamps_target
    if min_spend is not None:
        patch["min_spend_per_stamp"] = min_spend
    if reward_amount is not None:
        patch["reward_discount_amount"] = reward_amount
    if earn_on_redemption is not None:
        patch["earn_on_redemption"] = earn_on_redemption
    try:
        data = customer_ops.update_loyalty_settings(ctx.client, patch, dry_run=dry_run)
        _emit(ctx, data, title="Perbarui Program Stempel")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


# ── EXPENSE (OPEX) GROUP ──────────────────────────────────────────────────────

@cli.group()
def expense() -> None:
    """Operational Expenses (OPEX) ledger feeding Net Profit reports (owner-only)."""


@expense.command("list")
@click.option("--start-date", default=None, help="YYYY-MM-DD (WIB, max today).")
@click.option("--end-date", default=None, help="YYYY-MM-DD (WIB, max today).")
@click.pass_obj
def expense_list(ctx: CliContext, start_date: str | None, end_date: str | None) -> None:
    """List operational expenses in a date range (owner-only)."""
    try:
        data = expense_ops.list_expenses(ctx.client, start_date=start_date, end_date=end_date)
        items = data.get("items") or []
        rows = [
            [
                str(e.get("expense_date", "")),
                str(e.get("category", "")),
                str(e.get("description", ""))[:40],
                str(e.get("payment_source", "")),
                str(e.get("amount", 0)),
            ]
            for e in items[:30]
        ]
        _emit_table(ctx, data, ["Tanggal", "Kategori", "Keterangan", "Kas", "Nominal"], rows, title="Pengeluaran Operasional (OPEX)")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@expense.command("create")
@click.option(
    "--category",
    type=click.Choice(list(expense_ops.VALID_OPEX_CATEGORIES)),
    required=True,
)
@click.option("--description", required=True, help="Expense description (min 2 chars).")
@click.option("--amount", type=float, required=True, help="Expense amount in IDR (> 0).")
@click.option("--date", "expense_date", default=None, help="Expense date YYYY-MM-DD (WIB, max today).")
@click.option("--source", "payment_source", type=click.Choice(["cash", "transfer", "qris"]), default="cash")
@click.option("--dry-run", is_flag=True, default=False)
@click.pass_obj
def expense_create(
    ctx: CliContext,
    category: str,
    description: str,
    amount: float,
    expense_date: str | None,
    payment_source: str,
    dry_run: bool,
) -> None:
    """Record an operational expense entry (owner-only)."""
    try:
        data = expense_ops.create_expense(
            ctx.client,
            category=category,
            description=description,
            amount=amount,
            expense_date=expense_date,
            payment_source=payment_source,
            dry_run=dry_run,
        )
        _emit(ctx, data, title="Catat Pengeluaran Operasional")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@expense.command("delete")
@click.argument("expense_id")
@click.option("--dry-run", is_flag=True, default=False)
@click.pass_obj
def expense_delete(ctx: CliContext, expense_id: str, dry_run: bool) -> None:
    """Delete an operational expense entry (owner-only)."""
    try:
        data = expense_ops.delete_expense(ctx.client, expense_id, dry_run=dry_run)
        _emit(ctx, data, title="Hapus Pengeluaran Operasional")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


# ── SETTINGS GROUP ────────────────────────────────────────────────────────────

@cli.group()
def settings() -> None:
    """Store profile, payment policy, and printer/QRIS configuration."""


@settings.command("public")
@click.pass_obj
def settings_public(ctx: CliContext) -> None:
    """Read public store branding."""
    try:
        data = settings_ops.get_public_settings(ctx.client)
        _emit(ctx, data, title="Pengaturan Publik Toko")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@settings.command("get")
@click.pass_obj
def settings_get(ctx: CliContext) -> None:
    """Read full authenticated store settings."""
    try:
        data = settings_ops.get_settings(ctx.client)
        _emit(ctx, data, title="Pengaturan Toko")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@settings.command("update")
@click.option("--store-name", default=None)
@click.option("--store-address", default=None)
@click.option("--store-phone", default=None)
@click.option("--receipt-footer", default=None)
@click.option("--print-mode", type=click.Choice(["browser", "cups", "bluetooth"]), default=None)
@click.option("--paper-width", type=click.Choice(["58", "80"]), default=None, help="Thermal receipt paper width in mm (58 or 80).")
@click.option("--split-payment/--no-split-payment", "split_payment", default=None, help="Enable or disable split payment (Cash + QRIS).")
@click.option("--transfer-payment/--no-transfer-payment", "transfer_payment", default=None, help="Enable or disable Bank Transfer / EDC payment.")
@click.option("--session-hours", type=int, default=None, help="Login session lifetime in hours (1-72).")
@click.option("--remember-me/--no-remember-me", "remember_me", default=None, help="Allow or disable 30-day Remember Me at login.")
@click.option("--dry-run", is_flag=True, default=False)
@click.pass_obj
def settings_update(
    ctx: CliContext,
    store_name: str | None,
    store_address: str | None,
    store_phone: str | None,
    receipt_footer: str | None,
    print_mode: str | None,
    paper_width: str | None,
    split_payment: bool | None,
    transfer_payment: bool | None,
    session_hours: int | None,
    remember_me: bool | None,
    dry_run: bool,
) -> None:
    """Update store profile, payment toggles, session policy, and printer defaults (owner-only)."""
    patch: dict[str, Any] = {}
    if store_name is not None:
        patch["store_name"] = store_name
    if store_address is not None:
        patch["store_address"] = store_address
    if store_phone is not None:
        patch["store_phone"] = store_phone
    if receipt_footer is not None:
        patch["receipt_footer"] = receipt_footer
    if print_mode is not None:
        patch["print_mode"] = print_mode
    if paper_width is not None:
        patch["receipt_paper_width"] = int(paper_width)
    if split_payment is not None:
        patch["split_payment_enabled"] = split_payment
    if transfer_payment is not None:
        patch["transfer_payment_enabled"] = transfer_payment
    if session_hours is not None:
        patch["session_duration_hours"] = session_hours
    if remember_me is not None:
        patch["remember_me_enabled"] = remember_me
    if not patch:
        _handle_error(ctx, ValueError("Sertakan minimal satu opsi untuk diperbarui."))
    try:
        data = settings_ops.update_settings(ctx.client, patch, dry_run=dry_run)
        _emit(ctx, data, title="Perbarui Pengaturan Toko")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


# ── DESKTOP GROUP ─────────────────────────────────────────────────────────────

@cli.group()
def desktop() -> None:
    """Native Tauri v2 desktop toolchain doctor and local config."""


@desktop.command("doctor")
@click.option("--workspace-root", default=None, help="Optional repository root path containing desktop/src-tauri/tauri.conf.json.")
@click.pass_obj
def desktop_doctor_cmd(ctx: CliContext, workspace_root: str | None) -> None:
    """Check rustc, cargo, node, tauri.conf.json, and platform WebView prerequisites."""
    try:
        data = desktop_ops.desktop_doctor(workspace_root=workspace_root)
        _emit(ctx, data, title="Fahinex Desktop Doctor")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@desktop.group("config")
def desktop_config() -> None:
    """Inspect and update local desktop-config.json (com.fahinex.pos)."""


@desktop_config.command("show")
@click.pass_obj
def desktop_config_show(ctx: CliContext) -> None:
    """Display active desktop-config.json path and settings."""
    try:
        cfg_path = desktop_ops.default_desktop_config_path()
        cfg = desktop_ops.read_desktop_config(cfg_path)
        _emit(
            ctx,
            {"config_path": str(cfg_path), "exists": cfg_path.exists(), "config": cfg},
            title="Konfigurasi Desktop POS",
        )
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@desktop_config.command("set")
@click.option("--server-url", default=None, help="POS server URL (remote hosts must use https://).")
@click.option(
    "--low-spec-mode",
    type=click.Choice(list(desktop_ops.VALID_LOW_SPEC_MODES)),
    default=None,
    help="Potato-PC mode: auto, on, or off.",
)
@click.option(
    "--printer-transport",
    type=click.Choice(list(desktop_ops.VALID_PRINTER_TRANSPORTS)),
    default=None,
    help="Native printer transport: spooler, tcp, or serial.",
)
@click.option("--printer-name", default=None, help="OS spooler printer name.")
@click.option("--printer-tcp-host", default=None, help="RAW TCP/9100 printer host/IP.")
@click.option("--printer-tcp-port", type=int, default=None, help="RAW TCP printer port (1-65535).")
@click.option("--printer-serial-port", default=None, help="Serial COM/tty printer device.")
@click.option("--printer-baud-rate", type=int, default=None, help="Serial printer baud rate (300-921600).")
@click.option("--kiosk-mode/--no-kiosk-mode", default=None, help="Enable or disable startup Kiosk fullscreen mode.")
@click.option("--kiosk-always-on-top/--no-kiosk-always-on-top", default=None, help="Keep Kiosk window always on top.")
@click.option("--kiosk-hide-decorations/--no-kiosk-hide-decorations", default=None, help="Hide OS window titlebar/borders in Kiosk mode.")
@click.option("--kiosk-shortcut-guard/--no-kiosk-shortcut-guard", default=None, help="Block reload/DevTools shortcuts in Kiosk mode.")
@click.option("--auto-update/--no-auto-update", "auto_update_enabled", default=None, help="Enable or disable signed auto-updater checks.")
@click.option("--updater-endpoint", "updater_endpoints", multiple=True, help="HTTPS updater manifest URL (repeatable).")
@click.option("--clear-updater-endpoints", is_flag=True, default=False, help="Clear configured updater manifest endpoints.")
@click.option("--updater-pubkey", default=None, help="Minisign public key string for signed updates.")
@click.option("--autostart/--no-autostart", "autostart_enabled", default=None, help="Enable or disable OS login autostart.")
@click.option("--scale-enabled/--no-scale-enabled", "scale_enabled", default=None, help="Enable or disable RS-232 digital scale.")
@click.option("--scale-port", default=None, help="Serial COM/tty port for digital scale.")
@click.option("--scale-baud-rate", type=int, default=None, help="Digital scale baud rate (300-921600).")
@click.option(
    "--scale-protocol",
    type=click.Choice(list(desktop_ops.VALID_SCALE_PROTOCOLS)),
    default=None,
    help="Digital scale protocol: auto, cas, toledo, or generic.",
)
@click.option(
    "--customer-display-mode",
    type=click.Choice(list(desktop_ops.VALID_CUSTOMER_DISPLAY_MODES)),
    default=None,
    help="Customer display mode: off, serial_vfd, or secondary_window.",
)
@click.option("--customer-display-port", default=None, help="Serial COM/tty port for VFD pole display.")
@click.option("--customer-display-baud-rate", type=int, default=None, help="VFD pole display baud rate (300-921600).")
@click.option(
    "--barcode-hid-mode",
    type=click.Choice(list(desktop_ops.VALID_BARCODE_HID_MODES)),
    default=None,
    help="Barcode scanner capture mode: wedge, serial, or raw_hid.",
)
@click.option("--barcode-serial-port", default=None, help="Serial COM/tty port for barcode scanner.")
@click.option("--barcode-baud-rate", type=int, default=None, help="Serial barcode scanner baud rate (300-921600).")
@click.option("--barcode-hid-vid-pid", default=None, help="Pinned USB HID scanner VID:PID (e.g. 05e0:1200).")
@click.pass_obj
def desktop_config_set(
    ctx: CliContext,
    server_url: str | None,
    low_spec_mode: str | None,
    printer_transport: str | None,
    printer_name: str | None,
    printer_tcp_host: str | None,
    printer_tcp_port: int | None,
    printer_serial_port: str | None,
    printer_baud_rate: int | None,
    kiosk_mode: bool | None,
    kiosk_always_on_top: bool | None,
    kiosk_hide_decorations: bool | None,
    kiosk_shortcut_guard: bool | None,
    auto_update_enabled: bool | None,
    updater_endpoints: tuple[str, ...],
    clear_updater_endpoints: bool,
    updater_pubkey: str | None,
    autostart_enabled: bool | None,
    scale_enabled: bool | None,
    scale_port: str | None,
    scale_baud_rate: int | None,
    scale_protocol: str | None,
    customer_display_mode: str | None,
    customer_display_port: str | None,
    customer_display_baud_rate: int | None,
    barcode_hid_mode: str | None,
    barcode_serial_port: str | None,
    barcode_baud_rate: int | None,
    barcode_hid_vid_pid: str | None,
) -> None:
    """Validate and atomically update local desktop-config.json."""
    patch: dict[str, Any] = {}
    if server_url is not None:
        patch["server_url"] = server_url
    if low_spec_mode is not None:
        patch["low_spec_mode"] = low_spec_mode
    if printer_transport is not None:
        patch["printer_transport"] = printer_transport
    if printer_name is not None:
        patch["printer_name"] = printer_name
    if printer_tcp_host is not None:
        patch["printer_tcp_host"] = printer_tcp_host
    if printer_tcp_port is not None:
        patch["printer_tcp_port"] = printer_tcp_port
    if printer_serial_port is not None:
        patch["printer_serial_port"] = printer_serial_port
    if printer_baud_rate is not None:
        patch["printer_baud_rate"] = printer_baud_rate
    if kiosk_mode is not None:
        patch["kiosk_mode"] = kiosk_mode
    if kiosk_always_on_top is not None:
        patch["kiosk_always_on_top"] = kiosk_always_on_top
    if kiosk_hide_decorations is not None:
        patch["kiosk_hide_decorations"] = kiosk_hide_decorations
    if kiosk_shortcut_guard is not None:
        patch["kiosk_shortcut_guard"] = kiosk_shortcut_guard
    if auto_update_enabled is not None:
        patch["auto_update_enabled"] = auto_update_enabled
    if clear_updater_endpoints:
        patch["updater_endpoints"] = []
    elif updater_endpoints:
        patch["updater_endpoints"] = list(updater_endpoints)
    if updater_pubkey is not None:
        patch["updater_pubkey"] = updater_pubkey
    if autostart_enabled is not None:
        patch["autostart_enabled"] = autostart_enabled
    if scale_enabled is not None:
        patch["scale_enabled"] = scale_enabled
    if scale_port is not None:
        patch["scale_port"] = scale_port
    if scale_baud_rate is not None:
        patch["scale_baud_rate"] = scale_baud_rate
    if scale_protocol is not None:
        patch["scale_protocol"] = scale_protocol
    if customer_display_mode is not None:
        patch["customer_display_mode"] = customer_display_mode
    if customer_display_port is not None:
        patch["customer_display_port"] = customer_display_port
    if customer_display_baud_rate is not None:
        patch["customer_display_baud_rate"] = customer_display_baud_rate
    if barcode_hid_mode is not None:
        patch["barcode_hid_mode"] = barcode_hid_mode
    if barcode_serial_port is not None:
        patch["barcode_serial_port"] = barcode_serial_port
    if barcode_baud_rate is not None:
        patch["barcode_baud_rate"] = barcode_baud_rate
    if barcode_hid_vid_pid is not None:
        patch["barcode_hid_vid_pid"] = barcode_hid_vid_pid
    if not patch:
        _handle_error(ctx, ValueError("Sertakan minimal satu opsi untuk diperbarui."))
    try:
        cfg_path = desktop_ops.default_desktop_config_path()
        cfg = desktop_ops.write_desktop_config(patch, cfg_path)
        _emit(
            ctx,
            {"config_path": str(cfg_path), "config": cfg},
            title="Perbarui Konfigurasi Desktop POS",
        )
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


# ── PLATFORM ADMIN GROUP ──────────────────────────────────────────────────────

@cli.group()
def platform() -> None:
    """Founder SaaS control plane (requires FAHINEX_PLATFORM_ADMIN_SECRET)."""


@platform.group("tenants")
def platform_tenants() -> None:
    """List, update, and recover tenant subscriptions across the platform."""


@platform_tenants.command("list")
@click.option("--admin-secret", default=None, envvar="FAHINEX_PLATFORM_ADMIN_SECRET", help="Platform admin bearer secret.")
@click.option("--search", default=None, help="Filter by store name, slug, or owner email.")
@click.option(
    "--status",
    type=click.Choice(list(platform_ops.VALID_FILTER_STATUSES)),
    default=None,
    help="Filter by evaluated subscription state.",
)
@click.pass_obj
def platform_tenants_list(
    ctx: CliContext,
    admin_secret: str | None,
    search: str | None,
    status: str | None,
) -> None:
    """List SaaS tenants with subscription summary, quotas, and MRR KPIs."""
    try:
        data = platform_ops.list_tenants(
            ctx.client,
            admin_secret=admin_secret,
            search=search,
            status=status,
        )
        rows = [
            [
                str(t.get("id", ""))[:8],
                str(t.get("name", "")),
                str(t.get("plan_tier", "")),
                str((t.get("subscription") or {}).get("state", t.get("status", ""))),
                f"{t.get('outlet_count', 0)}/{t.get('staff_count', 0)}",
                str((t.get("subscription") or {}).get("expires_at") or "—")[:10],
            ]
            for t in (data.get("tenants") or [])
        ]
        _emit_table(
            ctx,
            data,
            ["ID", "Toko", "Paket", "Status", "Out/Staf", "Batas"],
            rows,
            title="Daftar Tenant Fahinex SaaS",
        )
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@platform_tenants.command("update")
@click.argument("tenant_id")
@click.option("--admin-secret", default=None, envvar="FAHINEX_PLATFORM_ADMIN_SECRET", help="Platform admin bearer secret.")
@click.option("--plan-tier", type=click.Choice(list(platform_ops.VALID_PLAN_TIERS)), default=None, help="Target plan tier.")
@click.option("--status", type=click.Choice(list(platform_ops.VALID_TENANT_STATUSES)), default=None, help="Target tenant status.")
@click.option("--extend-days", type=int, default=None, help="Extend subscription by N days (1-730).")
@click.option("--grace-days", type=int, default=None, help="Grace period in days (0-30).")
@click.option("--billing-note", default=None, help="Internal billing note (max 500 chars).")
@click.option("--dry-run", is_flag=True, default=False, help="Preview PATCH payload without calling server.")
@click.pass_obj
def platform_tenants_update(
    ctx: CliContext,
    tenant_id: str,
    admin_secret: str | None,
    plan_tier: str | None,
    status: str | None,
    extend_days: int | None,
    grace_days: int | None,
    billing_note: str | None,
    dry_run: bool,
) -> None:
    """Update tenant plan, lifecycle status, subscription duration, or billing note."""
    try:
        data = platform_ops.update_tenant(
            ctx.client,
            tenant_id,
            admin_secret=admin_secret,
            plan_tier=plan_tier,
            status=status,
            extend_days=extend_days,
            grace_days=grace_days,
            billing_note=billing_note,
            dry_run=dry_run,
        )
        _emit(ctx, data, title="Pembaruan Tenant Platform")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


@platform_tenants.command("reset-link")
@click.argument("tenant_id")
@click.option("--admin-secret", default=None, envvar="FAHINEX_PLATFORM_ADMIN_SECRET", help="Platform admin bearer secret.")
@click.option("--dry-run", is_flag=True, default=False, help="Preview POST request without calling server.")
@click.pass_obj
def platform_tenants_reset_link(
    ctx: CliContext,
    tenant_id: str,
    admin_secret: str | None,
    dry_run: bool,
) -> None:
    """Issue a one-time password reset URL for a tenant's active owner."""
    try:
        data = platform_ops.create_owner_reset_link(
            ctx.client,
            tenant_id,
            admin_secret=admin_secret,
            dry_run=dry_run,
        )
        _emit(ctx, data, title="Link Reset Owner")
    except Exception as err:  # noqa: BLE001
        _handle_error(ctx, err)


def main() -> None:
    for stream in (sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if callable(reconfigure):
            try:
                reconfigure(encoding="utf-8", errors="replace")
            except OSError:
                pass
    cli(prog_name="cli-anything-fahinex")


if __name__ == "__main__":
    main()
