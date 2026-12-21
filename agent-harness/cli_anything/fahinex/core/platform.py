"""Platform admin SaaS tenant & subscription control plane operations.

Authenticates exclusively with ``Authorization: Bearer <PLATFORM_ADMIN_SECRET>``
via ``FAHINEX_PLATFORM_ADMIN_SECRET`` or ``--admin-secret`` — never tenant cookies.
"""

from __future__ import annotations

import os
from typing import Any
from urllib.parse import quote

import httpx

from cli_anything.fahinex.utils.api_backend import (
    DEFAULT_TIMEOUT_SECONDS,
    FahinexApiError,
    FahinexClient,
    extract_error_payload,
)

VALID_PLAN_TIERS = ("starter", "pro", "enterprise")
VALID_TENANT_STATUSES = ("active", "trial", "suspended", "archived")
VALID_FILTER_STATUSES = ("all", "active", "trial", "grace", "expired", "suspended", "archived")
MIN_ADMIN_SECRET_LENGTH = 24
MIN_EXTEND_DAYS = 1
MAX_EXTEND_DAYS = 730
MIN_GRACE_DAYS = 0
MAX_GRACE_DAYS = 30
MAX_BILLING_NOTE_LENGTH = 500


def _resolve_admin_secret(admin_secret: str | None) -> str:
    """Resolve and validate the platform admin bearer secret from flag or env."""
    secret = (admin_secret if admin_secret is not None else os.environ.get("FAHINEX_PLATFORM_ADMIN_SECRET", "")).strip()
    if not secret:
        raise ValueError(
            "Platform admin secret belum diberikan. Set FAHINEX_PLATFORM_ADMIN_SECRET atau gunakan --admin-secret."
        )
    if len(secret) < MIN_ADMIN_SECRET_LENGTH:
        raise ValueError(
            f"Platform admin secret minimal {MIN_ADMIN_SECRET_LENGTH} karakter."
        )
    return secret


def _platform_request(
    client: FahinexClient,
    method: str,
    path: str,
    *,
    admin_secret: str | None = None,
    params: dict[str, Any] | None = None,
    json_body: Any = None,
) -> dict[str, Any]:
    """Execute a Bearer-authenticated request against /api/platform/* routes."""
    secret = _resolve_admin_secret(admin_secret)
    url = f"{client.session.base_url}{path if path.startswith('/') else '/' + path}"
    clean_params = {k: v for k, v in (params or {}).items() if v is not None and v != ""}
    timeout = getattr(client, "timeout", DEFAULT_TIMEOUT_SECONDS)
    transport = getattr(client, "_transport", None)

    try:
        with httpx.Client(
            timeout=timeout,
            transport=transport,
            follow_redirects=False,
        ) as http:
            response = http.request(
                method.upper(),
                url,
                params=clean_params or None,
                json=json_body,
                headers={
                    "Accept": "application/json",
                    "Authorization": f"Bearer {secret}",
                },
            )
    except httpx.TimeoutException as exc:
        raise FahinexApiError(
            f"Koneksi ke Fahinex POS ({client.session.base_url}) melebihi batas waktu ({timeout}s).",
            status_code=0,
            code="timeout",
        ) from exc
    except httpx.HTTPError as exc:
        raise FahinexApiError(
            f"Tidak dapat terhubung ke Fahinex POS di {client.session.base_url}. "
            "Pastikan server Next.js sedang aktif.",
            status_code=0,
            code="connection_error",
            details=str(exc),
        ) from exc

    payload: Any = None
    if response.content:
        try:
            payload = response.json()
        except ValueError:
            payload = {"raw_text": response.text[:500]}

    if response.status_code >= 400:
        code, msg, details = extract_error_payload(payload, response.status_code)
        raise FahinexApiError(msg, status_code=response.status_code, code=code, details=details)

    if isinstance(payload, dict):
        return payload
    return {"data": payload}


