"""Ingestion worker: polls providers and publishes events. python -m app.workers.ingest

It never writes environmental data itself. The only things it stores are per-job health
records, so the API can report which sources are behind.
"""

import asyncio
import logging
import random
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from functools import partial

from redis.asyncio import Redis

from app.core.config import Settings, get_settings
from app.core.errors import ProviderError
from app.core.http import create_http_client
from app.core.logging import configure_logging
from app.database.session import SessionFactory, create_engine, create_session_factory
from app.messaging.events import (
    CurrentWeatherPayload,
    SpaceWeatherPayload,
    Topic,
    WeatherForecastPayload,
    create_event,
)
from app.messaging.producer import EventPublisher
from app.providers.base import ForecastPoint, ForecastProvider
from app.providers.budget import DailyBudget
from app.providers.imagery import GIBS_PRODUCTS, GibsProvider, NowCoastProvider, RainViewerProvider
from app.providers.open_meteo import OpenMeteoProvider
from app.providers.swpc import SwpcProvider
from app.repositories.environment import EnvironmentRepository
from app.repositories.locations import LocationRepository
from app.schemas.common import Coordinates
from app.schemas.imagery import ImageryProduct
from app.workers.runtime import run_until_stopped

logger = logging.getLogger(__name__)

FORECAST_DAYS = 7
MAX_START_JITTER_SECONDS = 3.0
KP_LOOKBACK = timedelta(days=2)


@dataclass(frozen=True)
class Job:
    name: str
    provider: str
    interval_seconds: int
    run: Callable[[], Awaitable[int]]


class Ingestor:
    """One method per job. Each returns the number of events it published."""

    def __init__(
        self,
        sessions: SessionFactory,
        publisher: EventPublisher,
        weather: ForecastProvider,
        swpc: SwpcProvider,
    ) -> None:
        self._sessions = sessions
        self._publisher = publisher
        self._weather = weather
        self._swpc = swpc

    async def ingest_weather(self) -> int:
        async with self._sessions() as session:
            locations = await LocationRepository(session).monitored()
        points = [ForecastPoint(loc.latitude, loc.longitude) for loc in locations]
        forecasts = await self._weather.forecast(points, days=FORECAST_DAYS)
        for location, forecast in zip(locations, forecasts, strict=True):
            key = str(location.id)
            coverage = Coordinates(latitude=location.latitude, longitude=location.longitude)
            current = CurrentWeatherPayload(location_id=location.id, conditions=forecast.current)
            hourly = WeatherForecastPayload(location_id=location.id, hourly=forecast.hourly)
            await self._publisher.publish(
                key,
                create_event(
                    Topic.WEATHER_CURRENT,
                    key,
                    current,
                    provider=self._weather.name,
                    observed_at=forecast.current.time,
                    coverage=coverage,
                ),
            )
            await self._publisher.publish(
                key,
                create_event(
                    Topic.WEATHER_FORECASTS,
                    key,
                    hourly,
                    provider=self._weather.name,
                    observed_at=forecast.current.time,
                    coverage=coverage,
                    valid_from=forecast.hourly[0].time,
                    valid_to=forecast.hourly[-1].time + timedelta(hours=1),
                ),
            )
        return 2 * len(locations)

    async def ingest_aurora(self) -> int:
        grid = await self._swpc.ovation()
        event = create_event(
            Topic.AURORA_FORECASTS,
            "global",
            grid,
            provider=self._swpc.name,
            observed_at=grid.observed_at,
            valid_from=grid.valid_at,
        )
        await self._publisher.publish("global", event)
        return 1

    async def ingest_space_weather(self) -> int:
        kp = await self._swpc.kp_series()
        wind = await self._swpc.solar_wind()
        recent = [k for k in kp if k.time >= datetime.now(UTC) - KP_LOOKBACK]
        event = create_event(
            Topic.SPACE_WEATHER,
            "global",
            SpaceWeatherPayload(kp=recent, solar_wind=wind),
            provider=self._swpc.name,
            observed_at=wind.observed_at,
        )
        await self._publisher.publish("global", event)
        return 1

    async def ingest_imagery(self, fetch: Callable[[], Awaitable[ImageryProduct]]) -> int:
        product = await fetch()
        event = create_event(
            Topic.IMAGERY_METADATA,
            product.layer_id,
            product,
            provider=product.provider,
            observed_at=product.frames[-1].time,
        )
        await self._publisher.publish(product.layer_id, event)
        return 1


async def run_job(job: Job, sessions: SessionFactory) -> None:
    """Repeat a job forever. A provider failure is recorded and retried at the next interval."""
    # Spread the first requests out instead of sending them all at once.
    await asyncio.sleep(random.uniform(0, MAX_START_JITTER_SECONDS))
    while True:
        failure: str | None = None
        try:
            published = await job.run()
            logger.info("job_succeeded", extra={"job": job.name, "events": published})
        except ProviderError as exc:
            failure = exc.reason
            logger.warning("job_failed", extra={"job": job.name, "reason": failure})
        now = datetime.now(UTC)
        async with sessions.begin() as session:
            repository = EnvironmentRepository(session)
            if failure is None:
                await repository.record_success(job.name, job.provider, now)
            else:
                await repository.record_failure(job.name, job.provider, failure, now)
        await asyncio.sleep(job.interval_seconds)


async def main(settings: Settings) -> None:
    engine = create_engine(settings.database_url)
    sessions = create_session_factory(engine)
    redis = Redis.from_url(settings.redis_url)
    http = create_http_client(settings.http_user_agent)
    publisher = EventPublisher(settings.kafka_bootstrap_servers, settings.kafka_topic_prefix)
    await publisher.start()

    swpc = SwpcProvider(http)
    weather = OpenMeteoProvider(http, DailyBudget(redis, settings.open_meteo_daily_budget))
    ingestor = Ingestor(sessions, publisher, weather, swpc)
    gibs, radar, lightning = GibsProvider(http), RainViewerProvider(http), NowCoastProvider(http)

    imagery: list[tuple[str, str, Callable[[], Awaitable[ImageryProduct]]]] = [
        (radar.layer_id, radar.name, radar.product),
        (lightning.layer_id, lightning.name, lightning.product),
        *((spec.layer_id, gibs.name, partial(gibs.product, spec)) for spec in GIBS_PRODUCTS),
    ]
    jobs = [
        Job("weather", weather.name, settings.weather_poll_seconds, ingestor.ingest_weather),
        Job("aurora", swpc.name, settings.aurora_poll_seconds, ingestor.ingest_aurora),
        Job(
            "space_weather",
            swpc.name,
            settings.space_weather_poll_seconds,
            ingestor.ingest_space_weather,
        ),
    ]
    for layer_id, provider, fetch in imagery:
        run = partial(ingestor.ingest_imagery, fetch)
        jobs.append(Job(f"imagery.{layer_id}", provider, settings.satellite_poll_seconds, run))
    try:
        await run_until_stopped(*(partial(run_job, job, sessions) for job in jobs))
    finally:
        await publisher.stop()
        await http.aclose()
        await redis.aclose()
        await engine.dispose()


if __name__ == "__main__":
    app_settings = get_settings()
    configure_logging(app_settings.log_level)
    asyncio.run(main(app_settings))
