"""Application settings, read from the environment and validated at startup."""

from functools import lru_cache

from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

from app.algorithms.hiking import HikingWeights


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"), env_nested_delimiter="__", extra="ignore"
    )

    log_level: str = "INFO"
    cors_origins: str = "http://localhost:3000"

    database_url: str = "postgresql+asyncpg://trailsight:trailsight@localhost:5432/trailsight"
    redis_url: str = "redis://localhost:6379/0"
    kafka_bootstrap_servers: str = "localhost:9092"
    # Lets several environments share one broker without reading each other's events.
    kafka_topic_prefix: str = ""

    # Public APIs ask automated clients to identify themselves. Operators should set
    # their own contact details here before deploying.
    http_user_agent: str = "outdoor-map-client/0.1"
    overpass_urls: str = "https://overpass.private.coffee/api/interpreter"

    # Open-Meteo's free tier allows 10,000 location-calls a day. Stay below it.
    open_meteo_daily_budget: int = Field(default=9000, gt=0)

    weather_poll_seconds: int = Field(default=3600, ge=900)
    aurora_poll_seconds: int = Field(default=600, ge=300)
    space_weather_poll_seconds: int = Field(default=300, ge=60)
    satellite_poll_seconds: int = Field(default=900, ge=600)

    rate_limit_per_minute: int = Field(default=240, gt=0)
    assistant_rate_limit_per_minute: int = Field(default=20, gt=0)

    hiking_weights: HikingWeights = HikingWeights()

    anthropic_api_key: SecretStr | None = None
    anthropic_model: str = "claude-opus-5-6"

    @field_validator("anthropic_api_key", mode="before")
    @classmethod
    def blank_key_is_unset(cls, value: object) -> object:
        return None if isinstance(value, str) and not value.strip() else value

    @property
    def cors_origin_list(self) -> list[str]:
        return _split(self.cors_origins)

    @property
    def overpass_url_list(self) -> list[str]:
        return _split(self.overpass_urls)


def _split(value: str) -> list[str]:
    return [item.strip() for item in value.split(",") if item.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
