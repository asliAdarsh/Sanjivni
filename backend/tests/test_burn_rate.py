from app.services.burn_rate import build_board, hours_left, pillar_status, riskiest, survival_hours
from app.schemas import CampStockInput


def test_hours_left_matches_sql_formula():
    # 300 L for 100 people at 3 L/person/day -> exactly 24 h.
    assert hours_left(300, 3.0, 100) == 24.0
    assert hours_left(0, 3.0, 100) == 0.0
    assert hours_left(300, 0, 100) is None
    assert hours_left(300, 3.0, 0) is None


def test_status_thresholds():
    assert pillar_status(pillar="water", quantity=300, per_person_daily=3, people=100) == "critical"
    assert pillar_status(pillar="water", quantity=600, per_person_daily=3, people=100) == "low"
    assert pillar_status(pillar="water", quantity=1200, per_person_daily=3, people=100) == "stable"
    assert pillar_status(pillar="food", quantity=0, per_person_daily=0.6, people=50) == "critical"
    # Unknown consumption defaults to stable (staff has not entered a burn rate yet).
    assert pillar_status(pillar="blankets", quantity=10, per_person_daily=None, people=50) == "stable"


def test_volunteer_coverage_status():
    assert (
        pillar_status(
            pillar="volunteers", quantity=0, per_person_daily=0, people=0,
            available_volunteers=2, required_volunteers=10,
        )
        == "critical"
    )
    assert (
        pillar_status(
            pillar="volunteers", quantity=0, per_person_daily=0, people=0,
            available_volunteers=6, required_volunteers=10,
        )
        == "low"
    )
    assert (
        pillar_status(
            pillar="volunteers", quantity=0, per_person_daily=0, people=0,
            available_volunteers=10, required_volunteers=10,
        )
        == "stable"
    )


def test_board_is_ordered_and_flags_riskiest():
    board = build_board(
        100,
        [
            CampStockInput(pillar="volunteers", quantity=0, unit="people",
                           available_volunteers=9, required_volunteers=10),
            CampStockInput(pillar="water", quantity=300, unit="L", per_person_daily=3),
            CampStockInput(pillar="food", quantity=600, unit="kg", per_person_daily=0.6),
        ],
    )
    assert [row.pillar for row in board] == ["food", "water", "volunteers"]
    assert riskiest(board).pillar == "water"
    assert riskiest([]) is None


def test_survival_hours_is_binding_constraint():
    assert survival_hours(
        water_l=6, water_l_per_day=3, food_days=4, battery_pct=100, battery_drain_pct_per_hour=10
    ) == 10.0
    assert survival_hours(
        water_l=30, water_l_per_day=3, food_days=2, battery_pct=100, battery_drain_pct_per_hour=10
    ) == 10.0
