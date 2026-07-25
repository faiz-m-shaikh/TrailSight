"""Build the search index of outdoor places from GeoNames (CC BY 4.0) and Wikidata (CC0).

    python -m trailsight_pipeline.popularity
    python -m trailsight_pipeline.places --out ../frontend/public/data/places.json

GeoNames knows the most places. How many languages write about a place says how well known it is,
which separates the Matterhorn from thousands of peaks only locals know.
"""

import argparse
import csv
import io
import json
import logging
import math
import re
import unicodedata
import zipfile
from collections import Counter
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import httpx

from trailsight_pipeline.popularity import CACHE as POPULARITY

logger = logging.getLogger(__name__)

BASE_URL = "https://download.geonames.org/export/dump"
CACHE = Path(__file__).parents[1] / ".cache" / "geonames"
MAX_ALIASES = 3
SAME_PLACE_KM = 15
# Hikes that everyone knows by a short, everyday name, such as "The Wave".
FAMOUS_HIKES = Path(__file__).with_name("famous_hikes.csv")
FAMOUS = 60
# Few languages write about single trails, so each edition counts for more.
EDITION_WEIGHT = {"trail": 5, "waterfall": 1.5}
LONGEST_DESCRIPTION = 70

# GeoNames feature code: our kind, and the fewest known names for a place to be included.
FEATURES = {
    "TRL": ("trail", 0),
    "PRK": ("park", 4),
    "RESN": ("park", 6),
    "RESW": ("park", 5),
    "FLLS": ("waterfall", 2),
    "ARCH": ("landmark", 0),
    "CNYN": ("canyon", 4),
    "GRGE": ("canyon", 4),
    "MT": ("mountain", 14),
    "PK": ("mountain", 14),
    "VLC": ("mountain", 4),
    "MTS": ("range", 14),
    "GLCR": ("mountain", 12),
    "LK": ("lake", 14),
}
# A park whose name says it matters does not need foreign names to prove it.
NOTABLE = ("national park", "state park", "national monument", "provincial park", "wilderness")

NAME, ASCII, ALIASES, LAT, LON, CODE, COUNTRY, ADMIN1 = 1, 2, 3, 4, 5, 7, 8, 10


def fetch(client: httpx.Client, name: str) -> Path:
    path = CACHE / name
    if not path.exists():
        CACHE.mkdir(parents=True, exist_ok=True)
        partial = path.with_suffix(".part")
        with client.stream("GET", f"{BASE_URL}/{name}") as response, partial.open("wb") as file:
            response.raise_for_status()
            for chunk in response.iter_bytes(1 << 20):
                file.write(chunk)
        partial.rename(path)
    return path


def records(archive: Path) -> Iterator[list[str]]:
    """Rows of the dump, read straight from the archive because it unpacks to over 1 GB."""
    with zipfile.ZipFile(archive) as bundle, bundle.open("allCountries.txt") as raw:
        text = io.TextIOWrapper(raw, encoding="utf-8", newline="\n")
        yield from csv.reader(text, delimiter="\t", quoting=csv.QUOTE_NONE)


def to_row(
    record: list[str], regions: dict[str, str], countries: dict[str, str]
) -> list[Any] | None:
    """[name, other names, region, kind, latitude, longitude, fame]"""
    feature = FEATURES.get(record[CODE])
    if feature is None:
        return None
    kind, fewest = feature
    name = record[NAME]
    aliases = [a for a in record[ALIASES].split(",") if a and "http" not in a]
    is_notable = kind == "park" and any(word in name.lower() for word in NOTABLE)
    if len(aliases) < fewest and not is_notable:
        return None
    region = regions.get(f"{record[COUNTRY]}.{record[ADMIN1]}", "")
    country = countries.get(record[COUNTRY], "")
    return [
        name,
        "|".join(readable_aliases(name, record[ASCII], aliases)),
        ", ".join(dict.fromkeys(part for part in (region, country) if part)),
        kind,
        round(float(record[LAT]), 4),
        round(float(record[LON]), 4),
        len(aliases) + (4 if is_notable else 0),
    ]


