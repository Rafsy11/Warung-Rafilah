"""Native Tauri v2 desktop configuration and toolchain diagnostics."""

from __future__ import annotations

import ipaddress
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

APP_IDENTIFIER = "com.fahinex.pos"
CONFIG_FILENAME = "desktop-config.json"
CONFIG_DIR_ENV_VAR = "FAHINEX_DESKTOP_CONFIG_DIR"

VALID_LOW_SPEC_MODES = ("auto", "on", "off")
VALID_PRINTER_TRANSPORTS = ("spooler", "tcp", "serial")
VALID_SCALE_PROTOCOLS = ("auto", "cas", "toledo", "generic")
VALID_CUSTOMER_DISPLAY_MODES = ("off", "serial_vfd", "secondary_window")
VALID_BARCODE_HID_MODES = ("wedge", "serial", "raw_hid")

MIN_TCP_PORT = 1
MAX_TCP_PORT = 65535
MIN_BAUD_RATE = 300
MAX_BAUD_RATE = 921600
TOOL_PROBE_TIMEOUT_SECONDS = 5

LINUX_REQUIRED_APT_PACKAGES = (
    "libwebkit2gtk-4.1-dev",
    "libappindicator3-dev",
    "librsvg2-dev",
    "patchelf",
    "xdg-utils",
    "libcups2-dev",
    "libudev-dev",
)

_WEBVIEW2_CLIENT_GUID = "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
_RFC1918_NETWORKS = (
    ipaddress.IPv4Network("10.0.0.0/8"),
    ipaddress.IPv4Network("172.16.0.0/12"),
    ipaddress.IPv4Network("192.168.0.0/16"),
)

DEFAULT_DESKTOP_CONFIG: dict[str, Any] = {
    "server_url": "http://localhost:3000",
    "low_spec_mode": "auto",
    "printer_transport": "spooler",
    "printer_name": "",
    "printer_tcp_host": "",
    "printer_tcp_port": 9100,
    "printer_serial_port": "",
    "printer_baud_rate": 9600,
    "kiosk_mode": False,
    "kiosk_always_on_top": False,
    "kiosk_hide_decorations": False,
    "kiosk_shortcut_guard": True,
    "auto_update_enabled": True,
    "updater_endpoints": [],
    "updater_pubkey": "",
    "autostart_enabled": False,
    "scale_enabled": False,
    "scale_port": "",
    "scale_baud_rate": 9600,
    "scale_protocol": "auto",
    "customer_display_mode": "off",
    "customer_display_port": "",
    "customer_display_baud_rate": 9600,
    "barcode_hid_mode": "wedge",
    "barcode_serial_port": "",
    "barcode_baud_rate": 9600,
    "barcode_hid_vid_pid": "",
}

_CONFIG_KEYS = frozenset(DEFAULT_DESKTOP_CONFIG.keys())
_BOOL_CONFIG_KEYS = (
    "kiosk_mode",
    "kiosk_always_on_top",
    "kiosk_hide_decorations",
    "kiosk_shortcut_guard",
    "auto_update_enabled",
    "autostart_enabled",
    "scale_enabled",
)
_BAUD_RATE_FIELDS = (
    "printer_baud_rate",
    "scale_baud_rate",
    "customer_display_baud_rate",
    "barcode_baud_rate",
)


def default_desktop_config_path() -> Path:
    """Resolve the OS-standard ``desktop-config.json`` path for ``com.fahinex.pos``.

    Honors the ``FAHINEX_DESKTOP_CONFIG_DIR`` environment variable override so
    automated tests and portable setups remain isolated from the host config.

    Returns:
        Absolute path to ``desktop-config.json``.

    Example:
        >>> path = default_desktop_config_path()
        >>> path.name
        'desktop-config.json'
    """
    override_dir = os.environ.get(CONFIG_DIR_ENV_VAR, "").strip()
    if override_dir:
        return Path(override_dir).expanduser() / CONFIG_FILENAME

    if sys.platform == "win32":
        appdata = os.environ.get("APPDATA", "").strip()
        base = Path(appdata) if appdata else Path.home() / "AppData" / "Roaming"
        return base / APP_IDENTIFIER / CONFIG_FILENAME

    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / APP_IDENTIFIER / CONFIG_FILENAME

    xdg_config = os.environ.get("XDG_CONFIG_HOME", "").strip()
    base = Path(xdg_config) if xdg_config else Path.home() / ".config"
    return base / APP_IDENTIFIER / CONFIG_FILENAME


