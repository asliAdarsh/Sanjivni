from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any

import httpx
from fastapi import APIRouter, HTTPException, Query, Request

from ..config import Settings
from ..schemas import (
    AdminContext,
    BoundingBox,
    RegionMeta,
    RegionSyncRequest,
    RegionSyncResponse,
)
from ..services.nominatim import resolve_hierarchy
from ..services.overpass import bounding_box, fetch_region
from ..services.supabase import SupabaseClient, SupabaseError, SupabaseNotConfigured

router = APIRouter(prefix="/api/region", tags=["region"])
log = logging.getLogger("sanjivni.region")


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _feature_counts(geojson: dict[str, Any]) -> tuple[int, int]:
    features = geojson.get("features") or []
    facilities = sum(
        1 for f in features if (f.get("properties") or {}).get("layer") == "facility"
    )
    camps = sum(1 for f in features if (f.get("properties") or {}).get("layer") == "camp")
    return facilities, camps


async def _geojson(supabase: SupabaseClient, box: BoundingBox) -> dict[str, Any]:
    return await supabase.rpc(
        "region_geojson",
        {
            "p_min_lat": box.min_lat,
            "p_min_lng": box.min_lng,
            "p_max_lat": box.max_lat,
            "p_max_lng": box.max_lng,
            "p_include_camps": True,
        },
    ) or {"type": "FeatureCollection", "features": []}


async def _admin_context(supabase: SupabaseClient, lat: float, lng: float) -> AdminContext:
    rows = await supabase.rpc("admin_context", {"p_lat": lat, "p_lng": lng})
    if isinstance(rows, list) and rows:
        row = rows[0] or {}
        return AdminContext(
            adm1_pcode=row.get("adm1_pcode"),
            adm1_name=row.get("adm1_name"),
            adm2_pcode=row.get("adm2_pcode"),
            adm2_name=row.get("adm2_name"),
            adm3_pcode=row.get("adm3_pcode"),
            adm3_name=row.get("adm3_name"),
        )
    return AdminContext()


@router.post("/sync", response_model=RegionSyncResponse)
async def sync_region(payload: RegionSyncRequest, request: Request) -> RegionSyncResponse:
    settings: Settings = request.app.state.settings
    supabase: SupabaseClient = request.app.state.supabase
    http: httpx.AsyncClient = request.app.state.http
    if not supabase.configured:
        raise HTTPException(status_code=503, detail="region sync storage is not configured")

    radius = payload.radius_m or settings.region_radius_m
    box = bounding_box(payload.lat, payload.lng, radius)

    existing = await _geojson(supabase, box)
    facility_count, camp_count = _feature_counts(existing)
    cached_ok = facility_count >= settings.region_min_cache_features

    if cached_ok and not payload.force:
        return RegionSyncResponse(
            geojson=existing,
            meta=RegionMeta(
                cache_hit=True,
                source="postgis",
                radius_m=radius,
                bounding_box=box,
                admin=await _admin_context(supabase, payload.lat, payload.lng),
                facility_count=facility_count,
                camp_count=camp_count,
                fetched_at=_now(),
            ),
        )

    admin = await _admin_context(supabase, payload.lat, payload.lng)
    admin_units = []
    if not (admin.adm1_pcode and admin.adm2_pcode and admin.adm3_pcode):
        try:
            admin_units, resolved = await resolve_hierarchy(http, settings, payload.lat, payload.lng)
            admin = resolved
        except (httpx.HTTPError, ValueError) as exc:
            log.warning("Nominatim hierarchy unavailable: %s", exc)

    try:
        facilities, box = await fetch_region(
            http, settings, lat=payload.lat, lng=payload.lng, radius_m=radius
        )
    except (httpx.HTTPError, ValueError) as exc:
        log.warning("Overpass unavailable: %s", exc)
        if cached_ok:
            return RegionSyncResponse(
                geojson=existing,
                meta=RegionMeta(
                    cache_hit=True,
                    source="postgis",
                    radius_m=radius,
                    bounding_box=box,
                    admin=admin,
                    facility_count=facility_count,
                    camp_count=camp_count,
                    fetched_at=_now(),
                ),
            )
        raise HTTPException(status_code=502, detail="open data sources unavailable") from exc

    for facility in facilities:
        facility.adm1_pcode = admin.adm1_pcode
        facility.adm2_pcode = admin.adm2_pcode
        facility.adm3_pcode = admin.adm3_pcode

    upserted: dict[str, Any] | None = None
    if facilities or admin_units:
        try:
            upserted = await supabase.rpc(
                "upsert_region",
                {
                    "p_admin_units": [unit.model_dump() for unit in admin_units],
                    "p_facilities": [facility.model_dump() for facility in facilities],
                },
            )
        except SupabaseError as exc:
            raise HTTPException(status_code=502, detail=f"region upsert failed: {exc}") from exc

    geojson = await _geojson(supabase, box)
    facility_count, camp_count = _feature_counts(geojson)
    return RegionSyncResponse(
        geojson=geojson,
        meta=RegionMeta(
            cache_hit=False,
            source="overpass",
            radius_m=radius,
            bounding_box=box,
            admin=admin,
            facility_count=facility_count,
            camp_count=camp_count,
            upserted=upserted if isinstance(upserted, dict) else None,
            fetched_at=_now(),
        ),
    )


@router.get("/geojson")
async def region_geojson(
    request: Request,
    lat: float = Query(..., ge=-90, le=90),
    lng: float = Query(..., ge=-180, le=180),
    radius_m: int = Query(25_000, ge=100, le=100_000),
) -> dict[str, Any]:
    supabase: SupabaseClient = request.app.state.supabase
    try:
        geojson = await _geojson(supabase, bounding_box(lat, lng, radius_m))
    except SupabaseNotConfigured as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    facility_count, camp_count = _feature_counts(geojson)
    return {
        "geojson": geojson,
        "admin": (await _admin_context(supabase, lat, lng)).model_dump(),
        "facility_count": facility_count,
        "camp_count": camp_count,
    }
