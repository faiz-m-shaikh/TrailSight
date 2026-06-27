from pydantic import BaseModel, Field

from app.schemas.common import Latitude, Longitude, SourceMeta


class LocationCandidate(BaseModel):
    """A geocoding result. `source_ref` identifies the record within its source."""

    source_ref: str
    name: str
    kind: str = Field(description="Broad category such as mountain, park or town.")
    region: str | None = None
    country: str | None = None
    latitude: Latitude
    longitude: Longitude
    elevation_m: float | None = None


class Location(LocationCandidate):
    id: int


class LocationSearchResponse(BaseModel):
    results: list[Location]
    source: SourceMeta


class Feature(BaseModel):
    id: int
    osm_ref: str
    name: str
    kind: str
    latitude: float
    longitude: float
    elevation_m: float | None = None
    distance_m: float


class ElevationResponse(BaseModel):
    latitude: float
    longitude: float
    elevation_m: float
    source: SourceMeta
