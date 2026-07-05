from fastapi import APIRouter

from app.api.dependencies import Lat, Lon, ServicesDep
from app.schemas.aurora import AuroraOutlookResponse, OvationResponse, SpaceWeatherResponse

router = APIRouter(prefix="/aurora", tags=["aurora"])


@router.get("/current")
async def current(services: ServicesDep) -> SpaceWeatherResponse:
    """Kp index and solar wind."""
    return await services.aurora.space_weather()


@router.get("/forecast")
async def forecast(services: ServicesDep) -> OvationResponse:
    """NOAA's global OVATION grid."""
    return await services.aurora.ovation()


@router.get("/outlook")
async def outlook(services: ServicesDep, lat: Lat, lon: Lon) -> AuroraOutlookResponse:
    """Viewing potential for the coming night at one location."""
    return await services.aurora.outlook(lat, lon)
