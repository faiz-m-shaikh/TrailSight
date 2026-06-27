"""Daily call budget per provider, shared by the API and the workers through Redis."""

import logging
from datetime import UTC, datetime

from redis.asyncio import Redis
from redis.exceptions import RedisError

from app.core.errors import ProviderError

logger = logging.getLogger(__name__)

KEY_LIFETIME_SECONDS = 2 * 24 * 3600


class DailyBudget:
    def __init__(self, redis: Redis, limit: int) -> None:
        self._redis = redis
        self._limit = limit

    async def spend(self, provider: str, calls: int) -> None:
        key = f"budget:{provider}:{datetime.now(UTC):%Y-%m-%d}"
        try:
            used = await self._redis.incrby(key, calls)
            await self._redis.expire(key, KEY_LIFETIME_SECONDS)
            if used > self._limit:
                await self._redis.decrby(key, calls)
                raise ProviderError(provider, "daily request budget is used up")
        except RedisError as exc:
            logger.warning("budget_not_tracked", extra={"reason": str(exc)})
