from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import CheckConstraint, ForeignKey, Index, func
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class ConditionColumns:
    """Column names match the fields of app.schemas.weather.HourlyConditions."""

    temperature_c: Mapped[float | None]
    apparent_temperature_c: Mapped[float | None]
    humidity_pct: Mapped[float | None]
    precipitation_mm: Mapped[float | None]
    rain_mm: Mapped[float | None]
    snowfall_cm: Mapped[float | None]
    weather_code: Mapped[int | None]
    pressure_hpa: Mapped[float | None]
    cloud_cover_pct: Mapped[float | None]
    wind_speed_kmh: Mapped[float | None]
    wind_direction_deg: Mapped[float | None]
    wind_gust_kmh: Mapped[float | None]


class CurrentWeatherRow(ConditionColumns, Base):
    """History of current conditions at monitored destinations."""

    __tablename__ = "weather_current"
    __table_args__ = (Index("ix_weather_current_time", "time"),)

    location_id: Mapped[int] = mapped_column(
        ForeignKey("locations.id", ondelete="CASCADE"), primary_key=True
    )
    time: Mapped[datetime] = mapped_column(primary_key=True)
    ingested_at: Mapped[datetime]


class WeatherForecastRow(ConditionColumns, Base):
    """Latest forecast for each destination and hour. Newer model runs overwrite older ones."""

    __tablename__ = "weather_forecasts"
    __table_args__ = (Index("ix_weather_forecasts_time", "time"),)

    location_id: Mapped[int] = mapped_column(
        ForeignKey("locations.id", ondelete="CASCADE"), primary_key=True
    )
    time: Mapped[datetime] = mapped_column(primary_key=True)
    precipitation_probability_pct: Mapped[float | None]
    snow_depth_m: Mapped[float | None]
    cloud_cover_low_pct: Mapped[float | None]
    cloud_cover_mid_pct: Mapped[float | None]
    cloud_cover_high_pct: Mapped[float | None]
    visibility_m: Mapped[float | None]
    uv_index: Mapped[float | None]
    ingested_at: Mapped[datetime]


class AuroraForecastRow(Base):
    __tablename__ = "aurora_forecasts"

    valid_at: Mapped[datetime] = mapped_column(primary_key=True)
    observed_at: Mapped[datetime]
    grid: Mapped[list[list[int]]]
    ingested_at: Mapped[datetime]


class KpRow(Base):
    __tablename__ = "kp_index"
    __table_args__ = (CheckConstraint("kp BETWEEN 0 AND 9", name="kp_range"),)

    time: Mapped[datetime] = mapped_column(primary_key=True)
    kp: Mapped[float]
    status: Mapped[str]
    noaa_scale: Mapped[str | None]
    ingested_at: Mapped[datetime]


class SolarWindRow(Base):
    __tablename__ = "solar_wind"

    observed_at: Mapped[datetime] = mapped_column(primary_key=True)
    speed_km_s: Mapped[float | None]
    bt_nt: Mapped[float | None]
    bz_nt: Mapped[float | None]
    ingested_at: Mapped[datetime]


class ImageryProductRow(Base):
    __tablename__ = "imagery_products"

    layer_id: Mapped[str] = mapped_column(primary_key=True)
    provider: Mapped[str]
    frames: Mapped[list[dict[str, Any]]]
    ingested_at: Mapped[datetime]


class ProviderStatusRow(Base):
    __tablename__ = "provider_status"

    job: Mapped[str] = mapped_column(primary_key=True)
    provider: Mapped[str]
    last_success_at: Mapped[datetime | None]
    last_failure_at: Mapped[datetime | None]
    last_error: Mapped[str | None]


class ProcessedEventRow(Base):
    """Ids of events already applied. Written in the same transaction as their effects."""

    __tablename__ = "processed_events"

    event_id: Mapped[UUID] = mapped_column(primary_key=True)
    topic: Mapped[str]
    processed_at: Mapped[datetime] = mapped_column(server_default=func.now(), index=True)
