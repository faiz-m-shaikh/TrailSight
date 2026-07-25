"""Publish weather warnings for Europe and fires seen from space as small files.

    python -m trailsight_pipeline.hazards --out ../frontend/public/data/hazards

Browsers may not read these services directly, so this job copies them a few times a day. The files
say when they were made, and the site shows that time with every warning.
"""

import argparse
import csv
import io
import json
import logging
from collections import defaultdict
from collections.abc import Iterable
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import httpx

logger = logging.getLogger(__name__)

FEED_URL = "https://feeds.meteoalarm.org/api/v1/warnings/feeds-{country}"
# The Dutch and Israeli feeds are left out: tens of megabytes, for lands with few mountains.
COUNTRIES = {
    "andorra": "AD",
    "austria": "AT",
    "belgium": "BE",
    "bosnia-herzegovina": "BA",
    "bulgaria": "BG",
    "croatia": "HR",
    "cyprus": "CY",
    "czechia": "CZ",
    "denmark": "DK",
    "estonia": "EE",
    "finland": "FI",
    "france": "FR",
    "germany": "DE",
    "greece": "GR",
    "hungary": "HU",
    "iceland": "IS",
    "ireland": "IE",
    "italy": "IT",
    "latvia": "LV",
    "lithuania": "LT",
    "luxembourg": "LU",
    "malta": "MT",
    "moldova": "MD",
    "montenegro": "ME",
    "norway": "NO",
    "poland": "PL",
    "portugal": "PT",
    "republic-of-north-macedonia": "MK",
    "romania": "RO",
    "serbia": "RS",
    "slovakia": "SK",
    "slovenia": "SI",
    "spain": "ES",
    "sweden": "SE",
    "switzerland": "CH",
    "ukraine": "UA",
    "united-kingdom": "GB",
}
ALIASES_URL = (
    "https://gitlab.com/api/v4/projects/meteoalarm-pm-group%2Fdocuments/repository/files/"
    "MeteoAlarm_Geocodes-Aliases_2026_11_13.csv/raw?ref=master"
)
FIRES_URL = (
    "https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-20-viirs-c2/csv/"
    "J1_VIIRS_C2_Global_24h.csv"
)
AGENT = {"User-Agent": "site-data-build/1.0"}
AT_ONCE = 4
AHEAD = timedelta(days=5)
LONGEST_TEXT = 600
# MeteoAlarm counts green as 1. Yellow is the first level that asks for attention.
YELLOW = 2

Record = dict[str, Any]
Aliases = dict[str, list[str]]


def read_aliases(text: str) -> Aliases:
    """Some countries name areas by other codes than those of the published map."""
    codes: Aliases = defaultdict(list)
    for row in csv.DictReader(io.StringIO(text)):
        codes[row["ALIAS_CODE"]].append(row["CODE"])
    return codes


def moment(text: str | None) -> datetime | None:
    try:
        return datetime.fromisoformat(text) if text else None
    except ValueError:
        return None


def level_of(info: Record) -> int:
    for parameter in info.get("parameter") or []:
        if parameter.get("valueName") == "awareness_level":
            digit = str(parameter.get("value", "")).strip()[:1]
            return int(digit) if digit.isdigit() else 0
    return 0


def in_english(infos: list[Record]) -> Record | None:
    return next((i for i in infos if str(i.get("language", "")).startswith("en")), None) or (
        infos[0] if infos else None
    )


def outline(polygon: str) -> list[list[float]]:
    """A CAP polygon, "latitude,longitude latitude,longitude", to about a kilometre."""
    ring: list[list[float]] = []
    for pair in polygon.split():
        latitude, _, longitude = pair.partition(",")
        point = [round(float(longitude), 2), round(float(latitude), 2)]
        if not ring or point != ring[-1]:
            ring.append(point)
    return ring


