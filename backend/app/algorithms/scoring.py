"""Helpers shared by the hiking and aurora scoring models."""

from bisect import bisect_right
from collections.abc import Sequence


def interpolate(value: float, points: Sequence[tuple[float, float]]) -> float:
    """Piecewise-linear lookup. `points` are (input, output) pairs sorted by input.

    Inputs outside the range take the nearest endpoint's output.
    """
    if value <= points[0][0]:
        return points[0][1]
    if value >= points[-1][0]:
        return points[-1][1]
    upper = bisect_right([x for x, _ in points], value)
    (x0, y0), (x1, y1) = points[upper - 1], points[upper]
    return y0 + (y1 - y0) * (value - x0) / (x1 - x0)
