"""Publish official park information from the National Park Service as small files.

    python -m trailsight_pipeline.parks --out ../frontend/public/data/parks

The service needs a key, so only this job talks to it. Visitors read the published files, which
keeps the key off the web and the number of requests the same however many people visit.
The key comes from NPS_API_KEY, set in the environment or in the .env file of the repository.
"""

import argparse
import html
import json
import logging
import os
import re
import shutil
import time
from collections import defaultdict
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import httpx

logger = logging.getLogger(__name__)

API_URL = "https://developer.nps.gov/api/v1"
ENV_FILE = Path(__file__).parents[2] / ".env"
KEY_NAME = "NPS_API_KEY"
PAGE = 500
PAUSE_S = 0.1
# A free key allows 1,000 requests an hour. One run needs well under 100.
MOST_REQUESTS = 200
LEAVE_UNUSED = 100
HIKING = {"hiking", "front-country hiking", "backcountry hiking", "off-trail permitted hiking"}
# Links lead to official pages only.
OFFICIAL = ("nps.gov", "recreation.gov")
LONGEST_TEXT = 900

Record = dict[str, Any]


class QuotaReached(Exception):
    """Stopped early, so the key is never used up."""


def read_key() -> str | None:
    """From the environment, or else from the .env file."""
    if key := os.environ.get(KEY_NAME, "").strip():
        return key
    if not ENV_FILE.exists():
        return None
    for line in ENV_FILE.read_text(encoding="utf-8").splitlines():
        name, _, value = line.partition("=")
        if name.strip() == KEY_NAME:
            return value.strip().strip("\"'") or None
    return None


class ParkService:
    def __init__(self, client: httpx.Client) -> None:
        self.client = client
        self.requests = 0

    def fetch_all(self, kind: str) -> list[Record]:
        rows: list[Record] = []
        while True:
            answer = self.fetch(kind, len(rows))
            rows.extend(answer["data"])
            if not answer["data"] or len(rows) >= int(answer["total"]):
                logger.info("%s: %d", kind, len(rows))
                return rows

    def fetch(self, kind: str, start: int) -> Record:
        if self.requests >= MOST_REQUESTS:
            raise QuotaReached
        self.requests += 1
        time.sleep(PAUSE_S)
        response = self.client.get(f"{API_URL}/{kind}", params={"limit": PAGE, "start": start})
        response.raise_for_status()
        left = response.headers.get("x-ratelimit-remaining")
        if left is not None and int(left) < LEAVE_UNUSED:
            raise QuotaReached
        answer: Record = response.json()
        return answer


def plain(text: str | None, longest: int = LONGEST_TEXT) -> str:
    """Text without markup, cut at the end of a sentence."""
    without_tags = re.sub(r"<[^>]+>", " ", (text or "").replace("</p>", " ").replace("<br", " <br"))
    words = re.sub(r"\s+", " ", html.unescape(without_tags)).strip()
    words = re.sub(r"\s+([.,;:!?])", r"\1", words)
    if len(words) <= longest:
        return words
    end = words.rfind(". ", 0, longest)
    return words[: end + 1] if end > longest / 3 else words[:longest].rsplit(" ", 1)[0] + "…"


def official(url: str | None) -> str | None:
    parts = urlparse(url or "")
    host = parts.hostname or ""
    is_known = any(host == name or host.endswith(f".{name}") for name in OFFICIAL)
    return f"https://{host}{parts.path}" if parts.scheme in ("http", "https") and is_known else None


def position(row: Record) -> list[float] | None:
    try:
        latitude, longitude = float(row["latitude"]), float(row["longitude"])
    except (KeyError, TypeError, ValueError):
        return None
    return [round(longitude, 5), round(latitude, 5)] if latitude or longitude else None


def hours(row: Record) -> list[Record]:
    """Opening hours by weekday, with the seasons that differ from them."""
    return [
        {
            "name": plain(entry.get("name"), 80),
            "note": plain(entry.get("description"), 300),
            "week": entry.get("standardHours") or {},
            "seasons": [
                {
                    "name": plain(season.get("name"), 80),
                    "from": season.get("startDate", ""),
                    "to": season.get("endDate", ""),
                    "week": season.get("exceptionHours") or {},
                }
                for season in entry.get("exceptions") or []
            ],
        }
        for entry in row.get("operatingHours") or []
    ][:2]


