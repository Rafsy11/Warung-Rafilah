"""Financial accounting, net-profit, and consignment reporting operations."""

from __future__ import annotations

import csv
from datetime import datetime, timedelta, timezone
import os
from typing import Any

from cli_anything.fahinex.utils.api_backend import FahinexClient

WIB_TZ = timezone(timedelta(hours=7))
XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def today_wib_iso() -> str:
    """Return today's calendar date (YYYY-MM-DD) in Asia/Jakarta (UTC+07:00)."""
    return datetime.now(WIB_TZ).strftime("%Y-%m-%d")


def validate_not_future_wib_date(iso_date: str | None, label: str = "laporan") -> str | None:
    """Validate YYYY-MM-DD format and reject future WIB dates for historical reporting."""
    if iso_date is None:
        return None
    cleaned = iso_date.strip()
    if not cleaned:
        return None
    try:
        datetime.strptime(cleaned, "%Y-%m-%d")
    except ValueError as exc:
        raise ValueError(f"Format tanggal {label} harus YYYY-MM-DD (diterima: '{cleaned}').") from exc
    today = today_wib_iso()
    if cleaned > today:
        raise ValueError(f"Tanggal {label} ({cleaned}) tidak boleh melebihi hari ini ({today}).")
    return cleaned


def _validate_date_range(start_date: str | None, end_date: str | None) -> tuple[str | None, str | None]:
    valid_start = validate_not_future_wib_date(start_date, "mulai")
    valid_end = validate_not_future_wib_date(end_date, "akhir")
    if valid_start and valid_end and valid_end < valid_start:
        raise ValueError("end_date tidak boleh lebih awal dari start_date.")
    return valid_start, valid_end


def net_profit(
    client: FahinexClient,
    *,
    start_date: str | None = None,
    end_date: str | None = None,
) -> dict[str, Any]:
    """Fetch operational P&L and balance sheet snapshot via GET /api/reports/net-profit (owner-only)."""
    valid_start, valid_end = _validate_date_range(start_date, end_date)
    return client.get("/api/reports/net-profit", params={"startDate": valid_start, "endDate": valid_end})


def consignment_ledger(client: FahinexClient, *, summary: bool = True) -> dict[str, Any]:
    """Fetch consignment supplier summary or detailed logs via GET /api/consignment/ledger (owner-only)."""
    return client.get("/api/consignment/ledger", params={"summary": "true" if summary else "false"})


def export_net_profit_csv(
    client: FahinexClient,
    output_path: str,
    *,
    start_date: str | None = None,
    end_date: str | None = None,
) -> dict[str, Any]:
    """Fetch live P&L report from Fahinex POS and write an RFC 4180 UTF-8 BOM CSV."""
    report = net_profit(client, start_date=start_date, end_date=end_date)
    abs_path = os.path.abspath(output_path)
    os.makedirs(os.path.dirname(abs_path), exist_ok=True)

    balance = report.get("balance_sheet") or {}
    rows = [
        ["Komponen", "Nilai (IDR)"],
        ["Periode Mulai", report.get("startDate", "")],
        ["Periode Akhir", report.get("endDate", "")],
        ["Penjualan Kotor (Gross Revenue)", report.get("gross_revenue", 0)],
        ["Harga Pokok Penjualan (HPP)", report.get("total_cogs", 0)],
        ["Total Diskon", report.get("total_discounts", 0)],
        ["Laba Kotor (Gross Margin)", report.get("gross_margin", 0)],
        ["Beban Shrinkage", -float(report.get("shrinkage_loss", 0) or 0)],
        ["Setoran Konsinyasi (Arus Kas)", report.get("consignment_cost", 0)],
        ["Laba Bersih Operasional (Net Profit)", report.get("net_profit", 0)],
        ["Valuasi Persediaan Stok", balance.get("total_inventory_valuation", 0)],
        ["Estimasi Total Aset Toko", balance.get("total_store_wealth", 0)],
    ]

    with open(abs_path, "w", encoding="utf-8-sig", newline="") as f:
        writer = csv.writer(f)
        writer.writerows(rows)

    return {
        "ok": True,
        "output": abs_path,
        "file_size": os.path.getsize(abs_path),
        "startDate": report.get("startDate"),
        "endDate": report.get("endDate"),
        "net_profit": report.get("net_profit"),
    }


def export_daily_report_xlsx(
    client: FahinexClient,
    output_path: str,
    *,
    date: str | None = None,
) -> dict[str, Any]:
    """Download styled 4-sheet daily POS report workbook (.xlsx) from GET /api/exports/daily-report."""
    valid_date = validate_not_future_wib_date(date, "laporan harian")
    content, _ = client.get_bytes("/api/exports/daily-report", params={"date": valid_date}, accept=XLSX_MIME)
    if not content.startswith(b"PK\x03\x04"):
        raise ValueError("Respons server bukan file Excel (.xlsx) yang valid.")
    abs_path = os.path.abspath(output_path)
    os.makedirs(os.path.dirname(abs_path), exist_ok=True)
    with open(abs_path, "wb") as f:
        f.write(content)
    client.session.record_action(f"report export-daily-xlsx {valid_date or today_wib_iso()}")
    return {
        "ok": True,
        "output": abs_path,
        "format": "xlsx",
        "date": valid_date or today_wib_iso(),
        "file_size": os.path.getsize(abs_path),
    }


def export_financial_xlsx(
    client: FahinexClient,
    output_path: str,
    *,
    start_date: str | None = None,
    end_date: str | None = None,
) -> dict[str, Any]:
    """Download styled 3-sheet financial accounting workbook (.xlsx) from GET /api/exports/financial."""
    valid_start, valid_end = _validate_date_range(start_date, end_date)
    content, _ = client.get_bytes(
        "/api/exports/financial",
        params={"startDate": valid_start, "endDate": valid_end},
        accept=XLSX_MIME,
    )
    if not content.startswith(b"PK\x03\x04"):
        raise ValueError("Respons server bukan file Excel (.xlsx) yang valid.")
    abs_path = os.path.abspath(output_path)
    os.makedirs(os.path.dirname(abs_path), exist_ok=True)
    with open(abs_path, "wb") as f:
        f.write(content)
    client.session.record_action("report export-financial-xlsx")
    return {
        "ok": True,
        "output": abs_path,
        "format": "xlsx",
        "startDate": valid_start or today_wib_iso(),
        "endDate": valid_end or valid_start or today_wib_iso(),
        "file_size": os.path.getsize(abs_path),
    }
