from datetime import UTC, datetime, timedelta

import pytest

from app.algorithms.aurora import (
    SkyHour,
    activity_from_kp,
    activity_from_ovation,
    assess_aurora,
    geomagnetic_latitude,
    kp_needed_for_horizon,
)
from app.schemas.aurora import KpReading, KpStatus, OvationGrid

NOW = datetime(2026, 12, 27, 6, tzinfo=UTC)
FAIRBANKS = (64.84, -147.72)


def sky(cloud: float | None = 5, sun: float = -30, time: datetime = NOW) -> SkyHour:
    return SkyHour(time, sun, moon_elevation_deg=-10, moon_illumination=0.5, cloud_cover_pct=cloud)


def kp(value: float) -> list[KpReading]:
    return [KpReading(time=NOW, kp=value, status=KpStatus.PREDICTED)]


def grid(cell: tuple[int, int, int] | None = None, valid_at: datetime = NOW) -> OvationGrid:
    values = [[0] * 360 for _ in range(181)]
    if cell:
        lat, lon, value = cell
        values[lat + 90][lon % 360] = value
    return OvationGrid(observed_at=NOW, valid_at=valid_at, values=values)


def index(sky_hour: SkyHour, kp_value: float, ovation: OvationGrid | None = None) -> int:
    return assess_aurora(*FAIRBANKS, [sky_hour], kp(kp_value), ovation).index


def test_geomagnetic_latitude_matches_known_sites() -> None:
    assert geomagnetic_latitude(*FAIRBANKS) == pytest.approx(65.5, abs=1)
    assert geomagnetic_latitude(80.8, -72.8) == pytest.approx(90, abs=0.01)


def test_storm_in_clear_dark_sky_is_high() -> None:
    result = assess_aurora(*FAIRBANKS, [sky()], kp(7), None)
    assert result.level == "High"
    assert result.best_time == NOW


@pytest.mark.parametrize(
    "blocked",
    [sky(cloud=100), sky(sun=10), sky(sun=-4)],
    ids=["overcast", "daylight", "civil twilight"],
)
def test_any_single_blocker_defeats_a_storm(blocked: SkyHour) -> None:
    assert index(blocked, 9) <= 5


def test_overcast_explanation_names_the_cloud() -> None:
    result = assess_aurora(*FAIRBANKS, [sky(cloud=95)], kp(7), None)
    assert any("favourable" in line for line in result.explanation)
    assert any("95%" in line and "block" in line for line in result.explanation)


def test_unknown_cloud_is_not_treated_as_clear() -> None:
    assert index(sky(cloud=None), 6) < index(sky(cloud=0), 6)


def test_activity_rises_with_kp_and_latitude() -> None:
    assert activity_from_kp(2, 60) < activity_from_kp(5, 60) < activity_from_kp(8, 60)
    assert activity_from_kp(3, 50) < activity_from_kp(3, 66)
    assert kp_needed_for_horizon(66) == 0
    assert kp_needed_for_horizon(30) > 9


def test_ovation_counts_poleward_cells_at_reduced_strength() -> None:
    overhead = activity_from_ovation(grid((55, 10, 50)), 55, 10)
    on_horizon = activity_from_ovation(grid((59, 10, 50)), 55, 10)
    behind = activity_from_ovation(grid((51, 10, 50)), 55, 10)
    assert overhead > on_horizon > behind == 0


def test_ovation_is_used_only_near_its_valid_time() -> None:
    later = sky(time=NOW + timedelta(hours=2))
    series = kp(3)
    result = assess_aurora(*FAIRBANKS, [sky(), later], series, grid(valid_at=NOW))
    assert [h.activity_basis for h in result.hours] == ["ovation", "kp"]


def test_without_any_geomagnetic_data_nothing_is_claimed() -> None:
    result = assess_aurora(*FAIRBANKS, [sky()], [], None)
    assert (result.level, result.index, result.best_time) == ("Unavailable", 0, None)
