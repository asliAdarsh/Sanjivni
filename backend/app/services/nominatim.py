"""Nominatim reverse + search -> pcode-keyed admin hierarchy (adm1/adm2/adm3).

A single reverse call supplies the address components (state, district,
municipality). Each component is then resolved with Nominatim search so the
pcode is a real OSM identity (``osm:R1942920``) rather than a name string.
Calls are spaced >= 1.05 s to respect the public Nominatim usage policy and the
result is cached per ~1 km cell.
"""

from __future__ import annotations

import asyncio
import re
import time
from typing import Any

import httpx

from ..config import Settings
from ..schemas import AdminContext, AdminUnitIn

USER_AGENT = "Sanjivni/1.0 (+https://github.com/asliAdarsh/Sanjivni)"
MIN_INTERVAL_S = 1.25
_CACHE: dict[tuple[float, float], tuple[float, tuple[list[AdminUnitIn], AdminContext]]] = {}
_CACHE_TTL_S = 900.0


def slugify(value: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")
    return slug or "unknown"


def _text(value: object) -> str | None:
    return value.strip() if isinstance(value, str) and value.strip() else None


def _local_name(payload: dict[str, Any]) -> str | None:
    namedetails = payload.get("namedetails") or {}
    for key in ("name:hi", "name:ne"):
        value = _text(namedetails.get(key))
        if value:
            return value
    name = _text(payload.get("name"))
    if name and any("\u0900" <= ch <= "\u097F" for ch in name):
        return name
    return None


def _identity(payload: dict[str, Any]) -> str | None:
    osm_type = payload.get("osm_type")
    osm_id = payload.get("osm_id")
    if isinstance(osm_type, str) and osm_type and osm_id is not None:
        return f"osm:{osm_type[0].upper()}{osm_id}"
    return None


async def _request(
    client: httpx.AsyncClient, url: str, params: dict[str, Any]
) -> Any:
    response: httpx.Response | None = None
    for attempt in range(3):
        response = await client.get(
            url,
            params=params,
            headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
        )
        if response.status_code in (429, 500, 502, 503, 504) and attempt < 2:
            await asyncio.sleep(2.0 + attempt * 2.0)
            continue
        break
    if response is None:
        raise ValueError("Nominatim request was not executed")
    response.raise_for_status()
    payload = response.json()
    if isinstance(payload, dict) and payload.get("error"):
        raise ValueError(str(payload["error"]))
    if not isinstance(payload, (dict, list)):
        raise ValueError("unexpected Nominatim payload")
    return payload


async def _reverse(client: httpx.AsyncClient, settings: Settings, lat: float, lng: float) -> dict[str, Any]:
    payload = await _request(
        client,
        f"{settings.nominatim_url.rstrip('/')}/reverse",
        {
            "format": "jsonv2",
            "lat": f"{lat:.6f}",
            "lon": f"{lng:.6f}",
            "zoom": 10,
            "addressdetails": 1,
            "namedetails": 1,
            "accept-language": "en",
        },
    )
    if not isinstance(payload, dict):
        raise ValueError("unexpected Nominatim reverse payload")
    return payload


async def _search(
    client: httpx.AsyncClient,
    settings: Settings,
    query: str,
    accepted: tuple[str, ...] = (),
) -> dict[str, Any] | None:
    payload = await _request(
        client,
        f"{settings.nominatim_url.rstrip('/')}/search",
        {
            "format": "jsonv2",
            "q": query,
            "limit": 5,
            "addressdetails": 1,
            "namedetails": 1,
            "accept-language": "en",
        },
    )
    if not isinstance(payload, list) or not payload:
        return None
    dicts = [item for item in payload if isinstance(item, dict)]
    for item in dicts:
        if accepted and _text(item.get("addresstype")) in accepted:
            return item
    return dicts[0] if dicts else None


def _components(reverse: dict[str, Any]) -> dict[str, str | None]:
    address = reverse.get("address") or {}
    country = _text(address.get("country")) or ""
    return {
        "country": country,
        "state": _text(address.get("state")) or _text(address.get("region")) or _text(address.get("province")),
        "district": _text(address.get("state_district"))
        or _text(address.get("county"))
        or _text(address.get("district")),
        "municipality": _text(address.get("municipality"))
        or _text(address.get("city"))
        or _text(address.get("town"))
        or _text(address.get("village"))
        or _text(address.get("city_district"))
        or _text(reverse.get("name")),
    }


def build_admin_units(
    reverse: dict[str, Any],
    resolved: dict[int, dict[str, Any] | None],
    lat: float,
    lng: float,
) -> tuple[list[AdminUnitIn], AdminContext]:
    components = _components(reverse)
    search_terms: dict[int, str | None] = {
        1: components["state"],
        2: components["district"],
        3: components["municipality"],
    }
    units: list[AdminUnitIn] = []
    context = AdminContext()
    used: set[str] = set()
    parent: str | None = None

    for level in (1, 2, 3):
        payload = resolved.get(level)
        fallback_name = search_terms[level] or f"Area L{level}"
        if payload:
            name = _text(payload.get("name")) or fallback_name
            name_local = _local_name(payload)
            pcode = _identity(payload)
            if not pcode:
                pcode = f"admin:{slugify(name)}:l{level}"
        else:
            name = fallback_name if level != 3 else _text(reverse.get("name")) or fallback_name
            name_local = _local_name(reverse) if level == 3 else None
            pcode = f"admin:{slugify(name)}:l{level}"

        if pcode in used:
            pcode = f"{pcode}:l{level}"
        used.add(pcode)

        units.append(
            AdminUnitIn(
                pcode=pcode,
                level=level,
                name_en=name,
                name_local=name_local,
                parent_pcode=parent,
                centroid_lat=lat,
                centroid_lng=lng,
            )
        )
        parent = pcode

        if level == 1:
            context.adm1_pcode, context.adm1_name = pcode, name
        elif level == 2:
            context.adm2_pcode, context.adm2_name = pcode, name
        else:
            context.adm3_pcode, context.adm3_name = pcode, name

    return units, context


async def resolve_hierarchy(
    client: httpx.AsyncClient, settings: Settings, lat: float, lng: float
) -> tuple[list[AdminUnitIn], AdminContext]:
    key = (round(lat, 2), round(lng, 2))
    cached = _CACHE.get(key)
    if cached and time.monotonic() - cached[0] < _CACHE_TTL_S:
        return cached[1]

    reverse = await _reverse(client, settings, lat, lng)
    components = _components(reverse)
    state = components["state"]
    district = components["district"]
    municipality = components["municipality"]
    country = components["country"]

    queries: dict[int, tuple[str, tuple[str, ...]] | None] = {
        1: (
            (", ".join(part for part in (state, country) if part), ("state", "province", "region"))
            if state
            else None
        ),
        2: (
            (
                ", ".join(part for part in (f"{district} district", state, country) if part),
                ("state_district", "county", "district"),
            )
            if district
            else None
        ),
        3: (
            (
                ", ".join(part for part in (municipality, district, state, country) if part),
                ("municipality", "city", "town", "village", "city_district"),
            )
            if municipality
            else None
        ),
    }

    resolved: dict[int, dict[str, Any] | None] = {}
    for index, level in enumerate((1, 2, 3)):
        entry = queries[level]
        if not entry:
            resolved[level] = None
            continue
        if index:
            await asyncio.sleep(MIN_INTERVAL_S)
        query, accepted = entry
        try:
            resolved[level] = await _search(client, settings, query, accepted)
        except (httpx.HTTPError, ValueError):
            resolved[level] = None

    result = build_admin_units(reverse, resolved, lat, lng)
    _CACHE[key] = (time.monotonic(), result)
    return result
