"""Pack a star catalogue for the night sky views.

    python -m trailsight_pipeline.sky --out ../frontend/public/data/sky.json

Stars to magnitude 6, constellation figures and Milky Way outlines come from the d3-celestial
project (BSD 3-Clause), which compiled them from the Hipparcos catalogue.
"""

import argparse
import json
from pathlib import Path
from typing import Any

import httpx

SOURCE = "https://cdn.jsdelivr.net/npm/d3-celestial@0.7.35/data"
MILKY_WAY_STEP_DEG = 1.2
BRIGHT_ENOUGH_TO_NAME = 2.8


def thin(ring: list[list[float]], step: float) -> list[list[float]]:
    """Drop points closer than `step` degrees to the last one kept."""
    kept = [ring[0]]
    for point in ring[1:]:
        if abs(point[0] - kept[-1][0]) + abs(point[1] - kept[-1][1]) >= step:
            kept.append(point)
    return [[round(x, 1), round(y, 1)] for x, y in kept]


def build(out: Path) -> None:
    with httpx.Client(timeout=60) as client:

        def load(name: str) -> Any:
            response = client.get(f"{SOURCE}/{name}")
            response.raise_for_status()
            return response.json()

        stars, names = load("stars.6.json")["features"], load("starnames.json")
        lines = load("constellations.lines.json")["features"]
        constellations = load("constellations.json")["features"]
        milky_way = load("mw.json")["features"]

    rows: list[list[float]] = []
    labels: list[tuple[int, str]] = []
    for star in sorted(stars, key=lambda s: s["properties"]["mag"]):
        longitude, declination = star["geometry"]["coordinates"]
        magnitude = star["properties"]["mag"]
        colour = float(star["properties"]["bv"] or 0.6)
        name = names.get(str(star["id"]), {}).get("name", "")
        if name and magnitude <= BRIGHT_ENOUGH_TO_NAME:
            labels.append((len(rows), name))
        rows.append([round(longitude % 360, 3), round(declination, 3), magnitude, round(colour, 2)])

    figures = [
        {
            "id": figure["id"],
            "lines": [
                [[round(x % 360, 2), round(y, 2)] for x, y in line]
                for line in figure["geometry"]["coordinates"]
            ],
        }
        for figure in lines
    ]
    places = {
        c["id"]: [c["properties"]["name"], *(round(v, 1) for v in c["geometry"]["coordinates"])]
        for c in constellations
    }
    bands = [
        [
            thin(ring, MILKY_WAY_STEP_DEG)
            for polygon in band["geometry"]["coordinates"]
            for ring in polygon
            if len(ring) > 12
        ]
        for band in milky_way
    ]
    sky = {"stars": rows, "names": labels, "figures": figures, "constellations": places,
           "milkyWay": bands}  # fmt: skip
    out.write_text(json.dumps(sky, ensure_ascii=False, separators=(",", ":")))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    build(parser.parse_args().out)
