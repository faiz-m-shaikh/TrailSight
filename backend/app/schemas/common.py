from datetime import datetime
from enum import StrEnum
from typing import Annotated

from pydantic import BaseModel, Field

Latitude = Annotated[float, Field(ge=-90, le=90)]
Longitude = Annotated[float, Field(ge=-180, le=180)]


class DataKind(StrEnum):
    """How a value came to be. The interface labels data with this, so keep it accurate."""

    OBSERVATION = "observation"
    ANALYSIS = "analysis"
    NOWCAST = "nowcast"
    FORECAST = "forecast"


class SourceMeta(BaseModel):
    provider: str
    attribution: str
    kind: DataKind
    fetched_at: datetime
    observed_at: datetime | None = None
    valid_from: datetime | None = None
    valid_to: datetime | None = None
    stale: bool = Field(
        default=False, description="True when the provider failed and older data is being served."
    )


class Coordinates(BaseModel):
    latitude: Latitude
    longitude: Longitude


class ErrorDetail(BaseModel):
    code: str
    message: str


class ErrorResponse(BaseModel):
    error: ErrorDetail
