"""Locked JSON session store for cli-anything-fahinex.

Persists base URL, authenticated cookie jar metadata, user profile,
and bounded command history using exclusive file locking on POSIX systems.
"""

from __future__ import annotations

import ipaddress
import json
import os
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

DEFAULT_BASE_URL = os.environ.get("FAHINEX_API_URL", "http://localhost:3000").rstrip("/")
DEFAULT_SESSION_PATH = str(Path.home() / ".cli-anything-fahinex" / "session.json")
MAX_HISTORY_ENTRIES = 100
_SENSITIVE_ARG_RE = re.compile(
    r"(--(?:password|pin|admin-secret|token|secret)(?:=|\s+))(\S+)",
    re.IGNORECASE,
)


def extract_origin(url: str) -> str:
    """Return normalized ``scheme://host[:port]`` origin string for a validated URL."""
    parsed = urlparse(url.strip())
    scheme = parsed.scheme.lower()
    host = (parsed.hostname or "").lower()
    if ":" in host and not host.startswith("["):
        host = f"[{host}]"
    port = parsed.port
    default_port = 443 if scheme == "https" else 80 if scheme == "http" else None
    if port is not None and port != default_port:
        return f"{scheme}://{host}:{port}"
    return f"{scheme}://{host}"


def validate_base_url(url: str) -> str:
    """Validate API base URL: require HTTPS except loopback/RFC1918 LAN HTTP."""
    cleaned = url.strip().rstrip("/")
    if not cleaned:
        raise ValueError("URL API Fahinex tidak boleh kosong.")
    parsed = urlparse(cleaned)
    scheme = parsed.scheme.lower()
    host = parsed.hostname
    if not host:
        raise ValueError("URL API Fahinex harus menyertakan host yang valid.")
    if parsed.username or parsed.password:
        raise ValueError("URL API Fahinex tidak boleh menyertakan kredensial login.")

    if scheme == "https":
        return cleaned
    if scheme == "http":
        if os.environ.get("FAHINEX_ALLOW_INSECURE_HTTP") == "1":
            return cleaned
        host_lower = host.lower()
        if host_lower == "localhost":
            return cleaned
        try:
            ip = ipaddress.ip_address(host_lower)
            if ip.is_loopback or (isinstance(ip, ipaddress.IPv4Address) and ip.is_private):
                return cleaned
        except ValueError:
            pass
        raise ValueError(
            "URL HTTP tidak terenkripsi ditolak untuk host non-lokal. "
            "Gunakan https:// atau alamat loopback/LAN privat (RFC1918)."
        )
    raise ValueError(f"Skema URL '{scheme}' tidak didukung. Gunakan https:// atau http:// lokal.")


def _redact_command_history(command: str) -> str:
    """Mask sensitive CLI flag values before persisting command history."""
    return _SENSITIVE_ARG_RE.sub(r"\1[REDACTED]", command)


def _locked_save_json(path: str, data: dict[str, Any], **dump_kwargs: Any) -> None:
    """Atomically write JSON with 0600 permissions and exclusive POSIX file locking."""
    abs_path = os.path.abspath(path)
    parent = os.path.dirname(abs_path)
    os.makedirs(parent, mode=0o700, exist_ok=True)
    try:
        os.chmod(parent, 0o700)
    except OSError:
        pass

    flags = os.O_RDWR | os.O_CREAT
    if hasattr(os, "O_NOFOLLOW"):
        flags |= os.O_NOFOLLOW
    fd = os.open(abs_path, flags, 0o600)
    try:
        os.chmod(abs_path, 0o600)
    except OSError:
        pass

    with os.fdopen(fd, "r+", encoding="utf-8") as f:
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
    """Persistent CLI session holding base URL, origin-bound auth cookie, and history."""

    def __init__(self, path: str | None = None, base_url: str | None = None) -> None:
        self.path = os.path.abspath(os.path.expanduser(path or DEFAULT_SESSION_PATH))
        self.data: dict[str, Any] = self._load()
        self._base_url_overridden = False
        if base_url:
            self.data["base_url"] = validate_base_url(base_url)
            self._base_url_overridden = True
        else:
            self.data["base_url"] = validate_base_url(str(self.data.get("base_url") or DEFAULT_BASE_URL))

    def _load(self) -> dict[str, Any]:
        default_data: dict[str, Any] = {
            "base_url": DEFAULT_BASE_URL,
            "auth_base_url": None,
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
        self.data["base_url"] = validate_base_url(value)
        self._base_url_overridden = True

    @property
    def auth_base_url(self) -> str | None:
        val = self.data.get("auth_base_url")
        return str(val) if val else None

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

    def auth_origin_matches(self) -> bool:
        """Return True only when the stored session cookie belongs to the current base URL origin."""
        if not self.session_token:
            return False
        saved_origin = self.auth_base_url
        if not saved_origin:
            # Legacy session files without auth_base_url may only be used on the exact stored base_url.
            return not self._base_url_overridden
        return saved_origin == extract_origin(self.base_url)

    def set_auth(self, cookie_name: str, token: str, user: dict[str, Any]) -> None:
        self.data["cookie_name"] = cookie_name
        self.data["session_token"] = token
        self.data["auth_base_url"] = extract_origin(self.base_url)
        self.data["user"] = user
        self.save()

    def clear_auth(self) -> None:
        self.data["session_token"] = None
        self.data["auth_base_url"] = None
        self.data["user"] = None
        self.save()

    def record_action(self, command: str, status: str = "ok") -> None:
        history = list(self.data.get("history") or [])
        history.append(
            {
                "command": _redact_command_history(command),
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
            "auth_base_url": self.auth_base_url,
            "authenticated": bool(self.session_token),
            "user": self.user,
            "updated_at": self.data.get("updated_at"),
            "history_count": len(self.data.get("history") or []),
        }
