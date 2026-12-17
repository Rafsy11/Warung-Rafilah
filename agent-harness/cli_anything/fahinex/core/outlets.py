"""Multi-outlet branch management, outlet switching, and tenant data export operations."""

from __future__ import annotations

import json
import os
from typing import Any

from cli_anything.fahinex.utils.api_backend import FahinexClient


def list_outlets(client: FahinexClient, *, include_inactive: bool = False) -> dict[str, Any]:
    """List outlets accessible within the authenticated tenant via GET /api/outlets."""
    params = {"include_inactive": "true"} if include_inactive else None
    return client.get("/api/outlets", params=params)


def create_outlet(
    client: FahinexClient,
    *,
    name: str,
    subtitle: str = "",
    address: str = "",
    phone: str = "",
    receipt_paper_width: int | None = None,
    split_payment_enabled: bool | None = None,
    transfer_payment_enabled: bool | None = None,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Create a new outlet branch inside the owner's tenant via POST /api/outlets."""
    body: dict[str, Any] = {"name": name.strip()}
    if subtitle.strip():
        body["subtitle"] = subtitle.strip()
    if address.strip():
        body["address"] = address.strip()
    if phone.strip():
        body["phone"] = phone.strip()
    if receipt_paper_width is not None:
        body["receipt_paper_width"] = receipt_paper_width
    if split_payment_enabled is not None:
        body["split_payment_enabled"] = split_payment_enabled
    if transfer_payment_enabled is not None:
        body["transfer_payment_enabled"] = transfer_payment_enabled

    if dry_run:
        return {"dry_run": True, "method": "POST", "path": "/api/outlets", "payload": body}
    data, _ = client.post("/api/outlets", json_body=body)
    client.session.record_action(f"outlet create {body['name']}")
    return data


def switch_outlet(client: FahinexClient, outlet_id: str) -> dict[str, Any]:
    """Switch active outlet via POST /api/auth/switch-outlet and persist the rotated cookie."""
    payload, cookies = client.post(
        "/api/auth/switch-outlet",
        json_body={"outlet_id": outlet_id.strip()},
        capture_cookie=True,
    )
    cookie_name = client.session.cookie_name
    token = cookies.get(cookie_name)
    if not token and cookies:
        cookie_name, token = next(iter(cookies.items()))

    updated_user = dict(client.session.user or {})
    if payload.get("outlet_id"):
        updated_user["outlet_id"] = payload["outlet_id"]
    if payload.get("outlet_name"):
        updated_user["outlet_name"] = payload["outlet_name"]
    if token:
        client.session.set_auth(cookie_name, token, updated_user)
    client.session.record_action(f"outlet switch {outlet_id.strip()}")
    return payload


def export_tenant_json(client: FahinexClient, output_path: str) -> dict[str, Any]:
    """Download a sanitized JSON snapshot of the owner's tenant data via GET /api/tenant/export."""
    snapshot = client.get("/api/tenant/export")
    abs_path = os.path.abspath(output_path)
    os.makedirs(os.path.dirname(abs_path), exist_ok=True)

    with open(abs_path, "w", encoding="utf-8") as fh:
        json.dump(snapshot, fh, indent=2, ensure_ascii=False)

    client.session.record_action("tenant export")
    return {
        "ok": True,
        "output": abs_path,
        "file_size": os.path.getsize(abs_path),
        "outlets": len(snapshot.get("outlets") or []),
        "products": len(snapshot.get("products") or []),
        "sales": len(snapshot.get("sales") or []),
    }
