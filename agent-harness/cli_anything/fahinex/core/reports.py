"""Financial accounting, net-profit, and consignment reporting operations."""

from __future__ import annotations

import csv
import os
from typing import Any

from cli_anything.fahinex.utils.api_backend import FahinexClient


def net_profit(
    client: FahinexClient,
    *,
    start_date: str | None = None,
    end_date: str | None = None,
) -> dict[str, Any]:
    """Fetch operational P&L and balance sheet snapshot via GET /api/reports/net-profit (owner-only)."""
    return client.get("/api/reports/net-profit", params={"startDate": start_date, "endDate": end_date})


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
        ["Total Piutang Pelanggan", balance.get("total_receivable", 0)],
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
