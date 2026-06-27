from datetime import UTC, datetime, timedelta

import pytest

from app.algorithms.astronomy import (
    Darkness,
    classify_darkness,
    moon_illumination,
    night_events,
    solar_elevation,
)
from app.algorithms.geo import (
    BoundingBox,
    elevation_gain_loss,
    haversine_m,
    line_length_m,
    resample,
)
from app.algorithms.scoring import interpolate


def test_haversine_known_distance() -> None:
    paris, london = (2.3522, 48.8566), (-0.1276, 51.5072)
    assert haversine_m(paris, london) == pytest.approx(343_500, rel=0.005)


def test_resample_is_even_and_keeps_both_ends() -> None:
    line = [(0.0, 0.0), (0.001, 0.0), (0.01, 0.0)]
    samples = resample(line, 5)
    assert samples[0][1] == line[0]
    assert samples[-1][1] == pytest.approx(line[-1])
    assert [d for d, _ in samples] == pytest.approx([line_length_m(line) * i / 4 for i in range(5)])


def test_elevation_gain_ignores_noise_below_the_threshold() -> None:
    assert elevation_gain_loss([100, 102, 99, 101, 100], 5) == (0, 0)
    assert elevation_gain_loss([100, 150, 120, 200], 5) == (130, 30)
    assert elevation_gain_loss([], 5) == (0, 0)


def test_bounding_box_widens_with_latitude_and_stays_valid() -> None:
    equator, arctic = BoundingBox.around(0, 0, 10_000), BoundingBox.around(70, 0, 10_000)
    assert arctic.east > equator.east
    assert BoundingBox.around(89.99, 179.99, 50_000).north == 90
    assert BoundingBox.around(0, 179.99, 50_000).east == 180


def test_interpolate_clamps_outside_the_curve() -> None:
    curve = [(0, 0), (10, 100)]
    assert [interpolate(v, curve) for v in (-5, 5, 50)] == [0, 50, 100]


def test_seattle_sunset_matches_published_time() -> None:
    # timeanddate.com lists 16:20 PST for 21 December 2025.
    events = night_events(47.606, -122.332, datetime(2025, 12, 21, 20, tzinfo=UTC))
    assert events.sunset is not None
    published = datetime(2025, 12, 22, 0, 20, tzinfo=UTC)
    assert abs(events.sunset - published) < timedelta(minutes=2)


def test_twilight_events_are_in_order() -> None:
    e = night_events(47.6, -122.3, datetime(2026, 3, 20, 20, tzinfo=UTC))
    times = [e.sunset, e.civil_dusk, e.nautical_dusk, e.astronomical_dusk, e.solar_midnight,
             e.astronomical_dawn, e.nautical_dawn, e.civil_dawn, e.sunrise]  # fmt: skip
    assert all(times)
    assert times == sorted(times)


def test_polar_day_and_night_have_no_sunset() -> None:
    tromso = (69.65, 18.96)
    summer = night_events(*tromso, datetime(2026, 6, 21, 12, tzinfo=UTC))
    winter = night_events(*tromso, datetime(2026, 12, 21, 12, tzinfo=UTC))
    assert summer.sunset is None and summer.civil_dusk is None
    assert winter.sunset is None and winter.astronomical_dusk is not None


def test_darkness_bands() -> None:
    bands = [classify_darkness(e) for e in (5, -3, -9, -15, -25)]
    assert bands == list(Darkness)
    assert solar_elevation(0, 0, datetime(2026, 3, 20, 12, tzinfo=UTC)) > 85


def test_moon_illumination_at_known_phases() -> None:
    assert moon_illumination(datetime(2026, 1, 3, 10, tzinfo=UTC)) > 0.99
    assert moon_illumination(datetime(2026, 1, 18, 20, tzinfo=UTC)) < 0.01
