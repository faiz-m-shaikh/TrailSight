"""Fixtures backed by real services.

Set TEST_DATABASE_URL (a disposable database: its tables are emptied), TEST_REDIS_URL and
TEST_KAFKA_BOOTSTRAP_SERVERS. Tests are skipped when the service they need is not configured.
"""

import asyncio
import os
from collections.abc import AsyncIterator, Awaitable, Callable, Iterator
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from redis.asyncio import Redis
from sqlalchemy import text

from app.core.config import Settings
from app.database.session import SessionFactory, create_engine, create_session_factory
from app.models import Base
from app.repositories.locations import LocationRepository

BACKEND = Path(__file__).parents[2]


def required_env(name: str) -> str:
    value = os.environ.get(name)
    if not value:
        pytest.skip(f"{name} is not set")
    return value


def pytest_collection_modifyitems(items: list[pytest.Item]) -> None:
    for item in items:
        if "integration" in item.path.parts:
            item.add_marker(pytest.mark.integration)


@pytest.fixture(scope="session")
def database_url() -> Iterator[str]:
    url = required_env("TEST_DATABASE_URL")
    config = Config(str(BACKEND / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND / "migrations"))
    config.attributes["url"] = url
    command.upgrade(config, "head")
    yield url


@pytest.fixture
async def sessions(database_url: str) -> AsyncIterator[SessionFactory]:
    engine = create_engine(database_url)
    async with engine.begin() as connection:
        tables = ", ".join(Base.metadata.tables)
        await connection.execute(text(f"TRUNCATE {tables} RESTART IDENTITY CASCADE"))
    yield create_session_factory(engine)
    await engine.dispose()


@pytest.fixture
async def real_redis() -> AsyncIterator[Redis]:
    client = Redis.from_url(required_env("TEST_REDIS_URL"))
    await client.flushdb()
    yield client
    await client.aclose()


@pytest.fixture
def kafka_servers() -> str:
    return required_env("TEST_KAFKA_BOOTSTRAP_SERVERS")


@pytest.fixture
def settings(database_url: str) -> Settings:
    return Settings(
        database_url=database_url,
        redis_url=required_env("TEST_REDIS_URL"),
        anthropic_api_key=None,
        rate_limit_per_minute=1000,
    )


@pytest.fixture
async def rainier(sessions: SessionFactory) -> int:
    """A monitored destination. Returns its id."""
    destination = {
        "source_ref": "test:rainier",
        "name": "Mount Rainier",
        "kind": "mountain",
        "latitude": 46.85,
        "longitude": -121.76,
        "activities": ["hiking", "stargazing"],
    }
    async with sessions.begin() as session:
        repository = LocationRepository(session)
        await repository.set_monitored([destination])
        return (await repository.monitored())[0].id


async def eventually[T](check: Callable[[], Awaitable[T]]) -> T:
    """Poll an async condition until it is truthy, and return its value."""
    async with asyncio.timeout(15):
        while not (value := await check()):  # noqa: ASYNC110 - the condition lives in PostgreSQL
            await asyncio.sleep(0.05)
        return value
