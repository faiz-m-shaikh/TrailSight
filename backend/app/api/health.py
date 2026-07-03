import asyncio
from collections.abc import Awaitable
from typing import Literal

from fastapi import APIRouter, Request, Response
from pydantic import BaseModel
from redis.exceptions import RedisError
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

router = APIRouter(tags=["health"])

CHECK_TIMEOUT_SECONDS = 2


class Health(BaseModel):
    status: Literal["ok", "degraded", "unavailable"]
    database: bool
    cache: bool


@router.get("/health")
async def health(request: Request, response: Response) -> Health:
    """The database is required. Without the cache the API still works, only slower."""

    async def database() -> None:
        async with request.app.state.sessions() as session:
            await session.execute(text("SELECT 1"))

    async def cache() -> None:
        await request.app.state.redis.ping()

    database_ok, cache_ok = await asyncio.gather(_passes(database()), _passes(cache()))
    if not database_ok:
        response.status_code = 503
    status: Literal["ok", "degraded", "unavailable"] = (
        "unavailable" if not database_ok else "ok" if cache_ok else "degraded"
    )
    return Health(status=status, database=database_ok, cache=cache_ok)


async def _passes(check: Awaitable[None]) -> bool:
    try:
        async with asyncio.timeout(CHECK_TIMEOUT_SECONDS):
            await check
    except (SQLAlchemyError, RedisError, OSError, TimeoutError):
        return False
    return True
