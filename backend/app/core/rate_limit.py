"""Fixed-window request limits per client address, counted in Redis."""

import logging
import time
from collections.abc import Awaitable, Callable

from fastapi import Request, Response
from fastapi.responses import JSONResponse
from redis.exceptions import RedisError

from app.core.errors import error_body

logger = logging.getLogger(__name__)

WINDOW_SECONDS = 60
ASSISTANT_PREFIX = "/api/assistant"


async def rate_limit_middleware(
    request: Request, call_next: Callable[[Request], Awaitable[Response]]
) -> Response:
    if not request.url.path.startswith("/api/") or request.url.path == "/api/health":
        return await call_next(request)

    settings = request.app.state.settings
    is_assistant = request.url.path.startswith(ASSISTANT_PREFIX)
    limit = (
        settings.assistant_rate_limit_per_minute if is_assistant else settings.rate_limit_per_minute
    )
    client = request.client.host if request.client else "unknown"
    window = int(time.time()) // WINDOW_SECONDS
    key = f"ratelimit:{'assistant' if is_assistant else 'api'}:{client}:{window}"
    try:
        redis = request.app.state.redis
        count = await redis.incr(key)
        if count == 1:
            await redis.expire(key, WINDOW_SECONDS)
    except RedisError as exc:
        logger.warning("rate_limit_skipped", extra={"reason": str(exc)})
        return await call_next(request)

    if count > limit:
        retry_after = WINDOW_SECONDS - int(time.time()) % WINDOW_SECONDS
        return JSONResponse(
            error_body("rate_limited", "Too many requests. Try again shortly."),
            status_code=429,
            headers={"Retry-After": str(retry_after)},
        )
    return await call_next(request)
