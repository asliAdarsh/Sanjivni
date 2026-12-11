from app.services.overpass import haversine_m
from app.services.routing import blocking_blocks, detour_waypoint

ROUTE = [(75.80, 26.80), (75.80, 26.82), (75.80, 26.85), (75.80, 26.90)]


def test_route_inside_block_radius_is_flagged():
    blocks = [
        {"id": "b1", "kind": "landslide", "lat": 26.85, "lng": 75.8001, "radius_m": 500},
        {"id": "b2", "kind": "road_block", "lat": 26.85, "lng": 75.90, "radius_m": 500},
    ]
    hits = blocking_blocks(ROUTE, blocks, ref_lat=26.85)
    assert [hit[0]["id"] for hit in hits] == ["b1"]


def test_detour_waypoint_clears_the_hazard():
    block = {"id": "b1", "kind": "flood", "lat": 26.85, "lng": 75.80, "radius_m": 800}
    lat, lng = detour_waypoint(block, ROUTE, ref_lat=26.85)
    clearance = haversine_m(block["lat"], block["lng"], lat, lng)
    assert clearance >= 800
    assert 26.80 <= lat <= 26.90
    assert -180 <= lng <= 180


def test_route_outside_radius_not_flagged():
    blocks = [{"id": "b3", "kind": "road_block", "lat": 26.85, "lng": 75.86, "radius_m": 200}]
    assert blocking_blocks(ROUTE, blocks, ref_lat=26.85) == []
