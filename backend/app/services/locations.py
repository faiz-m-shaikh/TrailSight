from collections.abc import Sequence
from datetime import timedelta
from typing import Any

from app.core.cache import Cache
from app.core.errors import ProviderError
from app.database.session import SessionFactory
from app.providers.base import GeocodingProvider
from app.repositories.locations import LocationRepository
from app.schemas.common import DataKind, SourceMeta
from app.schemas.locations import Location, LocationCandidate, LocationSearchResponse

SEARCH_TTL = timedelta(days=7)


class LocationService:
    def __init__(
        self, providers: Sequence[GeocodingProvider], cache: Cache, sessions: SessionFactory
    ) -> None:
        self._providers = providers
        self._cache = cache
        self._sessions = sessions

    async def search(self, query: str, limit: int) -> LocationSearchResponse:
        normalised = " ".join(query.lower().split())
        key = f"geocode:{normalised}:{limit}"
        entry = await self._cache.get_or_fetch(
            key, SEARCH_TTL, lambda: self._fetch(normalised, limit)
        )
        provider = next(p for p in self._providers if p.name == entry.value["provider"])
        candidates = [LocationCandidate.model_validate(c) for c in entry.value["results"]]
        async with self._sessions.begin() as session:
            results = await LocationRepository(session).upsert(candidates)
        return LocationSearchResponse(
            results=results,
            source=SourceMeta(
                provider=provider.name,
                attribution=provider.attribution,
                kind=DataKind.OBSERVATION,
                fetched_at=entry.fetched_at,
                stale=entry.stale,
            ),
        )

    async def get(self, location_id: int) -> Location:
        async with self._sessions() as session:
            return await LocationRepository(session).get(location_id)

    async def _fetch(self, query: str, limit: int) -> dict[str, Any]:
        failure = ProviderError("Geocoding", "no provider is configured")
        for provider in self._providers:
            try:
                results = await provider.search(query, limit)
            except ProviderError as exc:
                failure = exc
                continue
            return {"provider": provider.name, "results": [r.model_dump() for r in results]}
        raise failure
