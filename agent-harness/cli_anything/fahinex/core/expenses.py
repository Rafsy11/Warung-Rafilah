"""Operational Expense (OPEX) ledger operations for Fahinex POS."""

from __future__ import annotations

from typing import Any
from urllib.parse import quote

from cli_anything.fahinex.core.reports import validate_not_future_wib_date
from cli_anything.fahinex.utils.api_backend import FahinexClient

VALID_OPEX_CATEGORIES = (
    "listrik_air",
    "sewa",
    "gaji",
    "kemasan",
    "internet_telekom",
    "transportasi",
    "perawatan",
    "lainnya",
)
VALID_PAYMENT_SOURCES = ("cash", "transfer", "qris")


def list_expenses(
    client: FahinexClient,
    *,
    start_date: str | None = None,
    end_date: str | None = None,
) -> dict[str, Any]:
    """List operational expenses via GET /api/expenses (owner-only)."""
    s = validate_not_future_wib_date(start_date, "mulai pengeluaran")
    e = validate_not_future_wib_date(end_date, "akhir pengeluaran")
    params: dict[str, Any] = {}
    if s:
        params["startDate"] = s
    if e:
        params["endDate"] = e
    return client.get("/api/expenses", params=params or None)


def create_expense(
    client: FahinexClient,
    *,
    category: str,
    description: str,
    amount: float,
    expense_date: str | None = None,
    payment_source: str = "cash",
    dry_run: bool = False,
) -> dict[str, Any]:
    """Record a new operational expense via POST /api/expenses (owner-only)."""
    if category not in VALID_OPEX_CATEGORIES:
        raise ValueError(f"Kategori biaya tidak valid. Pilih salah satu dari: {', '.join(VALID_OPEX_CATEGORIES)}")
    if payment_source not in VALID_PAYMENT_SOURCES:
        raise ValueError(f"Sumber kas harus salah satu dari: {', '.join(VALID_PAYMENT_SOURCES)}")
    if len(description.strip()) < 2:
        raise ValueError("Keterangan pengeluaran minimal 2 karakter.")
    if amount <= 0:
        raise ValueError("Nominal pengeluaran harus lebih besar dari 0.")

    valid_date = validate_not_future_wib_date(expense_date, "pengeluaran")
    payload: dict[str, Any] = {
        "category": category,
        "description": description.strip(),
        "amount": round(float(amount), 2),
        "payment_source": payment_source,
    }
    if valid_date:
        payload["expense_date"] = valid_date

    if dry_run:
        return {"dry_run": True, "method": "POST", "path": "/api/expenses", "payload": payload}
    data, _ = client.post("/api/expenses", json_body=payload)
    client.session.record_action(f"expense create {category} amount={payload['amount']}")
    return data


def delete_expense(
    client: FahinexClient,
    expense_id: str,
    *,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Delete an operational expense entry via DELETE /api/expenses/[id] (owner-only)."""
    encoded_id = quote(str(expense_id).strip(), safe="")
    if dry_run:
        return {"dry_run": True, "method": "DELETE", "path": f"/api/expenses/{encoded_id}"}
    data = client.delete(f"/api/expenses/{encoded_id}")
    client.session.record_action(f"expense delete {expense_id}")
    return data
