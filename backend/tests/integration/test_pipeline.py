"""Producer to Kafka to processor to PostgreSQL, against a real broker."""

import asyncio
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from aiokafka import AIOKafkaConsumer, AIOKafkaProducer
from redis.asyncio import Redis
from sqlalchemy import func, select

from app.database.session import SessionFactory
from app.messaging.consumer import EventConsumer, Outcome
from app.messaging.events import (
    DEAD_LETTER_TOPIC,
    CurrentWeatherPayload,
    Event,
    Payload,
    Topic,
    WeatherForecastPayload,
    create_event,
)
from app.messaging.notifications import UpdateNotice, subscribe
from app.messaging.producer import EventPublisher
from app.messaging.topics import ensure_topics
from app.models import CurrentWeatherRow, ProcessedEventRow, WeatherForecastRow
from app.schemas.weather import Conditions
from app.workers.process import EventProcessor
from tests.conftest import make_hours
from tests.integration.conftest import eventually

# Keeps test events away from any development worker on the same broker.
PREFIX = "test."

Handler = Callable[[Event[Payload], str], Awaitable[Outcome]]


def current(location_id: int, at: datetime, temperature: float = 5) -> Event[CurrentWeatherPayload]:
    payload = CurrentWeatherPayload(
        location_id=location_id, conditions=Conditions(time=at, temperature_c=temperature)
    )
    return create_event(
        Topic.WEATHER_CURRENT, str(location_id), payload, provider="Test", observed_at=at
    )


@pytest.fixture
async def publisher(kafka_servers: str) -> AsyncIterator[EventPublisher]:
    await ensure_topics(kafka_servers, PREFIX)
    publisher = EventPublisher(kafka_servers, PREFIX)
    await publisher.start()
    yield publisher
    await publisher.stop()


@asynccontextmanager
async def running_consumer(servers: str, handler: Handler, group: str) -> AsyncIterator[None]:
    consumer = EventConsumer(servers, handler, topic_prefix=PREFIX, group_id=group)
    await consumer.start()
    if group.startswith("latest"):
        # Skip whatever earlier tests left in the topics.
        await consumer._consumer.seek_to_end()
    task = asyncio.create_task(consumer.run())
    try:
        yield
    finally:
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
        await consumer.stop()


def group_id() -> str:
    return f"latest-{uuid4()}"


async def count(sessions: SessionFactory, model: type) -> int:
    async with sessions() as session:
        return await session.scalar(select(func.count()).select_from(model)) or 0


async def test_events_are_stored_once_and_announced(
    sessions: SessionFactory,
    real_redis: Redis,
    kafka_servers: str,
    publisher: EventPublisher,
    rainier: int,
) -> None:
    now = datetime.now(UTC)
    event = current(rainier, now)
    hourly = WeatherForecastPayload(location_id=rainier, hourly=make_hours(24, now))
    forecast = create_event(
        Topic.WEATHER_FORECASTS, str(rainier), hourly, provider="Test", observed_at=now
    )
    notices = subscribe(real_redis)
    first_notice = asyncio.create_task(_first_notice(notices))
    await asyncio.sleep(0.2)

    handler = EventProcessor(sessions, real_redis).handle
    async with running_consumer(kafka_servers, handler, group_id()):
        key = str(rainier)
        await publisher.publish(key, event)
        await publisher.publish(key, event)
        await publisher.publish(key, forecast)
        await eventually(lambda: _reached(sessions, WeatherForecastRow, 24))
        # A marker on the same partition proves the duplicate before it was handled.
        await publisher.publish(key, current(rainier, now + timedelta(minutes=15)))
        await eventually(lambda: _reached(sessions, CurrentWeatherRow, 2))

    assert await count(sessions, ProcessedEventRow) == 3
    notice = await asyncio.wait_for(first_notice, 5)
    assert notice.key == str(rainier)
    await notices.aclose()


async def _first_notice(notices: AsyncIterator[UpdateNotice | None]) -> UpdateNotice:
    async for notice in notices:
        if notice:
            return notice
    raise AssertionError("the subscription ended")


async def _reached(sessions: SessionFactory, model: type, expected: int) -> bool:
    return await count(sessions, model) >= expected


async def test_bad_messages_go_to_the_dead_letter_topic_without_blocking(
    sessions: SessionFactory,
    real_redis: Redis,
    kafka_servers: str,
    publisher: EventPublisher,
    rainier: int,
) -> None:
    dead_letters = AIOKafkaConsumer(PREFIX + DEAD_LETTER_TOPIC, bootstrap_servers=kafka_servers)
    await dead_letters.start()
    await dead_letters.seek_to_end()
    raw = AIOKafkaProducer(bootstrap_servers=kafka_servers)
    await raw.start()
    now = datetime.now(UTC)
    key = str(rainier).encode()
    unknown_location = current(rainier + 999, now).model_dump_json().encode()

    handler = EventProcessor(sessions, real_redis).handle
    async with running_consumer(kafka_servers, handler, group_id()):
        await raw.send_and_wait(PREFIX + Topic.WEATHER_CURRENT.value, b"{broken", key=key)
        await raw.send_and_wait(PREFIX + Topic.WEATHER_CURRENT.value, unknown_location, key=key)
        await publisher.publish(str(rainier), current(rainier, now))
        await eventually(lambda: _reached(sessions, CurrentWeatherRow, 1))
        letters = [await asyncio.wait_for(dead_letters.getone(), 10) for _ in range(2)]

    reasons = [dict(letter.headers)["reason"].decode() for letter in letters]
    assert reasons[0].startswith("invalid event")
    assert reasons[1].startswith("rejected by database")
    # The failed event must not be remembered as processed.
    assert await count(sessions, ProcessedEventRow) == 1
    await raw.stop()
    await dead_letters.stop()


async def test_crash_after_storing_does_not_duplicate_on_redelivery(
    sessions: SessionFactory,
    real_redis: Redis,
    kafka_servers: str,
    publisher: EventPublisher,
    rainier: int,
) -> None:
    """The process dies after the database commit but before the offset commit."""
    processor = EventProcessor(sessions, real_redis)
    group = f"crash-{uuid4()}"
    event = current(rainier, datetime.now(UTC))
    crashed = asyncio.Event()
    outcomes: list[Outcome] = []

    async def crash_after_store(received: Event[Payload], key: str) -> Outcome:
        outcome = await _only(event, processor.handle)(received, key)
        if received.event_id == event.event_id:
            crashed.set()
            raise RuntimeError("process killed")
        return outcome

    async def record(received: Event[Payload], key: str) -> Outcome:
        outcome = await _only(event, processor.handle)(received, key)
        if received.event_id == event.event_id:
            outcomes.append(outcome)
        return outcome

    await publisher.publish(str(rainier), event)
    async with running_consumer(kafka_servers, crash_after_store, group):
        await asyncio.wait_for(crashed.wait(), 20)
    async with running_consumer(kafka_servers, record, group):
        await eventually(lambda: _value(outcomes))

    assert outcomes == [Outcome.DUPLICATE]
    assert await count(sessions, CurrentWeatherRow) == 1


def _only(event: Event[CurrentWeatherPayload], handler: Handler) -> Handler:
    """Ignore unrelated history, because this test has to read from the earliest offset."""

    async def filtered(received: Event[Payload], key: str) -> Outcome:
        if received.event_id != event.event_id:
            return Outcome.DUPLICATE
        return await handler(received, key)

    return filtered


async def _value(items: list[Outcome]) -> list[Outcome]:
    return items
