"""Pair a year of archived forecasts with what weather stations measured.

    python -m trailsight_pipeline.trust.dataset

Forecasts: Open-Meteo Previous Runs API (CC BY 4.0), which keeps what was predicted 0 to 6 days
ahead. Observations: ASOS airport stations through the Iowa Environmental Mesonet (public
domain). Stations were chosen for being close to popular hiking areas.

Raw downloads are cached, so an interrupted run continues where it stopped.
"""

import csv
import io
import json
import logging
import time
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any

import httpx
import numpy as np
from numpy.typing import NDArray

logger = logging.getLogger(__name__)

CACHE = Path(__file__).parents[2] / ".cache" / "trust"
FORECAST_URL = "https://previous-runs-api.open-meteo.com/v1/forecast"
OBSERVATION_URL = "https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py"

START, END = date(2025, 12, 15), date(2026, 12, 14)
LEAD_DAYS = (0, 1, 2, 4, 6)
VARIABLES = ("temperature_2m", "precipitation", "relative_humidity_2m", "cloud_cover")
BLOCK_HOURS = 3
# The smallest amount these gauges report is 0.01 inch.
WET_MM = 0.25
INCH_MM = 25.4

# The free tier allows 600 weighted calls a minute, and each of these counts as about 52.
SECONDS_BETWEEN_FORECASTS = 7

STATIONS = {
    "TRK": "Lake Tahoe", "MMH": "Mammoth Lakes", "BIH": "Eastern Sierra", "SMP": "Stampede Pass",
    "CLM": "Olympic Peninsula", "BLI": "North Cascades", "RDM": "Central Oregon",
    "AST": "Oregon Coast", "ASE": "Aspen", "GUC": "Gunnison", "DRO": "San Juan Mountains",
    "ALS": "Great Sand Dunes", "FLG": "Flagstaff", "GCN": "Grand Canyon", "PGA": "Lake Powell",
    "CNY": "Moab", "CDC": "Southern Utah", "JAC": "Teton Range", "WYS": "West Yellowstone",
    "GPI": "Glacier", "SUN": "Sawtooth Range", "RAP": "Black Hills", "INL": "Voyageurs",
    "SLK": "Adirondacks", "MPV": "Green Mountains", "HIE": "White Mountains", "BHB": "Acadia",
    "AVL": "Blue Ridge", "TRI": "Great Smoky Mountains", "BKW": "New River Gorge",
}  # fmt: skip


@dataclass(frozen=True)
class Samples:
    """One row per station, three-hour block and lead time."""

    station: NDArray[np.str_]
    time: NDArray[np.datetime64]
    lead_days: NDArray[np.float64]
    rain_mm: NDArray[np.float64]
    rain_before_mm: NDArray[np.float64]
    rain_after_mm: NDArray[np.float64]
    humidity_pct: NDArray[np.float64]
    cloud_pct: NDArray[np.float64]
    temperature_c: NDArray[np.float64]
    observed_temperature_c: NDArray[np.float64]
    observed_rain_mm: NDArray[np.float64]

    def __len__(self) -> int:
        return len(self.station)

    def take(self, mask: NDArray[np.bool_]) -> "Samples":
        return Samples(**{name: values[mask] for name, values in vars(self).items()})


def download(client: httpx.Client) -> None:
    CACHE.mkdir(parents=True, exist_ok=True)
    for code in STATIONS:
        observations = CACHE / f"{code}.csv"
        if not observations.exists():
            observations.write_text(_fetch_observations(client, code))
            time.sleep(1)
        forecast = CACHE / f"{code}.json"
        if not forecast.exists():
            latitude, longitude = station_position(observations.read_text())
            forecast.write_text(json.dumps(_fetch_forecasts(client, latitude, longitude)))
            time.sleep(SECONDS_BETWEEN_FORECASTS)
        logger.info("%s ready", code)


def _fetch_observations(client: httpx.Client, station: str) -> str:
    stop = END + timedelta(days=1)
    params: list[tuple[str, str | int | float | bool | None]] = [
        ("station", station), ("data", "tmpc"), ("data", "p01i"),
        ("year1", str(START.year)), ("month1", str(START.month)), ("day1", str(START.day)),
        ("year2", str(stop.year)), ("month2", str(stop.month)), ("day2", str(stop.day)),
        ("tz", "Etc/UTC"), ("format", "onlycomma"), ("latlon", "yes"), ("missing", "empty"),
        ("trace", "0.0001"), ("report_type", "3"),
    ]  # fmt: skip
    response = client.get(OBSERVATION_URL, params=params)
    response.raise_for_status()
    return response.text


