from datetime import datetime
from enum import StrEnum

from pydantic import AwareDatetime, BaseModel, Field

from app.algorithms.astronomy import Darkness
from app.schemas.common import Coordinates, SourceMeta

AURORA_DISCLAIMER = (
    "The index ranks viewing conditions. It is not a probability of seeing the aurora, which "
    "can change within minutes."
)


class KpStatus(StrEnum):
    OBSERVED = "observed"
    ESTIMATED = "estimated"
    PREDICTED = "predicted"


class KpReading(BaseModel):
    time: AwareDatetime
    kp: float = Field(ge=0, le=9)
    status: KpStatus
    noaa_scale: str | None = None


class SolarWind(BaseModel):
    observed_at: AwareDatetime
    speed_km_s: float | None = None
    bt_nt: float | None = None
    bz_nt: float | None = Field(
        default=None, description="Negative (southward) values favour aurora."
    )


class OvationGrid(BaseModel):
    """NOAA OVATION output on a 1 degree global grid.

    `values[row][column]` is latitude row - 90 and longitude `column` (0 to 359 east).
    """

    observed_at: AwareDatetime
    valid_at: AwareDatetime
    values: list[list[int]]

    def at(self, lat: float, lon: float) -> int:
        return self.values[round(lat) + 90][round(lon) % 360]


class SpaceWeatherResponse(BaseModel):
    kp_current: KpReading | None
    kp_series: list[KpReading]
    solar_wind: SolarWind | None
    source: SourceMeta


class OvationResponse(OvationGrid):
    source: SourceMeta


class AuroraHour(BaseModel):
    time: datetime
    index: int = Field(ge=0, le=100)
    activity: float = Field(ge=0, le=1)
    activity_basis: str = Field(description="'ovation' or 'kp'")
    darkness: Darkness
    solar_elevation_deg: float
    moon_elevation_deg: float
    cloud_cover_pct: float | None
    kp: float | None


class AuroraAssessment(BaseModel):
    index: int = Field(ge=0, le=100)
    level: str
    best_time: datetime | None
    explanation: list[str]
    hours: list[AuroraHour]
    disclaimer: str = AURORA_DISCLAIMER


class SkyEvents(BaseModel):
    sunset: datetime | None
    civil_dusk: datetime | None
    nautical_dusk: datetime | None
    astronomical_dusk: datetime | None
    solar_midnight: datetime
    astronomical_dawn: datetime | None
    nautical_dawn: datetime | None
    civil_dawn: datetime | None
    sunrise: datetime | None
    darkness_now: Darkness
    solar_elevation_deg: float
    moon_elevation_deg: float
    moon_illumination: float = Field(ge=0, le=1)
    moon_phase: str


class AuroraOutlookResponse(BaseModel):
    location: Coordinates
    timezone: str
    geomagnetic_latitude: float
    ovation_value: int | None = Field(description="OVATION value (0-100) at this location.")
    kp_needed: float = Field(description="Approximate Kp for aurora low on the horizon here.")
    assessment: AuroraAssessment
    sky: SkyEvents
    space_weather: SpaceWeatherResponse
    sources: list[SourceMeta]
