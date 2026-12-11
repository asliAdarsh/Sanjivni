from fastapi.testclient import TestClient

from app.main import app


def test_health_and_docs_available():
    with TestClient(app) as client:
        health = client.get("/health")
        assert health.status_code == 200
        body = health.json()
        assert body["status"] == "ok"
        assert body["supabase_configured"] is False

        assert client.get("/docs").status_code == 200


def test_camp_board_preview_uses_shared_burn_rate_maths():
    payload = {
        "sheltered_count": 100,
        "stock": [
            {"pillar": "water", "quantity": 300, "unit": "L", "per_person_daily": 3},
            {
                "pillar": "volunteers",
                "quantity": 0,
                "unit": "people",
                "available_volunteers": 3,
                "required_volunteers": 10,
            },
        ],
    }
    with TestClient(app) as client:
        response = client.post("/api/camps/board/preview", json=payload)
    assert response.status_code == 200
    body = response.json()
    assert body["sheltered_count"] == 100
    assert body["rows"][0]["hours_left"] == 24.0
    assert body["rows"][0]["status"] == "critical"
    assert body["riskiest"]["pillar"] == "water"


def test_region_sync_without_credentials_is_503():
    with TestClient(app) as client:
        response = client.post("/api/region/sync", json={"lat": 26.85, "lng": 75.82})
    assert response.status_code == 503
