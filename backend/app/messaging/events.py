"""Event contract between the ingestion worker and the processor.

Every message is an `Event` envelope around a typed payload chosen by topic. Consumers reject
schema versions they do not know, so a breaking payload change must raise SCHEMA_VERSION and
be deployed to consumers first. Adding an optional field is not a breaking change.
"""

import hashlib
from datetime import UTC, datetime
from enum import StrEnum
from typing import Literal
from uuid import UUID, uuid5

from pydantic import AwareDatetime, BaseModel, Field

from app.schemas.aurora import KpReading, OvationGrid, SolarWind
from app.schemas.common import Coordinates
from app.schemas.imagery import ImageryProduct
from app.schemas.weather import Conditions, HourlyConditions

SCHEMA_VERSION: Literal[1] = 1
EVENT_NAMESPACE = UUID("6f1c5b0e-0d3b-4a57-9a53-0b7f3f2a9c11")


class Topic(StrEnum):
    WEATHER_CURRENT = "weather.current"
    WEATHER_FORECASTS = "weather.forecasts"
    AURORA_FORECASTS = "aurora.forecasts"
    SPACE_WEATHER = "spaceweather.observations"
    IMAGERY_METADATA = "imagery.metadata"


DEAD_LETTER_TOPIC = "environmental.dead-letter"


class CurrentWeatherPayload(BaseModel):
    location_id: int
    conditions: Conditions


class WeatherForecastPayload(BaseModel):
    location_id: int
    hourly: list[HourlyConditions] = Field(min_length=1)


class SpaceWeatherPayload(BaseModel):
    kp: list[KpReading]
    solar_wind: SolarWind


Payload = (
    CurrentWeatherPayload
    | WeatherForecastPayload
    | OvationGrid
    | SpaceWeatherPayload
    | ImageryProduct
)

PAYLOAD_TYPES: dict[Topic, type[Payload]] = {
    Topic.WEATHER_CURRENT: CurrentWeatherPayload,
    Topic.WEATHER_FORECASTS: WeatherForecastPayload,
    Topic.AURORA_FORECASTS: OvationGrid,
    Topic.SPACE_WEATHER: SpaceWeatherPayload,
    Topic.IMAGERY_METADATA: ImageryProduct,
}


class Event[P: BaseModel](BaseModel):
    event_id: UUID
    event_type: Topic
    schema_version: Literal[1] = SCHEMA_VERSION
    provider: str
    coverage: Coordinates | Literal["global"]
    observed_at: AwareDatetime
    ingested_at: AwareDatetime
    valid_from: AwareDatetime | None = None
    valid_to: AwareDatetime | None = None
    payload: P


def create_event[P: BaseModel](
    topic: Topic,
    key: str,
    payload: P,
    *,
    provider: str,
    observed_at: datetime,
    coverage: Coordinates | Literal["global"] = "global",
    valid_from: datetime | None = None,
    valid_to: datetime | None = None,
) -> Event[P]:
    """Build an event whose id is derived from its observation time and content.

    Polling a source that has not changed therefore yields the same id, and the processor
    skips it.
    """
    digest = hashlib.sha256(payload.model_dump_json().encode()).hexdigest()
    return Event[P](
        event_id=uuid5(EVENT_NAMESPACE, f"{topic}:{key}:{observed_at.isoformat()}:{digest}"),
        event_type=topic,
        provider=provider,
        coverage=coverage,
        observed_at=observed_at,
        ingested_at=datetime.now(UTC),
        valid_from=valid_from,
        valid_to=valid_to,
        payload=payload,
    )


def parse_event(topic: Topic, raw: bytes) -> Event[Payload]:
    """Raises pydantic.ValidationError when the message does not honour the contract."""
    # Event is parametrised at run time here, which static type checkers cannot follow.
    model: type[Event[Payload]] = Event.__class_getitem__(PAYLOAD_TYPES[topic])  # type: ignore[assignment]
    return model.model_validate_json(raw)
