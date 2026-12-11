from app.services.nominatim import build_admin_units, slugify

REVERSE = {
    "name": "Jaipur Municipal Corporation",
    "osm_type": "relation",
    "osm_id": 7923743,
    "address": {
        "city": "Jaipur Municipal Corporation",
        "state_district": "Jaipur",
        "state": "Rajasthan",
        "country": "India",
        "country_code": "in",
    },
}

RESOLVED = {
    1: {
        "name": "Rajasthan",
        "osm_type": "relation",
        "osm_id": 1942920,
        "namedetails": {"name:hi": "राजस्थान"},
    },
    2: {
        "name": "Jaipur",
        "osm_type": "relation",
        "osm_id": 1950062,
        "namedetails": {"name:hi": "जयपुर"},
    },
    3: {
        "name": "Jaipur Municipal Corporation",
        "osm_type": "relation",
        "osm_id": 7923743,
    },
}


def test_hierarchy_uses_osm_identities_as_pcodes():
    units, context = build_admin_units(REVERSE, RESOLVED, 26.85, 75.80)
    assert [unit.level for unit in units] == [1, 2, 3]
    assert [unit.pcode for unit in units] == [
        "osm:R1942920",
        "osm:R1950062",
        "osm:R7923743",
    ]
    assert units[1].parent_pcode == "osm:R1942920"
    assert units[2].parent_pcode == "osm:R1950062"
    assert units[0].name_en == "Rajasthan"
    assert units[0].name_local == "राजस्थान"
    assert units[1].name_local == "जयपुर"
    assert context.adm1_name == "Rajasthan"
    assert context.adm2_name == "Jaipur"
    assert context.adm3_pcode == "osm:R7923743"


def test_missing_search_falls_back_without_losing_hierarchy():
    units, context = build_admin_units(REVERSE, {1: None, 2: None, 3: None}, 26.85, 75.80)
    assert units[0].pcode == "admin:rajasthan:l1"
    assert units[1].pcode == "admin:jaipur:l2"
    # Municipality falls back to the reverse-geocode top-level identity.
    assert context.adm3_name == "Jaipur Municipal Corporation"
    assert len({unit.pcode for unit in units}) == 3


def test_slugify_is_stable():
    assert slugify("Jaipur Municipal Corporation") == "jaipur-municipal-corporation"
    assert slugify("  --  ") == "unknown"
