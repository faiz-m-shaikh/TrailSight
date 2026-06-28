"""Load the monitored destinations. Safe to run repeatedly: python -m app.workers.seed"""

import asyncio
import json
import logging
from importlib import resources

from app.core.config import get_settings
from app.core.logging import configure_logging
from app.database.session import create_engine, create_session_factory
from app.repositories.locations import LocationRepository

logger = logging.getLogger(__name__)


async def main() -> None:
    raw = resources.files("app").joinpath("data/destinations.json").read_text(encoding="utf-8")
    destinations = json.loads(raw)["destinations"]
    engine = create_engine(get_settings().database_url)
    async with create_session_factory(engine).begin() as session:
        await LocationRepository(session).set_monitored(destinations)
    await engine.dispose()
    logger.info("destinations_seeded", extra={"count": len(destinations)})


if __name__ == "__main__":
    configure_logging(get_settings().log_level)
    asyncio.run(main())
