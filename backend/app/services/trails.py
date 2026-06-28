"""Trail discovery, elevation profiles, and weather along a route."""

import asyncio
import logging
import math
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta

from app.algorithms.geo import BoundingBox, elevation_gain_loss, resample
from app.algorithms.hiking import HikingWeights, best_window, estimate_duration_hours
from app.core.errors import ProviderError
from app.database.session import SessionFactory
from app.providers.base import ForecastPoint
from app.providers.overpass import OverpassProvider
from app.repositories.trails import TrailFilters, TrailRepository, TrailSort
from app.schemas.common import DataKind, SourceMeta
from app.schemas.locations import Feature
from app.schemas.trails import (
    ProfilePoint,
    RouteSample,
    TrailDetail,
    TrailSearchResponse,
    TrailWeatherResponse,
)
from app.schemas.weather import ForecastResponse, HourlyConditions, PointForecast
from app.services.elevation import ElevationService
from app.services.weather import WeatherService

logger = logging.getLogger(__name__)

# Trails change slowly, and Overpass is a shared community service.
AREA_MAX_AGE = timedelta(days=14)
# Download more than was asked for, so small pans and repeat searches stay local.
AREA_MARGIN = 1.3

PROFILE_SPACING_M = 40
PROFILE_MAX_POINTS = 240
# Below this, changes between samples are mostly DEM noise.
GAIN_THRESHOLD_M = 5
WHOLE_TRAIL_SHARE = 0.95

NEARBY_RADIUS_M = 1500
NEARBY_LIMIT = 12

# Forecast models resolve a few kilometres at best, so closer samples add no information.
WEATHER_SAMPLE_SPACING_M = 3000
MAX_WEATHER_SAMPLES = 5
MAX_WINDOW_HOURS = 12

WEATHER_NOTE = (
    "Sampled at {count} point(s) on the route, adjusted to terrain height where known. "
    "Weather models resolve a few kilometres, so values are approximate."
)


@dataclass(frozen=True)
class _SamplePoint:
    distance_m: float
    latitude: float
    longitude: float
    elevation_m: float | None


