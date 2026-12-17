"""Store settings and operational health check operations."""

from __future__ import annotations

from typing import Any

from cli_anything.fahinex.utils.api_backend import FahinexClient


def health_check(client: FahinexClient) -> dict[str, Any]:
    """Check backend database & schema migration readiness via GET /api/health."""
    return client.get("/api/health")


def get_public_settings(client: FahinexClient) -> dict[str, Any]:
    """Fetch public store branding via GET /api/store-settings/public."""
    return client.get("/api/store-settings/public")


def get_settings(client: FahinexClient) -> dict[str, Any]:
    """Fetch authenticated store profile & printer preferences via GET /api/store-settings."""
    return client.get("/api/store-settings")


def update_settings(
    client: FahinexClient,
    patch: dict[str, Any],
    *,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Update store profile settings via PATCH /api/store-settings (owner-only)."""
    if dry_run:
        return {"dry_run": True, "method": "PATCH", "path": "/api/store-settings", "payload": patch}
    data = client.patch("/api/store-settings", json_body=patch)
    client.session.record_action("settings update")
    return data
