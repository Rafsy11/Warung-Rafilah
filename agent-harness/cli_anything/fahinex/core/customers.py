"""Customer registry and credit/debt ledger operations."""

from __future__ import annotations

from typing import Any

from cli_anything.fahinex.utils.api_backend import FahinexClient


def list_customers(client: FahinexClient, *, search: str | None = None) -> dict[str, Any]:
    """List active customers via GET /api/customers."""
    return client.get("/api/customers", params={"search": search})


def create_customer(
    client: FahinexClient,
    *,
    name: str,
    phone: str | None = None,
    address: str | None = None,
    credit_limit: float = 500_000,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Create a customer account via POST /api/customers (owner-only)."""
    body = {
        "name": name.strip(),
        "phone": phone.strip() if phone else "",
        "address": address.strip() if address else "",
        "credit_limit": credit_limit,
    }
    if dry_run:
        return {"dry_run": True, "method": "POST", "path": "/api/customers", "payload": body}
    data, _ = client.post("/api/customers", json_body=body)
    client.session.record_action(f"customer create {name.strip()}")
    return data


def customer_history(client: FahinexClient, customer_id: str) -> dict[str, Any]:
    """Fetch customer debt ledger and linked sales via GET /api/customers/[id]/history."""
    return client.get(f"/api/customers/{customer_id}/history")


def pay_debt(
    client: FahinexClient,
    *,
    customer_id: str,
    amount: float,
    payment_method: str = "cash",
    note: str = "Pembayaran hutang via CLI",
    dry_run: bool = False,
) -> dict[str, Any]:
    """Record a debt payment via POST /api/customers/[id]/pay-debt."""
    body = {
        "amount": amount,
        "payment_method": payment_method,
        "note": note,
    }
    if dry_run:
        return {"dry_run": True, "method": "POST", "path": f"/api/customers/{customer_id}/pay-debt", "payload": body}
    data, _ = client.post(f"/api/customers/{customer_id}/pay-debt", json_body=body)
    client.session.record_action(f"customer pay-debt {customer_id} amount={amount}")
    return data
