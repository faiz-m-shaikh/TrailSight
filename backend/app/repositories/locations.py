from collections.abc import Sequence

from sqlalchemy import ColumnElement, cast, func, select, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.types import UserDefinedType

from app.core.errors import NotFoundError
from app.models import LocationRow
from app.schemas.locations import Location, LocationCandidate


class GeographyType(UserDefinedType[object]):
    """Cast target that makes PostGIS measure on the spheroid, in metres."""

    cache_ok = True

    def get_col_spec(self, **_: object) -> str:
        return "geography"


def point(lat: float, lon: float) -> ColumnElement[object]:
    return cast(func.ST_SetSRID(func.ST_MakePoint(lon, lat), 4326), GeographyType)


class LocationRepository:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def upsert(self, candidates: Sequence[LocationCandidate]) -> list[Location]:
        """Store geocoding results so they have stable ids. Input order is preserved."""
        if not candidates:
            return []
        unique = {c.source_ref: c.model_dump() for c in candidates}
        # Consistent lock order prevents deadlocks between overlapping searches.
        statement = insert(LocationRow).values([unique[ref] for ref in sorted(unique)])
        refreshed = ("name", "kind", "region", "country", "latitude", "longitude")
        returning = statement.on_conflict_do_update(
            index_elements=["source_ref"],
            set_={name: statement.excluded[name] for name in refreshed},
        ).returning(LocationRow)
        rows = await self._session.scalars(returning, execution_options={"populate_existing": True})
        by_ref = {row.source_ref: to_location(row) for row in rows}
        return [by_ref[ref] for ref in unique]

    async def get(self, location_id: int) -> Location:
        row = await self._session.get(LocationRow, location_id)
        if row is None:
            raise NotFoundError("That location does not exist.")
        return to_location(row)

    async def monitored(self) -> list[LocationRow]:
        statement = select(LocationRow).where(LocationRow.monitored).order_by(LocationRow.id)
        return list(await self._session.scalars(statement))

    async def monitored_within(
        self, lat: float, lon: float, radius_m: float, activity: str
    ) -> list[tuple[LocationRow, float]]:
        """Monitored destinations for an activity with their distance in metres, nearest first."""
        origin = point(lat, lon)
        geography = cast(LocationRow.geom, GeographyType)
        distance = func.ST_Distance(geography, origin)
        statement = (
            select(LocationRow, distance)
            .where(
                LocationRow.monitored,
                LocationRow.activities.contains([activity]),
                func.ST_DWithin(geography, origin, radius_m),
            )
            .order_by(distance)
        )
        return [(row, float(metres)) for row, metres in await self._session.execute(statement)]

    async def set_monitored(self, destinations: Sequence[dict[str, object]]) -> None:
        """Make the monitored set exactly `destinations`."""
        await self._session.execute(text("UPDATE locations SET monitored = false WHERE monitored"))
        statement = insert(LocationRow).values([{**d, "monitored": True} for d in destinations])
        columns = [c for c in destinations[0] if c != "source_ref"]
        await self._session.execute(
            statement.on_conflict_do_update(
                index_elements=["source_ref"],
                set_={name: statement.excluded[name] for name in [*columns, "monitored"]},
            )
        )


def to_location(row: LocationRow) -> Location:
    return Location.model_validate(row, from_attributes=True)
