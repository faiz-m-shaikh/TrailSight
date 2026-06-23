from datetime import datetime
from enum import StrEnum

from pydantic import BaseModel, Field

PLANNING_DISCLAIMER = (
    "Planning aid based on forecast weather only. It does not know about closures, trail "
    "surface, avalanche or wildfire conditions, or official restrictions."
)


class Severity(StrEnum):
    CAUTION = "caution"
    SEVERE = "severe"


class HikingWarning(BaseModel):
    code: str
    severity: Severity
    message: str
    time: datetime


class FactorScore(BaseModel):
    name: str
    score: float = Field(ge=0, le=100)
    weight: float = Field(description="Share of the total after excluding unavailable factors.")
    summary: str


class HikingAssessment(BaseModel):
    score: int = Field(ge=0, le=100)
    rating: str
    window_start: datetime
    window_end: datetime
    factors: list[FactorScore]
    warnings: list[HikingWarning]
    unavailable_factors: list[str]
    explanation: str
    disclaimer: str = PLANNING_DISCLAIMER
