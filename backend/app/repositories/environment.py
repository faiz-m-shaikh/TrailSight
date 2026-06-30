"""Storage for pipeline output: weather, space weather, imagery and pipeline bookkeeping."""

from collections.abc import Sequence
from datetime import datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import CursorResult, delete, select
from sqlalchemy.dialects.postgresql import Insert, insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    AuroraForecastRow,
    Base,
    CurrentWeatherRow,
    ImageryProductRow,
    KpRow,
    ProcessedEventRow,
    ProviderStatusRow,
    SolarWindRow,
    WeatherForecastRow,
)
from app.schemas.aurora import KpReading, OvationGrid, SolarWind
from app.schemas.imagery import ImageryProduct
from app.schemas.weather import Conditions, HourlyConditions

RETENTION = {
    CurrentWeatherRow.time: timedelta(days=30),
    WeatherForecastRow.time: timedelta(days=2),
    AuroraForecastRow.valid_at: timedelta(days=3),
    KpRow.time: timedelta(days=30),
    SolarWindRow.observed_at: timedelta(days=30),
    ProcessedEventRow.processed_at: timedelta(days=7),
}


class EnvironmentRepository:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def claim_event(self, event_id: UUID, topic: str) -> bool:
        """Record the event id. False if it was already there, meaning the event is a repeat."""
        statement = (
            insert(ProcessedEventRow)
            .values(event_id=event_id, topic=topic)
            .on_conflict_do_nothing()
            .returning(ProcessedEventRow.event_id)
        )
        return (await self._session.execute(statement)).scalar_one_or_none() is not None

    async def store_current(self, location_id: int, value: Conditions, at: datetime) -> None:
        row = value.model_dump() | {"location_id": location_id, "ingested_at": at}
        await self._upsert(CurrentWeatherRow, [row])

    async def store_forecast(
        self, location_id: int, hours: Sequence[HourlyConditions], at: datetime
    ) -> None:
        rows = [h.model_dump() | {"location_id": location_id, "ingested_at": at} for h in hours]
        await self._upsert(WeatherForecastRow, rows)

    async def forecasts(
        self, location_ids: Sequence[int], start: datetime, end: datetime
    ) -> dict[int, list[WeatherForecastRow]]:
        statement = (
            select(WeatherForecastRow)
            .where(
                WeatherForecastRow.location_id.in_(location_ids),
                WeatherForecastRow.time >= start,
                WeatherForecastRow.time < end,
            )
            .order_by(WeatherForecastRow.location_id, WeatherForecastRow.time)
        )
        grouped: dict[int, list[WeatherForecastRow]] = {}
        for row in await self._session.scalars(statement):
            grouped.setdefault(row.location_id, []).append(row)
        return grouped

    async def store_ovation(self, grid: OvationGrid, at: datetime) -> None:
        row = {
            "valid_at": grid.valid_at,
            "observed_at": grid.observed_at,
            "grid": grid.values,
            "ingested_at": at,
        }
        await self._upsert(AuroraForecastRow, [row])

    async def latest_ovation(self) -> AuroraForecastRow | None:
        statement = select(AuroraForecastRow).order_by(AuroraForecastRow.valid_at.desc()).limit(1)
        return (await self._session.scalars(statement)).one_or_none()

    async def store_space_weather(
        self, kp: Sequence[KpReading], wind: SolarWind, at: datetime
    ) -> None:
        if kp:
            await self._upsert(KpRow, [k.model_dump() | {"ingested_at": at} for k in kp])
        await self._upsert(SolarWindRow, [wind.model_dump() | {"ingested_at": at}])

    async def kp_since(self, start: datetime) -> list[KpRow]:
        statement = select(KpRow).where(KpRow.time >= start).order_by(KpRow.time)
        return list(await self._session.scalars(statement))

    async def latest_solar_wind(self) -> SolarWindRow | None:
        statement = select(SolarWindRow).order_by(SolarWindRow.observed_at.desc()).limit(1)
        return (await self._session.scalars(statement)).one_or_none()

    async def store_imagery(self, product: ImageryProduct, at: datetime) -> None:
        await self._upsert(
            ImageryProductRow, [product.model_dump(mode="json") | {"ingested_at": at}]
        )

    async def imagery_products(self) -> list[ImageryProductRow]:
        return list(await self._session.scalars(select(ImageryProductRow)))

    async def record_success(self, job: str, provider: str, at: datetime) -> None:
        await self._upsert(
            ProviderStatusRow, [{"job": job, "provider": provider, "last_success_at": at}]
        )

    async def record_failure(self, job: str, provider: str, error: str, at: datetime) -> None:
        row = {"job": job, "provider": provider, "last_failure_at": at, "last_error": error}
        await self._upsert(ProviderStatusRow, [row])

    async def provider_statuses(self) -> list[ProviderStatusRow]:
        statement = select(ProviderStatusRow).order_by(ProviderStatusRow.job)
        return list(await self._session.scalars(statement))

    async def prune(self, now: datetime) -> dict[str, int]:
        """Delete rows past their retention period. Returns the number removed per table."""
        removed = {}
        for column, keep in RETENTION.items():
            result = await self._session.execute(
                delete(column.class_).where(column < now - keep),
                execution_options={"synchronize_session": False},
            )
            assert isinstance(result, CursorResult)
            removed[column.class_.__tablename__] = result.rowcount
        return removed

    async def _upsert(self, model: type[Base], rows: Sequence[dict[str, Any]]) -> None:
        """Insert rows, or overwrite the supplied columns of rows with the same primary key."""
        statement: Insert = insert(model).values(list(rows))
        keys = [c.name for c in model.__table__.primary_key]
        updates = {name: statement.excluded[name] for name in rows[0] if name not in keys}
        await self._session.execute(
            statement.on_conflict_do_update(index_elements=keys, set_=updates)
        )
