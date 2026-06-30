"""Rank monitored destinations for an activity using forecasts the pipeline stored.

Scoring dozens of places per request is only practical because their forecasts are already in
PostgreSQL. No weather provider is called here.
"""

import asyncio
import logging
from collections.abc import Sequence
from datetime import UTC, date, datetime, time, timedelta
from statistics import fmean

from app.algorithms import astronomy
from app.algorithms.hiking import HikingWeights, best_window, find_hazards, rate
from app.algorithms.scoring import interpolate
from app.core.errors import ProviderError
from app.database.session import SessionFactory
from app.models import LocationRow, WeatherForecastRow
from app.repositories.environment import EnvironmentRepository
from app.repositories.locations import LocationRepository, to_location
from app.repositories.trails import TrailFilters
from app.schemas.aurora import OvationGrid, SpaceWeatherResponse
from app.schemas.common import DataKind, SourceMeta
from app.schemas.recommendations import (
    Activity,
    ConditionsSummary,
    Recommendation,
    RecommendationRequest,
    RecommendationResponse,
)
from app.schemas.weather import HourlyConditions
from app.services.aurora import AuroraService, assess_night, night_hours
from app.services.trails import TrailService

logger = logging.getLogger(__name__)

# Typical day-hike length, used because no particular trail has been chosen yet.
OUTING_HOURS = 5
TRAIL_RADIUS_M = 8000
MAX_TRAILS_SHOWN = 3
TRAIL_LOOKUP_TIMEOUT_SECONDS = 25

STAR_CLOUD_CURVE = [(5, 1.0), (25, 0.75), (50, 0.35), (80, 0.08), (100, 0.0)]
STAR_MOON_PENALTY = 0.5
FORECAST_CREDIT = "Weather data by Open-Meteo.com (CC BY 4.0)"


