from typing import Annotated

from fastapi import APIRouter, Query

from app.api.dependencies import ServicesDep
from app.schemas.recommendations import RecommendationRequest, RecommendationResponse

router = APIRouter(prefix="/recommendations", tags=["recommendations"])


@router.get("")
async def recommend(
    services: ServicesDep, request: Annotated[RecommendationRequest, Query()]
) -> RecommendationResponse:
    """Monitored destinations near a starting point, ranked by forecast conditions."""
    return await services.recommendations.recommend(request)
