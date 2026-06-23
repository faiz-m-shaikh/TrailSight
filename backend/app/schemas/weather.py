"""Provider-neutral weather in metric units. None means the provider had no value."""

from datetime import date, datetime

from pydantic import AwareDatetime, BaseModel

from app.schemas.common import Coordinates, SourceMeta


class Conditions(BaseModel):
    time: AwareDatetime
    temperature_c: float | None = None
    apparent_temperature_c: float | None = None
    humidity_pct: float | None = None
    precipitation_mm: float | None = None
    rain_mm: float | None = None
    snowfall_cm: float | None = None
    weather_code: int | None = None
    pressure_hpa: float | None = None
    cloud_cover_pct: float | None = None
    wind_speed_kmh: float | None = None
    wind_direction_deg: float | None = None
    wind_gust_kmh: float | None = None


class HourlyConditions(Conditions):
    precipitation_probability_pct: float | None = None
    snow_depth_m: float | None = None
    cloud_cover_low_pct: float | None = None
    cloud_cover_mid_pct: float | None = None
    cloud_cover_high_pct: float | None = None
    visibility_m: float | None = None
    uv_index: float | None = None


class DailySummary(BaseModel):
    date: date
    temperature_min_c: float | None = None
    temperature_max_c: float | None = None
    precipitation_mm: float | None = None
    precipitation_probability_pct: float | None = None
    snowfall_cm: float | None = None
    wind_speed_max_kmh: float | None = None
    wind_gust_max_kmh: float | None = None
    uv_index_max: float | None = None
    weather_code: int | None = None
    sunrise: datetime | None = None
    sunset: datetime | None = None


class PointForecast(BaseModel):
    """What a forecast provider returns for one location."""

    latitude: float
    longitude: float
    elevation_m: float | None = None
    timezone: str
    utc_offset_seconds: int
    current: Conditions
    hourly: list[HourlyConditions]
    daily: list[DailySummary] = []


class CurrentWeatherResponse(BaseModel):
    location: Coordinates
    timezone: str
    elevation_m: float | None
    current: Conditions
    source: SourceMeta


class ForecastResponse(BaseModel):
    location: Coordinates
    timezone: str
    utc_offset_seconds: int
    elevation_m: float | None
    current: Conditions
    hourly: list[HourlyConditions]
    daily: list[DailySummary]
    source: SourceMeta


class GridPoint(BaseModel):
    latitude: float
    longitude: float
    temperature_c: list[float | None]
    precipitation_mm: list[float | None]
    snowfall_cm: list[float | None]
    cloud_cover_pct: list[float | None]
    wind_speed_kmh: list[float | None]
    wind_direction_deg: list[float | None]


class WeatherGrid(BaseModel):
    """Forecast values on a regular lattice, row-major from the south-west corner."""

    spacing_deg: float
    rows: int
    columns: int
    south: float
    west: float
    times: list[datetime]
    points: list[GridPoint | None]
    source: SourceMeta
