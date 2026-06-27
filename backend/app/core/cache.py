"""Redis-backed cache with stale-on-error fallback.

Entries stay in Redis past their freshness window. When a provider fails, an expired entry
is returned flagged as stale, so callers can show old data honestly instead of nothing.
Redis itself is optional at runtime: if it is down, every lookup is a miss.
"""

import asyncio
import json
import logging
from collections.abc import Awaitable, Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any
from weakref import WeakValueDictionary

from redis.asyncio import Redis
from redis.exceptions import RedisError

from app.core.errors import ProviderError

logger = logging.getLogger(__name__)

STALE_RETENTION = timedelta(hours=12)


@dataclass(frozen=True)
class CacheEntry:
    value: Any
    fetched_at: datetime
    stale: bool


class Cache:
    def __init__(self, redis: Redis) -> None:
        self._redis = redis
        self._locks: WeakValueDictionary[str, asyncio.Lock] = WeakValueDictionary()

    async def get(self, key: str, ttl: timedelta) -> CacheEntry | None:
        return (await self.get_many([key], ttl))[0]

    async def get_many(self, keys: Sequence[str], ttl: timedelta) -> list[CacheEntry | None]:
        if not keys:
            return []
        try:
            raw = await self._redis.mget(keys)
        except RedisError as exc:
            logger.warning("cache_read_failed", extra={"reason": str(exc)})
            return [None] * len(keys)
        return [_decode(item, ttl) if item else None for item in raw]

    async def set(self, key: str, value: Any, ttl: timedelta) -> CacheEntry:
        return (await self.set_many({key: value}, ttl))[key]

    async def set_many(self, values: Mapping[str, Any], ttl: timedelta) -> dict[str, CacheEntry]:
        now = datetime.now(UTC)
        expiry = ttl + STALE_RETENTION
        try:
            async with self._redis.pipeline(transaction=False) as pipe:
                for key, value in values.items():
                    body = json.dumps({"fetched_at": now.isoformat(), "value": value})
                    pipe.set(key, body, ex=expiry)
                await pipe.execute()
        except RedisError as exc:
            logger.warning("cache_write_failed", extra={"reason": str(exc)})
        return {key: CacheEntry(value, now, stale=False) for key, value in values.items()}

    async def get_or_fetch(
        self, key: str, ttl: timedelta, fetch: Callable[[], Awaitable[Any]]
    ) -> CacheEntry:
        entry = await self.get(key, ttl)
        if entry and not entry.stale:
            return entry
        lock = self._locks.setdefault(key, asyncio.Lock())
        async with lock:
            # Another request may have refreshed the entry while this one waited.
            entry = await self.get(key, ttl)
            if entry and not entry.stale:
                return entry
            try:
                return await self.set(key, await fetch(), ttl)
            except ProviderError:
                if entry:
                    logger.warning("serving_stale", extra={"key": key})
                    return entry
                raise


def _decode(raw: bytes | str, ttl: timedelta) -> CacheEntry:
    body = json.loads(raw)
    fetched_at = datetime.fromisoformat(body["fetched_at"])
    return CacheEntry(body["value"], fetched_at, stale=datetime.now(UTC) - fetched_at > ttl)
