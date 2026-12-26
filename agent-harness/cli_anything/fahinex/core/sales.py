"""Sales, checkout, cancellation, and daily performance operations for Fahinex POS."""

from __future__ import annotations

import uuid
from typing import Any
from urllib.parse import quote

from cli_anything.fahinex.core.reports import validate_not_future_wib_date
from cli_anything.fahinex.utils.api_backend import FahinexClient


def list_sales(client: FahinexClient, *, date: str | None = None, limit: int = 50) -> dict[str, Any]:
    """List completed sales via GET /api/sales."""
    return client.get("/api/sales", params={"date": date, "limit": limit})


def get_sale(client: FahinexClient, sale_id: str) -> dict[str, Any]:
    """Get sale detail and receipt snapshot via GET /api/sales/[id]."""
    return client.get(f"/api/sales/{quote(str(sale_id).strip(), safe='')}")


def daily_summary(client: FahinexClient, *, date: str | None = None) -> dict[str, Any]:
    """Get daily revenue/margin summary via GET /api/sales/daily-summary."""
    valid_date = validate_not_future_wib_date(date, "ringkasan harian")
    return client.get("/api/sales/daily-summary", params={"date": valid_date})


def product_performance(client: FahinexClient, *, date: str | None = None) -> dict[str, Any]:
    """Get per-product revenue/margin performance via GET /api/sales/product-performance (owner-only)."""
    valid_date = validate_not_future_wib_date(date, "kinerja produk")
    return client.get("/api/sales/product-performance", params={"date": valid_date})


VALID_PAYMENT_METHODS = ("CASH", "QRIS", "TRANSFER", "SPLIT")


def checkout_sale(
    client: FahinexClient,
    *,
    items: list[dict[str, Any]],
    payment_method: str,
    payment_received: float,
    discount: float = 0,
    split_cash_amount: float | None = None,
    split_qris_amount: float | None = None,
    customer_id: str | None = None,
    redeem_loyalty_reward: bool = False,
    checkout_key: str | None = None,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Submit a retail POS checkout (catalog or manual items) via POST /api/sales."""
    method = payment_method.upper()
    if method not in VALID_PAYMENT_METHODS:
        raise ValueError(f"Unsupported payment_method '{payment_method}'. Allowed: {', '.join(VALID_PAYMENT_METHODS)}")

    total_amount = round(sum(float(i["subtotal"]) for i in items), 2)
    payable = max(0.0, round(total_amount - discount, 2))
    change_given = round(max(0.0, payment_received - payable), 2) if method in ("CASH", "QRIS") else 0.0

    body: dict[str, Any] = {
        "checkout_key": checkout_key or str(uuid.uuid4()),
        "total_amount": total_amount,
        "discount": discount,
        "payment_method": method,
        "payment_received": split_cash_amount if method == "SPLIT" else payment_received,
        "change_given": change_given,
        "items": items,
    }
    if method == "SPLIT":
        body["split_cash_amount"] = split_cash_amount
        body["split_qris_amount"] = split_qris_amount
    if customer_id:
        body["customer_id"] = customer_id
    if redeem_loyalty_reward:
        body["redeem_loyalty_reward"] = True

    if dry_run:
        return {"dry_run": True, "method": "POST", "path": "/api/sales", "payload": body}
    data, _ = client.post("/api/sales", json_body=body)
    client.session.record_action(f"sales checkout {method} total={payable}")
    return data


def cancel_sale(client: FahinexClient, sale_id: str, *, dry_run: bool = False) -> dict[str, Any]:
    """Cancel a pending sale and restore stock via POST /api/sales/cancel."""
    body = {"saleId": sale_id}
    if dry_run:
        return {"dry_run": True, "method": "POST", "path": "/api/sales/cancel", "payload": body}
    data, _ = client.post("/api/sales/cancel", json_body=body)
    client.session.record_action(f"sales cancel {sale_id}")
    return data


def confirm_manual(client: FahinexClient, sale_id: str, *, dry_run: bool = False) -> dict[str, Any]:
    """Manually confirm a pending QRIS/SPLIT sale via POST /api/sales/confirm-manual."""
    body = {"saleId": sale_id}
    if dry_run:
        return {"dry_run": True, "method": "POST", "path": "/api/sales/confirm-manual", "payload": body}
    data, _ = client.post("/api/sales/confirm-manual", json_body=body)
    client.session.record_action(f"sales confirm-manual {sale_id}")
    return data
