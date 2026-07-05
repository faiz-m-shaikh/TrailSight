"""Collects the facts an answer may use. Both assistant engines see exactly this data."""

import asyncio
import logging
from collections.abc import Awaitable
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from app.core.errors import NotFoundError, ProviderError
from app.schemas.assistant import ChatRequest, Place
from app.schemas.aurora import AuroraOutlookResponse
from app.schemas.common import SourceMeta
from app.schemas.layers import LayerDefinition
from app.schemas.recommendations import Activity, RecommendationRequest, RecommendationResponse
from app.schemas.trails import TrailDetail, TrailWeatherResponse
from app.schemas.weather import ForecastResponse
from app.services.assistant.intents import Intent, Period, classify, named_comparison, period_of
from app.services.aurora import AuroraService
from app.services.layers import LAYERS
from app.services.locations import LocationService
from app.services.recommendations import RecommendationService
from app.services.trails import TrailService
from app.services.weather import WeatherService

logger = logging.getLogger(__name__)

CLEAR_SKY_RADIUS_KM = 800


@dataclass
class Grounding:
    intent: Intent
    period: Period
    place: Place | None = None
    forecast: ForecastResponse | None = None
    aurora: AuroraOutlookResponse | None = None
    trail: TrailDetail | None = None
    trail_weather: TrailWeatherResponse | None = None
    clear_skies: RecommendationResponse | None = None
    comparison: list[tuple[Place, ForecastResponse]] = field(default_factory=list)
    active_layers: list[LayerDefinition] = field(default_factory=list)
    unavailable: list[str] = field(default_factory=list)

    @property
    def sources(self) -> list[SourceMeta]:
        found: list[SourceMeta] = []
        if self.trail_weather:
            found.append(self.trail_weather.source)
        elif self.forecast:
            found.append(self.forecast.source)
        if self.trail:
            found.append(self.trail.source)
        if self.aurora:
            found += self.aurora.sources
        if self.clear_skies:
            found += self.clear_skies.sources
        found += [forecast.source for _, forecast in self.comparison]
        unique = {(s.provider, s.kind): s for s in found}
        return list(unique.values())


class GroundingService:
    def __init__(
        self,
        weather: WeatherService,
        aurora: AuroraService,
        trails: TrailService,
        locations: LocationService,
        recommendations: RecommendationService,
    ) -> None:
        self._weather = weather
        self._aurora = aurora
        self._trails = trails
        self._locations = locations
        self._recommendations = recommendations

    async def gather(self, request: ChatRequest, *, broad: bool) -> Grounding:
        """`broad` also loads data beyond the detected intent, for an engine that can use it."""
        context, intent = request.context, classify(request.message)
        period = period_of(request.message)
        facts = Grounding(intent=intent, period=period, place=context.place)
        facts.active_layers = [d for d in LAYERS if d.id in context.active_layers]
        place = context.place

        if context.trail_id is not None:
            facts.trail = await self._optional(
                self._trails.detail(context.trail_id), "trail details", facts
            )
        if intent is Intent.COMPARE:
            await self._compare(request, facts)
        if place is None:
            return facts

        await self._load_forecast(place, facts)
        jobs: list[Awaitable[None]] = []
        if facts.trail and intent in {Intent.HIKE, Intent.START_TIME, Intent.BEGINNER}:
            jobs.append(self._load_trail_weather(facts))
        if intent is Intent.AURORA or (broad and intent is Intent.UNKNOWN):
            jobs.append(self._load_aurora(place, facts))
        if intent is Intent.CLEAR_SKIES:
            jobs.append(self._load_clear_skies(place, facts))
        await asyncio.gather(*jobs)
        return facts

    async def _load_forecast(self, place: Place, facts: Grounding) -> None:
        facts.forecast = await self._optional(
            self._weather.forecast(place.latitude, place.longitude), "weather forecast", facts
        )

    async def _load_aurora(self, place: Place, facts: Grounding) -> None:
        facts.aurora = await self._optional(
            self._aurora.outlook(place.latitude, place.longitude), "aurora forecast", facts
        )

    async def _load_trail_weather(self, facts: Grounding) -> None:
        if facts.trail is None or facts.forecast is None:
            return
        local_now = datetime.now(ZoneInfo(facts.forecast.timezone))
        day = local_now.date() + timedelta(days=facts.period.day_offset)
        facts.trail_weather = await self._optional(
            self._trails.weather(facts.trail.id, day), "trail forecast", facts
        )

    async def _load_clear_skies(self, place: Place, facts: Grounding) -> None:
        query = RecommendationRequest(
            latitude=place.latitude,
            longitude=place.longitude,
            radius_km=CLEAR_SKY_RADIUS_KM,
            activity=Activity.STARGAZING,
            limit=3,
        )
        facts.clear_skies = await self._optional(
            self._recommendations.recommend(query), "clear sky ranking", facts
        )

    async def _compare(self, request: ChatRequest, facts: Grounding) -> None:
        places = request.context.comparison[:2]
        if names := named_comparison(request.message):
            searches = [
                await self._optional(self._locations.search(n, 1), f"location '{n}'", facts)
                for n in names
            ]
            found = [s.results[0] for s in searches if s and s.results]
            places = [Place(name=r.name, latitude=r.latitude, longitude=r.longitude) for r in found]
        for place in places:
            forecast = await self._optional(
                self._weather.forecast(place.latitude, place.longitude),
                f"forecast for {place.name}",
                facts,
            )
            if forecast:
                facts.comparison.append((place, forecast))

    async def _optional[T](self, load: Awaitable[T], label: str, facts: Grounding) -> T | None:
        """Losing one source should shorten the answer, not prevent it."""
        try:
            return await load
        except (ProviderError, NotFoundError) as exc:
            logger.warning("grounding_unavailable", extra={"what": label, "reason": str(exc)})
            facts.unavailable.append(label)
            return None