def _is_allowed_http_host(hostname: str) -> bool:
    """Return True if ``hostname`` is loopback or RFC1918 private LAN IPv4."""
    lower = hostname.lower()
    if lower == "localhost":
        return True
    try:
        ip = ipaddress.ip_address(lower)
    except ValueError:
        return False
    if isinstance(ip, ipaddress.IPv6Address):
        return ip == ipaddress.IPv6Address("::1")
    if ip == ipaddress.IPv4Address("127.0.0.1"):
        return True
    return any(ip in net for net in _RFC1918_NETWORKS)


def validate_server_url(url: str) -> str:
    """Validate and normalize a Fahinex POS server URL for the desktop shell.

    Strips trailing slashes. Remote hostnames MUST use ``https://``. Plain
    ``http://`` is allowed only for ``localhost``, ``127.0.0.1``, ``::1``, or
    RFC1918 private LAN IPv4 addresses (``10.x``, ``172.16-31.x``, ``192.168.x``).

    Args:
        url: Candidate server base URL.

    Returns:
        Normalized URL string without trailing ``/``.

    Raises:
        ValueError: If the URL is empty, malformed, uses an unsupported scheme,
            or uses plain ``http://`` for a non-local/non-LAN host.

    Example:
        >>> validate_server_url("https://app.fahinex.com/")
        'https://app.fahinex.com'
    """
    if not isinstance(url, str):
        raise ValueError("server_url harus berupa string.")
    cleaned = url.strip().rstrip("/")
    if not cleaned:
        raise ValueError("server_url tidak boleh kosong.")

    parsed = urlparse(cleaned)
    scheme = parsed.scheme.lower()
    if scheme not in ("http", "https"):
        raise ValueError("server_url harus menggunakan skema http:// atau https://.")

    if parsed.username is not None or parsed.password is not None or "@" in (parsed.netloc or ""):
        raise ValueError("server_url tidak boleh menyertakan kredensial login.")

    hostname = parsed.hostname
    if not hostname:
        raise ValueError("server_url harus menyertakan hostname yang valid.")

    # Trigger port validation explicitly (raises ValueError for out-of-range/invalid ports).
    try:
        port = parsed.port
    except ValueError as exc:
        raise ValueError("Port pada server_url tidak valid.") from exc
    if port is not None and not (MIN_TCP_PORT <= port <= MAX_TCP_PORT):
        raise ValueError(f"Port pada server_url harus di antara {MIN_TCP_PORT} dan {MAX_TCP_PORT}.")

    if scheme == "http" and not _is_allowed_http_host(hostname):
        raise ValueError(
            f"URL remote '{cleaned}' wajib menggunakan https://. "
            "Skema http:// hanya diizinkan untuk localhost, 127.0.0.1, ::1, atau IP LAN privat RFC1918."
        )

    return cleaned


def _resolve_target_path(path: str | Path | None) -> Path:
    return Path(path).expanduser() if path is not None else default_desktop_config_path()


def _validate_int_range(name: str, value: Any, low: int, high: int) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError(f"{name} harus berupa bilangan bulat.")
    if value < low or value > high:
        raise ValueError(f"{name} harus berada di antara {low} dan {high}.")
    return value


def _clone_default_config() -> dict[str, Any]:
    cfg = dict(DEFAULT_DESKTOP_CONFIG)
    cfg["updater_endpoints"] = list(DEFAULT_DESKTOP_CONFIG["updater_endpoints"])
    return cfg


