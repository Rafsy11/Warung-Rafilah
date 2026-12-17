"""Stock adjustment, movement audit, and conversion operations for Fahinex POS."""

from __future__ import annotations

from typing import Any

from cli_anything.fahinex.utils.api_backend import FahinexClient

VALID_MOVEMENT_TYPES = ("restock", "adjustment", "damaged", "expired", "stolen")


def adjust_stock(
    client: FahinexClient,
    *,
    product_id: str,
    movement_type: str,
    qty_change: float,
    note: str = "",
    dry_run: bool = False,
) -> dict[str, Any]:
    """Adjust inventory via POST /api/products/adjust-stock (owner-only)."""
    if movement_type not in VALID_MOVEMENT_TYPES:
        raise ValueError(f"movement_type harus salah satu dari: {', '.join(VALID_MOVEMENT_TYPES)}")
    body = {
        "productId": product_id,
        "movementType": movement_type,
        "qtyChange": qty_change,
        "note": note,
    }
    if dry_run:
        return {"dry_run": True, "method": "POST", "path": "/api/products/adjust-stock", "payload": body}
    data, _ = client.post("/api/products/adjust-stock", json_body=body)
    client.session.record_action(f"stock adjust {product_id} {movement_type} {qty_change}")
    return data


def list_movements(client: FahinexClient) -> dict[str, Any]:
    """List latest stock movement logs via GET /api/products/stock-movements (owner-only)."""
    return client.get("/api/products/stock-movements")


def convert_stock(
    client: FahinexClient,
    *,
    source_product_id: str,
    dest_product_id: str,
    source_qty: float,
    ratio: float,
    note: str = "",
    dry_run: bool = False,
) -> dict[str, Any]:
    """Convert bulk packaging into retail units via POST /api/products/convert-stock."""
    body = {
        "sourceProductId": source_product_id,
        "destProductId": dest_product_id,
        "sourceQty": source_qty,
        "ratio": ratio,
        "note": note,
    }
    if dry_run:
        return {"dry_run": True, "method": "POST", "path": "/api/products/convert-stock", "payload": body}
    data, _ = client.post("/api/products/convert-stock", json_body=body)
    client.session.record_action(f"stock convert {source_product_id}->{dest_product_id} x{source_qty}")
    return data


def shrinkage_summary(client: FahinexClient) -> dict[str, Any]:
    """Fetch shrinkage loss summary via GET /api/products/shrinkage-summary (owner-only)."""
    return client.get("/api/products/shrinkage-summary")
