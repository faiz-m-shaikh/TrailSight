"""Place search. Photon (OpenStreetMap) first, Open-Meteo's GeoNames index as fallback.

Photon is used rather than Nominatim because Nominatim's usage policy rules out
search-as-you-type.
"""

from typing import Any

import httpx
from pydantic import ValidationError

from app.core.errors import ProviderError
from app.core.http import ProviderClient
from app.schemas.locations import LocationCandidate

PHOTON_URL = "https://photon.komoot.io/api/"
OPEN_METEO_URL = "https://geocoding-api.open-meteo.com/v1/search"

OSM_KINDS = {
    ("natural", "peak"): "mountain",
    ("natural", "volcano"): "mountain",
    ("natural", "ridge"): "mountain",
    ("place", "mountain_range"): "mountain range",
    ("natural", "mountain_range"): "mountain range",
    ("boundary", "national_park"): "park",
    ("boundary", "protected_area"): "park",
    ("leisure", "park"): "park",
    ("leisure", "nature_reserve"): "park",
    ("natural", "water"): "lake",
    ("natural", "glacier"): "glacier",
    ("natural", "valley"): "valley",
    ("waterway", "waterfall"): "waterfall",
    ("highway", "trailhead"): "trailhead",
}
OUTDOOR_KINDS = frozenset(OSM_KINDS.values())
OSM_TYPES = {"N": "node", "W": "way", "R": "relation"}

GEONAMES_KINDS = {"MT": "mountain", "MTS": "mountain range", "PK": "mountain", "PRK": "park",
                  "LK": "lake", "VLC": "mountain", "VAL": "valley", "GLCR": "glacier"}  # fmt: skip


class PhotonProvider:
    name = "Photon"
    attribution = "© OpenStreetMap contributors (ODbL), search by Photon"

    def __init__(self, http: httpx.AsyncClient) -> None:
        self._client = ProviderClient(self.name, http, attempts=2)

    async def search(self, query: str, limit: int) -> list[LocationCandidate]:
        # Ask for extra results because roads and businesses are filtered out below.
        params = {"q": query, "limit": str(limit * 3), "lang": "en"}
        payload = await self._client.get_json(PHOTON_URL, params=params)
        try:
            candidates = [parse_photon_feature(f) for f in payload["features"]]
        except (KeyError, TypeError, ValueError, ValidationError) as exc:
            raise ProviderError(self.name, "response did not match the expected format") from exc
        found = [c for c in candidates if c is not None]
        # sorted() is stable, so Photon's relevance order survives within each group.
        return sorted(found, key=lambda c: c.kind not in OUTDOOR_KINDS)[:limit]


class OpenMeteoGeocodingProvider:
    name = "Open-Meteo Geocoding"
    attribution = "GeoNames (CC BY 4.0) via Open-Meteo.com"

    def __init__(self, http: httpx.AsyncClient) -> None:
        self._client = ProviderClient(self.name, http, attempts=2)

    async def search(self, query: str, limit: int) -> list[LocationCandidate]:
        params = {"name": query, "count": str(limit)}
        payload = await self._client.get_json(OPEN_METEO_URL, params=params)
        try:
            return [
                LocationCandidate(
                    source_ref=f"geonames:{row['id']}",
                    name=row["name"],
                    kind=GEONAMES_KINDS.get(row.get("feature_code", ""), "place"),
                    region=row.get("admin1"),
                    country=row.get("country"),
                    latitude=row["latitude"],
                    longitude=row["longitude"],
                    elevation_m=row.get("elevation"),
                )
                for row in payload.get("results", [])
            ]
        except (KeyError, TypeError, AttributeError, ValidationError) as exc:
            raise ProviderError(self.name, "response did not match the expected format") from exc


def parse_photon_feature(feature: dict[str, Any]) -> LocationCandidate | None:
    """None for results that are not destinations, such as schools, shops and streets."""
    properties = feature["properties"]
    key, value = properties.get("osm_key"), properties.get("osm_value")
    kind = OSM_KINDS.get((key, value))
    if kind is None:
        if key != "place" or value in {"house", "postcode"}:
            return None
        kind = value
    if not properties.get("name"):
        return None
    lon, lat = feature["geometry"]["coordinates"]
    osm_type = OSM_TYPES[properties["osm_type"]]
    return LocationCandidate(
        source_ref=f"osm:{osm_type}/{properties['osm_id']}",
        name=properties["name"],
        kind=kind.replace("_", " "),
        region=properties.get("state"),
        country=properties.get("country"),
        latitude=lat,
        longitude=lon,
    )
