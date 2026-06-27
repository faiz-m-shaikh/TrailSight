"""NOAA Space Weather Prediction Center products. https://services.swpc.noaa.gov/"""

from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any

import httpx
from pydantic import ValidationError

from app.core.errors import ProviderError
from app.core.http import ProviderClient
from app.schemas.aurora import KpReading, OvationGrid, SolarWind

BASE_URL = "https://services.swpc.noaa.gov"
OVATION_URL = f"{BASE_URL}/json/ovation_aurora_latest.json"
KP_FORECAST_URL = f"{BASE_URL}/products/noaa-planetary-k-index-forecast.json"
WIND_SPEED_URL = f"{BASE_URL}/products/summary/solar-wind-speed.json"
WIND_FIELD_URL = f"{BASE_URL}/products/summary/solar-wind-mag-field.json"

LATITUDES = 181
LONGITUDES = 360


class SwpcProvider:
    name = "NOAA SWPC"
    attribution = "NOAA / NWS Space Weather Prediction Center (public domain)"

    def __init__(self, http: httpx.AsyncClient) -> None:
        self._client = ProviderClient(self.name, http)

    async def ovation(self) -> OvationGrid:
        payload = await self._client.get_json(OVATION_URL)
        return self._parsed(lambda: parse_ovation(payload))

    async def kp_series(self) -> list[KpReading]:
        """Observed Kp for the past week followed by the three-day forecast."""
        payload = await self._client.get_json(KP_FORECAST_URL)
        return self._parsed(lambda: parse_kp_series(payload))

    async def solar_wind(self) -> SolarWind:
        speed = await self._client.get_json(WIND_SPEED_URL)
        field = await self._client.get_json(WIND_FIELD_URL)
        return self._parsed(lambda: parse_solar_wind(speed, field))

    def _parsed[T](self, parse: Callable[[], T]) -> T:
        try:
            return parse()
        except (KeyError, TypeError, ValueError, IndexError, ValidationError) as exc:
            raise ProviderError(self.name, "response did not match the published format") from exc


def parse_ovation(payload: dict[str, Any]) -> OvationGrid:
    cells = payload["coordinates"]
    if len(cells) != LATITUDES * LONGITUDES:
        raise ValueError(f"expected a full global grid, got {len(cells)} cells")
    values = [[0] * LONGITUDES for _ in range(LATITUDES)]
    for lon, lat, value in cells:
        values[int(lat) + 90][int(lon) % LONGITUDES] = int(value)
    return OvationGrid(
        observed_at=_utc(payload["Observation Time"]),
        valid_at=_utc(payload["Forecast Time"]),
        values=values,
    )


def parse_kp_series(payload: list[Any]) -> list[KpReading]:
    # This product has been published both as objects and as rows under a header row.
    if payload and isinstance(payload[0], list):
        header, *rows = payload
        payload = [dict(zip(header, row, strict=True)) for row in rows]
    return [
        KpReading(
            time=_utc(row["time_tag"]),
            kp=float(row["kp"]),
            status=row["observed"],
            noaa_scale=row.get("noaa_scale"),
        )
        for row in payload
    ]


def parse_solar_wind(speed: Any, field: Any) -> SolarWind:
    # Summary products are a single object, sometimes wrapped in a list.
    speed_row = speed[0] if isinstance(speed, list) else speed
    field_row = field[0] if isinstance(field, list) else field
    return SolarWind(
        observed_at=_utc(speed_row["time_tag"]),
        speed_km_s=speed_row["proton_speed"],
        bt_nt=field_row["bt"],
        bz_nt=field_row["bz_gsm"],
    )


def _utc(value: str) -> datetime:
    """SWPC timestamps are UTC, with or without a zone suffix."""
    moment = datetime.fromisoformat(value)
    return moment.replace(tzinfo=UTC) if moment.tzinfo is None else moment.astimezone(UTC)
