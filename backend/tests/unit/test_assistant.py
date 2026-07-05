from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta
from typing import Any
from unittest.mock import AsyncMock

import pytest

from app.core.errors import ProviderError
from app.schemas.assistant import ChatRequest, Place
from app.schemas.common import Coordinates, DataKind, SourceMeta
from app.schemas.weather import Conditions, DailySummary, ForecastResponse
from app.services.assistant import rules
from app.services.assistant.grounding import Grounding
from app.services.assistant.intents import Intent, classify, named_comparison, period_of
from app.services.assistant.service import AssistantService
from tests.conftest import make_hour


@pytest.mark.parametrize(
    ("question", "intent"),
    [
        ("Should I hike here tomorrow?", Intent.HIKE),
        ("What time should I start?", Intent.START_TIME),
        ("Will it rain this afternoon?", Intent.PRECIPITATION),
        ("Where can I find clear skies tonight?", Intent.CLEAR_SKIES),
        ("Is there a chance of seeing the Northern Lights?", Intent.AURORA),
        ("Compare these two destinations.", Intent.COMPARE),
        ("Why is the aurora score low?", Intent.AURORA),
        ("What does the precipitation layer show?", Intent.EXPLAIN_LAYER),
        ("Is this suitable for a beginner?", Intent.BEGINNER),
        ("Tell me a joke", Intent.UNKNOWN),
    ],
)
def test_every_example_question_is_understood(question: str, intent: Intent) -> None:
    assert classify(question) is intent


def test_named_comparison() -> None:
    assert named_comparison("Compare Zion and Bryce Canyon?") == ("Zion", "Bryce Canyon")
    assert named_comparison("Compare these two destinations.") is None


def make_forecast(**conditions: Any) -> ForecastResponse:
    now = datetime.now(UTC)
    start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    return ForecastResponse(
        location=Coordinates(latitude=0, longitude=0),
        timezone="UTC",
        utc_offset_seconds=0,
        elevation_m=0,
        current=Conditions(time=now),
        hourly=[make_hour(start + timedelta(hours=i), **conditions) for i in range(72)],
        daily=[
            DailySummary(
                date=(start + timedelta(days=d)).date(),
                sunrise=start + timedelta(days=d, hours=6),
                sunset=start + timedelta(days=d, hours=18),
            )
            for d in range(3)
        ],
        source=SourceMeta(
            provider="Fake", attribution="Fake", kind=DataKind.FORECAST, fetched_at=now
        ),
    )


def facts(question: str, forecast: ForecastResponse | None) -> Grounding:
    place = Place(name="Testville", latitude=0, longitude=0)
    return Grounding(classify(question), period_of(question), place, forecast)


def test_rain_answer_reflects_the_forecast() -> None:
    question = "Will it rain tomorrow afternoon?"
    dry = rules.answer(facts(question, make_forecast()))
    wet = rules.answer(
        facts(question, make_forecast(precipitation_mm=1, precipitation_probability_pct=80))
    )
    assert "unlikely" in dry
    assert "6.0 mm" in wet and "80%" in wet


def test_hike_answer_leads_with_severe_weather_and_stays_in_daylight() -> None:
    text = rules.answer(facts("Should I hike tomorrow?", make_forecast(weather_code=95)))
    assert "Not recommended" in text and "Thunderstorms" in text
    assert "06:00 to 10:00" in text


def test_missing_data_is_admitted() -> None:
    assert rules.answer(facts("Will it rain?", None)) == rules.NEED_PLACE
    grounding = facts("Will it rain?", make_forecast())
    grounding.unavailable.append("aurora forecast")
    assert "Could not be loaded: aurora forecast" in rules.answer(grounding)


class FakeClaude:
    def __init__(self, parts: list[str], fail: bool) -> None:
        self._parts, self._fail = parts, fail

    async def stream(self, *_: object) -> AsyncIterator[str]:
        for part in self._parts:
            yield part
        if self._fail:
            raise ProviderError("Claude", "down")


async def run_chat(claude: Any) -> list[Any]:
    grounding = AsyncMock()
    grounding.gather.return_value = facts("Will it rain tomorrow?", make_forecast())
    service = AssistantService(grounding, claude)
    return [e async for e in service.chat(ChatRequest(message="Will it rain tomorrow?"))]


async def test_without_a_key_the_rules_engine_is_named() -> None:
    events = await run_chat(None)
    assert [e.type for e in events] == ["meta", "delta", "done"]
    assert events[0].engine == "rules"


async def test_claude_failure_before_any_text_falls_back_to_rules() -> None:
    events = await run_chat(FakeClaude([], fail=True))
    assert [getattr(e, "engine", e.type) for e in events] == ["claude", "rules", "delta", "done"]


async def test_claude_failure_mid_answer_is_reported() -> None:
    events = await run_chat(FakeClaude(["Partly"], fail=True))
    assert [e.type for e in events] == ["meta", "delta", "error"]
