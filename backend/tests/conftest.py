import json
from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import httpx
import pytest
from fakeredis import FakeAsyncRedis

from app.schemas.weather import HourlyConditions

FIXTURES = Path(__file__).parent / "fixtures"


def load_fixture(name: str) -> Any:
    """Payloads recorded from the real services, trimmed for size."""
    return json.loads((FIXTURES / name).read_text())


def make_hour(time: datetime, **overrides: Any) -> HourlyConditions:
    """A pleasant hour. Tests override only what they are about."""
    values: dict[str, Any] = {
        "temperature_c": 16,
        "apparent_temperature_c": 16,
        "precipitation_mm": 0,
        "precipitation_probability_pct": 0,
        "snowfall_cm": 0,
        "weather_code": 1,
        "cloud_cover_pct": 10,
        "wind_speed_kmh": 6,
        "wind_gust_kmh": 12,
        "visibility_m": 30_000,
        "uv_index": 3,
    }
    return HourlyConditions(time=time, **(values | overrides))


def make_hours(
    count: int, start: datetime | None = None, **overrides: Any
) -> list[HourlyConditions]:
    start = start or datetime(2026, 7, 1, 8, tzinfo=UTC)
    return [make_hour(start + timedelta(hours=i), **overrides) for i in range(count)]


@pytest.fixture
async def redis() -> AsyncIterator[FakeAsyncRedis]:
    client = FakeAsyncRedis()
    yield client
    await client.aclose()


@pytest.fixture
async def http() -> AsyncIterator[httpx.AsyncClient]:
    async with httpx.AsyncClient() as client:
        yield client
