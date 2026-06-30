"""Registry of map layers. Renderers and the interface are driven by these definitions."""

import asyncio
import logging
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime, timedelta
from functools import partial
from typing import Any

import httpx

from app.core.cache import Cache
from app.core.errors import ProviderError
from app.database.session import SessionFactory
from app.providers.imagery import GIBS_PRODUCTS, GibsProvider, NowCoastProvider, RainViewerProvider
from app.repositories.environment import EnvironmentRepository
from app.schemas.common import DataKind
from app.schemas.imagery import ImageryProduct
from app.schemas.layers import (
    EnvironmentalStatus,
    Layer,
    LayerDefinition,
    LayerGroup,
    LayerSource,
    LayersResponse,
    Legend,
    LegendStop,
    ProviderStatus,
)

logger = logging.getLogger(__name__)

IMAGERY_MAX_AGE = timedelta(minutes=45)
FALLBACK_TTL = timedelta(minutes=10)

OPEN_METEO = "Open-Meteo"
OPEN_METEO_CREDIT = "Weather data by Open-Meteo.com (CC BY 4.0)"
GIBS_CREDIT = "Imagery by NASA EOSDIS GIBS"
GRID_COVERAGE = "Global. Interpolated between forecast points, so local detail is lost."


def _legend(unit: str, *stops: tuple[float, str]) -> Legend:
    return Legend(unit=unit, stops=[LegendStop(value=v, color=c) for v, c in stops])


def _grid_layer(
    id: str, name: str, description: str, group: LayerGroup, field: str, legend: Legend
) -> LayerDefinition:
    return LayerDefinition(
        id=id,
        name=name,
        description=description,
        group=group,
        source=LayerSource.WEATHER_GRID,
        grid_field=field,
        provider=OPEN_METEO,
        attribution=OPEN_METEO_CREDIT,
        kind=DataKind.FORECAST,
        unit=legend.unit,
        legend=legend,
        coverage=GRID_COVERAGE,
    )


def _imagery_layer(
    id: str,
    name: str,
    description: str,
    group: LayerGroup,
    *,
    max_zoom: int,
    coverage: str,
    kind: DataKind = DataKind.OBSERVATION,
    provider: str = "NASA GIBS",
    attribution: str = GIBS_CREDIT,
    legend: Legend | None = None,
) -> LayerDefinition:
    return LayerDefinition(
        id=id,
        name=name,
        description=description,
        group=group,
        source=LayerSource.IMAGERY,
        provider=provider,
        attribution=attribution,
        kind=kind,
        max_zoom=max_zoom,
        coverage=coverage,
        legend=legend,
        unit=legend.unit if legend else None,
    )


