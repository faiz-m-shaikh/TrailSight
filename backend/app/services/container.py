"""Builds the service graph once per process."""

from dataclasses import dataclass

import httpx
from redis.asyncio import Redis

from app.core.cache import Cache
from app.core.config import Settings
from app.database.session import SessionFactory
from app.providers.budget import DailyBudget
from app.providers.elevation import OpenMeteoElevationProvider, TerrariumElevationProvider
from app.providers.geocoding import OpenMeteoGeocodingProvider, PhotonProvider
from app.providers.open_meteo import OpenMeteoProvider
from app.providers.overpass import OverpassProvider
from app.providers.swpc import SwpcProvider
from app.services.assistant.claude import ClaudeEngine
from app.services.assistant.grounding import GroundingService
from app.services.assistant.service import AssistantService
from app.services.aurora import AuroraService
from app.services.elevation import ElevationService
from app.services.layers import LayerService
from app.services.locations import LocationService
from app.services.recommendations import RecommendationService
from app.services.trails import TrailService
from app.services.weather import WeatherService


@dataclass(frozen=True)
class Services:
    weather: WeatherService
    aurora: AuroraService
    elevation: ElevationService
    locations: LocationService
    trails: TrailService
    layers: LayerService
    recommendations: RecommendationService
    assistant: AssistantService
    claude: ClaudeEngine | None


def build_services(
    settings: Settings, http: httpx.AsyncClient, redis: Redis, sessions: SessionFactory
) -> Services:
    cache = Cache(redis)
    budget = DailyBudget(redis, settings.open_meteo_daily_budget)
    weather = WeatherService(OpenMeteoProvider(http, budget), cache)
    aurora = AuroraService(SwpcProvider(http), weather, cache, sessions)
    elevation = ElevationService(
        [TerrariumElevationProvider(http), OpenMeteoElevationProvider(http)]
    )
    locations = LocationService(
        [PhotonProvider(http), OpenMeteoGeocodingProvider(http)], cache, sessions
    )
    overpass = OverpassProvider(http, settings.overpass_url_list)
    trails = TrailService(overpass, elevation, weather, sessions, settings.hiking_weights)
    recommendations = RecommendationService(sessions, aurora, trails, settings.hiking_weights)
    key = settings.anthropic_api_key
    claude = ClaudeEngine(key.get_secret_value(), settings.anthropic_model) if key else None
    grounding = GroundingService(weather, aurora, trails, locations, recommendations)
    return Services(
        weather=weather,
        aurora=aurora,
        elevation=elevation,
        locations=locations,
        trails=trails,
        layers=LayerService(http, cache, sessions),
        recommendations=recommendations,
        assistant=AssistantService(grounding, claude),
        claude=claude,
    )