def validate_updater_endpoint(url: str) -> str:
    """Validate and normalize an updater manifest endpoint URL.

    Remote updater endpoints MUST use ``https://`` and MUST NOT contain embedded
    ``user:pass@`` credentials. Loopback ``http://`` is allowed for local testing.
    """
    if not isinstance(url, str):
        raise ValueError("updater_endpoints harus berisi string URL yang valid.")
    cleaned = url.strip()
    if not cleaned:
        raise ValueError("Endpoint updater tidak boleh kosong.")

    parsed = urlparse(cleaned)
    scheme = parsed.scheme.lower()
    if scheme not in ("http", "https"):
        raise ValueError(f"Endpoint updater '{cleaned}' harus menggunakan https://.")
    if parsed.username is not None or parsed.password is not None or "@" in (parsed.netloc or ""):
        raise ValueError(f"Endpoint updater '{cleaned}' tidak boleh mengandung kredensial user:pass@.")
    hostname = parsed.hostname
    if not hostname:
        raise ValueError(f"Endpoint updater '{cleaned}' harus memiliki hostname yang valid.")
    if scheme == "http" and hostname.lower() not in ("localhost", "127.0.0.1", "::1"):
        raise ValueError(
            f"Endpoint updater '{cleaned}' wajib menggunakan https:// (http:// hanya untuk loopback lokal)."
        )
    return cleaned


def _validate_unique_serial_ports(cfg: dict[str, Any]) -> None:
    """Ensure enabled serial ports are pairwise distinct (case-insensitive for COMx)."""
    active_ports: list[tuple[str, str]] = []
    if cfg.get("printer_transport") == "serial":
        active_ports.append(("printer_serial_port", str(cfg.get("printer_serial_port", "")).strip()))
    if cfg.get("scale_enabled") is True:
        active_ports.append(("scale_port", str(cfg.get("scale_port", "")).strip()))
    if cfg.get("customer_display_mode") == "serial_vfd":
        active_ports.append(("customer_display_port", str(cfg.get("customer_display_port", "")).strip()))
    if cfg.get("barcode_hid_mode") == "serial":
        active_ports.append(("barcode_serial_port", str(cfg.get("barcode_serial_port", "")).strip()))

    seen: dict[str, str] = {}
    for field_name, port in active_ports:
        if not port:
            continue
        key = port.upper() if (sys.platform == "win32" or port.upper().startswith("COM")) else port
        if key in seen:
            raise ValueError(
                f"Port serial '{port}' tidak boleh digunakan bersamaan oleh '{seen[key]}' dan '{field_name}'."
            )
        seen[key] = field_name


def _normalize_config(raw: dict[str, Any]) -> dict[str, Any]:
    cfg: dict[str, Any] = {}
    for key in _CONFIG_KEYS:
        if key in raw and raw[key] is not None:
            val = raw[key]
            cfg[key] = list(val) if key == "updater_endpoints" and isinstance(val, list) else val
    for key, default_val in DEFAULT_DESKTOP_CONFIG.items():
        cfg.setdefault(key, list(default_val) if isinstance(default_val, list) else default_val)
    return cfg


