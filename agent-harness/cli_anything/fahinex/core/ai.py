"""Velo AI operational command assistant client for Fahinex POS."""

from __future__ import annotations

from typing import Any

from cli_anything.fahinex.utils.api_backend import FahinexClient


def ask_velo(
    client: FahinexClient,
    prompt: str,
    *,
    confirmed: bool = False,
    confirmation_token: str | None = None,
    product_id: str | None = None,
    action: str | None = None,
    quantity: float | None = None,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Send an operational natural-language command or signed confirmation to POST /api/ai/command (owner-only)."""
    clean_prompt = prompt.strip()
    if not clean_prompt:
        raise ValueError("Prompt Velo AI tidak boleh kosong.")
    if confirmed and not (confirmation_token and confirmation_token.strip()):
        raise ValueError("Mode --confirmed wajib menyertakan --confirm-token HMAC dari respons sebelumnya.")

    payload: dict[str, Any] = {"prompt": clean_prompt}
    if confirmed:
        payload["confirmed"] = True
        payload["confirmationToken"] = confirmation_token.strip() if confirmation_token else ""
    if product_id:
        payload["productId"] = product_id.strip()
    if action:
        payload["action"] = action.strip()
    if quantity is not None:
        payload["quantity"] = quantity

    if dry_run:
        return {"dry_run": True, "method": "POST", "path": "/api/ai/command", "payload": payload}
    data, _ = client.post("/api/ai/command", json_body=payload)
    client.session.record_action("ai ask")
    return data
