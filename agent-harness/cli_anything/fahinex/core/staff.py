"""Staff account, role (`owner`/`cashier`/`warehouse`), and branch assignment operations."""

from __future__ import annotations

from typing import Any
from urllib.parse import quote

from cli_anything.fahinex.utils.api_backend import FahinexClient

VALID_STAFF_ROLES = ("owner", "cashier", "warehouse")


def list_staff(client: FahinexClient) -> dict[str, Any]:
    """List all staff accounts and their branch placements in the active tenant (owner-only)."""
    return client.get("/api/staff")


def create_staff(
    client: FahinexClient,
    *,
    username: str,
    full_name: str,
    role: str,
    pin: str,
    outlet_id: str | None = None,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Create a staff account scoped to a specific branch (owner-only)."""
    if role not in VALID_STAFF_ROLES:
        raise ValueError(f"Role tidak didukung: {role}. Gunakan salah satu dari {VALID_STAFF_ROLES}.")
    if role != "owner" and not (outlet_id and outlet_id.strip()):
        raise ValueError("Akun cashier dan warehouse wajib menyertakan --outlet-id cabang penempatan.")

    payload: dict[str, Any] = {
        "username": username.strip().lower(),
        "full_name": full_name.strip(),
        "role": role,
        "pin": pin,
        "outlet_id": outlet_id.strip() if outlet_id and outlet_id.strip() else None,
    }
    if dry_run:
        return {"dry_run": True, "method": "POST", "path": "/api/staff", "payload": payload}
    data, _ = client.post("/api/staff", json_body=payload)
    client.session.record_action(f"staff create {payload['username']}")
    return data


def update_staff(
    client: FahinexClient,
    staff_id: str,
    patch: dict[str, Any],
    *,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Update staff profile, role, active status, PIN, or branch assignment (owner-only)."""
    if not patch:
        raise ValueError("Minimal satu field pembaruan karyawan harus diberikan.")
    if "role" in patch and patch["role"] not in VALID_STAFF_ROLES:
        raise ValueError(f"Role tidak didukung: {patch['role']}. Gunakan salah satu dari {VALID_STAFF_ROLES}.")
    encoded_id = quote(str(staff_id).strip(), safe="")
    if dry_run:
        return {
            "dry_run": True,
            "method": "PATCH",
            "path": f"/api/staff/{encoded_id}",
            "payload": patch,
        }
    data = client.patch(f"/api/staff/{encoded_id}", json_body=patch)
    client.session.record_action(f"staff update {staff_id}")
    return data
