import logging
from collections.abc import Sequence
from datetime import UTC, datetime

from app.algorithms.geo import Position
from app.core.errors import ProviderError
from app.providers.base import ElevationProvider
from app.schemas.common import DataKind, SourceMeta

logger = logging.getLogger(__name__)


class ElevationService:
    """Tries each provider in order and reports which one answered."""

    def __init__(self, providers: Sequence[ElevationProvider]) -> None:
        self._providers = providers

    async def elevations(self, positions: Sequence[Position]) -> tuple[list[float], SourceMeta]:
        failure = ProviderError("Elevation", "no provider is configured")
        for provider in self._providers:
            try:
                values = await provider.elevations(positions)
                return values, self.source(provider.name, datetime.now(UTC))
            except ProviderError as exc:
                logger.warning(
                    "elevation_fallback", extra={"provider": exc.provider, "reason": exc.reason}
                )
                failure = exc
        raise failure

    def source(self, name: str, fetched_at: datetime) -> SourceMeta:
        provider = next((p for p in self._providers if p.name == name), self._providers[0])
        return SourceMeta(
            provider=provider.name,
            attribution=provider.attribution,
            kind=DataKind.OBSERVATION,
            fetched_at=fetched_at,
        )
