"""Loyalty Stamp CRM member and program configuration operations for Fahinex POS."""

from __future__ import annotations

from typing import Any
from urllib.parse import quote

from cli_anything.fahinex.utils.api_backend import FahinexClient


def _encode_customer_id(customer_id: str) -> str:
    return quote(str(customer_id).strip(), safe="")


def list_customers(
    client: FahinexClient,
    *,
    search: str | None = None,
    limit: int = 50,
) -> dict[str, Any]:
    """List or search active Loyalty Stamp members via GET /api/customers."""
    params: dict[str, Any] = {"limit": limit}
    if search and search.strip():
        params["search"] = search.strip()
    return client.get("/api/customers", params=params)


def get_customer(client: FahinexClient, customer_id: str) -> dict[str, Any]:
    """Fetch member profile and stamp ledger via GET /api/customers/[id]."""
    return client.get(f"/api/customers/{_encode_customer_id(customer_id)}")


def create_customer(
    client: FahinexClient,
    *,
    phone: str,
    name: str | None = None,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Enroll a new Loyalty Stamp member via POST /api/customers (non-bon)."""
    cleaned_phone = phone.strip()
    if len(cleaned_phone) < 7:
        raise ValueError("Nomor HP minimal 7 karakter.")
    payload: dict[str, Any] = {"phone": cleaned_phone}
    if name and name.strip():
        payload["name"] = name.strip()
    if dry_run:
        return {"dry_run": True, "method": "POST", "path": "/api/customers", "payload": payload}
    data, _ = client.post("/api/customers", json_body=payload)
    client.session.record_action(f"customer create {cleaned_phone}")
    return data


def update_customer(
    client: FahinexClient,
    customer_id: str,
    patch: dict[str, Any],
    *,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Update member profile or apply owner-only stamp delta via PATCH /api/customers/[id]."""
    if not patch:
        raise ValueError("Sertakan minimal satu field perubahan member.")
    if "stamp_delta" in patch:
        delta = int(patch["stamp_delta"])
        if delta < -50 or delta > 50 or delta == 0:
            raise ValueError("stamp_delta harus antara -50 dan 50 (tidak boleh 0).")
    encoded_id = _encode_customer_id(customer_id)
    if dry_run:
        return {
            "dry_run": True,
            "method": "PATCH",
            "path": f"/api/customers/{encoded_id}",
            "payload": patch,
        }
    data = client.patch(f"/api/customers/{encoded_id}", json_body=patch)
    client.session.record_action(f"customer update {customer_id}")
    return data


def delete_customer(
    client: FahinexClient,
    customer_id: str,
    *,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Soft-deactivate a loyalty member via DELETE /api/customers/[id] (owner-only)."""
    encoded_id = _encode_customer_id(customer_id)
    if dry_run:
        return {"dry_run": True, "method": "DELETE", "path": f"/api/customers/{encoded_id}"}
    data = client.delete(f"/api/customers/{encoded_id}")
    client.session.record_action(f"customer delete {customer_id}")
    return data


def get_loyalty_settings(client: FahinexClient) -> dict[str, Any]:
    """Read active tenant Loyalty Stamp program rules via GET /api/loyalty/settings."""
    return client.get("/api/loyalty/settings")


def update_loyalty_settings(
    client: FahinexClient,
    patch: dict[str, Any],
    *,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Update tenant Loyalty Stamp program rules via PATCH /api/loyalty/settings (owner-only)."""
    if not patch:
        raise ValueError("Sertakan minimal satu opsi aturan stempel untuk diperbarui.")
    if "stamps_target" in patch:
        target = int(patch["stamps_target"])
        if target < 2 or target > 50:
            raise ValueError("stamps_target harus antara 2 dan 50.")
    if "min_spend_per_stamp" in patch and float(patch["min_spend_per_stamp"]) < 0:
        raise ValueError("min_spend_per_stamp tidak boleh negatif.")
    if "reward_discount_amount" in patch and float(patch["reward_discount_amount"]) <= 0:
        raise ValueError("reward_discount_amount harus lebih besar dari 0.")
    if dry_run:
        return {
            "dry_run": True,
            "method": "PATCH",
            "path": "/api/loyalty/settings",
            "payload": patch,
        }
    data = client.patch("/api/loyalty/settings", json_body=patch)
    client.session.record_action("loyalty settings update")
    return data