class RecommendationService:
    def __init__(
        self,
        sessions: SessionFactory,
        aurora: AuroraService,
        trails: TrailService,
        weights: HikingWeights,
    ) -> None:
        self._sessions = sessions
        self._aurora = aurora
        self._trails = trails
        self._weights = weights

    async def recommend(self, request: RecommendationRequest) -> RecommendationResponse:
        """Rank for the requested day. Without one, use today, or tomorrow once it is too late."""
        response = await self._rank(request)
        if response.results or request.day or not response.sources:
            return response
        now = datetime.now(UTC)
        tomorrow = _local_day(now, request.longitude) + timedelta(days=1)
        response = await self._rank(request.model_copy(update={"day": tomorrow}))
        if response.results:
            response.note = "Too little daylight is left today, so this ranking is for tomorrow."
        return response

    async def _rank(self, request: RecommendationRequest) -> RecommendationResponse:
        now = datetime.now(UTC)
        start = _day_start(request.day, now, request.longitude)
        async with self._sessions() as session:
            nearby = await LocationRepository(session).monitored_within(
                request.latitude, request.longitude, request.radius_km * 1000, request.activity
            )
            stored = await EnvironmentRepository(session).forecasts(
                [row.id for row, _ in nearby],
                start - timedelta(hours=14),
                start + timedelta(hours=50),
            )
        if not nearby:
            note = (
                f"No monitored {request.activity} destination lies within "
                f"{request.radius_km:.0f} km. Try a larger radius."
            )
            return RecommendationResponse(
                activity=request.activity, evaluated=0, results=[], note=note, sources=[]
            )

        sources: list[SourceMeta] = []
        ovation: OvationGrid | None = None
        space: SpaceWeatherResponse | None = None
        if request.activity is Activity.AURORA:
            grid, space = await asyncio.gather(self._aurora.ovation(), self._aurora.space_weather())
            ovation = grid
            sources += [grid.source, space.source]

        results: list[Recommendation] = []
        for row, distance_m in nearby:
            forecast = stored.get(row.id)
            if not forecast:
                continue
            hours = [HourlyConditions.model_validate(h, from_attributes=True) for h in forecast]
            reference = max(now, start)
            match request.activity:
                case Activity.AURORA if space:
                    result = _score_aurora(row, hours, reference, ovation, space)
                case Activity.STARGAZING:
                    result = _score_stars(row, hours, reference)
                case _:
                    result = self._score_daytime(row, hours, start, now)
            if result:
                result.distance_km = round(distance_m / 1000, 1)
                results.append(result)
        if stored:
            sources.insert(0, _forecast_source(list(stored.values())))

        # Between equal scores, the closer destination wins.
        results.sort(key=lambda r: (-r.score, r.distance_km))
        evaluated = len(results)
        results = results[: request.limit]
        if request.activity is Activity.HIKING and request.filters_trails:
            await asyncio.gather(*(self._attach_trails(r, request) for r in results))
            # Weather order is kept, but places with a matching trail come first.
            results.sort(key=lambda r: not r.trails)
        missing = "No stored forecast covers these destinations on that date."
        return RecommendationResponse(
            activity=request.activity,
            evaluated=evaluated,
            results=results,
            note=None if evaluated else missing,
            sources=sources,
        )

    def _score_daytime(
        self, row: LocationRow, hours: Sequence[HourlyConditions], start: datetime, now: datetime
    ) -> Recommendation | None:
        events = astronomy.night_events(row.latitude, row.longitude, start + timedelta(hours=12))
        sunset = events.sunset or start + timedelta(hours=18)
        sunrise = sunset - _day_length(row.latitude, row.longitude, sunset)
        earliest = max(sunrise, now).replace(minute=0, second=0, microsecond=0)
        assessment = best_window(
            hours, OUTING_HOURS, earliest, sunset + timedelta(minutes=30), self._weights
        )
        if assessment is None:
            return None
        window = _between(hours, assessment.window_start, assessment.window_end)
        return Recommendation(
            location=to_location(row),
            distance_km=0,
            score=assessment.score,
            rating=assessment.rating,
            period_start=assessment.window_start,
            period_end=assessment.window_end,
            reasons=[assessment.explanation],
            warnings=assessment.warnings,
            conditions=_summarise(window),
            hiking=assessment,
        )

    async def _attach_trails(self, result: Recommendation, request: RecommendationRequest) -> None:
        filters = TrailFilters(
            difficulty=request.difficulty,
            max_length_m=request.max_trail_km * 1000 if request.max_trail_km else None,
        )
        place = result.location
        try:
            async with asyncio.timeout(TRAIL_LOOKUP_TIMEOUT_SECONDS):
                found = await self._trails.search(
                    place.latitude, place.longitude, TRAIL_RADIUS_M, filters, limit=15
                )
                matches = found.results
                if request.min_gain_m is not None:
                    # Longer trails are likelier to climb enough, so profile those first.
                    matches = sorted(matches, key=lambda t: -t.length_m)[:6]
                    details = [await self._trails.detail(t.id) for t in matches]
                    matches = [
                        t.model_copy(update={"elevation_gain_m": d.elevation_gain_m})
                        for t, d in zip(matches, details, strict=True)
                        if (d.elevation_gain_m or 0) >= request.min_gain_m
                    ]
        except (ProviderError, TimeoutError):
            result.trails_note = "Trail data could not be loaded, so trails were not checked."
            return
        result.trails = matches[:MAX_TRAILS_SHOWN]
        if not matches:
            result.trails_note = (
                f"No mapped trail within {TRAIL_RADIUS_M // 1000} km matches your preferences."
            )


def _score_aurora(
    row: LocationRow,
    hours: Sequence[HourlyConditions],
    moment: datetime,
    ovation: OvationGrid | None,
    space: SpaceWeatherResponse,
) -> Recommendation | None:
    assessment = assess_night(row.latitude, row.longitude, moment, hours, space.kp_series, ovation)
    if not assessment.hours:
        return None
    start, end = assessment.hours[0].time, assessment.hours[-1].time
    return Recommendation(
        location=to_location(row),
        distance_km=0,
        score=assessment.index,
        rating=assessment.level,
        period_start=start,
        period_end=end,
        reasons=assessment.explanation,
        warnings=find_hazards(_between(hours, start, end)),
        conditions=_summarise(_between(hours, start, end)),
        aurora=assessment,
    )


