"""Discount and promotional rule management for Fahinex POS."""

from __future__ import annotations

from typing import Any
from urllib.parse import quote

from cli_anything.fahinex.utils.api_backend import FahinexClient


def _encode_discount_id(discount_id: str) -> str:
    return quote(str(discount_id).strip(), safe="")

VALID_DISCOUNT_TYPES = ("global", "product")
VALID_VALUE_TYPES = ("fixed", "percentage")


def list_discounts(client: FahinexClient, *, active_only: bool = False) -> dict[str, Any]:
    """List discount rules via GET /api/discounts."""
    params = {"active": "true"} if active_only else None
    return client.get("/api/discounts", params=params)


def create_discount(
    client: FahinexClient,
    *,
    name: str,
    discount_type: str,
    value_type: str,
    discount_value: float,
    product_id: str | None = None,
    min_purchase_amount: float = 0,
    is_active: bool = True,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Create a global or product discount rule via POST /api/discounts (owner-only)."""
    if discount_type not in VALID_DISCOUNT_TYPES:
        raise ValueError(f"discount_type harus salah satu dari {VALID_DISCOUNT_TYPES}.")
    if value_type not in VALID_VALUE_TYPES:
        raise ValueError(f"value_type harus salah satu dari {VALID_VALUE_TYPES}.")
    if discount_value <= 0:
        raise ValueError("discount_value harus lebih besar dari 0.")
    if value_type == "percentage" and discount_value > 100:
        raise ValueError("Diskon persentase maksimal 100%.")
    if discount_type == "product" and not (product_id and product_id.strip()):
        raise ValueError("Diskon tipe 'product' wajib menyertakan --product-id.")

    payload: dict[str, Any] = {
        "name": name.strip(),
        "discount_type": discount_type,
        "value_type": value_type,
        "discount_value": discount_value,
        "product_id": product_id.strip() if discount_type == "product" and product_id else None,
        "min_purchase_amount": max(0.0, float(min_purchase_amount)),
        "is_active": is_active,
    }
    if dry_run:
        return {"dry_run": True, "method": "POST", "path": "/api/discounts", "payload": payload}
    data, _ = client.post("/api/discounts", json_body=payload)
    client.session.record_action(f"discount create {payload['name']}")
    return data


def update_discount(
    client: FahinexClient,
    discount_id: str,
    patch: dict[str, Any],
    *,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Update an existing discount rule via PUT /api/discounts/[id] (owner-only)."""
    if not patch:
        raise ValueError("Minimal satu field pembaruan diskon harus diberikan.")
    if "value_type" in patch and patch["value_type"] not in VALID_VALUE_TYPES:
        raise ValueError(f"value_type harus salah satu dari {VALID_VALUE_TYPES}.")
    if "discount_value" in patch and float(patch["discount_value"]) <= 0:
        raise ValueError("discount_value harus lebih besar dari 0.")
    encoded_id = _encode_discount_id(discount_id)
    if dry_run:
        return {
            "dry_run": True,
            "method": "PUT",
            "path": f"/api/discounts/{encoded_id}",
            "payload": patch,
        }
    data = client.put(f"/api/discounts/{encoded_id}", json_body=patch)
    client.session.record_action(f"discount update {discount_id}")
    return data


def delete_discount(
    client: FahinexClient,
    discount_id: str,
    *,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Delete a discount rule via DELETE /api/discounts/[id] (owner-only)."""
    encoded_id = _encode_discount_id(discount_id)
    if dry_run:
        return {"dry_run": True, "method": "DELETE", "path": f"/api/discounts/{encoded_id}"}
    data = client.delete(f"/api/discounts/{encoded_id}")
    client.session.record_action(f"discount delete {discount_id}")
    return data
