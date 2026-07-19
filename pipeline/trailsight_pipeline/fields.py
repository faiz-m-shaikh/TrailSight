"""Publish GFS fields as compact images the browser can animate on the GPU.

    python -m trailsight_pipeline.fields --out ../frontend/public/data/fields

Each image is a global latitude-longitude grid whose colour channels hold 8-bit values. The
manifest records how to turn those back into physical units, and which hours exist.
"""

import argparse
import json
import logging
import shutil
from collections.abc import Callable, Mapping
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx
import numpy as np
from numpy.typing import NDArray
from PIL import Image

from trailsight_pipeline.gfs import Grid, Variable, fetch_fields, latest_cycle

logger = logging.getLogger(__name__)

MANIFEST_VERSION = 1
PARALLEL_STEPS = 6

TEMPERATURE = Variable("TMP", "2 m above ground")
WIND_U = Variable("UGRD", "10 m above ground")
WIND_V = Variable("VGRD", "10 m above ground")
PRECIPITATION = Variable("PRATE", "surface")
IS_SNOW = Variable("CSNOW", "surface")
CLOUD = Variable("TCDC", "entire atmosphere")
CLOUD_WATER = Variable("CWAT", "entire atmosphere (considered as a single layer)")
SNOW_DEPTH = Variable("SNOD", "surface")
# About 3 km up, where the wind carries clouds and showers along.
STEERING_U = Variable("UGRD", "700 mb")
STEERING_V = Variable("VGRD", "700 mb")

LAST_HOUR = 72
HOURLY_UNTIL = 36
EVERY_3_HOURS = tuple(range(0, LAST_HOUR + 1, 3))
# Showers come and go quickly, so three-hourly steps would miss some.
HOURLY_THEN_3 = (*range(0, HOURLY_UNTIL), *range(HOURLY_UNTIL, LAST_HOUR + 1, 3))


@dataclass(frozen=True)
class Channel:
    """Maps a value to 0-255. A power below 1 gives small values more of the range."""

    low: float
    high: float
    power: float = 1.0
    # Fewer steps make smaller files. The map smooths between grid points anyway.
    levels: int = 256

    def encode(self, values: Grid) -> NDArray[np.uint8]:
        scaled = np.clip((values - self.low) / (self.high - self.low), 0, 1) ** self.power
        top = self.levels - 1
        stored: NDArray[np.uint8] = np.rint(
            np.rint(np.nan_to_num(scaled) * top) * 255 / top
        ).astype(np.uint8)
        return stored

    def decode(self, encoded: NDArray[np.uint8]) -> Grid:
        unscaled = (encoded.astype(np.float32) / 255) ** (1 / self.power)
        return (unscaled * (self.high - self.low) + self.low).astype(np.float32)


@dataclass(frozen=True)
class Field:
    id: str
    unit: str
    steps: tuple[int, ...]
    variables: tuple[Variable, ...]
    channels: tuple[Channel, ...]
    convert: tuple[Callable[[Grid], Grid], ...]
    # Every n-th grid point. GFS has one every quarter degree.
    stride: int = 1


# Models drizzle faintly almost everywhere. Dropping it keeps dry areas clear, and halves the
# download.
TRACE_MM_PER_HOUR = 0.08


def _same(values: Grid) -> Grid:
    return values


def _rain_rate(kg_per_second: Grid) -> Grid:
    rate = kg_per_second * 3600
    return np.where(rate < TRACE_MM_PER_HOUR, 0, rate).astype(np.float32)


FIELDS = (
    Field(
        "temperature", "°C", EVERY_3_HOURS, (TEMPERATURE,), (Channel(-60, 50),),
        (lambda kelvin: kelvin - 273.15,),
    ),
    Field(
        "wind", "km/h", EVERY_3_HOURS, (WIND_U, WIND_V),
        (Channel(-160, 160), Channel(-160, 160)),
        (lambda mps: mps * 3.6, lambda mps: mps * 3.6), stride=2,
    ),
    Field(
        # Lets the map move clouds and rain with the wind between model hours.
        "steering",
        "km/h",
        EVERY_3_HOURS,
        (STEERING_U, STEERING_V),
        (Channel(-250, 250), Channel(-250, 250)),
        (lambda mps: mps * 3.6, lambda mps: mps * 3.6),
        stride=4,
    ),
    Field(
        # GFS gives kg/m²/s, which is mm of water per second. The second channel is the
        # share of it falling as snow.
        "precipitation", "mm/h", HOURLY_THEN_3, (PRECIPITATION, IS_SNOW),
        (Channel(0, 30, power=0.5), Channel(0, 1)), (_rain_rate, _same),
    ),
    Field(
        # Cover says how much of the sky is hidden, water (kg/m²) how thick the cloud is.
        "cloud", "%", EVERY_3_HOURS, (CLOUD, CLOUD_WATER),
        (Channel(0, 100, levels=52), Channel(0, 2.5, power=0.5, levels=52)), (_same, _same),
    ),
    Field(
        "snow_depth", "cm", EVERY_3_HOURS, (SNOW_DEPTH,), (Channel(0, 300, power=0.5),),
        (lambda metres: metres * 100,),
    ),
)  # fmt: skip


def render(field: Field, values: Mapping[Variable, Grid]) -> Image.Image:
    planes = [
        channel.encode(convert(values[variable])[:: field.stride, :: field.stride])
        for variable, channel, convert in zip(
            field.variables, field.channels, field.convert, strict=True
        )
    ]
    if len(planes) == 1:
        return Image.fromarray(planes[0])
    blank = np.zeros_like(planes[0])
    return Image.fromarray(np.dstack([*planes, *[blank] * (3 - len(planes))]))


def build(out: Path, now: datetime | None = None) -> None:
    """Write a complete new set next to the old one, then swap them."""
    staging = out.with_name(f"{out.name}.new")
    shutil.rmtree(staging, ignore_errors=True)
    staging.mkdir(parents=True)

    transport = httpx.HTTPTransport(retries=3)
    with httpx.Client(transport=transport, timeout=60) as client:
        cycle = latest_cycle(client, LAST_HOUR, now)
        logger.info("using the GFS run of %s", cycle.isoformat())

        def process(step: int) -> None:
            due = [f for f in FIELDS if step in f.steps]
            variables = list(dict.fromkeys(v for f in due for v in f.variables))
            values = fetch_fields(client, cycle, step, variables)
            for field in due:
                path = staging / f"{field.id}-{step:03d}.webp"
                render(field, values).save(path, lossless=True, quality=60, method=4)

        steps = sorted({step for field in FIELDS for step in field.steps})
        with ThreadPoolExecutor(PARALLEL_STEPS) as pool:
            # list() makes an exception in any worker surface here.
            list(pool.map(process, steps))

    (staging / "manifest.json").write_text(json.dumps(manifest(cycle), indent=1))
    shutil.rmtree(out, ignore_errors=True)
    staging.rename(out)


def manifest(cycle: datetime) -> dict[str, object]:
    return {
        "version": MANIFEST_VERSION,
        "source": "NOAA GFS 0.25 degree",
        "cycle": cycle.isoformat(),
        "created": datetime.now(UTC).isoformat(timespec="seconds"),
        "fields": [
            {
                "id": field.id,
                "unit": field.unit,
                "channels": [vars(channel) for channel in field.channels],
                "frames": [
                    {
                        "time": (cycle + timedelta(hours=step)).isoformat(),
                        "file": f"{field.id}-{step:03d}.webp",
                    }
                    for step in field.steps
                ],
            }
            for field in FIELDS
        ],
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    build(parser.parse_args().out)


if __name__ == "__main__":
    main()
