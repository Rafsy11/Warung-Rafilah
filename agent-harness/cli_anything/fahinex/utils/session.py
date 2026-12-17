"""Locked JSON session store for cli-anything-fahinex.

Persists base URL, authenticated cookie jar metadata, user profile,
and bounded command history using exclusive file locking on POSIX systems.
"""

from __future__ import annotations

import json
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

DEFAULT_BASE_URL = os.environ.get("FAHINEX_API_URL", "http://localhost:3000").rstrip("/")
DEFAULT_SESSION_PATH = str(Path.home() / ".cli-anything-fahinex" / "session.json")
MAX_HISTORY_ENTRIES = 100


def _locked_save_json(path: str, data: dict[str, Any], **dump_kwargs: Any) -> None:
    """Atomically write JSON with exclusive file locking without pre-lock truncation."""
    abs_path = os.path.abspath(path)
    os.makedirs(os.path.dirname(abs_path), exist_ok=True)
    try:
        f = open(abs_path, "r+", encoding="utf-8")
    except FileNotFoundError:
        f = open(abs_path, "w", encoding="utf-8")
        try:
            os.chmod(abs_path, 0o600)
        except OSError:
            pass

    with f:
        locked = False
        try:
            import fcntl

            fcntl.flock(f.fileno(), fcntl.LOCK_EX)
            locked = True
        except (ImportError, OSError):
            pass
        try:
            f.seek(0)
            f.truncate()
            json.dump(data, f, **dump_kwargs)
            f.flush()
        finally:
            if locked:
                try:
                    import fcntl

                    fcntl.flock(f.fileno(), fcntl.LOCK_UN)
                except (ImportError, OSError):
                    pass


class FahinexSession:
    """Persistent CLI session holding base URL, auth cookie, and recent action history."""

    def __init__(self, path: str | None = None, base_url: str | None = None) -> None:
        self.path = os.path.abspath(os.path.expanduser(path or DEFAULT_SESSION_PATH))
        self.data: dict[str, Any] = self._load()
        if base_url:
            self.data["base_url"] = base_url.rstrip("/")

    def _load(self) -> dict[str, Any]:
        default_data: dict[str, Any] = {
            "base_url": DEFAULT_BASE_URL,
            "cookie_name": os.environ.get("SESSION_COOKIE_NAME", "pos_session"),
            "session_token": None,
            "user": None,
            "updated_at": None,
            "history": [],
        }
        if not os.path.exists(self.path):
            return default_data
        try:
            with open(self.path, "r", encoding="utf-8") as f:
                loaded = json.load(f)
            if isinstance(loaded, dict):
                merged = {**default_data, **loaded}
                if not isinstance(merged.get("history"), list):
                    merged["history"] = []
                return merged
        except (OSError, json.JSONDecodeError):
            pass
        return default_data

    @property
    def base_url(self) -> str:
        return str(self.data.get("base_url") or DEFAULT_BASE_URL).rstrip("/")

    @base_url.setter
    def base_url(self, value: str) -> None:
        self.data["base_url"] = value.rstrip("/")

    @property
    def cookie_name(self) -> str:
        return str(self.data.get("cookie_name") or "pos_session")

    @property
    def session_token(self) -> str | None:
        token = self.data.get("session_token")
        return str(token) if token else None

    @property
    def user(self) -> dict[str, Any] | None:
        u = self.data.get("user")
        return u if isinstance(u, dict) else None

    def set_auth(self, cookie_name: str, token: str, user: dict[str, Any]) -> None:
        self.data["cookie_name"] = cookie_name
        self.data["session_token"] = token
        self.data["user"] = user
        self.save()

    def clear_auth(self) -> None:
        self.data["session_token"] = None
        self.data["user"] = None
        self.save()

    def record_action(self, command: str, status: str = "ok") -> None:
        history = list(self.data.get("history") or [])
        history.append(
            {
                "command": command,
                "status": status,
                "timestamp": datetime.now(timezone.utc).isoformat(),
            }
        )
        self.data["history"] = history[-MAX_HISTORY_ENTRIES:]
        self.save()

    def save(self) -> None:
        self.data["updated_at"] = datetime.now(timezone.utc).isoformat()
        _locked_save_json(self.path, self.data, indent=2, ensure_ascii=False)

    def public_summary(self) -> dict[str, Any]:
        return {
            "session_file": self.path,
            "base_url": self.base_url,
            "authenticated": bool(self.session_token),
            "user": self.user,
            "updated_at": self.data.get("updated_at"),
            "history_count": len(self.data.get("history") or []),
        }
