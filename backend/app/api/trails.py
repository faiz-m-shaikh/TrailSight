from datetime import date
from typing import Annotated

from fastapi import APIRouter, Query

from app.api.dependencies import Lat, Lon, ServicesDep
from app.repositories.trails import TrailFilters, TrailSort
from app.schemas.trails import Difficulty, TrailDetail, TrailSearchResponse, TrailWeatherResponse

router = APIRouter(prefix="/trails", tags=["trails"])


@router.get("/search")
async def search(
    services: ServicesDep,
    lat: Lat,
    lon: Lon,
    radius_m: Annotated[float, Query(ge=500, le=20_000)] = 8000,
    q: Annotated[str | None, Query(max_length=80)] = None,
    difficulty: Difficulty | None = None,
    min_length_m: Annotated[float | None, Query(ge=0)] = None,
    max_length_m: Annotated[float | None, Query(gt=0)] = None,
    sort: TrailSort = TrailSort.DISTANCE,
    limit: Annotated[int, Query(ge=1, le=100)] = 30,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> TrailSearchResponse:
    """Trails within a radius. The first search of an area can take a while."""
    filters = TrailFilters(q, difficulty, min_length_m, max_length_m)
    return await services.trails.search(
        lat, lon, radius_m, filters, sort=sort, limit=limit, offset=offset
    )


@router.get("/{trail_id}")
async def get(services: ServicesDep, trail_id: int) -> TrailDetail:
    return await services.trails.detail(trail_id)


@router.get("/{trail_id}/weather")
async def weather(
    services: ServicesDep, trail_id: int, day: date | None = None
) -> TrailWeatherResponse:
    return await services.trails.weather(trail_id, day)
