from typing import Annotated

from fastapi import APIRouter, HTTPException, Query

from app.algorithms.geo import BoundingBox
from app.api.dependencies import Lat, Lon, ServicesDep
from app.schemas.weather import CurrentWeatherResponse, ForecastResponse, WeatherGrid

router = APIRouter(prefix="/weather", tags=["weather"])

# A map that shows the antimeridian reports longitudes beyond 180 degrees.
UnwrappedLon = Annotated[float, Query(ge=-540, le=540)]


@router.get("/current")
async def current(services: ServicesDep, lat: Lat, lon: Lon) -> CurrentWeatherResponse:
    return await services.weather.current(lat, lon)


@router.get("/forecast")
async def forecast(services: ServicesDep, lat: Lat, lon: Lon) -> ForecastResponse:
    return await services.weather.forecast(lat, lon)


@router.get("/grid")
async def grid(
    services: ServicesDep, west: UnwrappedLon, south: Lat, east: UnwrappedLon, north: Lat
) -> WeatherGrid:
    """Hourly values on a lattice over the box, for drawing forecast layers."""
    if west >= east or south >= north:
        raise HTTPException(422, "The box must have west < east and south < north.")
    if east - west > 360:
        west, east = -180.0, 180.0
    return await services.weather.grid(BoundingBox(west, south, east, north))
