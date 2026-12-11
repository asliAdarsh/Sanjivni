from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request

from ..schemas import BurnRateRequest, BurnRateResponse, CampStockInput
from ..services.burn_rate import build_board, riskiest
from ..services.supabase import SupabaseClient, SupabaseNotConfigured

router = APIRouter(prefix="/api/camps", tags=["camps"])


@router.get("/nearby")
async def nearby_camps(
    request: Request,
    lat: float = Query(..., ge=-90, le=90),
    lng: float = Query(..., ge=-180, le=180),
    radius_m: int = Query(25_000, ge=100, le=100_000),
    limit: int = Query(100, ge=1, le=500),
) -> dict[str, Any]:
    supabase: SupabaseClient = request.app.state.supabase
    try:
        rows = await supabase.rpc(
            "nearby_camps",
            {"p_lat": lat, "p_lng": lng, "p_radius_m": radius_m, "p_limit": limit},
        )
    except SupabaseNotConfigured as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return {"camps": rows or []}


@router.get("/{camp_id}/board", response_model=BurnRateResponse)
async def camp_board(camp_id: str, request: Request) -> BurnRateResponse:
    supabase: SupabaseClient = request.app.state.supabase
    try:
        rows = await supabase.select(
            "camps",
            {"id": f"eq.{camp_id}", "limit": "1"},
            columns="id,name,sheltered_count,camp_stock(pillar,quantity,unit,per_person_daily,"
            "available_volunteers,required_volunteers,status_override)",
        )
    except SupabaseNotConfigured as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    if not rows:
        raise HTTPException(status_code=404, detail="camp not found")

    camp = rows[0]
    stock = [
        CampStockInput(
            pillar=item["pillar"],
            quantity=item.get("quantity") or 0,
            unit=item.get("unit") or "units",
            per_person_daily=item.get("per_person_daily"),
            available_volunteers=item.get("available_volunteers") or 0,
            required_volunteers=item.get("required_volunteers") or 0,
            status_override=item.get("status_override"),
        )
        for item in (camp.get("camp_stock") or [])
    ]
    sheltered = int(camp.get("sheltered_count") or 0)
    board = build_board(sheltered, stock)
    return BurnRateResponse(sheltered_count=sheltered, rows=board, riskiest=riskiest(board))


@router.post("/board/preview", response_model=BurnRateResponse)
async def preview_board(payload: BurnRateRequest) -> BurnRateResponse:
    """Offline-capable helper: same maths as the SQL view, so clients can verify."""
    rows = build_board(payload.sheltered_count, payload.stock)
    return BurnRateResponse(sheltered_count=payload.sheltered_count, rows=rows, riskiest=riskiest(rows))
