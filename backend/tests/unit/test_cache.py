import asyncio
from datetime import timedelta

import pytest
from fakeredis import FakeAsyncRedis
from redis.exceptions import ConnectionError as RedisConnectionError

from app.core.cache import Cache
from app.core.errors import ProviderError

FRESH = timedelta(minutes=5)
EXPIRED = timedelta(0)


async def test_fresh_entry_is_reused(redis: FakeAsyncRedis) -> None:
    cache, calls = Cache(redis), 0

    async def fetch() -> int:
        nonlocal calls
        calls += 1
        return calls

    first = await cache.get_or_fetch("k", FRESH, fetch)
    second = await cache.get_or_fetch("k", FRESH, fetch)
    assert (first.value, second.value, calls) == (1, 1, 1)


async def test_concurrent_misses_fetch_once(redis: FakeAsyncRedis) -> None:
    cache, calls = Cache(redis), 0

    async def fetch() -> int:
        nonlocal calls
        calls += 1
        await asyncio.sleep(0.01)
        return calls

    await asyncio.gather(*(cache.get_or_fetch("k", FRESH, fetch) for _ in range(10)))
    assert calls == 1


async def test_expired_entry_is_served_as_stale_when_the_provider_fails(
    redis: FakeAsyncRedis,
) -> None:
    cache = Cache(redis)
    await cache.set("k", "old", FRESH)

    async def fail() -> str:
        raise ProviderError("Test", "down")

    entry = await cache.get_or_fetch("k", EXPIRED, fail)
    assert (entry.value, entry.stale) == ("old", True)
    with pytest.raises(ProviderError):
        await cache.get_or_fetch("missing", FRESH, fail)


async def test_redis_outage_falls_through_to_the_provider(
    redis: FakeAsyncRedis, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def broken(*_: object) -> None:
        raise RedisConnectionError("down")

    monkeypatch.setattr(redis, "mget", broken)

    async def fetch() -> str:
        return "live"

    assert (await Cache(redis).get_or_fetch("k", FRESH, fetch)).value == "live"