def list_tenants(
    client: FahinexClient,
    *,
    admin_secret: str | None = None,
    search: str | None = None,
    status: str | None = None,
) -> dict[str, Any]:
    """List SaaS tenants with subscription summary & KPIs via GET /api/platform/tenants."""
    clean_status = status.strip().lower() if status else None
    if clean_status and clean_status not in VALID_FILTER_STATUSES:
        raise ValueError(
            f"Status filter tidak valid: {clean_status}. Pilih dari: {', '.join(VALID_FILTER_STATUSES)}."
        )
    params: dict[str, Any] = {}
    if search and search.strip():
        params["search"] = search.strip()
    if clean_status and clean_status != "all":
        params["status"] = clean_status
    return _platform_request(
        client,
        "GET",
        "/api/platform/tenants",
        admin_secret=admin_secret,
        params=params or None,
    )


def update_tenant(
    client: FahinexClient,
    tenant_id: str,
    *,
    admin_secret: str | None = None,
    plan_tier: str | None = None,
    status: str | None = None,
    extend_days: int | None = None,
    grace_days: int | None = None,
    billing_note: str | None = None,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Update tenant plan, lifecycle status, subscription extension, grace period, or billing note."""
    clean_id = tenant_id.strip()
    if not clean_id:
        raise ValueError("tenant_id wajib diisi.")

    payload: dict[str, Any] = {}
    if plan_tier is not None:
        clean_tier = plan_tier.strip().lower()
        if clean_tier not in VALID_PLAN_TIERS:
            raise ValueError(f"plan_tier tidak valid: {clean_tier}. Pilih dari: {', '.join(VALID_PLAN_TIERS)}.")
        payload["plan_tier"] = clean_tier
    if status is not None:
        clean_status = status.strip().lower()
        if clean_status not in VALID_TENANT_STATUSES:
            raise ValueError(f"status tidak valid: {clean_status}. Pilih dari: {', '.join(VALID_TENANT_STATUSES)}.")
        payload["status"] = clean_status
    if extend_days is not None:
        if extend_days < MIN_EXTEND_DAYS or extend_days > MAX_EXTEND_DAYS:
            raise ValueError(f"extend_days harus di antara {MIN_EXTEND_DAYS} dan {MAX_EXTEND_DAYS}.")
        payload["extend_days"] = extend_days
    if grace_days is not None:
        if grace_days < MIN_GRACE_DAYS or grace_days > MAX_GRACE_DAYS:
            raise ValueError(f"grace_days harus di antara {MIN_GRACE_DAYS} dan {MAX_GRACE_DAYS}.")
        payload["grace_days"] = grace_days
    if billing_note is not None:
        if len(billing_note) > MAX_BILLING_NOTE_LENGTH:
            raise ValueError(f"billing_note maksimal {MAX_BILLING_NOTE_LENGTH} karakter.")
        payload["billing_note"] = billing_note

    if not payload:
        raise ValueError("Sertakan minimal satu field untuk diperbarui.")

    path = f"/api/platform/tenants/{quote(clean_id, safe='')}"
    if dry_run:
        return {"dry_run": True, "method": "PATCH", "path": path, "payload": payload}

    data = _platform_request(client, "PATCH", path, admin_secret=admin_secret, json_body=payload)
    client.session.record_action(f"platform tenants update {clean_id}")
    return data


def create_owner_reset_link(
    client: FahinexClient,
    tenant_id: str,
    *,
    admin_secret: str | None = None,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Issue a one-time password reset URL for the tenant's active owner."""
    clean_id = tenant_id.strip()
    if not clean_id:
        raise ValueError("tenant_id wajib diisi.")

    path = f"/api/platform/tenants/{quote(clean_id, safe='')}/reset-link"
    if dry_run:
        return {"dry_run": True, "method": "POST", "path": path, "payload": {}}

    data = _platform_request(client, "POST", path, admin_secret=admin_secret, json_body={})
    client.session.record_action(f"platform tenants reset-link {clean_id}")
    return data
