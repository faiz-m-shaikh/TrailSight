from collections.abc import Sequence
from datetime import UTC, datetime, timedelta

from fakeredis import FakeAsyncRedis

from app.algorithms.geo import BoundingBox
from app.core.cache import Cache
from app.providers.base import ForecastPoint
from app.schemas.weather import Conditions, PointForecast
from app.services.weather import MAX_GRID_POINTS, WeatherService, lattice
from tests.conftest import make_hour


class FakeForecasts:
    """Temperature equals the UTC hour of day, so misaligned series are easy to spot."""

    name, attribution = "Fake", "Fake"

    def __init__(self) -> None:
        self.requested: list[ForecastPoint] = []

    async def forecast(
        self, points: Sequence[ForecastPoint], *, days: int, past_days: int = 0
    ) -> list[PointForecast]:
        self.requested += points
        return [self._forecast(p, days, past_days) for p in points]

    def _forecast(self, point: ForecastPoint, days: int, past_days: int) -> PointForecast:
        # Real series start at local midnight, which differs from point to point.
        offset = timedelta(hours=round(point.longitude / 15))
        midnight = datetime.now(UTC).replace(hour=0, minute=0, second=0, microsecond=0)
        start = midnight - offset - timedelta(days=past_days)
        times = [start + timedelta(hours=i) for i in range((days + past_days) * 24)]
        return PointForecast(
            latitude=point.latitude,
            longitude=point.longitude,
            timezone="UTC",
            utc_offset_seconds=0,
            current=Conditions(time=start),
            hourly=[make_hour(t, temperature_c=t.hour) for t in times],
        )


def test_lattice_covers_the_box_within_the_limit() -> None:
    for box in (BoundingBox(-122.2, 46.6, -121.4, 47.1), BoundingBox(-180, -85, 180, 85)):
        spacing, rows, columns, south, west = lattice(box)
        assert rows * columns <= MAX_GRID_POINTS
        assert west <= box.west and west + (columns - 1) * spacing >= box.east
        assert south <= box.south and south + (rows - 1) * spacing >= box.north


async def test_points_in_different_time_zones_are_aligned(redis: FakeAsyncRedis) -> None:
    grid = await WeatherService(FakeForecasts(), Cache(redis)).grid(BoundingBox(-170, -60, 170, 60))
    expected = [float(t.hour) for t in grid.times]
    assert all(p is not None and p.temperature_c == expected for p in grid.points)


async def test_panning_only_requests_new_points(redis: FakeAsyncRedis) -> None:
    provider = FakeForecasts()
    service = WeatherService(provider, Cache(redis))
    first = await service.grid(BoundingBox(10, 40, 13, 42))
    before = len(provider.requested)
    assert before == first.rows * first.columns
    await service.grid(BoundingBox(10.5, 40, 13.5, 42))
    assert 0 < len(provider.requested) - before < before
