"""Open-Meteo forecasts. https://open-meteo.com/en/docs

Several coordinates can share one HTTP request, but each still counts as a call against the
free daily allowance, so every location is charged to a shared budget first.
"""

from collections.abc import Mapping, Sequence
from datetime import UTC, date, datetime, timedelta
from typing import Any

import httpx
from pydantic import ValidationError

from app.core.errors import ProviderError
from app.core.http import ProviderClient
from app.providers.base import ForecastPoint
from app.providers.budget import DailyBudget
from app.schemas.weather import Conditions, DailySummary, HourlyConditions, PointForecast

FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
MAX_POINTS_PER_REQUEST = 50

CURRENT_FIELDS = {
    "temperature_2m": "temperature_c",
    "apparent_temperature": "apparent_temperature_c",
    "relative_humidity_2m": "humidity_pct",
    "precipitation": "precipitation_mm",
    "rain": "rain_mm",
    "snowfall": "snowfall_cm",
    "weather_code": "weather_code",
    "pressure_msl": "pressure_hpa",
    "cloud_cover": "cloud_cover_pct",
    "wind_speed_10m": "wind_speed_kmh",
    "wind_direction_10m": "wind_direction_deg",
    "wind_gusts_10m": "wind_gust_kmh",
}
HOURLY_FIELDS = CURRENT_FIELDS | {
    "precipitation_probability": "precipitation_probability_pct",
    "snow_depth": "snow_depth_m",
    "cloud_cover_low": "cloud_cover_low_pct",
    "cloud_cover_mid": "cloud_cover_mid_pct",
    "cloud_cover_high": "cloud_cover_high_pct",
    "visibility": "visibility_m",
    "uv_index": "uv_index",
}
DAILY_FIELDS = {
    "temperature_2m_min": "temperature_min_c",
    "temperature_2m_max": "temperature_max_c",
    "precipitation_sum": "precipitation_mm",
    "precipitation_probability_max": "precipitation_probability_pct",
    "snowfall_sum": "snowfall_cm",
    "wind_speed_10m_max": "wind_speed_max_kmh",
    "wind_gusts_10m_max": "wind_gust_max_kmh",
    "uv_index_max": "uv_index_max",
    "weather_code": "weather_code",
}


class OpenMeteoProvider:
    name = "Open-Meteo"
    attribution = "Weather data by Open-Meteo.com (CC BY 4.0)"

    def __init__(self, http: httpx.AsyncClient, budget: DailyBudget) -> None:
        self._client = ProviderClient(self.name, http)
        self._budget = budget

    async def forecast(
        self, points: Sequence[ForecastPoint], *, days: int, past_days: int = 0
    ) -> list[PointForecast]:
        results: list[PointForecast] = []
        for start in range(0, len(points), MAX_POINTS_PER_REQUEST):
            batch = points[start : start + MAX_POINTS_PER_REQUEST]
            await self._budget.spend(self.name, len(batch))
            params = _query(batch, days, past_days)
            payload = await self._client.get_json(FORECAST_URL, params=params)
            results.extend(self._parse(payload, batch))
        return results

    def _parse(self, payload: Any, points: Sequence[ForecastPoint]) -> list[PointForecast]:
        # One location returns an object, several return an array.
        items = payload if isinstance(payload, list) else [payload]
        if len(items) != len(points):
            raise ProviderError(self.name, "returned an unexpected number of locations")
        try:
            return [parse_forecast(i, p) for i, p in zip(items, points, strict=True)]
        except (KeyError, TypeError, IndexError, ValidationError) as exc:
            raise ProviderError(self.name, "response did not match the expected format") from exc


def _query(points: Sequence[ForecastPoint], days: int, past_days: int) -> dict[str, str]:
    params = {
        "latitude": ",".join(f"{p.latitude:.4f}" for p in points),
        "longitude": ",".join(f"{p.longitude:.4f}" for p in points),
        "current": ",".join(CURRENT_FIELDS),
        "hourly": ",".join(HOURLY_FIELDS),
        "daily": ",".join([*DAILY_FIELDS, "sunrise", "sunset"]),
        "timezone": "auto",
        "timeformat": "unixtime",
        "forecast_days": str(days),
        "past_days": str(past_days),
    }
    if all(p.elevation_m is not None for p in points):
        params["elevation"] = ",".join(f"{p.elevation_m:.0f}" for p in points)
    return params


def parse_forecast(item: Mapping[str, Any], point: ForecastPoint) -> PointForecast:
    offset = int(item["utc_offset_seconds"])
    current = {ours: item["current"].get(theirs) for theirs, ours in CURRENT_FIELDS.items()}
    return PointForecast(
        latitude=point.latitude,
        longitude=point.longitude,
        elevation_m=item.get("elevation"),
        timezone=item["timezone"],
        utc_offset_seconds=offset,
        current=Conditions(time=_utc(item["current"]["time"]), **current),
        hourly=[
            HourlyConditions(time=_utc(timestamp), **row)
            for timestamp, row in _rows(item["hourly"], HOURLY_FIELDS)
        ],
        daily=[
            DailySummary(
                date=_local_date(timestamp, offset),
                sunrise=_optional_utc(item["daily"]["sunrise"][i]),
                sunset=_optional_utc(item["daily"]["sunset"][i]),
                **row,
            )
            for i, (timestamp, row) in enumerate(_rows(item["daily"], DAILY_FIELDS))
        ],
    )


def _rows(
    columns: Mapping[str, list[Any]], fields: Mapping[str, str]
) -> list[tuple[int, dict[str, Any]]]:
    """Turn Open-Meteo's column arrays into one dict per timestamp, using our field names."""
    return [
        (time, {ours: columns[theirs][i] for theirs, ours in fields.items() if theirs in columns})
        for i, time in enumerate(columns["time"])
    ]


def _utc(timestamp: int) -> datetime:
    return datetime.fromtimestamp(timestamp, UTC)


def _optional_utc(timestamp: int | None) -> datetime | None:
    # Zero is how Open-Meteo reports a sunrise or sunset that does not happen.
    return _utc(timestamp) if timestamp else None


def _local_date(timestamp: int, offset_seconds: int) -> date:
    return (_utc(timestamp) + timedelta(seconds=offset_seconds)).date()
