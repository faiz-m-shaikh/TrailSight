from datetime import datetime
from enum import StrEnum
from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.common import SourceMeta
from app.schemas.hiking import HikingAssessment
from app.schemas.locations import Feature
from app.schemas.weather import HourlyConditions


class Difficulty(StrEnum):
    EASY = "easy"
    MODERATE = "moderate"
    HARD = "hard"
    EXPERT = "expert"


class TrailCandidate(BaseModel):
    """A trail assembled from OpenStreetMap elements, before it is stored."""

    osm_refs: list[str]
    name: str
    lines: list[list[tuple[float, float]]]
    difficulty: Difficulty | None = None
    surface: str | None = None


class FeatureCandidate(BaseModel):
    osm_ref: str
    name: str
    kind: str
    latitude: float
    longitude: float
    elevation_m: float | None = None


class TrailArea(BaseModel):
    trails: list[TrailCandidate]
    features: list[FeatureCandidate]


class MultiLineString(BaseModel):
    type: Literal["MultiLineString"] = "MultiLineString"
    coordinates: list[list[tuple[float, float]]]


class TrailSummary(BaseModel):
    id: int
    name: str
    osm_ref: str
    length_m: float = Field(description="Length mapped in OpenStreetMap, one way.")
    difficulty: Difficulty | None = Field(description="From the OSM sac_scale tag when present.")
    elevation_gain_m: float | None = Field(description="Null until the trail has been profiled.")
    latitude: float
    longitude: float
    distance_m: float | None = None
    geometry: MultiLineString


class TrailSearchResponse(BaseModel):
    results: list[TrailSummary]
    total: int
    limit: int
    offset: int
    source: SourceMeta


class ProfilePoint(BaseModel):
    distance_m: float
    elevation_m: float
    latitude: float
    longitude: float


class Trailhead(BaseModel):
    latitude: float
    longitude: float
    name: str | None = None
    mapped: bool = Field(
        description="True for a trailhead mapped in OSM, false for an end of the mapped line."
    )


class TrailDetail(TrailSummary):
    surface: str | None
    elevation_loss_m: float | None
    min_elevation_m: float | None
    max_elevation_m: float | None
    profile: list[ProfilePoint] = Field(
        description="Along the longest continuous section. Empty if elevation is unavailable."
    )
    profile_covers_whole_trail: bool
    trailhead: Trailhead
    nearby: list[Feature]
    fetched_at: datetime
    source: SourceMeta
    elevation_source: SourceMeta | None


class RouteSample(BaseModel):
    label: str
    distance_m: float
    latitude: float
    longitude: float
    elevation_m: float | None
    hourly: list[HourlyConditions]


class TrailWeatherResponse(BaseModel):
    trail_id: int
    timezone: str
    samples: list[RouteSample]
    estimated_duration_hours: float
    assessment: HikingAssessment | None = Field(
        description="Best daylight window on the date, scored on the worst conditions en route."
    )
    note: str
    source: SourceMeta
