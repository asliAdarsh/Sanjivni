from app.services.overpass import bounding_box, haversine_m, normalize_elements


def test_bounding_box_contains_center_and_scales_longitude():
    box = bounding_box(26.85, 75.82, 25_000)
    assert box.min_lat < 26.85 < box.max_lat
    assert box.min_lng < 75.82 < box.max_lng
    # At 26.85N a degree of longitude is shorter than a degree of latitude.
    assert (box.max_lng - box.min_lng) > (box.max_lat - box.min_lat)


def test_haversine_jaipur_landmarks():
    # Poornima University -> Jaipur Junction is roughly 16.5 km.
    distance = haversine_m(26.7677, 75.8504, 26.9196, 75.7880)
    assert 14_000 < distance < 19_000


def test_normalize_osm_elements_to_centroid_facilities():
    elements = [
        {
            "type": "node",
            "id": 1,
            "lat": 26.85,
            "lon": 75.80,
            "tags": {
                "amenity": "hospital",
                "name": "Bir Hospital",
                "name:en": "Bir Hospital",
                "name:hi": "वीर अस्पताल",
                "phone": "+977-1-4221119",
                "beds": "400",
            },
        },
        {
            "type": "way",
            "id": 2,
            "center": {"lat": 26.86, "lon": 75.81},
            "tags": {"amenity": "clinic", "name": "City Clinic"},
        },
        {
            "type": "relation",
            "id": 3,
            "bounds": {"minlat": 26.87, "minlon": 75.82, "maxlat": 26.88, "maxlon": 75.83},
            "tags": {"emergency": "assembly_point", "name": "Tundikhel Ground"},
        },
        {
            "type": "node",
            "id": 4,
            "lat": 26.84,
            "lon": 75.79,
            "tags": {"amenity": "pharmacy"},
        },
        {
            "type": "node",
            "id": 5,
            "lat": 26.83,
            "lon": 75.78,
            "tags": {"healthcare": "health_post", "name:en": "Health Post", "name:ne": "स्वास्थ्य चौकी"},
        },
        {
            "type": "node",
            "id": 1,
            "lat": 26.85,
            "lon": 75.80,
            "tags": {"amenity": "hospital", "name": "Bir Hospital"},
        },
        {
            "type": "node",
            "id": 6,
            "lat": 26.845,
            "lon": 75.805,
            "tags": {"amenity": "police", "name": "Sanganer Police Station"},
        },
        {
            "type": "node",
            "id": 7,
            "lat": 26.844,
            "lon": 75.806,
            "tags": {"railway": "station", "name": "Sanganer Railway Station"},
        },
    ]

    result = normalize_elements(elements, origin_lat=26.85, origin_lng=75.80)

    by_id = {facility.osm_id: facility for facility in result}
    assert set(by_id) == {"node/1", "way/2", "relation/3", "node/5", "node/6", "node/7"}
    assert by_id["node/1"].type == "hospital"
    assert by_id["node/1"].name_local == "वीर अस्पताल"
    assert by_id["node/1"].phone == "+97714221119"
    assert by_id["node/1"].beds_total == 400
    assert by_id["way/2"].lat == 26.86
    assert by_id["relation/3"].type == "assembly_point"
    assert by_id["relation/3"].lat == 26.875
    assert by_id["node/5"].type == "health_post"
    assert by_id["node/6"].type == "police_station"
    assert by_id["node/7"].type == "train_station"