def to_warning(alert: Record, aliases: Aliases, now: datetime) -> Record | None:
    info = in_english(alert.get("info") or [])
    if info is None or level_of(info) < YELLOW:
        return None
    starts = moment(info.get("onset") or info.get("effective"))
    ends = moment(info.get("expires"))
    if ends is None or ends < now or (starts and starts > now + AHEAD):
        return None
    codes: set[str] = set()
    rings: list[list[list[float]]] = []
    for area in info.get("area") or []:
        for geocode in area.get("geocode") or []:
            value = str(geocode.get("value", ""))
            codes.update(
                [value] if geocode.get("valueName") == "EMMA_ID" else aliases.get(value, [])
            )
        polygons = area.get("polygon") or []
        for polygon in [polygons] if isinstance(polygons, str) else polygons:
            ring = outline(polygon)
            if len(ring) > 3:
                rings.append(ring)
    if not codes and not rings:
        return None
    return {
        "event": str(info.get("headline") or info.get("event") or "Weather warning")[:120],
        "level": level_of(info),
        "starts": int(starts.timestamp() * 1000) if starts else None,
        "ends": int(ends.timestamp() * 1000),
        "text": " ".join(str(info.get("description") or "").split())[:LONGEST_TEXT],
        "sender": str(info.get("senderName") or "MeteoAlarm"),
        "codes": sorted(codes),
        # A code already has its outline in the published map.
        "rings": [] if codes else rings,
    }


def merge(warnings: Iterable[Record]) -> list[Record]:
    """The same warning is often sent once per district."""
    merged: dict[str, Record] = {}
    for warning in warnings:
        key = json.dumps(
            [warning[k] for k in ("event", "level", "starts", "ends", "text", "sender")]
        )
        if key in merged:
            merged[key]["codes"] = sorted({*merged[key]["codes"], *warning["codes"]})
            merged[key]["rings"] += warning["rings"]
        else:
            merged[key] = warning
    return list(merged.values())


def fetch_warnings(client: httpx.Client, now: datetime) -> Record:
    aliases = read_aliases(client.get(ALIASES_URL).raise_for_status().text)

    def read(country: str) -> list[Record] | None:
        try:
            answer = client.get(FEED_URL.format(country=country)).raise_for_status().json()
            found = [to_warning(row.get("alert") or {}, aliases, now) for row in answer["warnings"]]
        except (httpx.HTTPError, ValueError, KeyError) as error:
            logger.warning("%s left out: %s", country, type(error).__name__)
            return None
        return [warning for warning in found if warning]

    with ThreadPoolExecutor(AT_ONCE) as pool:
        by_country = dict(zip(COUNTRIES, pool.map(read, COUNTRIES), strict=True))
    warnings = merge(w for found in by_country.values() for w in found or [])
    logger.info("%d warnings", len(warnings))
    return {
        "updated": int(now.timestamp() * 1000),
        # A country that did not answer must not look like one without warnings.
        "missing": [COUNTRIES[name] for name, found in by_country.items() if found is None],
        "warnings": warnings,
    }


def to_fires(text: str) -> list[list[float]]:
    """Longitude, latitude and heat of each spot of about two kilometres, the hottest reading."""
    cells: dict[tuple[float, float], float] = {}
    for row in csv.DictReader(io.StringIO(text)):
        if row["confidence"] == "low":
            continue
        cell = (round(float(row["longitude"]) * 50) / 50, round(float(row["latitude"]) * 50) / 50)
        cells[cell] = max(cells.get(cell, 0), float(row["frp"]))
    return [[x, y, round(heat)] for (x, y), heat in sorted(cells.items())]


def save(out: Path, name: str, content: Any) -> None:
    out.mkdir(parents=True, exist_ok=True)
    text = json.dumps(content, ensure_ascii=False, separators=(",", ":"))
    (out / f"{name}.json").write_text(text, encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    out = parser.parse_args().out
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    now = datetime.now(UTC)
    with httpx.Client(headers=AGENT, timeout=40, follow_redirects=True) as client:
        save(out, "warnings", fetch_warnings(client, now))
        spots = to_fires(client.get(FIRES_URL).raise_for_status().text)
    save(out, "fires", {"updated": int(now.timestamp() * 1000), "spots": spots})
    logger.info("%d fire spots", len(spots))


if __name__ == "__main__":
    main()
