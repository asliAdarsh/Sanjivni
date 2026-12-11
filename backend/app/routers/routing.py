from __future__ import annotations

from typing import Any

import httpx
from fastapi import APIRouter, HTTPException, Query, Request

from ..config import Settings
from ..schemas import RouteResponse
from ..services.routing import route_around_blocks
from ..services.supabase import SupabaseClient, SupabaseNotConfigured

router = APIRouter(prefix="/api", tags=["routing"])


@router.get("/route", response_model=RouteResponse)
async def get_route(
    request: Request,
    from_lat: float = Query(..., ge=-90, le=90),
    from_lng: float = Query(..., ge=-180, le=180),
    to_lat: float = Query(..., ge=-90, le=90),
    to_lng: float = Query(..., ge=-180, le=180),
) -> RouteResponse:
    settings: Settings = request.app.state.settings
    supabase: SupabaseClient = request.app.state.supabase
    http: httpx.AsyncClient = request.app.state.http

    blocks: list[dict[str, Any]] = []
    if supabase.configured:
        try:
            blocks = await supabase.select(
                "road_blocks",
                {"active": "eq.true", "limit": "200"},
                columns="id,kind,lat,lng,radius_m,description",
            )
        except SupabaseNotConfigured:
            blocks = []

    try:
        result = await route_around_blocks(
            http,
            settings,
            origin=(from_lat, from_lng),
            destination=(to_lat, to_lng),
            blocks=blocks,
        )
    except (httpx.HTTPError, ValueError) as exc:
        raise HTTPException(status_code=502, detail=f"routing unavailable: {exc}") from exc

    route = result["route"]
    return RouteResponse(
        geojson={
            "type": "Feature",
            "geometry": route.get("geometry"),
            "properties": {
                "distance_m": route.get("distance"),
                "duration_s": route.get("duration"),
                "detour_used": result["detour_used"],
            },
        },
        distance_m=float(route.get("distance") or 0),
        duration_s=float(route.get("duration") or 0),
        detour_used=bool(result["detour_used"]),
        blocked_points=result["avoided"],
    )