def costs(rows: list[Record] | None, longest: int = 160) -> list[Record]:
    return [
        {
            "cost": row.get("cost", ""),
            "title": plain(row.get("title"), 90),
            "note": plain(row.get("description"), longest),
        }
        for row in rows or []
    ][:8]


def first(values: Any) -> str:
    return str(values[0]) if isinstance(values, list) and values else str(values or "")


def to_park(row: Record) -> Record:
    phones = (row.get("contacts") or {}).get("phoneNumbers") or []
    return {
        "code": row["parkCode"],
        "name": row["fullName"],
        "position": position(row),
        "url": official(row.get("url")),
        "about": plain(row.get("description")),
        "weather": plain(row.get("weatherInfo")),
        "directions": plain(row.get("directionsInfo"), 500),
        "phone": first([phone["phoneNumber"] for phone in phones if phone.get("type") == "Voice"]),
        "fees": costs(row.get("entranceFees")),
        "passes": costs(row.get("entrancePasses")),
        "hours": hours(row),
    }


def to_alert(row: Record) -> Record:
    return {
        "title": plain(row.get("title"), 160),
        "text": plain(row.get("description"), 600),
        "category": row.get("category", ""),
        "url": official(row.get("url")),
        "updated": str(row.get("lastIndexedDate", ""))[:10],
    }


def to_hike(row: Record) -> Record:
    if row.get("arePetsPermittedWithRestrictions") == "true":
        pets = "leashed"
    else:
        pets = "yes" if row.get("arePetsPermitted") == "true" else "no"
    return {
        "name": plain(row.get("title"), 120),
        "position": position(row),
        "url": official(row.get("url")),
        "about": plain(row.get("shortDescription") or row.get("longDescription"), 500),
        "duration": plain(row.get("duration"), 60),
        "season": [str(season) for season in row.get("season") or []],
        "pets": pets,
        "petsNote": plain(row.get("petsDescription"), 240),
        "reservation": row.get("isReservationRequired") == "true",
        "reservationNote": plain(row.get("reservationDescription"), 300),
        "access": plain(row.get("accessibilityInformation"), 400),
        "start": plain(row.get("locationDescription") or row.get("location"), 300),
        "tips": plain(row.get("activityDescription"), 700),
    }


def to_campground(row: Record) -> Record:
    amenities = row.get("amenities") or {}
    return {
        "name": plain(row.get("name"), 100),
        "position": position(row),
        "url": official(row.get("url")),
        "reserve": official(row.get("reservationUrl")),
        "about": plain(row.get("description"), 400),
        "sites": int((row.get("campsites") or {}).get("totalSites") or 0),
        "reservable": int(row.get("numberOfSitesReservable") or 0),
        "firstCome": int(row.get("numberOfSitesFirstComeFirstServe") or 0),
        "fees": costs(row.get("fees"), 100)[:3],
        "water": first(amenities.get("potableWater")),
        "toilets": first(amenities.get("toilets")),
        "phone": first(amenities.get("cellPhoneReception")),
        "phoneNote": plain((row.get("accessibility") or {}).get("cellPhoneInfo"), 200),
    }


def to_center(row: Record) -> Record:
    return {
        "name": plain(row.get("name"), 100),
        "position": position(row),
        "url": official(row.get("url")),
        "hours": hours(row),
    }


def to_rules(row: Record) -> Record:
    """Whether a visit has to be booked, and what parking costs, in the words of the park."""
    fees = row.get("fees") or []
    timed = plain(row.get("timedEntryDescription"), 700) or first(
        [text for fee in fees if (text := plain(fee.get("timedEntryShortDescription"), 400))]
    )
    return {
        "timedEntryTitle": plain(row.get("timedEntryHeading"), 160),
        "timedEntry": timed,
        "parkingFee": plain(row.get("paidParkingDescription"), 400),
        "takesNationalPass": bool(row.get("isInteragencyPassAccepted")),
    }


