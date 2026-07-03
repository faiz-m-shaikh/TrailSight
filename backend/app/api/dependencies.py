from typing import Annotated

from fastapi import Depends, Query, Request

from app.schemas.common import Latitude, Longitude
from app.services.container import Services


def get_services(request: Request) -> Services:
    services: Services = request.app.state.services
    return services


ServicesDep = Annotated[Services, Depends(get_services)]
Lat = Annotated[Latitude, Query(description="Degrees north.")]
Lon = Annotated[Longitude, Query(description="Degrees east.")]
