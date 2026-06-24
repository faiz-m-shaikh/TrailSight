from datetime import UTC, datetime, timedelta

import pytest
from pydantic import ValidationError

from app.algorithms.hiking import (
    CAUTION_SCORE_CAP,
    SEVERE_SCORE_CAP,
    HikingWeights,
    assess_hike,
    best_window,
    estimate_duration_hours,
)
from tests.conftest import make_hour, make_hours

START = datetime(2026, 7, 1, 8, tzinfo=UTC)


def test_ideal_weather_scores_high_without_warnings() -> None:
    result = assess_hike(make_hours(5))
    assert result.score >= 95
    assert result.rating == "Excellent"
    assert result.warnings == []


@pytest.mark.parametrize(
    ("code", "conditions"),
    [
        ("thunderstorm", {"weather_code": 95}),
        ("freezing_rain", {"weather_code": 66}),
        ("damaging_gusts", {"wind_gust_kmh": 80}),
        ("extreme_cold", {"apparent_temperature_c": -25}),
        ("extreme_heat", {"apparent_temperature_c": 40}),
        ("heavy_precipitation", {"precipitation_mm": 9}),
    ],
)
def test_one_severe_hour_caps_an_otherwise_ideal_hike(code: str, conditions: dict) -> None:
    hours = [*make_hours(4), make_hour(START + timedelta(hours=4), **conditions)]
    result = assess_hike(hours)
    assert result.score <= SEVERE_SCORE_CAP
    assert [w.code for w in result.warnings] == [code]
    assert result.warnings[0].time == hours[-1].time


def test_caution_caps_less_strictly_than_severe() -> None:
    result = assess_hike(make_hours(3, visibility_m=800))
    assert SEVERE_SCORE_CAP < result.score <= CAUTION_SCORE_CAP


def test_high_uv_is_reported_without_lowering_the_score() -> None:
    result = assess_hike(make_hours(3, uv_index=9))
    assert [w.code for w in result.warnings] == ["very_high_uv"]
    assert result.score >= 95


def test_missing_factor_is_excluded_and_its_weight_shared() -> None:
    result = assess_hike(make_hours(3, visibility_m=None))
    assert result.unavailable_factors == ["Visibility"]
    assert sum(f.weight for f in result.factors) == pytest.approx(1, abs=0.01)
    assert result.score >= 95


def test_weights_change_the_result() -> None:
    windy = make_hours(3, wind_speed_kmh=38)
    lenient = assess_hike(windy, HikingWeights(wind=0.01))
    strict = assess_hike(windy, HikingWeights(wind=5))
    assert strict.score < lenient.score


def test_all_zero_weights_are_rejected() -> None:
    with pytest.raises(ValidationError):
        HikingWeights(temperature=0, wind=0, precipitation=0, visibility=0, cloud_cover=0)


def test_best_window_avoids_afternoon_rain() -> None:
    hours = [make_hour(START + timedelta(hours=i), precipitation_mm=4 if i >= 5 else 0)
             for i in range(10)]  # fmt: skip
    result = best_window(hours, 4, START, START + timedelta(hours=10))
    assert result is not None
    assert result.window_end <= START + timedelta(hours=5)


def test_best_window_is_none_when_the_hike_does_not_fit() -> None:
    assert best_window(make_hours(10), 6, START, START + timedelta(hours=5)) is None


def test_naismith_duration() -> None:
    assert estimate_duration_hours(10_000, 600) == pytest.approx(3)
    assert estimate_duration_hours(10_000, None) == pytest.approx(2)