def read_desktop_config(path: str | Path | None = None) -> dict[str, Any]:
    """Read ``desktop-config.json`` merged with defaults.

    Args:
        path: Optional explicit config file path. Defaults to
            :func:`default_desktop_config_path`.

    Returns:
        Dictionary containing all ``DesktopConfig`` fields (legacy 8-key configs
        are automatically migrated with kiosk & updater defaults).

    Raises:
        ValueError: If an existing config file contains invalid JSON or a
            non-object root value.

    Example:
        >>> cfg = read_desktop_config()
        >>> cfg["low_spec_mode"] in ("auto", "on", "off")
        True
    """
    target = _resolve_target_path(path)
    if not target.exists():
        return _clone_default_config()

    try:
        loaded = json.loads(target.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise ValueError(f"Gagal membaca konfigurasi desktop '{target}': {exc}") from exc

    if not isinstance(loaded, dict):
        raise ValueError(f"Isi konfigurasi desktop '{target}' harus berupa objek JSON.")

    return _normalize_config(loaded)


def write_desktop_config(patch: dict[str, Any], path: str | Path | None = None) -> dict[str, Any]:
    """Validate, merge, and atomically write ``desktop-config.json``.

    Uses a temporary file in the destination directory followed by
    ``os.replace`` so concurrent readers never observe a truncated config.

    Args:
        patch: Partial or full mapping of ``DesktopConfig`` fields to update.
        path: Optional explicit config file path. Defaults to
            :func:`default_desktop_config_path`.

    Returns:
        Updated ``DesktopConfig`` dictionary as persisted on disk.

    Raises:
        ValueError: If ``patch`` is empty, contains unknown fields, or fails
            field validation (URL security, enum values, port/baud ranges).

    Example:
        >>> # write_desktop_config({"low_spec_mode": "on"}, path=tmp_file)
        >>> # returns merged dict with low_spec_mode == "on"
    """
    if not isinstance(patch, dict) or not patch:
        raise ValueError("Sertakan minimal satu field konfigurasi desktop untuk diperbarui.")

    unknown_keys = sorted(set(patch.keys()) - _CONFIG_KEYS)
    if unknown_keys:
        raise ValueError(f"Field konfigurasi desktop tidak dikenal: {', '.join(unknown_keys)}.")

    target = _resolve_target_path(path)
    merged = read_desktop_config(target)

    if "server_url" in patch:
        merged["server_url"] = validate_server_url(patch["server_url"])
    if "low_spec_mode" in patch:
        mode = str(patch["low_spec_mode"]).strip().lower()
        if mode not in VALID_LOW_SPEC_MODES:
            raise ValueError(f"low_spec_mode harus salah satu dari: {', '.join(VALID_LOW_SPEC_MODES)}.")
        merged["low_spec_mode"] = mode
    if "printer_transport" in patch:
        transport = str(patch["printer_transport"]).strip().lower()
        if transport not in VALID_PRINTER_TRANSPORTS:
            raise ValueError(
                f"printer_transport harus salah satu dari: {', '.join(VALID_PRINTER_TRANSPORTS)}."
            )
        merged["printer_transport"] = transport
    if "printer_name" in patch:
        merged["printer_name"] = str(patch["printer_name"]).strip()
    if "printer_tcp_host" in patch:
        merged["printer_tcp_host"] = str(patch["printer_tcp_host"]).strip()
    if "printer_tcp_port" in patch:
        merged["printer_tcp_port"] = _validate_int_range(
            "printer_tcp_port", patch["printer_tcp_port"], MIN_TCP_PORT, MAX_TCP_PORT
        )
    if "printer_serial_port" in patch:
        merged["printer_serial_port"] = str(patch["printer_serial_port"]).strip()
    if "scale_port" in patch:
        merged["scale_port"] = str(patch["scale_port"]).strip()
    if "scale_protocol" in patch:
        protocol = str(patch["scale_protocol"]).strip().lower()
        if protocol not in VALID_SCALE_PROTOCOLS:
            raise ValueError(
                f"scale_protocol harus salah satu dari: {', '.join(VALID_SCALE_PROTOCOLS)}."
            )
        merged["scale_protocol"] = protocol
    if "customer_display_mode" in patch:
        display_mode = str(patch["customer_display_mode"]).strip().lower()
        if display_mode not in VALID_CUSTOMER_DISPLAY_MODES:
            raise ValueError(
                "customer_display_mode harus salah satu dari: "
                f"{', '.join(VALID_CUSTOMER_DISPLAY_MODES)}."
            )
        merged["customer_display_mode"] = display_mode
    if "customer_display_port" in patch:
        merged["customer_display_port"] = str(patch["customer_display_port"]).strip()
    if "barcode_hid_mode" in patch:
        hid_mode = str(patch["barcode_hid_mode"]).strip().lower()
        if hid_mode not in VALID_BARCODE_HID_MODES:
            raise ValueError(
                f"barcode_hid_mode harus salah satu dari: {', '.join(VALID_BARCODE_HID_MODES)}."
            )
        merged["barcode_hid_mode"] = hid_mode
    if "barcode_serial_port" in patch:
        merged["barcode_serial_port"] = str(patch["barcode_serial_port"]).strip()
    if "barcode_hid_vid_pid" in patch:
        merged["barcode_hid_vid_pid"] = str(patch["barcode_hid_vid_pid"]).strip().lower()
    for baud_key in _BAUD_RATE_FIELDS:
        if baud_key in patch:
            merged[baud_key] = _validate_int_range(
                baud_key, patch[baud_key], MIN_BAUD_RATE, MAX_BAUD_RATE
            )
    for bool_key in _BOOL_CONFIG_KEYS:
        if bool_key in patch:
            if not isinstance(patch[bool_key], bool):
                raise ValueError(f"{bool_key} harus berupa boolean.")
            merged[bool_key] = patch[bool_key]
    if "updater_endpoints" in patch:
        raw_endpoints = patch["updater_endpoints"]
        if not isinstance(raw_endpoints, list):
            raise ValueError("updater_endpoints harus berupa list URL string.")
        merged["updater_endpoints"] = [validate_updater_endpoint(ep) for ep in raw_endpoints]
    if "updater_pubkey" in patch:
        if not isinstance(patch["updater_pubkey"], str):
            raise ValueError("updater_pubkey harus berupa string.")
        merged["updater_pubkey"] = patch["updater_pubkey"].strip()

    _validate_unique_serial_ports(merged)

    target.parent.mkdir(parents=True, exist_ok=True)
    tmp_path: str | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            dir=str(target.parent),
            prefix=".desktop-config.",
            suffix=".tmp",
            delete=False,
        ) as tmp_file:
            tmp_path = tmp_file.name
            json.dump(merged, tmp_file, indent=2, ensure_ascii=False)
            tmp_file.write("\n")
            tmp_file.flush()
            os.fsync(tmp_file.fileno())
        os.replace(tmp_path, target)
        tmp_path = None
    finally:
        if tmp_path and os.path.exists(tmp_path):
            try:
                os.unlink(tmp_path)
            except OSError:
                pass

    return merged


