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
from app.services.elevation import ElevationService
from app.services.locations import LocationService
from app.services.trails import TrailService
from app.services.weather import WeatherService


@dataclass(frozen=True)
class Services:
    weather: WeatherService
    elevation: ElevationService
    locations: LocationService
    trails: TrailService


def build_services(
    settings: Settings, http: httpx.AsyncClient, redis: Redis, sessions: SessionFactory
) -> Services:
    cache = Cache(redis)
    budget = DailyBudget(redis, settings.open_meteo_daily_budget)
    weather = WeatherService(OpenMeteoProvider(http, budget), cache)
    elevation = ElevationService(
        [TerrariumElevationProvider(http), OpenMeteoElevationProvider(http)]
    )
    locations = LocationService(
        [PhotonProvider(http), OpenMeteoGeocodingProvider(http)], cache, sessions
    )
    overpass = OverpassProvider(http, settings.overpass_url_list)
    trails = TrailService(overpass, elevation, weather, sessions, settings.hiking_weights)
    return Services(
        weather=weather,
        elevation=elevation,
        locations=locations,
        trails=trails,
    )