def readable_aliases(name: str, ascii_name: str, aliases: list[str]) -> list[str]:
    """Other names someone might type on a Latin keyboard, shortest first."""
    latin = [a for a in [ascii_name, *aliases] if a.isascii() and a.lower() != name.lower()]
    return sorted(dict.fromkeys(latin), key=len)[:MAX_ALIASES]


def drop_duplicates(rows: list[list[Any]]) -> list[list[Any]]:
    """Keep the best-known of several records with one name in one spot."""
    kept: dict[tuple[str, int, int], list[Any]] = {}
    for row in sorted(rows, key=lambda r: -r[6]):
        kept.setdefault((row[0].lower(), round(row[4] * 4), round(row[5] * 4)), row)
    return list(kept.values())


def plain(name: str) -> str:
    """Spelling differences that do not make another place: accents, "Fall" or "Falls"."""
    text = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    return re.sub(r"s?$", "", re.sub(r"[^a-z0-9]+", " ", text).strip())


def kilometres(a: list[Any], latitude: float, longitude: float) -> float:
    across = (a[5] - longitude) * math.cos(math.radians(latitude))
    return math.hypot(a[4] - latitude, across) * 111.3


def add_fame(rows: list[list[Any]], known: list[dict[str, Any]]) -> list[list[Any]]:
    """Raise the fame of places that are written about, and add those GeoNames does not have."""
    by_name: dict[str, list[list[Any]]] = {}
    for row in rows:
        by_name.setdefault(plain(row[0]), []).append(row)
    added: list[list[Any]] = []
    for place in known:
        kind, latitude, longitude = place["kind"], place["latitude"], place["longitude"]
        fame = place.get("fame") or round(place["editions"] * EDITION_WEIGHT.get(kind, 1))
        key = plain(place["name"])
        same = [
            row
            for row in by_name.get(key, [])
            if kilometres(row, latitude, longitude) < SAME_PLACE_KM
        ]
        if same:
            for row in same:
                row[6] = max(row[6], fame)
            continue
        description = place["description"][:LONGEST_DESCRIPTION]
        row = [place["name"], "", description, kind, latitude, longitude, fame]
        by_name.setdefault(key, []).append(row)
        added.append(row)
    return rows + added


def famous_hikes() -> list[dict[str, Any]]:
    with FAMOUS_HIKES.open(encoding="utf-8", newline="") as file:
        return [
            {
                **row,
                "latitude": float(row["latitude"]),
                "longitude": float(row["longitude"]),
                "fame": FAMOUS,
            }
            for row in csv.DictReader(file)
        ]


def build(out: Path) -> None:
    with httpx.Client(timeout=120, follow_redirects=True) as client:
        archive = fetch(client, "allCountries.zip")
        admin = fetch(client, "admin1CodesASCII.txt").read_text(encoding="utf-8")
        nations = fetch(client, "countryInfo.txt").read_text(encoding="utf-8")
    regions = {line.split("\t")[0]: line.split("\t")[1] for line in admin.splitlines()}
    countries = {
        line.split("\t")[0]: line.split("\t")[4]
        for line in nations.splitlines()
        if not line.startswith("#")
    }
    found = (to_row(record, regions, countries) for record in records(archive))
    rows = drop_duplicates([row for row in found if row])
    if POPULARITY.exists():
        rows = add_fame(rows, json.loads(POPULARITY.read_text()))
    rows = add_fame(rows, famous_hikes())
    logger.info("%d places: %s", len(rows), dict(Counter(row[3] for row in rows)))
    out.parent.mkdir(parents=True, exist_ok=True)
    # Regions repeat thousands of times, so rows point into one list of them.
    regions_used = list(dict.fromkeys(row[2] for row in rows))
    position = {region: i for i, region in enumerate(regions_used)}
    packed = [[*row[:2], position[row[2]], *row[3:]] for row in rows]
    index = {"regions": regions_used, "places": packed}
    out.write_text(json.dumps(index, ensure_ascii=False, separators=(",", ":")))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    build(parser.parse_args().out)
