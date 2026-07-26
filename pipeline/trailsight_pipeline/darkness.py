"""Turn the World Atlas of Artificial Night Sky Brightness into small files for the site.

    python -m trailsight_pipeline.darkness --atlas World_Atlas_2015.zip \
        --out ../frontend/public/data/darkness

The atlas (Falchi and others, 2016, doi:10.5880/GFZ.1.4.2016.001, CC BY-NC 4.0) is the published
reference for light pollution. It gives the brightness that lamps add to the sky overhead, every
30 arc seconds. This averages it to a twentieth of a degree, adds the light of a natural sky and
stores the sum as magnitudes per square arc second. The atlas does not change, so this runs once.
"""

import argparse
import struct
import zipfile
from collections.abc import Iterator
from dataclasses import dataclass
from itertools import islice
from pathlib import Path
from typing import IO

import numpy as np
from numpy.typing import NDArray
from PIL import Image

Floats = NDArray[np.float64]

# The light of stars, airglow and dust in millicandela per square metre, which is magnitude 22.
NATURAL_LIGHT = 0.171168465
NATURAL_SKY = 22.0
# The brightest sky that can be stored. Only the centres of the largest cities come close.
BRIGHTEST = 16.5

# The published grid: 40 pictures of 45 by 29 degrees, with 20 values to a degree.
NORTH, SOUTH = 85, -60
WIDE, HIGH, PER_DEGREE = 45, 29, 20
SOURCE_PER_DEGREE = 120
# The atlas begins a little north of 85 degrees.
ROWS_BEFORE = 6

WIDTH_TAG, HEIGHT_TAG, COMPRESSION_TAG = 256, 257, 259
TILE_TAG, OFFSETS_TAG = 322, 324


@dataclass(frozen=True)
class Reference:
    name: str
    latitude: float
    longitude: float
    bortle: int


# Places whose class is widely reported, to check the result against.
REFERENCES = (
    Reference("Cherry Springs", 41.663, -77.824, 2),
    Reference("New York", 40.758, -73.985, 9),
    Reference("Death Valley", 36.46, -116.87, 2),
    Reference("Grand Canyon", 36.057, -112.14, 2),
    Reference("Yosemite Valley", 37.745, -119.59, 3),
    Reference("Denver", 39.74, -104.99, 9),
    Reference("Boulder", 40.015, -105.27, 7),
    Reference("Phoenix", 33.45, -112.07, 9),
    Reference("Flagstaff", 35.198, -111.65, 5),
    Reference("Las Vegas", 36.17, -115.14, 9),
    Reference("Big Bend", 29.25, -103.25, 1),
    Reference("Shenandoah", 38.52, -78.44, 4),
    Reference("Acadia", 44.35, -68.21, 3),
    Reference("Asheville", 35.595, -82.55, 6),
    Reference("Moab", 38.573, -109.55, 4),
    Reference("Zion", 37.21, -112.98, 3),
    Reference("London", 51.507, -0.127, 9),
    Reference("Paris", 48.857, 2.352, 9),
    Reference("Zermatt", 46.02, 7.75, 4),
    Reference("Galloway", 55.1, -4.4, 2),
    Reference("Exmoor", 51.15, -3.65, 3),
    Reference("Atacama", -24.6, -70.4, 1),
    Reference("Tekapo", -44.0, 170.48, 2),
    Reference("Uluru", -25.34, 131.03, 1),
    Reference("Munich", 48.137, 11.575, 8),
    Reference("Manchester", 53.48, -2.24, 8),
    Reference("Great Basin", 38.98, -114.3, 1),
    Reference("Seattle", 47.606, -122.33, 8),
    Reference("Paradise, Mount Rainier", 46.786, -121.735, 3),
    Reference("Santa Fe", 35.687, -105.94, 5),
)
# Sky brightness at which each class gives way to the next. Must match core/nightSky.ts.
CLASS_EDGES = (21.99, 21.89, 21.69, 20.49, 19.5, 18.94, 18.38, 17.8)


def bortle(brightness: float) -> int:
    return 1 + sum(brightness < edge for edge in CLASS_EDGES)


def to_magnitude(lamps: Floats) -> Floats:
    """Brightness of the whole sky, from the light that lamps add to it."""
    brightness: Floats = NATURAL_SKY - 2.5 * np.log10(1 + np.maximum(lamps, 0) / NATURAL_LIGHT)
    return brightness


