"""Cashier shift lifecycle and drawer cash monitoring operations."""

from __future__ import annotations

from typing import Any

from cli_anything.fahinex.utils.api_backend import FahinexClient


def active_shift(client: FahinexClient) -> dict[str, Any]:
    """Get caller's currently open cashier shift via GET /api/cashier-sessions/active."""
    return client.get("/api/cashier-sessions/active")


def open_shift(client: FahinexClient, *, starting_cash: float, dry_run: bool = False) -> dict[str, Any]:
    """Open a new cashier shift via POST /api/cashier-sessions/open."""
    body = {"startingCash": starting_cash}
    if dry_run:
        return {"dry_run": True, "method": "POST", "path": "/api/cashier-sessions/open", "payload": body}
    data, _ = client.post("/api/cashier-sessions/open", json_body=body)
    client.session.record_action(f"shift open starting_cash={starting_cash}")
    return data


def close_shift(
    client: FahinexClient,
    *,
    actual_cash: float,
    notes: str = "",
    dry_run: bool = False,
) -> dict[str, Any]:
    """Close the active cashier shift via POST /api/cashier-sessions/close."""
    body = {"actualCash": actual_cash, "notes": notes}
    if dry_run:
        return {"dry_run": True, "method": "POST", "path": "/api/cashier-sessions/close", "payload": body}
    data, _ = client.post("/api/cashier-sessions/close", json_body=body)
    client.session.record_action(f"shift close actual_cash={actual_cash}")
    return data


def cash_status(client: FahinexClient) -> dict[str, Any]:
    """Inspect real-time expected drawer cash via GET /api/cashier-sessions/cash-status."""
    return client.get("/api/cashier-sessions/cash-status")


def shift_history(client: FahinexClient) -> dict[str, Any]:
    """List shift history (owner sees all; cashier sees own shifts) via GET /api/cashier-sessions."""
    return client.get("/api/cashier-sessions")
