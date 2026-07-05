"""Event processor: Kafka to PostgreSQL. python -m app.workers.process"""

import asyncio
import logging
from datetime import UTC, datetime

from redis.asyncio import Redis

from app.core.config import Settings, get_settings
from app.core.logging import configure_logging
from app.database.session import SessionFactory, create_engine, create_session_factory
from app.messaging.consumer import EventConsumer, Outcome
from app.messaging.events import (
    CurrentWeatherPayload,
    Event,
    Payload,
    SpaceWeatherPayload,
    WeatherForecastPayload,
)
from app.messaging.notifications import UpdateNotice, publish_notice
from app.repositories.environment import EnvironmentRepository
from app.schemas.aurora import OvationGrid
from app.schemas.imagery import ImageryProduct
from app.workers.runtime import run_until_stopped

logger = logging.getLogger(__name__)

PRUNE_INTERVAL_SECONDS = 3600


class EventProcessor:
    def __init__(self, sessions: SessionFactory, redis: Redis) -> None:
        self._sessions = sessions
        self._redis = redis

    async def handle(self, event: Event[Payload], key: str) -> Outcome:
        async with self._sessions.begin() as session:
            repository = EnvironmentRepository(session)
            if not await repository.claim_event(event.event_id, event.event_type):
                return Outcome.DUPLICATE
            await store(repository, event)
        notice = UpdateNotice(topic=event.event_type, key=key, observed_at=event.observed_at)
        await publish_notice(self._redis, notice)
        return Outcome.STORED


async def store(repository: EnvironmentRepository, event: Event[Payload]) -> None:
    at = event.ingested_at
    match event.payload:
        case CurrentWeatherPayload(location_id=location_id, conditions=conditions):
            await repository.store_current(location_id, conditions, at)
        case WeatherForecastPayload(location_id=location_id, hourly=hourly):
            await repository.store_forecast(location_id, hourly, at)
        case OvationGrid() as grid:
            await repository.store_ovation(grid, at)
        case SpaceWeatherPayload(kp=kp, solar_wind=wind):
            await repository.store_space_weather(kp, wind, at)
        case ImageryProduct() as product:
            await repository.store_imagery(product, at)


async def prune_forever(sessions: SessionFactory) -> None:
    while True:
        async with sessions.begin() as session:
            removed = await EnvironmentRepository(session).prune(datetime.now(UTC))
        logger.info("retention_applied", extra={"removed": removed})
        await asyncio.sleep(PRUNE_INTERVAL_SECONDS)


async def main(settings: Settings) -> None:
    engine = create_engine(settings.database_url)
    sessions = create_session_factory(engine)
    redis = Redis.from_url(settings.redis_url)
    processor = EventProcessor(sessions, redis)
    consumer = EventConsumer(
        settings.kafka_bootstrap_servers,
        processor.handle,
        topic_prefix=settings.kafka_topic_prefix,
    )
    await consumer.start()
    try:
        await run_until_stopped(consumer.run, lambda: prune_forever(sessions))
    finally:
        await consumer.stop()
        await redis.aclose()
        await engine.dispose()


if __name__ == "__main__":
    app_settings = get_settings()
    configure_logging(app_settings.log_level)
    asyncio.run(main(app_settings))