def to_stored(brightness: Floats) -> NDArray[np.uint8]:
    """The square root keeps the small differences between the darkest skies."""
    share = np.clip((NATURAL_SKY - brightness) / (NATURAL_SKY - BRIGHTEST), 0, 1)
    return np.rint(np.sqrt(share) * 255).astype(np.uint8)


def from_stored(stored: NDArray[np.uint8]) -> Floats:
    brightness: Floats = NATURAL_SKY - (stored / 255.0) ** 2 * (NATURAL_SKY - BRIGHTEST)
    return brightness


def read_rows(file: IO[bytes]) -> Iterator[NDArray[np.float32]]:
    """The rows of an uncompressed float TIFF in tiles, without unpacking the whole of it."""
    head = file.read(16)
    order, _, start = struct.unpack("<2sHI", head[:8])
    if order != b"II" or start != 8:
        raise ValueError("Expected a little-endian TIFF that begins with its directory.")
    (count,) = struct.unpack("<H", head[8:10])
    head += file.read(10 + count * 12 - len(head))
    tags = {}
    for index in range(count):
        tag, _, length, value = struct.unpack_from("<HHII", head, 10 + index * 12)
        tags[tag] = (length, value)
    if tags[COMPRESSION_TAG][1] != 1:
        raise ValueError("Expected an uncompressed TIFF.")
    width, height, size = tags[WIDTH_TAG][1], tags[HEIGHT_TAG][1], tags[TILE_TAG][1]
    tiles, table = tags[OFFSETS_TAG]
    head += file.read(table + tiles * 4 - len(head))
    first_tile = struct.unpack_from("<I", head, table)[0]
    file.read(first_tile - len(head))
    across = -(-width // size)
    for top in range(0, height, size):
        band = np.frombuffer(file.read(across * size * size * 4), "<f4")
        rows = band.reshape(across, size, size).swapaxes(0, 1).reshape(size, -1)[:, :width]
        yield from rows[: height - top]


def average(rows: Iterator[NDArray[np.float32]], factor: int) -> Iterator[Floats]:
    """Means of square blocks, one row of blocks at a time."""
    block: list[NDArray[np.float32]] = []
    for row in rows:
        block.append(row)
        if len(block) == factor:
            tall = np.stack(block).astype(np.float64)
            # Places without a value are open sea.
            tall[~np.isfinite(tall) | (tall < 0)] = 0
            yield tall.reshape(factor, -1, factor).mean(axis=(0, 2))
            block = []


def build(atlas: Path, out: Path) -> None:
    with zipfile.ZipFile(atlas) as archive:
        (name,) = [entry for entry in archive.namelist() if entry.endswith(".tif")]
        with archive.open(name) as file:
            rows = islice(read_rows(file), ROWS_BEFORE, None)
            lamps = np.stack(list(average(rows, SOURCE_PER_DEGREE // PER_DEGREE)))
    if lamps.shape != ((NORTH - SOUTH) * PER_DEGREE, 360 * PER_DEGREE):
        raise ValueError(f"The atlas has an unexpected size: {lamps.shape}")
    stored = to_stored(to_magnitude(lamps))
    out.mkdir(parents=True, exist_ok=True)
    tall, wide = HIGH * PER_DEGREE, WIDE * PER_DEGREE
    for row in range(stored.shape[0] // tall):
        for column in range(stored.shape[1] // wide):
            part = stored[row * tall : (row + 1) * tall, column * wide : (column + 1) * wide]
            Image.fromarray(part).save(out / f"{column}-{row}.webp", lossless=True, quality=100)

    right = 0
    for place in REFERENCES:
        y = int((NORTH - place.latitude) * PER_DEGREE)
        x = int((place.longitude + 180) * PER_DEGREE)
        brightness = float(from_stored(stored[y : y + 1, x : x + 1])[0, 0])
        found = bortle(brightness)
        right += abs(found - place.bortle) <= 1
        print(f"{place.name}: {brightness:.2f}, class {found}, reported {place.bortle}")
    print(f"{right} of {len(REFERENCES)} within one class")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--atlas", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    arguments = parser.parse_args()
    build(arguments.atlas, arguments.out)
