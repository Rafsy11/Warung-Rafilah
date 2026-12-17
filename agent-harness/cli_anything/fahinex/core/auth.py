"""Authentication domain operations for Fahinex POS."""

from __future__ import annotations

from typing import Any

from cli_anything.fahinex.utils.api_backend import FahinexClient


def login(
    client: FahinexClient,
    username: str,
    pin: str,
    *,
    remember_me: bool = True,
) -> dict[str, Any]:
    """Authenticate against POST /api/auth/login and persist the signed session cookie."""
    payload, cookies = client.post(
        "/api/auth/login",
        json_body={
            "username": username.strip(),
            "pin": pin,
            "rememberMe": remember_me,
        },
        capture_cookie=True,
    )
    user = payload.get("user") if isinstance(payload.get("user"), dict) else {}
    cookie_name = client.session.cookie_name
    token = cookies.get(cookie_name)
    if not token and cookies:
        cookie_name, token = next(iter(cookies.items()))
    if token:
        client.session.set_auth(cookie_name, token, user)
    client.session.record_action(f"auth login {username.strip()}")
    return {
        "ok": True,
        "authenticated": bool(token),
        "user": user,
        "base_url": client.session.base_url,
    }


def logout(client: FahinexClient) -> dict[str, Any]:
    """Invalidate the server session via POST /api/auth/logout and clear local cookie state."""
    try:
        client.post("/api/auth/logout")
    finally:
        client.session.clear_auth()
        client.session.record_action("auth logout")
    return {"ok": True, "authenticated": False}


def whoami(client: FahinexClient) -> dict[str, Any]:
    """Verify the active session via GET /api/auth/me."""
    data = client.get("/api/auth/me")
    return {"ok": True, "user": data, "base_url": client.session.base_url}
