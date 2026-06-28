"""Trails and outdoor features from OpenStreetMap through the Overpass API.

OpenStreetMap splits one trail into many ways. Ways that share a name and touch each other
are joined here into a single trail.
"""

from collections import defaultdict
from collections.abc import Sequence
from typing import Any

import httpx
from pydantic import ValidationError

from app.algorithms.geo import BoundingBox, Position
from app.core.errors import ProviderError
from app.core.http import ProviderClient
from app.schemas.trails import Difficulty, FeatureCandidate, TrailArea, TrailCandidate

QUERY_TIMEOUT_SECONDS = 25

# National and international routes are excluded: their full geometry spans thousands of km.
QUERY = """
[out:json][timeout:{timeout}][bbox:{south:.4f},{west:.4f},{north:.4f},{east:.4f}];
(
  way["highway"~"^(path|footway|bridleway)$"]["name"];
  relation["route"="hiking"]["name"]["network"!~"^[in]wn$"];
);
out tags geom;
(
  node["natural"~"^(peak|volcano)$"]["name"];
  node["highway"="trailhead"];
  node["tourism"~"^(viewpoint|camp_site|alpine_hut)$"]["name"];
  nwr["waterway"="waterfall"]["name"];
  nwr["natural"="water"]["name"];
);
out tags center;
"""

SAC_DIFFICULTY = {
    "strolling": Difficulty.EASY,
    "hiking": Difficulty.EASY,
    "mountain_hiking": Difficulty.MODERATE,
    "demanding_mountain_hiking": Difficulty.HARD,
    "alpine_hiking": Difficulty.EXPERT,
    "demanding_alpine_hiking": Difficulty.EXPERT,
    "difficult_alpine_hiking": Difficulty.EXPERT,
}
DIFFICULTY_ORDER = list(Difficulty)

FEATURE_KINDS = [
    ("natural", "peak", "peak"),
    ("natural", "volcano", "peak"),
    ("highway", "trailhead", "trailhead"),
    ("tourism", "viewpoint", "viewpoint"),
    ("tourism", "camp_site", "campsite"),
    ("tourism", "alpine_hut", "hut"),
    ("waterway", "waterfall", "waterfall"),
    ("natural", "water", "lake"),
]

Element = dict[str, Any]


class OverpassProvider:
    name = "OpenStreetMap"
    attribution = "© OpenStreetMap contributors (ODbL), via Overpass API"

    def __init__(self, http: httpx.AsyncClient, urls: Sequence[str]) -> None:
        # Public instances are often busy, so move to the next one instead of retrying.
        self._client = ProviderClient(self.name, http, attempts=1)
        self._urls = urls

    async def fetch_area(self, box: BoundingBox) -> TrailArea:
        query = QUERY.format(
            timeout=QUERY_TIMEOUT_SECONDS,
            south=box.south,
            west=box.west,
            north=box.north,
            east=box.east,
        )
        failure = ProviderError(self.name, "no Overpass endpoint is configured")
        for url in self._urls:
            try:
                response = await self._client.request(
                    "POST", url, data={"data": query}, timeout=QUERY_TIMEOUT_SECONDS + 5
                )
                return self._parse(self._client.decode_json(response))
            except ProviderError as exc:
                failure = exc
        raise failure

    def _parse(self, payload: Any) -> TrailArea:
        try:
            # Overpass reports query timeouts with HTTP 200 and a remark.
            if "error" in payload.get("remark", ""):
                raise ProviderError(self.name, "the query did not complete")
            return parse_area(payload["elements"])
        except (KeyError, TypeError, AttributeError, ValidationError) as exc:
            raise ProviderError(self.name, "response did not match the expected format") from exc


def parse_area(elements: Sequence[Element]) -> TrailArea:
    ways_by_name: dict[str, list[Element]] = defaultdict(list)
    trails: list[TrailCandidate] = []
    features: list[FeatureCandidate] = []
    for element in elements:
        tags = element.get("tags", {})
        if element["type"] == "relation" and tags.get("route") == "hiking":
            if trail := _relation_trail(element):
                trails.append(trail)
        elif "geometry" in element and "highway" in tags:
            ways_by_name[tags["name"]].append(element)
        elif feature := _feature(element):
            features.append(feature)
    for name, ways in ways_by_name.items():
        trails.extend(_way_trail(name, group) for group in _connected_groups(ways))
    return TrailArea(trails=trails, features=features)


def _line(geometry: Sequence[dict[str, float] | None]) -> list[Position]:
    return [(p["lon"], p["lat"]) for p in geometry if p]


def _connected_groups(ways: Sequence[Element]) -> list[list[Element]]:
    """Group ways that share a vertex, directly or through other ways."""
    groups: list[tuple[set[Position], list[Element]]] = []
    for way in ways:
        vertices, members = set(_line(way["geometry"])), [way]
        separate = []
        for other_vertices, other_members in groups:
            if vertices & other_vertices:
                vertices |= other_vertices
                members = other_members + members
            else:
                separate.append((other_vertices, other_members))
        groups = [*separate, (vertices, members)]
    return [members for _, members in groups]


def _way_trail(name: str, ways: Sequence[Element]) -> TrailCandidate:
    difficulties = [d for w in ways if (d := SAC_DIFFICULTY.get(w["tags"].get("sac_scale")))]
    surfaces = {s for w in ways if (s := w["tags"].get("surface"))}
    return TrailCandidate(
        osm_refs=sorted(f"way/{w['id']}" for w in ways),
        name=name,
        lines=[line for w in ways if len(line := _line(w["geometry"])) > 1],
        # A trail is as hard as its hardest section.
        difficulty=max(difficulties, key=DIFFICULTY_ORDER.index, default=None),
        surface=surfaces.pop() if len(surfaces) == 1 else None,
    )


def _relation_trail(relation: Element) -> TrailCandidate | None:
    lines = [
        line
        for member in relation.get("members", [])
        if member["type"] == "way" and len(line := _line(member.get("geometry", []))) > 1
    ]
    if not lines:
        return None
    tags = relation["tags"]
    return TrailCandidate(
        osm_refs=[f"relation/{relation['id']}"],
        name=tags["name"],
        lines=lines,
        difficulty=SAC_DIFFICULTY.get(tags.get("sac_scale")),
        surface=tags.get("surface"),
    )


def _feature(element: Element) -> FeatureCandidate | None:
    tags = element.get("tags", {})
    kind = next((k for key, value, k in FEATURE_KINDS if tags.get(key) == value), None)
    position = element.get("center", element)
    if kind is None or "lat" not in position:
        return None
    return FeatureCandidate(
        osm_ref=f"{element['type']}/{element['id']}",
        name=tags.get("name", "Trailhead"),
        kind=kind,
        latitude=position["lat"],
        longitude=position["lon"],
        elevation_m=_parse_elevation(tags.get("ele")),
    )


def _parse_elevation(value: str | None) -> float | None:
    """OSM `ele` is metres by convention. Values in any other form are ignored."""
    try:
        return float(value) if value else None
    except ValueError:
        return None
