"""Sun and Moon geometry, computed locally with astronomy-engine (about 1 arcminute accuracy)."""

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from enum import StrEnum

from astronomy import (
    Body,
    Direction,
    Equator,
    Horizon,
    Illumination,
    MoonPhase,
    Observer,
    Refraction,
    SearchAltitude,
    SearchHourAngle,
    SearchRiseSet,
    Time,
)

CIVIL_TWILIGHT_DEG = -6.0
NAUTICAL_TWILIGHT_DEG = -12.0
ASTRONOMICAL_TWILIGHT_DEG = -18.0


class Darkness(StrEnum):
    DAYLIGHT = "daylight"
    CIVIL_TWILIGHT = "civil_twilight"
    NAUTICAL_TWILIGHT = "nautical_twilight"
    ASTRONOMICAL_TWILIGHT = "astronomical_twilight"
    NIGHT = "night"


@dataclass(frozen=True)
class NightEvents:
    """Events of one solar night, noon to noon. None means the event does not occur."""

    solar_noon: datetime
    sunset: datetime | None
    civil_dusk: datetime | None
    nautical_dusk: datetime | None
    astronomical_dusk: datetime | None
    solar_midnight: datetime
    astronomical_dawn: datetime | None
    nautical_dawn: datetime | None
    civil_dawn: datetime | None
    sunrise: datetime | None


def _to_time(moment: datetime) -> Time:
    utc = moment.astimezone(UTC)
    seconds = utc.second + utc.microsecond / 1e6
    return Time.Make(utc.year, utc.month, utc.day, utc.hour, utc.minute, seconds)


def _to_datetime(time: Time) -> datetime:
    result: datetime = time.Utc().replace(tzinfo=UTC, microsecond=0)
    return result


def _altitude(body: Body, lat: float, lon: float, moment: datetime) -> float:
    time, observer = _to_time(moment), Observer(lat, lon)
    position = Equator(body, time, observer, ofdate=True, aberration=True)
    altitude: float = Horizon(time, observer, position.ra, position.dec, Refraction.Normal).altitude
    return altitude


def solar_elevation(lat: float, lon: float, moment: datetime) -> float:
    return _altitude(Body.Sun, lat, lon, moment)


def lunar_elevation(lat: float, lon: float, moment: datetime) -> float:
    return _altitude(Body.Moon, lat, lon, moment)


def moon_illumination(moment: datetime) -> float:
    """Illuminated fraction of the lunar disc, 0 to 1."""
    fraction: float = Illumination(Body.Moon, _to_time(moment)).phase_fraction
    return fraction


def moon_phase_name(moment: datetime) -> str:
    names = (
        "New moon",
        "Waxing crescent",
        "First quarter",
        "Waxing gibbous",
        "Full moon",
        "Waning gibbous",
        "Last quarter",
        "Waning crescent",
    )
    return names[round(MoonPhase(_to_time(moment)) / 45) % 8]


def classify_darkness(solar_elevation_deg: float) -> Darkness:
    if solar_elevation_deg > 0:
        return Darkness.DAYLIGHT
    if solar_elevation_deg > CIVIL_TWILIGHT_DEG:
        return Darkness.CIVIL_TWILIGHT
    if solar_elevation_deg > NAUTICAL_TWILIGHT_DEG:
        return Darkness.NAUTICAL_TWILIGHT
    if solar_elevation_deg > ASTRONOMICAL_TWILIGHT_DEG:
        return Darkness.ASTRONOMICAL_TWILIGHT
    return Darkness.NIGHT


def night_events(lat: float, lon: float, moment: datetime) -> NightEvents:
    """Events for the current night, or the coming one if `moment` is in daytime.

    A solar night runs from one solar noon to the next, which keeps the result well defined
    at any longitude without needing the local time zone.
    """
    observer = Observer(lat, lon)
    next_noon = SearchHourAngle(Body.Sun, observer, 0.0, _to_time(moment)).time
    previous_noon = SearchHourAngle(Body.Sun, observer, 0.0, next_noon.AddDays(-1.1)).time
    # In the morning the "current" night has already ended, so look at the next one.
    after_midnight = SearchHourAngle(Body.Sun, observer, 12.0, previous_noon).time
    morning = _to_datetime(after_midnight) < moment and solar_elevation(lat, lon, moment) > 0
    start = next_noon if morning else previous_noon
    midnight = SearchHourAngle(Body.Sun, observer, 12.0, start).time

    def crossing(direction: Direction, altitude: float, begin: Time) -> datetime | None:
        found = SearchAltitude(Body.Sun, observer, direction, begin, 0.52, altitude)
        return _to_datetime(found) if found else None

    def horizon(direction: Direction, begin: Time) -> datetime | None:
        found = SearchRiseSet(Body.Sun, observer, direction, begin, 0.52)
        return _to_datetime(found) if found else None

    return NightEvents(
        solar_noon=_to_datetime(start),
        sunset=horizon(Direction.Set, start),
        civil_dusk=crossing(Direction.Set, CIVIL_TWILIGHT_DEG, start),
        nautical_dusk=crossing(Direction.Set, NAUTICAL_TWILIGHT_DEG, start),
        astronomical_dusk=crossing(Direction.Set, ASTRONOMICAL_TWILIGHT_DEG, start),
        solar_midnight=_to_datetime(midnight),
        astronomical_dawn=crossing(Direction.Rise, ASTRONOMICAL_TWILIGHT_DEG, midnight),
        nautical_dawn=crossing(Direction.Rise, NAUTICAL_TWILIGHT_DEG, midnight),
        civil_dawn=crossing(Direction.Rise, CIVIL_TWILIGHT_DEG, midnight),
        sunrise=horizon(Direction.Rise, midnight),
    )


def hours_between(start: datetime, end: datetime) -> list[datetime]:
    """Whole hours in [start, end]."""
    current = start.replace(minute=0, second=0, microsecond=0)
    if current < start:
        current += timedelta(hours=1)
    hours = []
    while current <= end:
        hours.append(current)
        current += timedelta(hours=1)
    return hours
