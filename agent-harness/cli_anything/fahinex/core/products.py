"""Product catalog and procurement operations for Fahinex POS."""

from __future__ import annotations

import csv
from datetime import datetime
import os
from typing import Any

from cli_anything.fahinex.utils.api_backend import FahinexClient

XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def _escape_csv_formula(value: Any) -> str:
    raw = "" if value is None else str(value)
    if raw and raw[0] in ("=", "+", "-", "@", "\t", "\r"):
        try:
            float(raw)
        except ValueError:
            return f"'{raw}"
    return raw


def list_products(client: FahinexClient, *, search: str | None = None, limit: int = 100) -> dict[str, Any]:
    """List active products via GET /api/products."""
    return client.get("/api/products", params={"search": search, "limit": limit})


def lookup_barcode(client: FahinexClient, barcode: str) -> dict[str, Any]:
    """Lookup a single active product by barcode via GET /api/products/lookup."""
    return client.get("/api/products/lookup", params={"barcode": barcode.strip()})


def create_product(
    client: FahinexClient,
    *,
    barcode: str,
    name: str,
    category: str = "Umum",
    unit: str = "pcs",
    cost_price: float = 0,
    sell_price: float = 0,
    stock_qty: int = 0,
    reorder_threshold: int = 5,
    nearest_expiry_date: str | None = None,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Create a product via POST /api/products (owner-only), supporting custom categories and expiry dates."""
    body: dict[str, Any] = {
        "barcode": barcode.strip(),
        "name": name.strip(),
        "category": category.strip() or "Umum",
        "unit": unit.strip() or "pcs",
        "cost_price": cost_price,
        "sell_price": sell_price,
        "stock_qty": stock_qty,
        "reorder_threshold": reorder_threshold,
    }
    if nearest_expiry_date is not None and nearest_expiry_date.strip():
        cleaned_exp = nearest_expiry_date.strip()
        try:
            datetime.strptime(cleaned_exp, "%Y-%m-%d")
        except ValueError as exc:
            raise ValueError("Format --expiry-date harus YYYY-MM-DD.") from exc
        body["nearest_expiry_date"] = cleaned_exp
    if dry_run:
        return {"dry_run": True, "method": "POST", "path": "/api/products", "payload": body}
    data, _ = client.post("/api/products", json_body=body)
    client.session.record_action(f"product create {barcode.strip()}")
    return data


def update_product(
    client: FahinexClient,
    product_id: str,
    patch: dict[str, Any],
    *,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Update product fields via PATCH /api/products/[id] (owner-only)."""
    if dry_run:
        return {"dry_run": True, "method": "PATCH", "path": f"/api/products/{product_id}", "payload": patch}
    data = client.patch(f"/api/products/{product_id}", json_body=patch)
    client.session.record_action(f"product update {product_id}")
    return data


def delete_product(client: FahinexClient, product_id: str, *, dry_run: bool = False) -> dict[str, Any]:
    """Soft-delete a product via DELETE /api/products/[id] (owner-only)."""
    if dry_run:
        return {"dry_run": True, "method": "DELETE", "path": f"/api/products/{product_id}"}
    data = client.delete(f"/api/products/{product_id}")
    client.session.record_action(f"product delete {product_id}")
    return data


def bulk_delete_products(
    client: FahinexClient,
    product_ids: list[str],
    *,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Batch soft-delete products via POST /api/products/bulk-delete (owner-only)."""
    body = {"ids": product_ids}
    if dry_run:
        return {"dry_run": True, "method": "POST", "path": "/api/products/bulk-delete", "payload": body}
    data, _ = client.post("/api/products/bulk-delete", json_body=body)
    client.session.record_action(f"product bulk-delete count={len(product_ids)}")
    return data


def expiring_soon(client: FahinexClient, *, days: int = 7) -> dict[str, Any]:
    """List products nearing expiry via GET /api/products/expiring-soon."""
    return client.get("/api/products/expiring-soon", params={"days": days})


def procurement_list(client: FahinexClient) -> dict[str, Any]:
    """List low-stock reorder suggestions via GET /api/products/procurement-list (owner-only)."""
    return client.get("/api/products/procurement-list")


def export_products_csv(
    client: FahinexClient,
    output_path: str,
    *,
    search: str | None = None,
    limit: int = 1000,
) -> dict[str, Any]:
    """Fetch live catalog from Fahinex POS and export RFC 4180 UTF-8 BOM CSV."""
    data = list_products(client, search=search, limit=limit)
    items = data.get("items") or []
    abs_path = os.path.abspath(output_path)
    os.makedirs(os.path.dirname(abs_path), exist_ok=True)

    headers = [
        "barcode",
        "name",
        "category",
        "unit",
        "cost_price",
        "sell_price",
        "stock_qty",
        "effective_stock",
        "reorder_threshold",
    ]
    with open(abs_path, "w", encoding="utf-8-sig", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(headers)
        for item in items:
            writer.writerow(
                [
                    _escape_csv_formula(item.get("barcode", "")),
                    _escape_csv_formula(item.get("name", "")),
                    _escape_csv_formula(item.get("category", "")),
                    _escape_csv_formula(item.get("unit", "")),
                    item.get("cost_price", ""),
                    item.get("sell_price", ""),
                    item.get("stock_qty", ""),
                    item.get("effective_stock", item.get("stock_qty", "")),
                    item.get("reorder_threshold", ""),
                ]
            )

    file_size = os.path.getsize(abs_path)
    return {
        "ok": True,
        "output": abs_path,
        "rows_exported": len(items),
        "file_size": file_size,
    }


def export_products_xlsx(client: FahinexClient, output_path: str) -> dict[str, Any]:
    """Download styled multi-sheet catalog workbook (.xlsx) from GET /api/exports/products (owner-only)."""
    content, _ = client.get_bytes("/api/exports/products", accept=XLSX_MIME)
    if not content.startswith(b"PK\x03\x04"):
        raise ValueError("Respons server bukan file Excel (.xlsx) yang valid.")
    abs_path = os.path.abspath(output_path)
    os.makedirs(os.path.dirname(abs_path), exist_ok=True)
    with open(abs_path, "wb") as f:
        f.write(content)
    client.session.record_action(f"product export-xlsx {os.path.basename(abs_path)}")
    return {
        "ok": True,
        "output": abs_path,
        "format": "xlsx",
        "file_size": os.path.getsize(abs_path),
    }
