from datetime import datetime
from enum import StrEnum

from pydantic import BaseModel

from app.schemas.common import DataKind
from app.schemas.imagery import ImageryFrame


class LayerGroup(StrEnum):
    CLOUDS = "clouds"
    PRECIPITATION = "precipitation"
    SNOW = "snow"
    WIND = "wind"
    TEMPERATURE = "temperature"
    LIGHTNING = "lightning"
    AURORA = "aurora"
    SATELLITE = "satellite"


class LayerSource(StrEnum):
    """How the client gets the data: timed tiles, the forecast grid, or the OVATION grid."""

    IMAGERY = "imagery"
    WEATHER_GRID = "weather_grid"
    OVATION = "ovation"


class Renderer(StrEnum):
    MAP_2D = "2d"
    TERRAIN = "terrain"
    GLOBE = "globe"


class LegendStop(BaseModel):
    value: float
    color: str


class Legend(BaseModel):
    unit: str
    stops: list[LegendStop]


class LayerDefinition(BaseModel):
    id: str
    name: str
    description: str
    group: LayerGroup
    source: LayerSource
    grid_field: str | None = None
    provider: str
    attribution: str
    kind: DataKind
    unit: str | None = None
    legend: Legend | None = None
    max_zoom: int | None = None
    coverage: str
    renderers: list[Renderer] = list(Renderer)
    default_visible: bool = False


class Layer(LayerDefinition):
    available: bool
    unavailable_reason: str | None = None
    updated_at: datetime | None = None
    frames: list[ImageryFrame] = []


class LayersResponse(BaseModel):
    layers: list[Layer]


class ProviderStatus(BaseModel):
    job: str
    provider: str
    healthy: bool
    last_success_at: datetime | None
    last_failure_at: datetime | None
    last_error: str | None


class EnvironmentalStatus(BaseModel):
    providers: list[ProviderStatus]