def _score_stars(
    row: LocationRow, hours: Sequence[HourlyConditions], moment: datetime
) -> Recommendation | None:
    """Best dark hour, from cloud cover and moonlight."""
    lat, lon = row.latitude, row.longitude
    by_time = {h.time: h for h in hours}
    scored: list[tuple[float, HourlyConditions, float]] = []
    for time_ in night_hours(lat, lon, moment):
        hour = by_time.get(time_)
        elevation = astronomy.solar_elevation(lat, lon, time_)
        if hour is None or hour.cloud_cover_pct is None:
            continue
        if elevation > astronomy.NAUTICAL_TWILIGHT_DEG:
            continue
        moon = 0.0
        if astronomy.lunar_elevation(lat, lon, time_) > 0:
            moon = astronomy.moon_illumination(time_)
        clarity = interpolate(hour.cloud_cover_pct, STAR_CLOUD_CURVE)
        scored.append((100 * clarity * (1 - STAR_MOON_PENALTY * moon), hour, moon))
    if not scored:
        return None
    score, best, moon = max(scored, key=lambda s: s[0])
    dark = [h for _, h, _ in scored]
    moon_text = (
        f"The Moon is up and {moon * 100:.0f}% lit." if moon else "The Moon is below the horizon."
    )
    return Recommendation(
        location=to_location(row),
        distance_km=0,
        score=round(score),
        rating=rate(score),
        period_start=best.time,
        period_end=best.time + timedelta(hours=1),
        reasons=[f"Cloud cover is forecast at {best.cloud_cover_pct:.0f}% at the best hour.",
                 moon_text],
        warnings=find_hazards(dark),
        conditions=_summarise(dark),
    )  # fmt: skip


def _day_start(day: date | None, now: datetime, lon: float) -> datetime:
    """Local solar midnight that starts the day, close enough to choose which day to score."""
    day = day or _local_day(now, lon)
    return datetime.combine(day, time(), UTC) - timedelta(hours=lon / 15)


def _local_day(now: datetime, lon: float) -> date:
    return (now + timedelta(hours=lon / 15)).date()


def _day_length(lat: float, lon: float, sunset: datetime) -> timedelta:
    previous = astronomy.night_events(lat, lon, sunset - timedelta(hours=26)).sunrise
    if previous is None or not timedelta(0) < sunset - previous < timedelta(hours=24):
        return timedelta(hours=12)
    return sunset - previous


def _between(
    hours: Sequence[HourlyConditions], start: datetime, end: datetime
) -> list[HourlyConditions]:
    return [h for h in hours if start <= h.time < end] or list(hours[:1])


def _summarise(hours: Sequence[HourlyConditions]) -> ConditionsSummary:
    def values(field: str) -> list[float]:
        return [v for h in hours if (v := getattr(h, field)) is not None]

    def mean(field: str) -> float | None:
        found = values(field)
        return round(fmean(found), 1) if found else None

    gusts, rain = values("wind_gust_kmh"), values("precipitation_mm")
    return ConditionsSummary(
        temperature_c=mean("temperature_c"),
        cloud_cover_pct=mean("cloud_cover_pct"),
        wind_speed_kmh=mean("wind_speed_kmh"),
        max_gust_kmh=max(gusts, default=None),
        precipitation_mm=round(sum(rain), 1) if rain else None,
    )


def _forecast_source(groups: Sequence[Sequence[WeatherForecastRow]]) -> SourceMeta:
    return SourceMeta(
        provider="Open-Meteo",
        attribution=FORECAST_CREDIT,
        kind=DataKind.FORECAST,
        # The least recently updated destination, so freshness is never overstated.
        fetched_at=min(max(row.ingested_at for row in group) for group in groups),
    )
