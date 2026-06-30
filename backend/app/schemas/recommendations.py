from datetime import date, datetime
from enum import StrEnum

from pydantic import BaseModel, Field

from app.schemas.aurora import AuroraAssessment
from app.schemas.common import Latitude, Longitude, SourceMeta
from app.schemas.hiking import HikingAssessment, HikingWarning
from app.schemas.locations import Location
from app.schemas.trails import Difficulty, TrailSummary


class Activity(StrEnum):
    HIKING = "hiking"
    AURORA = "aurora"
    STARGAZING = "stargazing"
    EXPLORATION = "exploration"


class RecommendationRequest(BaseModel):
    latitude: Latitude
    longitude: Longitude
    radius_km: float = Field(default=500, gt=0, le=20000)
    activity: Activity = Activity.HIKING
    day: date | None = None
    difficulty: Difficulty | None = None
    max_trail_km: float | None = Field(default=None, gt=0)
    min_gain_m: float | None = Field(default=None, ge=0)
    limit: int = Field(default=5, ge=1, le=10)

    @property
    def filters_trails(self) -> bool:
        return any(v is not None for v in (self.difficulty, self.max_trail_km, self.min_gain_m))


class ConditionsSummary(BaseModel):
    """Averages over the scored period, except where a maximum is named."""

    temperature_c: float | None
    cloud_cover_pct: float | None
    wind_speed_kmh: float | None
    max_gust_kmh: float | None
    precipitation_mm: float | None = Field(description="Total over the period.")


class Recommendation(BaseModel):
    location: Location
    distance_km: float = Field(description="Straight-line distance, not driving distance.")
    score: int
    rating: str
    period_start: datetime
    period_end: datetime
    reasons: list[str]
    warnings: list[HikingWarning]
    conditions: ConditionsSummary
    hiking: HikingAssessment | None = None
    aurora: AuroraAssessment | None = None
    trails: list[TrailSummary] = []
    trails_note: str | None = None


class RecommendationResponse(BaseModel):
    activity: Activity
    evaluated: int = Field(description="Destinations in range that had forecast data.")
    results: list[Recommendation]
    note: str | None = None
    sources: list[SourceMeta]
