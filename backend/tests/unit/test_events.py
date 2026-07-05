from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock

import pytest
from pydantic import ValidationError
from sqlalchemy.exc import IntegrityError, OperationalError

from app.messaging import consumer as consumer_module
from app.messaging.consumer import EventConsumer, Outcome
from app.messaging.events import (
    DEAD_LETTER_TOPIC,
    CurrentWeatherPayload,
    Event,
    Topic,
    create_event,
    parse_event,
)
from app.schemas.weather import Conditions

NOW = datetime(2026, 12, 27, 12, tzinfo=UTC)


def event(temperature: float = 5, at: datetime = NOW) -> Event[CurrentWeatherPayload]:
    payload = CurrentWeatherPayload(
        location_id=1, conditions=Conditions(time=at, temperature_c=temperature)
    )
    return create_event(Topic.WEATHER_CURRENT, "1", payload, provider="Test", observed_at=at)


def test_event_survives_a_round_trip() -> None:
    original = event()
    parsed = parse_event(Topic.WEATHER_CURRENT, original.model_dump_json().encode())
    assert parsed.model_dump() == original.model_dump()
    assert isinstance(parsed.payload, CurrentWeatherPayload)


def test_event_id_depends_on_time_and_content_only() -> None:
    assert event().event_id == event().event_id
    assert event().event_id != event(temperature=6).event_id
    assert event().event_id != event(at=NOW + timedelta(minutes=15)).event_id


def test_unknown_schema_version_is_rejected() -> None:
    raw = event().model_dump_json().replace('"schema_version":1', '"schema_version":2')
    with pytest.raises(ValidationError):
        parse_event(Topic.WEATHER_CURRENT, raw.encode())


def record(value: bytes) -> Any:
    return SimpleNamespace(
        topic=Topic.WEATHER_CURRENT.value, partition=0, offset=7, key=b"1", value=value
    )


@pytest.fixture
def make_consumer(monkeypatch: pytest.MonkeyPatch) -> Any:
    monkeypatch.setattr(consumer_module, "AIOKafkaConsumer", AsyncMock)
    monkeypatch.setattr(consumer_module, "AIOKafkaProducer", AsyncMock)
    monkeypatch.setattr(consumer_module.asyncio, "sleep", AsyncMock())
    return lambda handler: EventConsumer("unused", handler)


async def test_malformed_message_is_dead_lettered(make_consumer: Any) -> None:
    handler = AsyncMock()
    consumer = make_consumer(handler)
    assert await consumer.process(record(b"{not json")) is Outcome.DEAD_LETTERED
    handler.assert_not_called()
    call = consumer._dead_letters.send_and_wait.call_args
    assert call.args[0] == DEAD_LETTER_TOPIC
    assert call.kwargs["value"] == b"{not json"
    assert dict(call.kwargs["headers"])["reason"].startswith(b"invalid event")


async def test_database_outage_is_retried_until_it_recovers(make_consumer: Any) -> None:
    outage = OperationalError("insert", {}, Exception("connection lost"))
    handler = AsyncMock(side_effect=[outage, outage, Outcome.STORED])
    consumer = make_consumer(handler)
    raw = event().model_dump_json().encode()
    assert await consumer.process(record(raw)) is Outcome.STORED
    assert handler.await_count == 3


async def test_rejected_data_is_not_retried(make_consumer: Any) -> None:
    handler = AsyncMock(side_effect=IntegrityError("insert", {}, Exception("no such location")))
    consumer = make_consumer(handler)
    raw = event().model_dump_json().encode()
    assert await consumer.process(record(raw)) is Outcome.DEAD_LETTERED
    assert handler.await_count == 1