def to_lot(row: Record) -> Record:
    access = row.get("accessibility") or {}
    return {
        "name": plain(row.get("name"), 100),
        "position": position(row),
        "about": plain(row.get("description"), 400),
        "spaces": int(access.get("totalSpaces") or 0),
        "accessible": int(access.get("numberofAdaSpaces") or 0),
        "fees": costs(row.get("fees"), 100)[:2],
    }


def is_hike(row: Record) -> bool:
    return any(entry.get("name", "").lower() in HIKING for entry in row.get("activities") or [])


def codes_of(row: Record) -> list[str]:
    """Things to do list their parks, everything else names one."""
    if row.get("parkCode"):
        return [code.strip() for code in row["parkCode"].split(",")]
    return [park["parkCode"] for park in row.get("relatedParks") or [] if park.get("parkCode")]


def first_record(rows: list[Record]) -> Record | None:
    return rows[0] if rows else None


def assemble(raw: dict[str, list[Record]], now: datetime) -> dict[str, Record]:
    grouped: dict[str, dict[str, list[Record]]] = defaultdict(lambda: defaultdict(list))
    convert = {
        "alerts": to_alert,
        "thingstodo": to_hike,
        "campgrounds": to_campground,
        "visitorcenters": to_center,
        "parkinglots": to_lot,
        "feespasses": to_rules,
    }
    for kind, to_entry in convert.items():
        for row in raw[kind]:
            if kind == "thingstodo" and not is_hike(row):
                continue
            for code in codes_of(row):
                grouped[code][kind].append(to_entry(row))
    return {
        row["parkCode"]: {
            **to_park(row),
            "updated": now.isoformat(timespec="minutes"),
            "alerts": grouped[row["parkCode"]]["alerts"],
            "hikes": grouped[row["parkCode"]]["thingstodo"],
            "campgrounds": grouped[row["parkCode"]]["campgrounds"],
            "centers": grouped[row["parkCode"]]["visitorcenters"],
            "lots": [lot for lot in grouped[row["parkCode"]]["parkinglots"] if lot["position"]],
            "rules": first_record(grouped[row["parkCode"]]["feespasses"]),
        }
        for row in raw["parks"]
    }


def to_index(parks: dict[str, Record]) -> list[Record]:
    """Where each park has something, which tells what a place on the map belongs to."""
    index = []
    for code, park in sorted(parks.items()):
        spots = [park, *park["hikes"], *park["campgrounds"], *park["centers"]]
        places = {
            (round(spot["position"][0], 2), round(spot["position"][1], 2))
            for spot in spots
            if spot["position"]
        }
        index.append({"code": code, "name": park["name"], "places": sorted(places)})
    return index


def write(parks: dict[str, Record], out: Path) -> None:
    """Swap in the finished folder, so a failed run never leaves half of one behind."""
    fresh = out.with_name(f"{out.name}.new")
    shutil.rmtree(fresh, ignore_errors=True)
    fresh.mkdir(parents=True)

    def save(name: str, content: Any) -> None:
        text = json.dumps(content, ensure_ascii=False, separators=(",", ":"))
        (fresh / f"{name}.json").write_text(text, encoding="utf-8")

    for code, park in parks.items():
        if re.fullmatch(r"[a-z]{4}", code):
            save(code, park)
    save("index", to_index(parks))
    shutil.rmtree(out, ignore_errors=True)
    fresh.rename(out)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    out = parser.parse_args().out
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    key = read_key()
    if key is None:
        logger.warning("%s is not set, so the site is built without park information.", KEY_NAME)
        return
    # In a header the key stays out of addresses, which end up in logs and error messages.
    with httpx.Client(headers={"X-Api-Key": key}, timeout=60) as client:
        service = ParkService(client)
        kinds = (
            "parks",
            "alerts",
            "thingstodo",
            "campgrounds",
            "visitorcenters",
            "parkinglots",
            "feespasses",
        )
        raw = {kind: service.fetch_all(kind) for kind in kinds}
    parks = assemble(raw, datetime.now(UTC))
    write(parks, out)
    logger.info("%d parks written with %d requests", len(parks), service.requests)


if __name__ == "__main__":
    main()
