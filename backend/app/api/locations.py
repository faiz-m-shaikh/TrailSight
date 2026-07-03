from typing import Annotated

from fastapi import APIRouter, Query

from app.api.dependencies import Lat, Lon, ServicesDep
from app.schemas.locations import ElevationResponse, Feature, Location, LocationSearchResponse

router = APIRouter(prefix="/locations", tags=["locations"])


@router.get("/search")
async def search(
    services: ServicesDep,
    q: Annotated[str, Query(min_length=2, max_length=120)],
    limit: Annotated[int, Query(ge=1, le=10)] = 8,
) -> LocationSearchResponse:
    return await services.locations.search(q, limit)


@router.get("/nearby")
async def nearby(
    services: ServicesDep,
    lat: Lat,
    lon: Lon,
    radius_m: Annotated[float, Query(gt=0, le=20_000)] = 8000,
    kind: Annotated[list[str] | None, Query(max_length=8)] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 30,
) -> list[Feature]:
    """Peaks, lakes, trailheads and other mapped features around a point."""
    return await services.trails.nearby_features(lat, lon, radius_m, kind or [], limit)


@router.get("/elevation")
async def elevation(services: ServicesDep, lat: Lat, lon: Lon) -> ElevationResponse:
    values, source = await services.elevation.elevations([(lon, lat)])
    return ElevationResponse(
        latitude=lat, longitude=lon, elevation_m=round(values[0], 1), source=source
    )


@router.get("/{location_id}")
async def get(services: ServicesDep, location_id: int) -> Location:
    return await services.locations.get(location_id)
