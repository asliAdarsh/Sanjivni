"""Survival burn-rate maths shared by the 5-pillar board and API previews.

Mirrors public.hours_to_zero / camp_pillar_board so offline and server agree.
"""

from __future__ import annotations

from typing import Iterable, Literal

from ..schemas import BurnRateRow, CampStockInput, PillarStatus

PILLAR_ORDER: tuple[str, ...] = ("food", "water", "medicine", "blankets", "volunteers")
STATUS_RANK: dict[str, int] = {"critical": 0, "low": 1, "stable": 2}


def hours_left(
    quantity: float | None, per_person_daily: float | None, people: int | None
) -> float | None:
    if quantity is None or per_person_daily is None or people is None:
        return None
    if per_person_daily <= 0 or people <= 0:
        return None
    return round((quantity / (per_person_daily * people)) * 24.0, 1)


def pillar_status(
    *,
    pillar: str,
    quantity: float,
    per_person_daily: float | None,
    people: int,
    available_volunteers: int = 0,
    required_volunteers: int = 0,
    override: PillarStatus | None = None,
) -> PillarStatus:
    if override:
        return override
    if pillar == "volunteers":
        if required_volunteers <= 0 or available_volunteers >= required_volunteers:
            return "stable"
        if available_volunteers >= -(-required_volunteers // 2):  # ceil(n/2)
            return "low"
        return "critical"
    hours = hours_left(quantity, per_person_daily, people)
    if hours is None:
        return "stable"
    if quantity <= 0 or hours <= 24:
        return "critical"
    if hours <= 72:
        return "low"
    return "stable"


def build_board(sheltered_count: int, stock: Iterable[CampStockInput]) -> list[BurnRateRow]:
    rows: list[BurnRateRow] = []
    for item in stock:
        rows.append(
            BurnRateRow(
                pillar=item.pillar,
                quantity=item.quantity,
                unit=item.unit,
                hours_left=(
                    None
                    if item.pillar == "volunteers"
                    else hours_left(item.quantity, item.per_person_daily, sheltered_count)
                ),
                status=pillar_status(
                    pillar=item.pillar,
                    quantity=item.quantity,
                    per_person_daily=item.per_person_daily,
                    people=sheltered_count,
                    available_volunteers=item.available_volunteers,
                    required_volunteers=item.required_volunteers,
                    override=item.status_override,
                ),
            )
        )
    rows.sort(key=lambda row: PILLAR_ORDER.index(row.pillar) if row.pillar in PILLAR_ORDER else 99)
    return rows


def riskiest(rows: Iterable[BurnRateRow]) -> BurnRateRow | None:
    candidates = list(rows)
    if not candidates:
        return None
    return sorted(
        candidates,
        key=lambda row: (
            STATUS_RANK[row.status],
            row.hours_left if row.hours_left is not None else float("inf"),
        ),
    )[0]


def survival_hours(
    *,
    water_l: float,
    water_l_per_day: float,
    food_days: float,
    battery_pct: float,
    battery_drain_pct_per_hour: float,
) -> float:
    """Whichever runs out first: water, food, power. Never negative."""
    water_hours = (water_l / water_l_per_day) * 24 if water_l_per_day > 0 else float("inf")
    food_hours = food_days * 24
    battery_hours = (
        battery_pct / battery_drain_pct_per_hour if battery_drain_pct_per_hour > 0 else float("inf")
    )
    return round(max(0.0, min(water_hours, food_hours, battery_hours)), 1)