# Colours are #RRGGBBAA so that low values can fade out over the basemap.
LAYERS = (
    _imagery_layer(
        "radar", "Rain radar", "Composite weather radar for the last two hours.",
        LayerGroup.PRECIPITATION, max_zoom=7,
        coverage="Areas with ground radar. Blank areas may simply have no radar.",
        provider="RainViewer", attribution="Weather radar by RainViewer",
    ),
    _grid_layer(
        "precipitation", "Precipitation forecast", "Forecast precipitation per hour.",
        LayerGroup.PRECIPITATION, "precipitation_mm",
        _legend("mm/h", (0, "#4aa8d800"), (0.1, "#4aa8d855"), (1, "#3b82f6aa"),
                (4, "#6366f1cc"), (10, "#c026d3dd")),
    ),
    _imagery_layer(
        "satellite_precipitation", "Satellite precipitation",
        "GPM IMERG precipitation rate, estimated from satellites with a delay of several hours.",
        LayerGroup.PRECIPITATION, max_zoom=6, coverage="Global.",
    ),
    _imagery_layer(
        "satellite_clouds", "Satellite clouds",
        "GOES GeoColor: true colour by day, infrared cloud with fixed city lights by night.",
        LayerGroup.CLOUDS, max_zoom=7, coverage="Americas, Atlantic and eastern Pacific.",
    ),
    _grid_layer(
        "clouds", "Cloud forecast", "Forecast total cloud cover.",
        LayerGroup.CLOUDS, "cloud_cover_pct",
        _legend("%", (0, "#e2e8f000"), (30, "#e2e8f030"), (70, "#e2e8f090"), (100, "#f1f5f9cc")),
    ),
    _grid_layer(
        "snowfall", "Snowfall forecast", "Forecast new snow per hour.",
        LayerGroup.SNOW, "snowfall_cm",
        _legend("cm/h", (0, "#e0f2fe00"), (0.1, "#bae6fd66"), (1, "#7dd3fcbb"), (4, "#a78bfadd")),
    ),
    _imagery_layer(
        "snow_cover", "Satellite snow cover", "Daily VIIRS snow cover. Clouds hide the ground.",
        LayerGroup.SNOW, max_zoom=8, coverage="Global in daylight.",
    ),
    _grid_layer(
        "wind", "Wind forecast", "Forecast wind speed, with arrows showing where it blows.",
        LayerGroup.WIND, "wind_speed_kmh",
        _legend("km/h", (0, "#0e749000"), (15, "#0891b255"), (30, "#22c55e88"),
                (50, "#f59e0baa"), (80, "#ef4444cc")),
    ),
    _grid_layer(
        "temperature", "Temperature forecast", "Forecast air temperature at 2 m.",
        LayerGroup.TEMPERATURE, "temperature_c",
        _legend("°C", (-30, "#7c3aedaa"), (-10, "#3b82f6aa"), (0, "#22d3eeaa"), (10, "#4ade80aa"),
                (20, "#facc15aa"), (30, "#f97316aa"), (40, "#dc2626aa")),
    ),
    _imagery_layer(
        "lightning", "Lightning density",
        "Strike density over 15-minute periods from ground detection networks.",
        LayerGroup.LIGHTNING, max_zoom=10,
        coverage="The Americas and adjacent oceans.",
        provider="NOAA nowCOAST", attribution="Lightning density by NOAA nowCOAST",
    ),
    LayerDefinition(
        id="aurora", name="Aurora forecast",
        description="NOAA OVATION model, valid 30 to 90 minutes ahead. A forecast, not a sighting.",
        group=LayerGroup.AURORA, source=LayerSource.OVATION,
        provider="NOAA SWPC", attribution="Aurora forecast by NOAA SWPC",
        kind=DataKind.FORECAST, unit="index",
        legend=_legend("index", (0, "#34d39900"), (5, "#34d39940"), (20, "#4ade8099"),
                       (50, "#a3e635cc"), (80, "#a78bfae6")),
        coverage="Global, 1 degree grid.",
    ),
    _imagery_layer(
        "satellite_true_color", "Daily satellite image",
        "VIIRS true colour from NOAA-20, one mosaic per day.",
        LayerGroup.SATELLITE, max_zoom=9, coverage="Global in daylight.",
    ),
)  # fmt: skip


class LayerService:
    def __init__(self, http: httpx.AsyncClient, cache: Cache, sessions: SessionFactory) -> None:
        self._cache = cache
        self._sessions = sessions
        radar, lightning, gibs = (
            RainViewerProvider(http),
            NowCoastProvider(http),
            GibsProvider(http),
        )
        self._fetchers: dict[str, Callable[[], Awaitable[ImageryProduct]]] = {
            radar.layer_id: radar.product,
            lightning.layer_id: lightning.product,
            **{spec.layer_id: partial(gibs.product, spec) for spec in GIBS_PRODUCTS},
        }

    async def layers(self) -> LayersResponse:
        now = datetime.now(UTC)
        async with self._sessions() as session:
            rows = await EnvironmentRepository(session).imagery_products()
        stored = {r.layer_id: r for r in rows if now - r.ingested_at <= IMAGERY_MAX_AGE}

        async def resolve(definition: LayerDefinition) -> Layer:
            if definition.source is not LayerSource.IMAGERY:
                return Layer(**definition.model_dump(), available=True)
            if row := stored.get(definition.id):
                product = ImageryProduct.model_validate(row, from_attributes=True)
            else:
                try:
                    product = await self._fetch(definition.id)
                except ProviderError as exc:
                    reason = f"{exc.provider} is not responding."
                    return Layer(
                        **definition.model_dump(), available=False, unavailable_reason=reason
                    )
            return Layer(
                **definition.model_dump(),
                available=True,
                updated_at=product.frames[-1].time,
                frames=product.frames,
            )

        return LayersResponse(layers=list(await asyncio.gather(*map(resolve, LAYERS))))

    async def status(self) -> EnvironmentalStatus:
        async with self._sessions() as session:
            rows = await EnvironmentRepository(session).provider_statuses()
        return EnvironmentalStatus(
            providers=[
                ProviderStatus(
                    job=r.job,
                    provider=r.provider,
                    healthy=bool(
                        r.last_success_at
                        and (r.last_failure_at is None or r.last_success_at > r.last_failure_at)
                    ),
                    last_success_at=r.last_success_at,
                    last_failure_at=r.last_failure_at,
                    last_error=r.last_error,
                )
                for r in rows
            ]
        )

    async def _fetch(self, layer_id: str) -> ImageryProduct:
        """Ask the provider directly when the pipeline has nothing recent."""

        async def fetch() -> Any:
            return (await self._fetchers[layer_id]()).model_dump(mode="json")

        entry = await self._cache.get_or_fetch(f"imagery:{layer_id}", FALLBACK_TTL, fetch)
        return ImageryProduct.model_validate(entry.value)