class TrailService:
    def __init__(
        self,
        provider: OverpassProvider,
        elevation: ElevationService,
        weather: WeatherService,
        sessions: SessionFactory,
        weights: HikingWeights,
    ) -> None:
        self._provider = provider
        self._elevation = elevation
        self._weather = weather
        self._sessions = sessions
        self._weights = weights
        # Overpass allows few parallel queries per client, and one at a time also stops two
        # requests from downloading the same area.
        self._download_lock = asyncio.Lock()

    async def search(
        self,
        lat: float,
        lon: float,
        radius_m: float,
        filters: TrailFilters,
        *,
        sort: TrailSort = TrailSort.DISTANCE,
        limit: int,
        offset: int = 0,
    ) -> TrailSearchResponse:
        fetched_at, failure = await self._ensure_area(lat, lon, radius_m)
        async with self._sessions() as session:
            trails, total = await TrailRepository(session).search(
                lat, lon, radius_m, filters, sort=sort, limit=limit, offset=offset
            )
        if failure and not trails:
            raise failure
        return TrailSearchResponse(
            results=trails,
            total=total,
            limit=limit,
            offset=offset,
            source=self._source(fetched_at, stale=failure is not None),
        )

    async def nearby_features(
        self, lat: float, lon: float, radius_m: float, kinds: Sequence[str], limit: int
    ) -> list[Feature]:
        _, failure = await self._ensure_area(lat, lon, radius_m)
        async with self._sessions() as session:
            features = await TrailRepository(session).features_near_point(
                lat, lon, radius_m, kinds, limit
            )
        if failure and not features:
            raise failure
        return features

    async def detail(self, trail_id: int) -> TrailDetail:
        await self._ensure_profile(trail_id)
        async with self._sessions() as session:
            repository = TrailRepository(session)
            summary, row = await repository.get(trail_id)
            _, section_m = await repository.longest_section(trail_id)
            trailhead = await repository.trailhead(trail_id)
            nearby = await repository.features_near_trail(trail_id, NEARBY_RADIUS_M, NEARBY_LIMIT)
        profile = [ProfilePoint.model_validate(p) for p in row.profile or []]
        heights = [p.elevation_m for p in profile]
        return TrailDetail(
            **summary.model_dump(),
            surface=row.surface,
            elevation_loss_m=row.elevation_loss_m,
            min_elevation_m=min(heights, default=None),
            max_elevation_m=max(heights, default=None),
            profile=profile,
            profile_covers_whole_trail=section_m >= WHOLE_TRAIL_SHARE * row.length_m,
            trailhead=trailhead,
            nearby=nearby,
            fetched_at=row.fetched_at,
            source=self._source(row.fetched_at),
            elevation_source=(
                self._elevation.source(row.profile_provider, row.profiled_at)
                if row.profile_provider and row.profiled_at
                else None
            ),
        )

    async def weather(self, trail_id: int, day: date | None) -> TrailWeatherResponse:
        """Forecast along the trail, and the best daylight window on `day` (default today)."""
        detail = await self.detail(trail_id)
        points = _sample_points(detail)
        key = f"trail:{trail_id}:{detail.fetched_at.timestamp():.0f}:{len(points)}"
        forecasts, entry = await self._weather.at_points(
            key,
            [ForecastPoint(p.latitude, p.longitude, p.elevation_m) for p in points],
        )
        duration = estimate_duration_hours(detail.length_m, detail.elevation_gain_m)
        window_hours = min(max(1, math.ceil(duration)), MAX_WINDOW_HOURS)
        earliest, latest = daylight_limits(forecasts[0], day)
        worst = worst_along_route([f.hourly for f in forecasts])
        return TrailWeatherResponse(
            trail_id=trail_id,
            timezone=forecasts[0].timezone,
            samples=[
                RouteSample(
                    label=_sample_label(i, len(points), point),
                    distance_m=point.distance_m,
                    latitude=point.latitude,
                    longitude=point.longitude,
                    elevation_m=point.elevation_m,
                    hourly=forecast.hourly,
                )
                for i, (point, forecast) in enumerate(zip(points, forecasts, strict=True))
            ],
            estimated_duration_hours=round(duration, 1),
            assessment=best_window(worst, window_hours, earliest, latest, self._weights),
            note=WEATHER_NOTE.format(count=len(points)),
            source=self._weather.source(entry, DataKind.FORECAST, forecasts[0]),
        )

    async def _ensure_area(
        self, lat: float, lon: float, radius_m: float
    ) -> tuple[datetime, ProviderError | None]:
        """Make sure the area is stored. Returns its download time, and any provider failure."""
        needed = BoundingBox.around(lat, lon, radius_m)
        now = datetime.now(UTC)
        async with self._download_lock:
            async with self._sessions() as session:
                covered = await TrailRepository(session).covered_since(needed, now - AREA_MAX_AGE)
            if covered:
                return covered, None
            box = BoundingBox.around(lat, lon, radius_m * AREA_MARGIN)
            try:
                area = await self._provider.fetch_area(box)
            except ProviderError as exc:
                logger.warning("trail_download_failed", extra={"reason": exc.reason})
                return now, exc
            async with self._sessions.begin() as session:
                await TrailRepository(session).store_area(box, area, now)
        logger.info(
            "trail_area_stored",
            extra={"trails": len(area.trails), "features": len(area.features)},
        )
        return now, None

    async def _ensure_profile(self, trail_id: int) -> None:
        async with self._sessions() as session:
            repository = TrailRepository(session)
            _, row = await repository.get(trail_id)
            if row.profiled_at:
                return
            line, length_m = await repository.longest_section(trail_id)
        count = min(max(2, round(length_m / PROFILE_SPACING_M)), PROFILE_MAX_POINTS)
        samples = resample(line, count)
        try:
            heights, source = await self._elevation.elevations([p for _, p in samples])
        except ProviderError:
            return
        gain, loss = elevation_gain_loss(heights, GAIN_THRESHOLD_M)
        profile = [
            ProfilePoint(
                distance_m=round(distance),
                elevation_m=round(height, 1),
                latitude=round(lat, 6),
                longitude=round(lon, 6),
            )
            for (distance, (lon, lat)), height in zip(samples, heights, strict=True)
        ]
        async with self._sessions.begin() as session:
            await TrailRepository(session).store_profile(
                trail_id, profile, round(gain), round(loss), source.provider, source.fetched_at
            )

    def _source(self, fetched_at: datetime, *, stale: bool = False) -> SourceMeta:
        return SourceMeta(
            provider=self._provider.name,
            attribution=self._provider.attribution,
            kind=DataKind.OBSERVATION,
            fetched_at=fetched_at,
            stale=stale,
        )


