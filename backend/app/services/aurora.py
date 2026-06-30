"""Space weather and aurora outlook.

Reads what the pipeline stored. If the stored data is missing or too old, for example when the
workers are not running, it falls back to asking NOAA directly.
"""

import logging
from collections.abc import Sequence
from dataclasses import asdict
from datetime import UTC, datetime, timedelta

from app.algorithms import astronomy
from app.algorithms.aurora import (
    SkyHour,
    assess_aurora,
    geomagnetic_latitude,
    kp_needed_for_horizon,
)
from app.core.cache import Cache
from app.database.session import SessionFactory
from app.providers.swpc import SwpcProvider
from app.repositories.environment import EnvironmentRepository
from app.schemas.aurora import (
    AuroraAssessment,
    AuroraOutlookResponse,
    KpReading,
    KpStatus,
    OvationGrid,
    OvationResponse,
    SkyEvents,
    SolarWind,
    SpaceWeatherResponse,
)
from app.schemas.common import Coordinates, DataKind, SourceMeta
from app.schemas.weather import HourlyConditions
from app.services.weather import WeatherService

logger = logging.getLogger(__name__)

OVATION_MAX_AGE = timedelta(minutes=45)
SPACE_WEATHER_MAX_AGE = timedelta(minutes=30)
FALLBACK_TTL = timedelta(minutes=5)
KP_HISTORY = timedelta(days=1)


class AuroraService:
    def __init__(
        self,
        provider: SwpcProvider,
        weather: WeatherService,
        cache: Cache,
        sessions: SessionFactory,
    ) -> None:
        self._provider = provider
        self._weather = weather
        self._cache = cache
        self._sessions = sessions

    async def ovation(self) -> OvationResponse:
        now = datetime.now(UTC)
        async with self._sessions() as session:
            row = await EnvironmentRepository(session).latest_ovation()
        if row and now - row.observed_at <= OVATION_MAX_AGE:
            grid = OvationGrid(observed_at=row.observed_at, valid_at=row.valid_at, values=row.grid)
            fetched_at, stale = row.ingested_at, False
        else:

            async def fetch() -> object:
                return (await self._provider.ovation()).model_dump(mode="json")

            entry = await self._cache.get_or_fetch("swpc:ovation", FALLBACK_TTL, fetch)
            grid = OvationGrid.model_validate(entry.value)
            fetched_at, stale = entry.fetched_at, entry.stale
        source = self._source(DataKind.FORECAST, fetched_at, grid.observed_at, stale=stale)
        source.valid_from = grid.valid_at
        return OvationResponse(**grid.model_dump(), source=source)

    async def space_weather(self) -> SpaceWeatherResponse:
        now = datetime.now(UTC)
        since = now - KP_HISTORY
        async with self._sessions() as session:
            repository = EnvironmentRepository(session)
            wind_row = await repository.latest_solar_wind()
            kp_rows = await repository.kp_since(since)
        if wind_row and kp_rows and now - wind_row.ingested_at <= SPACE_WEATHER_MAX_AGE:
            series = [KpReading.model_validate(r, from_attributes=True) for r in kp_rows]
            wind = SolarWind.model_validate(wind_row, from_attributes=True)
            fetched_at, stale = wind_row.ingested_at, False
        else:

            async def fetch() -> object:
                kp = await self._provider.kp_series()
                solar_wind = await self._provider.solar_wind()
                return {
                    "kp": [k.model_dump(mode="json") for k in kp],
                    "wind": solar_wind.model_dump(mode="json"),
                }

            entry = await self._cache.get_or_fetch("swpc:space-weather", FALLBACK_TTL, fetch)
            readings = [KpReading.model_validate(k) for k in entry.value["kp"]]
            series = [k for k in readings if k.time >= since]
            wind = SolarWind.model_validate(entry.value["wind"])
            fetched_at, stale = entry.fetched_at, entry.stale
        measured = [k for k in series if k.status is not KpStatus.PREDICTED and k.time <= now]
        return SpaceWeatherResponse(
            kp_current=measured[-1] if measured else None,
            kp_series=series,
            solar_wind=wind,
            source=self._source(DataKind.OBSERVATION, fetched_at, wind.observed_at, stale=stale),
        )

    async def outlook(self, lat: float, lon: float) -> AuroraOutlookResponse:
        ovation, space = await self.ovation(), await self.space_weather()
        forecast = await self._weather.forecast(lat, lon)
        now = datetime.now(UTC)
        magnetic = geomagnetic_latitude(lat, lon)
        return AuroraOutlookResponse(
            location=Coordinates(latitude=lat, longitude=lon),
            timezone=forecast.timezone,
            geomagnetic_latitude=round(magnetic, 1),
            ovation_value=ovation.at(lat, lon),
            kp_needed=round(kp_needed_for_horizon(magnetic), 1),
            assessment=assess_night(lat, lon, now, forecast.hourly, space.kp_series, ovation),
            sky=sky_events(lat, lon, now),
            space_weather=space,
            sources=[ovation.source, space.source, forecast.source],
        )

    def _source(
        self, kind: DataKind, fetched_at: datetime, observed_at: datetime, *, stale: bool
    ) -> SourceMeta:
        return SourceMeta(
            provider=self._provider.name,
            attribution=self._provider.attribution,
            kind=kind,
            fetched_at=fetched_at,
            observed_at=observed_at,
            stale=stale,
        )


def night_hours(lat: float, lon: float, moment: datetime) -> list[datetime]:
    """Hours from now until the end of the coming night."""
    events = astronomy.night_events(lat, lon, moment)
    start = max(moment, events.civil_dusk or events.sunset or events.solar_noon)
    end = events.civil_dawn or events.sunrise or events.solar_midnight + timedelta(hours=12)
    return astronomy.hours_between(start.replace(minute=0, second=0, microsecond=0), end)


def assess_night(
    lat: float,
    lon: float,
    moment: datetime,
    hourly: Sequence[HourlyConditions],
    kp_series: Sequence[KpReading],
    ovation: OvationGrid | None,
) -> AuroraAssessment:
    cloud = {h.time: h.cloud_cover_pct for h in hourly}
    sky = [
        SkyHour(
            time=hour,
            solar_elevation_deg=astronomy.solar_elevation(lat, lon, hour),
            moon_elevation_deg=astronomy.lunar_elevation(lat, lon, hour),
            moon_illumination=astronomy.moon_illumination(hour),
            cloud_cover_pct=cloud.get(hour),
        )
        for hour in night_hours(lat, lon, moment)
    ]
    return assess_aurora(lat, lon, sky, kp_series, ovation)


def sky_events(lat: float, lon: float, moment: datetime) -> SkyEvents:
    events = asdict(astronomy.night_events(lat, lon, moment))
    del events["solar_noon"]
    elevation = astronomy.solar_elevation(lat, lon, moment)
    return SkyEvents(
        **events,
        darkness_now=astronomy.classify_darkness(elevation),
        solar_elevation_deg=round(elevation, 1),
        moon_elevation_deg=round(astronomy.lunar_elevation(lat, lon, moment), 1),
        moon_illumination=round(astronomy.moon_illumination(moment), 2),
        moon_phase=astronomy.moon_phase_name(moment),
    )
