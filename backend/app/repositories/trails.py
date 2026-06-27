"""Trail storage and spatial queries.

PostGIS does the geometry work: joining line work, measuring on the spheroid, and radius
search through the GiST index on the geography cast.
"""

import json
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from enum import StrEnum
from typing import Any

from sqlalchemy import bindparam, delete, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.algorithms.geo import BoundingBox, Position
from app.core.errors import NotFoundError
from app.models import OutdoorFeatureRow, TrailRow
from app.schemas.locations import Feature
from app.schemas.trails import (
    Difficulty,
    FeatureCandidate,
    ProfilePoint,
    TrailArea,
    TrailCandidate,
    Trailhead,
    TrailSummary,
)

# About 10 m. Keeps list responses small without visibly changing a line on the map.
LIST_SIMPLIFY_DEGREES = 0.0001
TRAILHEAD_SEARCH_M = 200

_SUMMARY_COLUMNS = """
    id, name, osm_refs[1] AS osm_ref, length_m, difficulty, elevation_gain_m,
    ST_Y(ST_StartPoint(ST_GeometryN(geom, 1))) AS latitude,
    ST_X(ST_StartPoint(ST_GeometryN(geom, 1))) AS longitude
"""

_NORMALISED = """
    ST_Multi(ST_LineMerge(ST_UnaryUnion(ST_SetSRID(ST_GeomFromGeoJSON(:geojson), 4326))))
"""


class TrailSort(StrEnum):
    DISTANCE = "distance"
    LENGTH = "length"


_SORT_COLUMNS = {TrailSort.DISTANCE: "distance_m", TrailSort.LENGTH: "length_m DESC"}


@dataclass(frozen=True)
class TrailFilters:
    name: str | None = None
    difficulty: Difficulty | None = None
    min_length_m: float | None = None
    max_length_m: float | None = None


