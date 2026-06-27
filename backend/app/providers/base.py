"""What services need from each kind of provider, independent of who supplies it."""

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Protocol

from app.algorithms.geo import Position
from app.schemas.locations import LocationCandidate
from app.schemas.weather import PointForecast


@dataclass(frozen=True)
class ForecastPoint:
    latitude: float
    longitude: float
    # When known, lets the provider adjust temperature to the real height of the point.
    elevation_m: float | None = None


class ForecastProvider(Protocol):
    name: str
    attribution: str

    async def forecast(
        self, points: Sequence[ForecastPoint], *, days: int, past_days: int = 0
    ) -> list[PointForecast]: ...


class ElevationProvider(Protocol):
    name: str
    attribution: str

    async def elevations(self, positions: Sequence[Position]) -> list[float]: ...


class GeocodingProvider(Protocol):
    name: str
    attribution: str

    async def search(self, query: str, limit: int) -> list[LocationCandidate]: ...
