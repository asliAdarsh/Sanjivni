from __future__ import annotations

import math
import re
from typing import Any, Iterable

import httpx

from ..config import Settings
from ..schemas import BoundingBox, FacilityIn

OVERPASS_MIRRORS = (
    "{base}",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
)

# amenity / healthcare / emergency -> facility_type
TYPE_MAP: dict[tuple[str, str], str] = {
    ("amenity", "hospital"): "hospital",
    ("amenity", "clinic"): "clinic",
    ("amenity", "doctors"): "doctors",
    ("amenity", "pharmacy"): "pharmacy",
    ("amenity", "shelter"): "shelter",
    ("amenity", "police"): "police_station",
    ("amenity", "bus_station"): "bus_station",
    ("amenity", "fire_station"): "fire_station",
    ("railway", "station"): "train_station",
    ("healthcare", "hospital"): "hospital",
    ("healthcare", "clinic"): "clinic",
    ("healthcare", "health_post"): "health_post",
    ("healthcare", "doctor"): "doctors",
    ("healthcare", "pharmacy"): "pharmacy",
    ("emergency", "assembly_point"): "assembly_point",
}

USER_AGENT = "Sanjivni/1.0 (+https://github.com/asliAdarsh/Sanjivni)"


def bounding_box(lat: float, lng: float, radius_m: int) -> BoundingBox:
    """Approximate a metre radius as a WGS84 degree box."""
    d_lat = radius_m / 111_320.0
    cos_lat = max(math.cos(math.radians(lat)), 0.01)
    d_lng = radius_m / (111_320.0 * cos_lat)
    return BoundingBox(
        min_lat=max(-90.0, lat - d_lat),
        min_lng=max(-180.0, lng - d_lng),
        max_lat=min(90.0, lat + d_lat),
        max_lng=min(180.0, lng + d_lng),
    )


def haversine_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6_371_000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = p2 - p1
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def build_query(box: BoundingBox, timeout_s: int = 25) -> str:
    b = f"{box.min_lat},{box.min_lng},{box.max_lat},{box.max_lng}"
    return (
        f"[out:json][timeout:{timeout_s}];"
        "("
        f'nwr["amenity"~"^(hospital|clinic|doctors|pharmacy|shelter|police|bus_station|fire_station)$"]({b});'
        f'nwr["healthcare"~"^(hospital|clinic|health_post|doctor|pharmacy)$"]({b});'
        f'nwr["emergency"="assembly_point"]({b});'
        f'nwr["railway"="station"]({b});'
        ");"
        "out center tags;"
    )


def _text(value: Any) -> str | None:
    if not isinstance(value, str):
        return None
    value = value.strip()
    return value or None


def _phone(tags: dict[str, Any]) -> str | None:
    raw = _text(tags.get("phone")) or _text(tags.get("contact:phone"))
    if not raw:
        return None
    cleaned = re.sub(r"[^\d+]", "", raw)
    return cleaned or None


def _int(value: Any) -> int | None:
    if value is None:
        return None
    match = re.search(r"\d+", str(value))
    return int(match.group()) if match else None


def _has_devanagari(value: str | None) -> bool:
    return bool(value) and any("\u0900" <= ch <= "\u097F" for ch in value)  # type: ignore[arg-type]


def _type_of(tags: dict[str, Any]) -> str | None:
    for key in ("emergency", "healthcare", "amenity", "railway"):
        value = _text(tags.get(key))
        if value and (key, value) in TYPE_MAP:
            return TYPE_MAP[(key, value)]
    return None


def _center(element: dict[str, Any]) -> tuple[float, float] | None:
    if element.get("type") == "node":
        lat, lng = element.get("lat"), element.get("lon")
    else:
        center = element.get("center") or {}
        lat, lng = center.get("lat"), center.get("lon")
        if lat is None or lng is None:
            bounds = element.get("bounds") or {}
            if bounds:
                lat = (bounds.get("minlat", 0.0) + bounds.get("maxlat", 0.0)) / 2
                lng = (bounds.get("minlon", 0.0) + bounds.get("maxlon", 0.0)) / 2
    try:
        lat_f, lng_f = float(lat), float(lng)
    except (TypeError, ValueError):
        return None
    if not (-90 <= lat_f <= 90 and -180 <= lng_f <= 180):
        return None
    return lat_f, lng_f


