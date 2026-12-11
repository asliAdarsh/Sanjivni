"""OSRM routing that avoids active road blocks / landslides (shapely geometry)."""

from __future__ import annotations

import math
from typing import Any, Iterable, Sequence

import httpx
from shapely.geometry import LineString, Point

from ..config import Settings
from ..schemas import BlockedPoint

PointLL = tuple[float, float]  # (lat, lng)
MAX_DETOURS = 3
CLEARANCE_M = 350.0


def _project(lat: float, lng: float, ref_lat: float) -> tuple[float, float]:
    return (
        lng * 111_320.0 * math.cos(math.radians(ref_lat)),
        lat * 110_540.0,
    )


def _unproject(x: float, y: float, ref_lat: float) -> PointLL:
    return (
        y / 110_540.0,
        x / (111_320.0 * math.cos(math.radians(ref_lat))),
    )


def _line(coords: Sequence[Sequence[float]], ref_lat: float) -> LineString:
    return LineString([_project(float(lat), float(lng), ref_lat) for lng, lat in coords])


def _block_point(block: dict[str, Any], ref_lat: float) -> Point:
    x, y = _project(float(block["lat"]), float(block["lng"]), ref_lat)
    return Point(x, y)


def blocking_blocks(
    coords: Sequence[Sequence[float]],
    blocks: Iterable[dict[str, Any]],
    ref_lat: float,
    *,
    margin_m: float = 40.0,
) -> list[tuple[dict[str, Any], float, float]]:
    """Return (block, route_fraction, clearance_m) for blocks the route enters."""
    if len(coords) < 2:
        return []
    line = _line(coords, ref_lat)
    hits: list[tuple[dict[str, Any], float, float]] = []
    for block in blocks:
        point = _block_point(block, ref_lat)
        clearance = point.distance(line)
        if clearance <= float(block.get("radius_m") or 500) + margin_m:
            fraction = line.project(point) / max(line.length, 1.0)
            hits.append((block, fraction, clearance))
    hits.sort(key=lambda item: item[1])
    return hits


def detour_waypoint(block: dict[str, Any], coords: Sequence[Sequence[float]], ref_lat: float) -> PointLL:
    """Offset perpendicular from the block, away from the route it blocks."""
    line = _line(coords, ref_lat)
    point = _block_point(block, ref_lat)
    along = line.project(point)
    nearest = line.interpolate(along)
    vector = point.distance(nearest)
    if vector > 1.0:
        direction = ((point.x - nearest.x) / vector, (point.y - nearest.y) / vector)
    else:
        before = line.interpolate(max(0.0, along - 30))
        after = line.interpolate(min(line.length, along + 30))
        dx, dy = after.x - before.x, after.y - before.y
        length = math.hypot(dx, dy) or 1.0
        direction = (-dy / length, dx / length)

    offset = float(block.get("radius_m") or 500) + CLEARANCE_M
    wx = point.x + direction[0] * offset
    wy = point.y + direction[1] * offset
    return _unproject(wx, wy, ref_lat)


def _osrm_url(settings: Settings, points: Sequence[PointLL]) -> str:
    path = ";".join(f"{lng:.6f},{lat:.6f}" for lat, lng in points)
    return f"{settings.osrm_url.rstrip('/')}/route/v1/driving/{path}"


async def fetch_route(
    client: httpx.AsyncClient,
    settings: Settings,
    points: Sequence[PointLL],
) -> dict[str, Any]:
    response = await client.get(
        _osrm_url(settings, points),
        params={"overview": "full", "geometries": "geojson", "steps": "false", "alternatives": "false"},
    )
    response.raise_for_status()
    payload = response.json()
    routes = payload.get("routes") or []
    if payload.get("code") != "Ok" or not routes:
        raise ValueError(f"OSRM returned no route: {payload.get('code')}")
    route = routes[0]
    coords = (((route.get("geometry") or {}).get("coordinates")) or [])
    if len(coords) < 2:
        raise ValueError("OSRM route geometry missing")
    return route


def _as_blocked_point(block: dict[str, Any]) -> BlockedPoint:
    return BlockedPoint(
        id=str(block.get("id", "")),
        kind=str(block.get("kind", "road_block")),
        lat=float(block["lat"]),
        lng=float(block["lng"]),
        radius_m=int(block.get("radius_m") or 500),
        description=str(block.get("description") or ""),
    )


async def route_around_blocks(
    client: httpx.AsyncClient,
    settings: Settings,
    *,
    origin: PointLL,
    destination: PointLL,
    blocks: list[dict[str, Any]],
) -> dict[str, Any]:
    ref_lat = (origin[0] + destination[0]) / 2
    direct = await fetch_route(client, settings, [origin, destination])
    direct_coords = direct["geometry"]["coordinates"]
    avoided = blocking_blocks(direct_coords, blocks, ref_lat)

    if not avoided:
        return {
            "route": direct,
            "detour_used": False,
            "avoided": [],
        }

    waypoints: list[PointLL] = []
    used_ids: set[str] = set()
    current = direct

    for block, _, _ in avoided[:MAX_DETOURS]:
        block_id = str(block.get("id", ""))
        if block_id in used_ids:
            continue
        used_ids.add(block_id)
        coords = current["geometry"]["coordinates"]
        waypoints.append(detour_waypoint(block, coords, ref_lat))
        current = await fetch_route(client, settings, [origin, *waypoints, destination])

    remaining = blocking_blocks(current["geometry"]["coordinates"], blocks, ref_lat)
    return {
        "route": current,
        "detour_used": True,
        "avoided": [_as_blocked_point(block) for block, _, _ in avoided],
        "remaining": [_as_blocked_point(block) for block, _, _ in remaining],
    }
