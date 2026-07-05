from fastapi import APIRouter

from app.api.dependencies import ServicesDep
from app.schemas.layers import EnvironmentalStatus, LayersResponse

router = APIRouter(prefix="/environmental", tags=["environmental"])


@router.get("/layers")
async def layers(services: ServicesDep) -> LayersResponse:
    """Every map layer with its provider, availability and time steps."""
    return await services.layers.layers()


@router.get("/status")
async def status(services: ServicesDep) -> EnvironmentalStatus:
    """Health of each ingestion job."""
    return await services.layers.status()