def _address(tags: dict[str, Any]) -> str | None:
    full = _text(tags.get("addr:full"))
    if full:
        return full
    parts = [
        _text(tags.get("addr:street")),
        _text(tags.get("addr:suburb")),
        _text(tags.get("addr:city")),
        _text(tags.get("addr:district")),
    ]
    joined = ", ".join(part for part in parts if part)
    return joined or None


def normalize_elements(
    elements: Iterable[dict[str, Any]],
    *,
    origin_lat: float | None = None,
    origin_lng: float | None = None,
    limit: int = 1200,
) -> list[FacilityIn]:
    """Normalize OSM nodes/ways/relations to centroid facilities keyed by osm_id."""
    seen: set[str] = set()
    normalized: list[tuple[float, FacilityIn]] = []

    for element in elements:
        tags = element.get("tags") or {}
        facility_type = _type_of(tags)
        if not facility_type:
            continue
        center = _center(element)
        if center is None:
            continue

        osm_type = element.get("type", "node")
        osm_id = f"{osm_type}/{element.get('id')}"
        if osm_id in seen:
            continue

        name = (
            _text(tags.get("name:en"))
            or _text(tags.get("name"))
            or _text(tags.get("operator"))
            or _text(tags.get("brand"))
        )
        if not name:
            continue

        local_candidate = _text(tags.get("name:hi")) or _text(tags.get("name:ne"))
        if not local_candidate:
            raw_name = _text(tags.get("name"))
            local_candidate = raw_name if _has_devanagari(raw_name) else None
        name_en = _text(tags.get("name:en")) or _text(tags.get("name")) or name
        if local_candidate == name_en and not _has_devanagari(local_candidate):
            local_candidate = None

        lat_f, lng_f = center
        facility = FacilityIn(
            osm_id=osm_id,
            name_en=name_en,
            name_local=local_candidate,
            type=facility_type,  # type: ignore[arg-type]
            lat=lat_f,
            lng=lng_f,
            phone=_phone(tags),
            address=_address(tags),
            beds_total=_int(tags.get("beds")) or _int(tags.get("capacity")),
            beds_available=None,
        )
        distance = (
            haversine_m(origin_lat, origin_lng, lat_f, lng_f)
            if origin_lat is not None and origin_lng is not None
            else 0.0
        )
        normalized.append((distance, facility))
        seen.add(osm_id)

    normalized.sort(key=lambda item: item[0])
    return [facility for _, facility in normalized[:limit]]


async def fetch_region(
    client: httpx.AsyncClient,
    settings: Settings,
    *,
    lat: float,
    lng: float,
    radius_m: int,
) -> tuple[list[FacilityIn], BoundingBox]:
    box = bounding_box(lat, lng, radius_m)
    query = build_query(box)
    headers = {"User-Agent": USER_AGENT, "Content-Type": "application/x-www-form-urlencoded"}
    last_error: Exception | None = None

    seen: set[str] = set()
    for template in OVERPASS_MIRRORS:
        url = template.format(base=settings.overpass_url)
        if url in seen:
            continue
        seen.add(url)
        try:
            response = await client.post(url, data={"data": query}, headers=headers)
            if response.status_code in (429, 502, 503, 504):
                last_error = httpx.HTTPStatusError(
                    f"Overpass {response.status_code}", request=response.request, response=response
                )
                continue
            response.raise_for_status()
            payload = response.json()
            if isinstance(payload, dict) and payload.get("error"):
                last_error = ValueError(str(payload["error"])[:300])
                continue
            elements = payload.get("elements", [])
            if not isinstance(elements, list):
                raise ValueError("Overpass payload missing elements[]")
            if not elements:
                last_error = ValueError("Overpass mirror returned no elements")
                continue
            return normalize_elements(elements, origin_lat=lat, origin_lng=lng), box
        except (httpx.HTTPError, ValueError) as exc:
            last_error = exc

    if last_error:
        raise last_error
    return [], box
