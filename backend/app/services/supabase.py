"""Thin PostgREST client over httpx (service role, server-side only)."""

from __future__ import annotations

from typing import Any

import httpx

from ..config import Settings


class SupabaseNotConfigured(RuntimeError):
    pass


class SupabaseError(RuntimeError):
    def __init__(self, message: str, status_code: int | None = None) -> None:
        super().__init__(message)
        self.status_code = status_code


class SupabaseClient:
    def __init__(self, settings: Settings, http: httpx.AsyncClient | None = None) -> None:
        self._settings = settings
        self._base = settings.supabase_url.rstrip("/")
        self._http = http or httpx.AsyncClient(timeout=settings.http_timeout_seconds)
        self._owns_http = http is None

    @property
    def configured(self) -> bool:
        return self._settings.supabase_configured

    def _headers(self, extra: dict[str, str] | None = None) -> dict[str, str]:
        if not self.configured:
            raise SupabaseNotConfigured("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not set")
        key = self._settings.supabase_service_role_key
        headers = {
            "apikey": key,
            "Authorization": f"Bearer {key}",
            "Accept": "application/json",
        }
        if extra:
            headers.update(extra)
        return headers

    async def rpc(self, name: str, payload: dict[str, Any] | None = None) -> Any:
        response = await self._http.post(
            f"{self._base}/rest/v1/rpc/{name}",
            json=payload or {},
            headers=self._headers({"Content-Type": "application/json"}),
        )
        return self._decode(response, name)

    async def select(
        self, table: str, params: dict[str, str], columns: str = "*"
    ) -> list[dict[str, Any]]:
        query = {"select": columns, **params}
        response = await self._http.get(
            f"{self._base}/rest/v1/{table}", params=query, headers=self._headers()
        )
        data = self._decode(response, f"select {table}")
        if not isinstance(data, list):
            raise SupabaseError(f"unexpected PostgREST payload for {table}")
        return data

    async def update(
        self, table: str, params: dict[str, str], payload: dict[str, Any]
    ) -> list[dict[str, Any]]:
        response = await self._http.patch(
            f"{self._base}/rest/v1/{table}",
            params=params,
            json=payload,
            headers=self._headers({"Content-Type": "application/json", "Prefer": "return=representation"}),
        )
        data = self._decode(response, f"update {table}")
        return data if isinstance(data, list) else []

    @staticmethod
    def _decode(response: httpx.Response, operation: str) -> Any:
        if response.status_code >= 400:
            detail = response.text[:500]
            raise SupabaseError(f"{operation} failed ({response.status_code}): {detail}", response.status_code)
        if not response.content:
            return None
        try:
            return response.json()
        except ValueError as exc:  # pragma: no cover - defensive
            raise SupabaseError(f"{operation} returned non-JSON payload") from exc

    async def aclose(self) -> None:
        if self._owns_http:
            await self._http.aclose()
