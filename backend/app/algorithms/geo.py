"""Geographic calculations on (longitude, latitude) positions in degrees."""

import itertools
import math
from collections.abc import Sequence
from dataclasses import dataclass

EARTH_RADIUS_M = 6_371_008.8
METERS_PER_DEGREE_LAT = 111_320.0

Position = tuple[float, float]
Line = Sequence[Position]


@dataclass(frozen=True)
class BoundingBox:
    west: float
    south: float
    east: float
    north: float

    @classmethod
    def around(cls, lat: float, lon: float, radius_m: float) -> "BoundingBox":
        """Box enclosing a circle. Clamped at the antimeridian rather than wrapped."""
        d_lat = radius_m / METERS_PER_DEGREE_LAT
        d_lon = d_lat / max(math.cos(math.radians(lat)), 0.01)
        return cls(
            west=max(lon - d_lon, -180.0),
            south=max(lat - d_lat, -90.0),
            east=min(lon + d_lon, 180.0),
            north=min(lat + d_lat, 90.0),
        )


def haversine_m(a: Position, b: Position) -> float:
    lon1, lat1, lon2, lat2 = map(math.radians, (*a, *b))
    h = (
        math.sin((lat2 - lat1) / 2) ** 2
        + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    )
    return 2 * EARTH_RADIUS_M * math.asin(math.sqrt(h))


def line_length_m(line: Line) -> float:
    return sum(haversine_m(a, b) for a, b in itertools.pairwise(line))


def resample(line: Line, count: int) -> list[tuple[float, Position]]:
    """`count` evenly spaced (distance along line in metres, position) samples, ends included."""
    if count < 2 or len(line) < 2:
        return [(0.0, line[0])]
    total = line_length_m(line)
    targets = [total * i / (count - 1) for i in range(count)]
    samples: list[tuple[float, Position]] = []
    travelled = 0.0
    segments = iter(itertools.pairwise(line))
    start, end = next(segments)
    length = haversine_m(start, end)
    for target in targets:
        while travelled + length < target:
            following = next(segments, None)
            if following is None:
                break
            travelled += length
            start, end = following
            length = haversine_m(start, end)
        fraction = min((target - travelled) / length, 1.0) if length else 0.0
        position = (
            start[0] + (end[0] - start[0]) * fraction,
            start[1] + (end[1] - start[1]) * fraction,
        )
        samples.append((target, position))
    return samples


def elevation_gain_loss(profile: Sequence[float], threshold_m: float) -> tuple[float, float]:
    """Cumulative gain and loss, counting only moves of at least `threshold_m`.

    DEM samples jitter by a few metres. Without a threshold that noise accumulates into
    hundreds of metres of climbing that is not there.
    """
    if not profile:
        return 0.0, 0.0
    gain = loss = 0.0
    anchor = profile[0]
    for elevation in profile[1:]:
        change = elevation - anchor
        if abs(change) < threshold_m:
            continue
        if change > 0:
            gain += change
        else:
            loss -= change
        anchor = elevation
    return gain, loss
