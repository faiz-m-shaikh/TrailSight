"""Read selected fields from NOAA's GFS model on AWS Open Data.

A GFS file holds over 700 fields and weighs about 500 MB. Each has a text index listing where
every field starts, so only the byte ranges of the fields we draw are downloaded.
"""

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

import eccodes
import httpx
import numpy as np
from numpy.typing import NDArray

BASE_URL = "https://noaa-gfs-bdp-pds.s3.amazonaws.com"
CYCLE_HOURS = 6
MAX_CYCLES_BACK = 6

Grid = NDArray[np.float32]


@dataclass(frozen=True)
class Variable:
    """A GRIB field, identified the way the index file names it."""

    name: str
    level: str


@dataclass(frozen=True)
class ByteRange:
    start: int
    end: int | None

    @property
    def header(self) -> str:
        return f"bytes={self.start}-{'' if self.end is None else self.end}"


def file_url(cycle: datetime, step: int) -> str:
    return f"{BASE_URL}/gfs.{cycle:%Y%m%d}/{cycle:%H}/atmos/gfs.t{cycle:%H}z.pgrb2.0p25.f{step:03d}"


def latest_cycle(client: httpx.Client, last_step: int, now: datetime | None = None) -> datetime:
    """The newest model run whose files are published up to `last_step`."""
    now = now or datetime.now(UTC)
    cycle = now.replace(hour=now.hour - now.hour % CYCLE_HOURS, minute=0, second=0, microsecond=0)
    for _ in range(MAX_CYCLES_BACK):
        if client.head(f"{file_url(cycle, last_step)}.idx").is_success:
            return cycle
        cycle -= timedelta(hours=CYCLE_HOURS)
    raise RuntimeError("no complete GFS run found in the last 36 hours")


def parse_index(text: str, variables: Sequence[Variable]) -> dict[Variable, ByteRange]:
    """Byte range of each instantaneous field. Averages and accumulations are skipped."""
    lines = [line.split(":") for line in text.strip().splitlines()]
    starts = [int(parts[1]) for parts in lines]
    wanted = {(v.name, v.level): v for v in variables}
    found: dict[Variable, ByteRange] = {}
    for i, parts in enumerate(lines):
        variable = wanted.get((parts[3], parts[4]))
        if variable and re.fullmatch(r"anl|\d+ hour fcst", parts[5]):
            # Two fields can share an offset, so look for the next larger one.
            end = next((s - 1 for s in starts[i + 1 :] if s > starts[i]), None)
            found[variable] = ByteRange(starts[i], end)
    missing = [v.name for v in variables if v not in found]
    if missing:
        raise ValueError(f"fields missing from the index: {', '.join(missing)}")
    return found


# Stands in where a field does not exist, such as snow depth at sea.
MISSING = 9999.0


def fetch_fields(
    client: httpx.Client, cycle: datetime, step: int, variables: Sequence[Variable]
) -> Mapping[Variable, Grid]:
    url = file_url(cycle, step)
    index = client.get(f"{url}.idx")
    index.raise_for_status()
    fields = {}
    for variable, byte_range in parse_index(index.text, variables).items():
        response = client.get(url, headers={"Range": byte_range.header})
        response.raise_for_status()
        fields[variable] = decode(response.content)
    return fields


def decode(message: bytes) -> Grid:
    """Decode one GRIB message to rows from north to south and columns from 180 degrees west."""
    handle = eccodes.codes_new_from_message(message)
    try:
        rows, columns = eccodes.codes_get(handle, "Nj"), eccodes.codes_get(handle, "Ni")
        if eccodes.codes_get(handle, "jScansPositively"):
            raise ValueError("expected rows from north to south")
        eccodes.codes_set(handle, "missingValue", MISSING)
        values = eccodes.codes_get_values(handle).reshape(rows, columns)
        if eccodes.codes_get(handle, "bitmapPresent"):
            values = np.where(values == MISSING, np.nan, values)
    finally:
        eccodes.codes_release(handle)
    # GFS starts at Greenwich. Maps start at the date line.
    grid: Grid = np.roll(values, columns // 2, axis=1).astype(np.float32)
    return grid
