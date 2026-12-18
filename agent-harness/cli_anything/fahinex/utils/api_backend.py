"""HTTP backend client for the real Fahinex POS API.

All operations invoke the live Fahinex POS server — never a local reimplementation.
"""

from __future__ import annotations

from typing import Any

import httpx

from cli_anything.fahinex.utils.session import FahinexSession

DEFAULT_TIMEOUT_SECONDS = 15.0


class FahinexApiError(RuntimeError):
    """Structured error raised when Fahinex POS returns an HTTP error or is unreachable."""

    def __init__(
        self,
        message: str,
        *,
        status_code: int = 0,
        code: str = "api_error",
        details: Any = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.details = details

    def to_dict(self) -> dict[str, Any]:
        err: dict[str, Any] = {
            "ok": False,
            "error": {
                "code": self.code,
                "message": str(self),
                "status": self.status_code,
            },
        }
        if self.details is not None:
            err["error"]["details"] = self.details
        return err


def extract_error_payload(payload: Any, status_code: int) -> tuple[str, str, Any]:
    """Normalize both `{error: {code, message}}` and legacy `{error: str}` responses."""
    if isinstance(payload, dict):
        err = payload.get("error")
        if isinstance(err, dict):
            code = str(err.get("code") or f"http_{status_code}")
            msg = str(err.get("message") or f"Permintaan gagal (HTTP {status_code}).")
            return code, msg, err.get("details")
        if isinstance(err, str) and err.strip():
            code = str(payload.get("code") or f"http_{status_code}")
            return code, err.strip(), payload.get("details")
        if isinstance(payload.get("message"), str) and payload["message"].strip():
            return f"http_{status_code}", payload["message"].strip(), payload.get("details")
    return f"http_{status_code}", f"Fahinex API mengembalikan HTTP {status_code}.", None


class FahinexClient:
    """Thin authenticated httpx wrapper around Fahinex POS REST endpoints."""

    def __init__(
        self,
        session: FahinexSession,
        *,
        timeout: float = DEFAULT_TIMEOUT_SECONDS,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self.session = session
        self.timeout = timeout
        self._transport = transport

    def _build_cookies(self) -> dict[str, str]:
        if self.session.session_token:
            return {self.session.cookie_name: self.session.session_token}
        return {}

    def request(
        self,
        method: str,
        path: str,
        *,
        params: dict[str, Any] | None = None,
        json_body: Any = None,
        capture_cookie: bool = False,
    ) -> tuple[dict[str, Any], dict[str, str]]:
        """Execute an HTTP request against the real Fahinex POS backend."""
        url = f"{self.session.base_url}{path if path.startswith('/') else '/' + path}"
        clean_params = {k: v for k, v in (params or {}).items() if v is not None}

        try:
            with httpx.Client(
                timeout=self.timeout,
                cookies=self._build_cookies(),
                transport=self._transport,
                follow_redirects=False,
            ) as client:
                response = client.request(
                    method.upper(),
                    url,
                    params=clean_params or None,
                    json=json_body,
                    headers={"Accept": "application/json"},
                )
        except httpx.TimeoutException as exc:
            raise FahinexApiError(
                f"Koneksi ke Fahinex POS ({self.session.base_url}) melebihi batas waktu ({self.timeout}s).",
                status_code=0,
                code="timeout",
            ) from exc
        except httpx.HTTPError as exc:
            raise FahinexApiError(
                f"Tidak dapat terhubung ke Fahinex POS di {self.session.base_url}. "
                "Pastikan server Next.js (`npm run dev` / `npm start`) sedang aktif.",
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
            if response.status_code == 401:
                msg = f"{msg} Jalankan `cli-anything-fahinex auth login` terlebih dahulu."
            raise FahinexApiError(msg, status_code=response.status_code, code=code, details=details)

        captured: dict[str, str] = {}
        if capture_cookie:
            for name, val in response.cookies.items():
                captured[name] = val

        if isinstance(payload, dict):
            return payload, captured
        return {"data": payload}, captured

    def get(self, path: str, *, params: dict[str, Any] | None = None) -> dict[str, Any]:
        data, _ = self.request("GET", path, params=params)
        return data

    def post(
        self,
        path: str,
        *,
        json_body: Any = None,
        capture_cookie: bool = False,
    ) -> tuple[dict[str, Any], dict[str, str]]:
        return self.request("POST", path, json_body=json_body, capture_cookie=capture_cookie)

    def patch(self, path: str, *, json_body: Any = None) -> dict[str, Any]:
        data, _ = self.request("PATCH", path, json_body=json_body)
        return data

    def put(self, path: str, *, json_body: Any = None) -> dict[str, Any]:
        data, _ = self.request("PUT", path, json_body=json_body)
        return data

    def put(self, path: str, *, json_body: Any = None) -> dict[str, Any]:
        data, _ = self.request("PUT", path, json_body=json_body)
        return data

    def delete(self, path: str, *, json_body: Any = None) -> dict[str, Any]:
        data, _ = self.request("DELETE", path, json_body=json_body)
        return data

    def get_bytes(
        self,
        path: str,
        *,
        params: dict[str, Any] | None = None,
        accept: str = "*/*",
    ) -> tuple[bytes, dict[str, str]]:
        """Download binary export artifacts (e.g., .xlsx workbooks) from Fahinex POS."""
        url = f"{self.session.base_url}{path if path.startswith('/') else '/' + path}"
        clean_params = {k: v for k, v in (params or {}).items() if v is not None}

        try:
            with httpx.Client(
                timeout=self.timeout,
                cookies=self._build_cookies(),
                transport=self._transport,
                follow_redirects=False,
            ) as client:
                response = client.request(
                    "GET",
                    url,
                    params=clean_params or None,
                    headers={"Accept": accept},
                )
        except httpx.TimeoutException as exc:
            raise FahinexApiError(
                f"Koneksi ke Fahinex POS ({self.session.base_url}) melebihi batas waktu ({self.timeout}s).",
                status_code=0,
                code="timeout",
            ) from exc
        except httpx.HTTPError as exc:
            raise FahinexApiError(
                f"Tidak dapat terhubung ke Fahinex POS di {self.session.base_url}. "
                "Pastikan server Next.js (`npm run dev` / `npm start`) sedang aktif.",
                status_code=0,
                code="connection_error",
                details=str(exc),
            ) from exc

        if response.status_code >= 400:
            payload: Any = None
            if response.content:
                try:
                    payload = response.json()
                except ValueError:
                    payload = {"raw_text": response.text[:500]}
            code, msg, details = extract_error_payload(payload, response.status_code)
            if response.status_code == 401:
                msg = f"{msg} Jalankan `cli-anything-fahinex auth login` terlebih dahulu."
            raise FahinexApiError(msg, status_code=response.status_code, code=code, details=details)

        return response.content, dict(response.headers)