def _probe_tool(binary: str) -> dict[str, Any]:
    resolved = shutil.which(binary)
    if not resolved:
        return {"found": False, "path": None, "version": None}
    version: str | None = None
    try:
        proc = subprocess.run(
            [resolved, "--version"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=TOOL_PROBE_TIMEOUT_SECONDS,
            check=False,
        )
        raw_out = (proc.stdout or proc.stderr or "").strip()
        if raw_out:
            version = raw_out.splitlines()[0].strip()
    except (OSError, subprocess.SubprocessError):
        version = None
    return {"found": True, "path": resolved, "version": version}


def _check_webview2_windows() -> dict[str, Any]:
    import winreg  # type: ignore[import-not-found]

    candidates = (
        (winreg.HKEY_LOCAL_MACHINE, rf"SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{_WEBVIEW2_CLIENT_GUID}"),
        (winreg.HKEY_LOCAL_MACHINE, rf"SOFTWARE\Microsoft\EdgeUpdate\Clients\{_WEBVIEW2_CLIENT_GUID}"),
        (winreg.HKEY_CURRENT_USER, rf"Software\Microsoft\EdgeUpdate\Clients\{_WEBVIEW2_CLIENT_GUID}"),
    )
    for hive, subkey in candidates:
        try:
            with winreg.OpenKey(hive, subkey) as key:
                version, _ = winreg.QueryValueEx(key, "pv")
                ver_str = str(version).strip()
                if ver_str and ver_str != "0.0.0.0":
                    return {
                        "name": "webview2",
                        "found": True,
                        "version": ver_str,
                        "hint": None,
                    }
        except OSError:
            continue
    return {
        "name": "webview2",
        "found": False,
        "version": None,
        "hint": "Install Microsoft Edge WebView2 Evergreen Runtime (installer NSIS memakai embedBootstrapper).",
    }


def _platform_runtime_check() -> dict[str, Any]:
    if sys.platform == "win32":
        try:
            return _check_webview2_windows()
        except Exception as exc:  # noqa: BLE001
            return {
                "name": "webview2",
                "found": False,
                "version": None,
                "hint": f"Gagal memeriksa registry WebView2: {exc}",
            }
    if sys.platform == "darwin":
        return {
            "name": "wkwebview",
            "found": True,
            "version": None,
            "hint": "Pastikan Xcode Command Line Tools dan target rustup aarch64-apple-darwin + x86_64-apple-darwin terpasang untuk build universal.",
        }
    return {
        "name": "webkit2gtk",
        "found": None,
        "version": None,
        "hint": f"Paket Debian/Ubuntu wajib: {' '.join(LINUX_REQUIRED_APT_PACKAGES)}",
    }


def _inspect_tauri_config(workspace: Path) -> dict[str, Any]:
    conf_path = workspace / "desktop" / "src-tauri" / "tauri.conf.json"
    if not conf_path.exists():
        return {"path": str(conf_path), "exists": False, "valid_json": False, "identifier": None}
    try:
        data = json.loads(conf_path.read_text(encoding="utf-8"))
        identifier = data.get("identifier") if isinstance(data, dict) else None
        return {
            "path": str(conf_path),
            "exists": True,
            "valid_json": isinstance(data, dict),
            "identifier": identifier,
            "identifier_matches": identifier == APP_IDENTIFIER,
        }
    except (OSError, json.JSONDecodeError) as exc:
        return {
            "path": str(conf_path),
            "exists": True,
            "valid_json": False,
            "identifier": None,
            "error": str(exc),
        }


def desktop_doctor(workspace_root: str | Path | None = None) -> dict[str, Any]:
    """Inspect local toolchain readiness for building the Tauri v2 desktop app.

    Checks ``rustc``, ``cargo``, ``node``, ``desktop/src-tauri/tauri.conf.json``,
    and platform WebView runtime / system library prerequisites.

    Args:
        workspace_root: Optional repository root directory. Defaults to the
            parent repository containing ``agent-harness/``.

    Returns:
        Structured diagnostic dict with ``ok``, ``platform``, ``tools``,
        ``tauri_config``, ``platform_runtime``, and ``config_path``.

    Example:
        >>> report = desktop_doctor()
        >>> "tools" in report and "rustc" in report["tools"]
        True
    """
    workspace = (
        Path(workspace_root).expanduser().resolve()
        if workspace_root is not None
        else Path(__file__).resolve().parents[4]
    )
    tools = {
        "rustc": _probe_tool("rustc"),
        "cargo": _probe_tool("cargo"),
        "node": _probe_tool("node"),
    }
    tauri_config = _inspect_tauri_config(workspace)
    runtime = _platform_runtime_check()
    cfg_path = default_desktop_config_path()

    runtime_ok = runtime["found"] is not False if sys.platform == "win32" else True
    ok = (
        all(info["found"] for info in tools.values())
        and bool(tauri_config.get("exists"))
        and bool(tauri_config.get("valid_json"))
        and runtime_ok
    )

    return {
        "ok": ok,
        "platform": sys.platform,
        "app_identifier": APP_IDENTIFIER,
        "workspace_root": str(workspace),
        "tools": tools,
        "tauri_config": tauri_config,
        "platform_runtime": runtime,
        "config_path": str(cfg_path),
        "config_exists": cfg_path.exists(),
    }