def daylight_limits(
    forecast: PointForecast | ForecastResponse, day: date | None
) -> tuple[datetime, datetime]:
    """Sunrise to sunset at the forecast location, starting no earlier than now."""
    now = datetime.now(UTC)
    offset = timedelta(seconds=forecast.utc_offset_seconds)
    day = day or (now + offset).date()
    midnight = datetime.combine(day, time(), UTC) - offset
    summary = next((d for d in forecast.daily if d.date == day), None)
    # Without a sunrise or sunset (polar day or night, or no data) allow normal waking hours.
    sunrise = (summary and summary.sunrise) or midnight + timedelta(hours=7)
    sunset = (summary and summary.sunset) or midnight + timedelta(hours=19)
    first_hour = sunrise.replace(minute=0, second=0)
    this_hour = now.replace(minute=0, second=0, microsecond=0)
    return max(first_hour, this_hour), sunset + timedelta(minutes=30)


def worst_along_route(samples: Sequence[Sequence[HourlyConditions]]) -> list[HourlyConditions]:
    """Per hour, the least favourable value of each hazard-related field across the samples."""
    worst = []
    for hours in zip(*samples, strict=True):
        merged = hours[0].model_copy()
        coldest = min(hours, key=lambda h: _or(h.apparent_temperature_c, math.inf))
        hottest = max(hours, key=lambda h: _or(h.apparent_temperature_c, -math.inf))
        # Take whichever end of the range is further from comfortable.
        felt = max(
            (coldest, hottest), key=lambda h: abs(_or(h.apparent_temperature_c, 15.0) - 15.0)
        )
        merged.temperature_c = felt.temperature_c
        merged.apparent_temperature_c = felt.apparent_temperature_c
        for field in (
            "precipitation_mm",
            "precipitation_probability_pct",
            "snowfall_cm",
            "wind_speed_kmh",
            "wind_gust_kmh",
            "cloud_cover_pct",
            "uv_index",
            "weather_code",
        ):
            values = [v for h in hours if (v := getattr(h, field)) is not None]
            setattr(merged, field, max(values, default=None))
        visibilities = [h.visibility_m for h in hours if h.visibility_m is not None]
        merged.visibility_m = min(visibilities, default=None)
        worst.append(merged)
    return worst


def _or(value: float | None, default: float) -> float:
    return default if value is None else value


def _sample_points(detail: TrailDetail) -> list[_SamplePoint]:
    profile = detail.profile
    if not profile:
        # No terrain heights: use the trailhead alone, without a height adjustment.
        return [_SamplePoint(0, detail.trailhead.latitude, detail.trailhead.longitude, None)]
    length = profile[-1].distance_m
    count = min(max(2, 1 + math.ceil(length / WEATHER_SAMPLE_SPACING_M)), MAX_WEATHER_SAMPLES)
    indexes = {round(i * (len(profile) - 1) / (count - 1)) for i in range(count)}
    # The high point usually has the harshest weather, so it is always included.
    indexes.add(max(range(len(profile)), key=lambda i: profile[i].elevation_m))
    chosen = [profile[i] for i in sorted(indexes)]
    return [_SamplePoint(p.distance_m, p.latitude, p.longitude, p.elevation_m) for p in chosen]


def _sample_label(index: int, count: int, point: _SamplePoint) -> str:
    if index == 0:
        return "Start"
    if index == count - 1:
        return "End"
    return f"{point.distance_m / 1000:.1f} km"
