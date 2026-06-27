"""Weather for arbitrary places, cached because models only update every hour or so."""

import math
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from typing import Any

from app.algorithms.geo import BoundingBox
from app.core.cache import Cache, CacheEntry
from app.providers.base import ForecastPoint, ForecastProvider
from app.schemas.common import Coordinates, DataKind, SourceMeta
from app.schemas.weather import (
    CurrentWeatherResponse,
    ForecastResponse,
    GridPoint,
    PointForecast,
    WeatherGrid,
)

FORECAST_TTL = timedelta(minutes=15)
FORECAST_DAYS = 7
# Rounding to about 1 km lets nearby requests share an entry. Models are far coarser.
COORDINATE_DIGITS = 2

GRID_TTL = timedelta(hours=1)
GRID_SPACINGS_DEG = (0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0, 20.0, 30.0)
# The coarsest spacing needs 91 points for a view of the whole world.
MAX_GRID_POINTS = 96
GRID_PAST_HOURS = 24
GRID_FUTURE_HOURS = 72
GRID_FIELDS = (
    "temperature_c",
    "precipitation_mm",
    "snowfall_cm",
    "cloud_cover_pct",
    "wind_speed_kmh",
    "wind_direction_deg",
)


class WeatherService:
    def __init__(self, provider: ForecastProvider, cache: Cache) -> None:
        self._provider = provider
        self._cache = cache

    async def forecast(self, lat: float, lon: float) -> ForecastResponse:
        lat, lon = round(lat, COORDINATE_DIGITS), round(lon, COORDINATE_DIGITS)

        async def fetch() -> Any:
            points = [ForecastPoint(lat, lon)]
            result = await self._provider.forecast(points, days=FORECAST_DAYS)
            return result[0].model_dump(mode="json")

        entry = await self._cache.get_or_fetch(f"forecast:{lat}:{lon}", FORECAST_TTL, fetch)
        forecast = PointForecast.model_validate(entry.value)
        return ForecastResponse(
            location=Coordinates(latitude=lat, longitude=lon),
            source=self.source(entry, DataKind.FORECAST, forecast),
            **forecast.model_dump(exclude={"latitude", "longitude"}),
        )

    async def current(self, lat: float, lon: float) -> CurrentWeatherResponse:
        forecast = await self.forecast(lat, lon)
        # Open-Meteo derives "current" from models rather than a station at this point.
        source = forecast.source.model_copy(
            update={
                "kind": DataKind.ANALYSIS,
                "observed_at": forecast.current.time,
                "valid_from": None,
                "valid_to": None,
            }
        )
        return CurrentWeatherResponse(
            location=forecast.location,
            timezone=forecast.timezone,
            elevation_m=forecast.elevation_m,
            current=forecast.current,
            source=source,
        )

    async def at_points(
        self, key: str, points: Sequence[ForecastPoint]
    ) -> tuple[list[PointForecast], CacheEntry]:
        """Forecasts for a named set of points, fetched in one request."""

        async def fetch() -> Any:
            result = await self._provider.forecast(points, days=FORECAST_DAYS)
            return [f.model_dump(mode="json") for f in result]

        entry = await self._cache.get_or_fetch(f"points:{key}", FORECAST_TTL, fetch)
        return [PointForecast.model_validate(v) for v in entry.value], entry

    async def grid(self, box: BoundingBox) -> WeatherGrid:
        """Forecast values on a lattice covering `box`.

        Lattice points sit at fixed multiples of the spacing and are cached one by one, so
        panning the map only requests the points that just came into view.
        """
        spacing, rows, columns, south, west = lattice(box)
        points = [
            ForecastPoint(round(south + r * spacing, 4), round(west + c * spacing, 4))
            for r in range(rows)
            for c in range(columns)
        ]
        keys = [f"grid:{p.latitude}:{_wrap(p.longitude)}" for p in points]
        entries = await self._cache.get_many(keys, GRID_TTL)
        # A global view can repeat a meridian, so request each lattice point only once.
        missing = {
            key: ForecastPoint(p.latitude, _wrap(p.longitude))
            for key, p, entry in zip(keys, points, entries, strict=True)
            if (entry is None or entry.stale) and abs(p.latitude) <= 90
        }
        fetched: dict[str, CacheEntry] = {}
        if missing:
            forecasts = await self._provider.forecast(list(missing.values()), days=5, past_days=2)
            values = {k: _columns(f) for k, f in zip(missing, forecasts, strict=True)}
            fetched = await self._cache.set_many(values, GRID_TTL)

        hour = datetime.now(UTC).replace(minute=0, second=0, microsecond=0)
        start = hour - timedelta(hours=GRID_PAST_HOURS)
        count = GRID_PAST_HOURS + GRID_FUTURE_HOURS + 1
        resolved = [fetched.get(k) or e for k, e in zip(keys, entries, strict=True)]
        present = [e for e in resolved if e]
        return WeatherGrid(
            spacing_deg=spacing,
            rows=rows,
            columns=columns,
            south=south,
            west=west,
            times=[start + timedelta(hours=i) for i in range(count)],
            points=[
                _grid_point(p, e.value, start, count) if e else None
                for p, e in zip(points, resolved, strict=True)
            ],
            source=SourceMeta(
                provider=self._provider.name,
                attribution=self._provider.attribution,
                kind=DataKind.FORECAST,
                fetched_at=min((e.fetched_at for e in present), default=hour),
                valid_from=start,
                valid_to=start + timedelta(hours=count),
            ),
        )

    def source(self, entry: CacheEntry, kind: DataKind, forecast: PointForecast) -> SourceMeta:
        return SourceMeta(
            provider=self._provider.name,
            attribution=self._provider.attribution,
            kind=kind,
            fetched_at=entry.fetched_at,
            valid_from=forecast.hourly[0].time,
            valid_to=forecast.hourly[-1].time + timedelta(hours=1),
            stale=entry.stale,
        )


def lattice(box: BoundingBox) -> tuple[float, int, int, float, float]:
    """Finest spacing whose lattice covers the box within the point limit."""
    for spacing in GRID_SPACINGS_DEG:
        south_index = max(math.floor(box.south / spacing), math.ceil(-90 / spacing))
        north_index = min(math.ceil(box.north / spacing), math.floor(90 / spacing))
        west_index, east_index = math.floor(box.west / spacing), math.ceil(box.east / spacing)
        rows, columns = north_index - south_index + 1, east_index - west_index + 1
        if rows * columns <= MAX_GRID_POINTS or spacing == GRID_SPACINGS_DEG[-1]:
            break
    return spacing, rows, columns, round(south_index * spacing, 4), round(west_index * spacing, 4)


def _wrap(lon: float) -> float:
    return round((lon + 180) % 360 - 180, 4)


def _columns(forecast: PointForecast) -> dict[str, Any]:
    return {
        "start": forecast.hourly[0].time.timestamp(),
        **{field: [getattr(h, field) for h in forecast.hourly] for field in GRID_FIELDS},
    }


def _grid_point(
    point: ForecastPoint, columns: dict[str, Any], start: datetime, count: int
) -> GridPoint:
    """Cut the shared time window out of a series that starts at the point's local midnight."""
    offset = round((start.timestamp() - columns["start"]) / 3600)

    def window(series: list[float | None]) -> list[float | None]:
        return [series[i] if 0 <= i < len(series) else None for i in range(offset, offset + count)]

    return GridPoint(
        latitude=point.latitude,
        longitude=point.longitude,
        **{field: window(columns[field]) for field in GRID_FIELDS},
    )
