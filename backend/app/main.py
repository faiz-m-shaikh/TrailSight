from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import APIRouter, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from redis.asyncio import Redis

from app.api import (
    aurora,
    environmental,
    health,
    locations,
    recommendations,
    streams,
    trails,
    weather,
)
from app.core.config import Settings, get_settings
from app.core.errors import register_error_handlers
from app.core.http import create_http_client
from app.core.logging import configure_logging
from app.core.rate_limit import rate_limit_middleware
from app.database.session import create_engine, create_session_factory
from app.services.container import build_services


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    settings: Settings = app.state.settings
    engine = create_engine(settings.database_url)
    http = create_http_client(settings.http_user_agent)
    app.state.redis = Redis.from_url(settings.redis_url, socket_connect_timeout=2)
    app.state.sessions = create_session_factory(engine)
    app.state.services = build_services(settings, http, app.state.redis, app.state.sessions)
    yield
    if app.state.services.claude:
        await app.state.services.claude.close()
    await http.aclose()
    await app.state.redis.aclose()
    await engine.dispose()


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    configure_logging(settings.log_level)
    app = FastAPI(
        title="TrailSight API",
        version="0.1.0",
        description="Outdoor conditions, trails, aurora forecasts and recommendations.",
        lifespan=lifespan,
    )
    app.state.settings = settings
    register_error_handlers(app)
    app.middleware("http")(rate_limit_middleware)
    app.add_middleware(GZipMiddleware, minimum_size=1024)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_methods=["GET", "POST"],
        allow_headers=["Content-Type"],
    )
    api = APIRouter(prefix="/api")
    for module in (
        health,
        weather,
        aurora,
        trails,
        locations,
        recommendations,
        environmental,
        streams,
    ):
        api.include_router(module.router)
    app.include_router(api)
    return app