class TrailRepository:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def covered_since(self, box: BoundingBox, since: datetime) -> datetime | None:
        """When an area containing `box` was last downloaded, if after `since`."""
        statement = text("""
            SELECT max(fetched_at) FROM trail_areas
            WHERE ST_Covers(area, ST_MakeEnvelope(:west, :south, :east, :north, 4326))
              AND fetched_at >= :since
        """)
        result: datetime | None = await self._session.scalar(
            statement, {**vars(box), "since": since}
        )
        return result

    async def store_area(self, box: BoundingBox, area: TrailArea, at: datetime) -> None:
        for trail in area.trails:
            await self._store_trail(trail, at)
        await self._store_features(area.features, at)
        envelope = "ST_MakeEnvelope(:west, :south, :east, :north, 4326)"
        await self._session.execute(
            text(f"DELETE FROM trail_areas WHERE ST_Covers({envelope}, area)"), vars(box)
        )
        await self._session.execute(
            text(f"INSERT INTO trail_areas (area, fetched_at) VALUES ({envelope}, :at)"),
            {**vars(box), "at": at},
        )

    async def _store_trail(self, trail: TrailCandidate, at: datetime) -> None:
        """Insert a trail, or merge it into a stored one that shares OSM elements.

        A download only contains the ways inside its box, so neighbouring downloads can each
        hold part of the same trail. Matching on shared elements joins the parts and keeps the
        id stable for saved links.
        """
        matches = (
            await self._session.execute(
                text(
                    "SELECT id, osm_refs FROM trails WHERE osm_refs && CAST(:refs AS text[]) "
                    "ORDER BY id FOR UPDATE"
                ),
                {"refs": trail.osm_refs},
            )
        ).all()
        params = {
            "geojson": json.dumps({"type": "MultiLineString", "coordinates": trail.lines}),
            "refs": trail.osm_refs,
            "name": trail.name,
            "difficulty": trail.difficulty,
            "surface": trail.surface,
            "at": at,
        }
        if not matches:
            await self._session.execute(
                text(f"""
                    INSERT INTO trails
                        (osm_refs, name, difficulty, surface, geom, length_m, fetched_at)
                    SELECT CAST(:refs AS text[]), :name, :difficulty, :surface,
                           g, ST_Length(g::geography), :at
                    FROM (SELECT {_NORMALISED} AS g) AS incoming
                """),
                params,
            )
            return

        ids = [row.id for row in matches]
        known = {ref for row in matches for ref in row.osm_refs}
        # With every stored element present in the download, its geometry supersedes ours.
        # Otherwise the stored part outside this box has to be kept.
        source = (
            _NORMALISED
            if known <= set(trail.osm_refs)
            else f"""
                ST_Multi(ST_LineMerge(ST_Union(
                    {_NORMALISED}, (SELECT ST_Union(geom) FROM trails WHERE id = ANY(:ids))
                )))
            """
        )
        await self._session.execute(
            text(f"""
                UPDATE trails SET
                    osm_refs = CAST(:all_refs AS text[]), name = :name, surface = :surface,
                    difficulty = :difficulty, geom = g, length_m = ST_Length(g::geography),
                    fetched_at = :at,
                    profile = CASE WHEN ST_Equals(trails.geom, g) THEN profile END,
                    profiled_at = CASE WHEN ST_Equals(trails.geom, g) THEN profiled_at END,
                    elevation_gain_m =
                        CASE WHEN ST_Equals(trails.geom, g) THEN elevation_gain_m END,
                    elevation_loss_m =
                        CASE WHEN ST_Equals(trails.geom, g) THEN elevation_loss_m END
                FROM (SELECT {source} AS g) AS incoming
                WHERE id = :id
            """),
            {**params, "id": ids[0], "ids": ids, "all_refs": sorted(known | set(trail.osm_refs))},
        )
        if len(ids) > 1:
            await self._session.execute(delete(TrailRow).where(TrailRow.id.in_(ids[1:])))

    async def _store_features(self, features: Sequence[FeatureCandidate], at: datetime) -> None:
        if not features:
            return
        rows = {f.osm_ref: f.model_dump() | {"fetched_at": at} for f in features}
        statement = insert(OutdoorFeatureRow).values([rows[ref] for ref in sorted(rows)])
        columns = [name for name in next(iter(rows.values())) if name != "osm_ref"]
        await self._session.execute(
            statement.on_conflict_do_update(
                index_elements=["osm_ref"],
                set_={name: statement.excluded[name] for name in columns},
            )
        )

    async def search(
        self,
        lat: float,
        lon: float,
        radius_m: float,
        filters: TrailFilters,
        *,
        sort: TrailSort,
        limit: int,
        offset: int,
    ) -> tuple[list[TrailSummary], int]:
        conditions = ["ST_DWithin(geom::geography, origin, :radius)"]
        params: dict[str, Any] = {
            "lat": lat, "lon": lon, "radius": radius_m, "limit": limit, "offset": offset,
            "simplify": LIST_SIMPLIFY_DEGREES,
        }  # fmt: skip
        if filters.name:
            conditions.append("name ILIKE :name ESCAPE '\\'")
            params["name"] = f"%{_escape_like(filters.name)}%"
        if filters.difficulty:
            conditions.append("difficulty = :difficulty")
            params["difficulty"] = filters.difficulty
        if filters.min_length_m is not None:
            conditions.append("length_m >= :min_length")
            params["min_length"] = filters.min_length_m
        if filters.max_length_m is not None:
            conditions.append("length_m <= :max_length")
            params["max_length"] = filters.max_length_m
        statement = text(f"""
            SELECT {_SUMMARY_COLUMNS},
                   ST_Distance(geom::geography, origin) AS distance_m,
                   ST_AsGeoJSON(
                       ST_Multi(ST_SimplifyPreserveTopology(geom, :simplify)), 5
                   ) AS geometry,
                   count(*) OVER () AS total
            FROM trails,
                 (SELECT ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::geography AS origin) AS o
            WHERE {" AND ".join(conditions)}
            ORDER BY {_SORT_COLUMNS[sort]}, id
            LIMIT :limit OFFSET :offset
        """)
        rows = (await self._session.execute(statement, params)).mappings().all()
        trails = [_to_summary(row) for row in rows]
        return trails, rows[0]["total"] if rows else 0

    async def get(self, trail_id: int) -> tuple[TrailSummary, TrailRow]:
        row = await self._session.get(TrailRow, trail_id)
        if row is None:
            raise NotFoundError("That trail does not exist.")
        statement = text(f"""
            SELECT {_SUMMARY_COLUMNS}, NULL AS distance_m, ST_AsGeoJSON(geom, 6) AS geometry
            FROM trails WHERE id = :id
        """)
        summary = (await self._session.execute(statement, {"id": trail_id})).mappings().one()
        return _to_summary(summary), row

    async def longest_section(self, trail_id: int) -> tuple[list[Position], float]:
        """The longest continuous line of a trail, and its length in metres."""
        statement = text("""
            SELECT ST_AsGeoJSON(part.geom, 6) AS line, ST_Length(part.geom::geography) AS length_m
            FROM trails, ST_Dump(trails.geom) AS part
            WHERE trails.id = :id ORDER BY length_m DESC LIMIT 1
        """)
        row = (await self._session.execute(statement, {"id": trail_id})).one()
        line = [(lon, lat) for lon, lat, *_ in json.loads(row.line)["coordinates"]]
        return line, row.length_m

    async def store_profile(
        self,
        trail_id: int,
        profile: Sequence[ProfilePoint],
        gain_m: float,
        loss_m: float,
        provider: str,
        at: datetime,
    ) -> None:
        row = await self._session.get_one(TrailRow, trail_id)
        row.profile = [p.model_dump() for p in profile]
        row.elevation_gain_m, row.elevation_loss_m = gain_m, loss_m
        row.profile_provider, row.profiled_at = provider, at

    async def trailhead(self, trail_id: int) -> Trailhead:
        """A mapped trailhead close to the trail, or else the start of its longest section."""
        statement = text("""
            SELECT f.latitude, f.longitude, f.name
            FROM trails t JOIN outdoor_features f
              ON f.kind = 'trailhead'
             AND ST_DWithin(t.geom::geography, f.geom::geography, :radius)
            WHERE t.id = :id
            ORDER BY ST_Distance(t.geom::geography, f.geom::geography) LIMIT 1
        """)
        params = {"id": trail_id, "radius": TRAILHEAD_SEARCH_M}
        row = (await self._session.execute(statement, params)).one_or_none()
        if row:
            return Trailhead(
                latitude=row.latitude, longitude=row.longitude, name=row.name, mapped=True
            )
        line, _ = await self.longest_section(trail_id)
        return Trailhead(latitude=line[0][1], longitude=line[0][0], mapped=False)

    async def features_near_trail(
        self, trail_id: int, radius_m: float, limit: int
    ) -> list[Feature]:
        statement = text("""
            SELECT f.id, f.osm_ref, f.name, f.kind, f.latitude, f.longitude, f.elevation_m,
                   ST_Distance(t.geom::geography, f.geom::geography) AS distance_m
            FROM trails t JOIN outdoor_features f
              ON ST_DWithin(t.geom::geography, f.geom::geography, :radius)
            WHERE t.id = :id AND f.name <> 'Trailhead'
            ORDER BY distance_m LIMIT :limit
        """)
        params = {"id": trail_id, "radius": radius_m, "limit": limit}
        return [
            Feature.model_validate(dict(row))
            for row in (await self._session.execute(statement, params)).mappings()
        ]

    async def features_near_point(
        self, lat: float, lon: float, radius_m: float, kinds: Sequence[str], limit: int
    ) -> list[Feature]:
        kind_filter = "AND kind IN :kinds" if kinds else ""
        statement = text(f"""
            SELECT id, osm_ref, name, kind, latitude, longitude, elevation_m,
                   ST_Distance(geom::geography, origin) AS distance_m
            FROM outdoor_features,
                 (SELECT ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::geography AS origin) AS o
            WHERE ST_DWithin(geom::geography, origin, :radius) {kind_filter}
            ORDER BY distance_m LIMIT :limit
        """)
        params: dict[str, Any] = {"lat": lat, "lon": lon, "radius": radius_m, "limit": limit}
        if kinds:
            statement = statement.bindparams(bindparam("kinds", expanding=True))
            params["kinds"] = list(kinds)
        rows = (await self._session.execute(statement, params)).mappings()
        return [Feature.model_validate(dict(row)) for row in rows]


def _to_summary(row: Any) -> TrailSummary:
    return TrailSummary.model_validate({**row, "geometry": json.loads(row["geometry"])})


def _escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
