from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

FacilityType = Literal[
    "hospital", "clinic", "doctors", "pharmacy", "health_post", "assembly_point", "shelter",
    "police_station", "bus_station", "train_station", "fire_station"
]
Pillar = Literal["food", "water", "medicine", "blankets", "volunteers"]
PillarStatus = Literal["critical", "low", "stable"]


class RegionSyncRequest(BaseModel):
    lat: float = Field(..., ge=-90, le=90)
    lng: float = Field(..., ge=-180, le=180)
    radius_m: int | None = Field(default=None, ge=100, le=100_000)
    force: bool = False


class AdminUnitIn(BaseModel):
    model_config = ConfigDict(extra="ignore")

    pcode: str
    level: int = Field(..., ge=1, le=3)
    name_en: str
    name_local: str | None = None
    parent_pcode: str | None = None
    centroid_lat: float | None = None
    centroid_lng: float | None = None


class FacilityIn(BaseModel):
    model_config = ConfigDict(extra="ignore")

    osm_id: str
    name_en: str
    name_local: str | None = None
    type: FacilityType
    lat: float = Field(..., ge=-90, le=90)
    lng: float = Field(..., ge=-180, le=180)
    phone: str | None = None
    address: str | None = None
    beds_total: int | None = Field(default=None, ge=0)
    beds_available: int | None = Field(default=None, ge=0)
    adm1_pcode: str | None = None
    adm2_pcode: str | None = None
    adm3_pcode: str | None = None


class BoundingBox(BaseModel):
    min_lat: float
    min_lng: float
    max_lat: float
    max_lng: float


class AdminContext(BaseModel):
    adm1_pcode: str | None = None
    adm1_name: str | None = None
    adm2_pcode: str | None = None
    adm2_name: str | None = None
    adm3_pcode: str | None = None
    adm3_name: str | None = None


class RegionMeta(BaseModel):
    cache_hit: bool
    source: Literal["postgis", "overpass"]
    radius_m: int
    bounding_box: BoundingBox
    admin: AdminContext
    facility_count: int
    camp_count: int
    upserted: dict[str, Any] | None = None
    fetched_at: str


class RegionSyncResponse(BaseModel):
    geojson: dict[str, Any]
    meta: RegionMeta


class CampStockInput(BaseModel):
    pillar: Pillar
    quantity: float = Field(..., ge=0)
    unit: str
    per_person_daily: float | None = Field(default=None, ge=0)
    available_volunteers: int = Field(default=0, ge=0)
    required_volunteers: int = Field(default=0, ge=0)
    status_override: PillarStatus | None = None


class BurnRateRequest(BaseModel):
    sheltered_count: int = Field(..., ge=0)
    stock: list[CampStockInput]


class BurnRateRow(BaseModel):
    pillar: Pillar
    quantity: float
    unit: str
    hours_left: float | None
    status: PillarStatus


class BurnRateResponse(BaseModel):
    sheltered_count: int
    rows: list[BurnRateRow]
    riskiest: BurnRateRow | None


class RouteQuery(BaseModel):
    from_lat: float = Field(..., ge=-90, le=90)
    from_lng: float = Field(..., ge=-180, le=180)
    to_lat: float = Field(..., ge=-90, le=90)
    to_lng: float = Field(..., ge=-180, le=180)


class BlockedPoint(BaseModel):
    id: str
    kind: str
    lat: float
    lng: float
    radius_m: int
    description: str = ""


class RouteResponse(BaseModel):
    geojson: dict[str, Any]
    distance_m: float
    duration_s: float
    detour_used: bool
    blocked_points: list[BlockedPoint]


class HealthResponse(BaseModel):
    status: Literal["ok"]
    supabase_configured: bool
    scheduler_running: bool
    time: str