def _fetch_forecasts(client: httpx.Client, latitude: float, longitude: float) -> Any:
    names = [_column(variable, lead) for variable in VARIABLES for lead in LEAD_DAYS]
    params: dict[str, str | float] = {
        "latitude": latitude,
        "longitude": longitude,
        "hourly": ",".join(names),
        "start_date": START.isoformat(),
        "end_date": END.isoformat(),
    }
    response = client.get(FORECAST_URL, params=params)
    response.raise_for_status()
    return response.json()["hourly"]


def _column(variable: str, lead: int) -> str:
    return variable if lead == 0 else f"{variable}_previous_day{lead}"


def station_position(observations: str) -> tuple[float, float]:
    row = next(csv.DictReader(io.StringIO(observations)))
    return float(row["lat"]), float(row["lon"])


def hourly_observations(text: str, hours: int) -> tuple[NDArray[Any], NDArray[Any]]:
    """Temperature (°C) and rain (mm) per hour of the period. NaN where nothing was reported.

    Routine reports arrive shortly before the hour and cover the hour that is ending, so a
    report from 13:53 belongs to 14:00.
    """
    temperature, rain = np.full(hours, np.nan), np.full(hours, np.nan)
    origin = datetime(START.year, START.month, START.day, tzinfo=UTC)
    for row in csv.DictReader(io.StringIO(text)):
        moment = datetime.strptime(row["valid"], "%Y-%m-%d %H:%M").replace(tzinfo=UTC)
        hour = round((moment - origin).total_seconds() / 3600)
        if not 0 <= hour < hours:
            continue
        if row["tmpc"]:
            temperature[hour] = float(row["tmpc"])
        if row["p01i"]:
            rain[hour] = float(row["p01i"]) * INCH_MM
    return temperature, rain


def load_samples() -> Samples:
    return _concatenate([_station_samples(code) for code in STATIONS])


def _station_samples(code: str) -> Samples:
    forecast = json.loads((CACHE / f"{code}.json").read_text())
    hours = len(forecast["time"]) // 24 * 24
    observed_temperature, observed_rain = hourly_observations(
        (CACHE / f"{code}.csv").read_text(), hours
    )
    times = np.array(forecast["time"][:hours], dtype="datetime64[m]")
    parts = []
    for lead in LEAD_DAYS:
        temperature, rain, humidity, cloud = (
            np.array(forecast[_column(v, lead)][:hours], dtype=float) for v in VARIABLES
        )
        # An hourly value covers the hour that ends at its timestamp, for both sources.
        blocks = _block(rain, np.sum)
        parts.append(
            Samples(
                station=np.full(len(blocks), code),
                time=times[::BLOCK_HOURS],
                lead_days=np.full(len(blocks), float(lead)),
                rain_mm=blocks,
                rain_before_mm=np.concatenate([[np.nan], blocks[:-1]]),
                rain_after_mm=np.concatenate([blocks[1:], [np.nan]]),
                humidity_pct=_block(humidity, np.mean),
                cloud_pct=_block(cloud, np.mean),
                temperature_c=_block(temperature, np.mean),
                observed_temperature_c=_block(observed_temperature, np.mean),
                observed_rain_mm=_block(observed_rain, np.sum),
            )
        )
    return _concatenate(parts)


def _block(values: NDArray[Any], reduce: Any) -> NDArray[Any]:
    """Combine hours into blocks. A block with any missing hour becomes NaN."""
    result: NDArray[Any] = reduce(values.reshape(-1, BLOCK_HOURS), axis=1)
    return result


def _concatenate(parts: list[Samples]) -> Samples:
    names = vars(parts[0])
    return Samples(**{name: np.concatenate([getattr(p, name) for p in parts]) for name in names})


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    with httpx.Client(
        timeout=120,
        headers={"User-Agent": "outdoor-map-client/0.1"},
        transport=httpx.HTTPTransport(retries=3),
    ) as http:
        download(http)
