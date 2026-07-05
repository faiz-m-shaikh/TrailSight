"""Create the Kafka topics. Safe to run repeatedly: python -m app.messaging.topics"""

import asyncio
import logging

from aiokafka.admin import AIOKafkaAdminClient, NewTopic

from app.core.config import get_settings
from app.core.logging import configure_logging
from app.messaging.events import DEAD_LETTER_TOPIC, Topic

logger = logging.getLogger(__name__)

HOUR_MS = 3_600_000
# PostgreSQL holds the durable copy. Kafka only needs enough history to replay an outage.
RETENTION_MS = 48 * HOUR_MS
DEAD_LETTER_RETENTION_MS = 14 * 24 * HOUR_MS

# Weather is keyed by location, so partitions let several processors share the load.
PARTITIONS = {Topic.WEATHER_CURRENT: 3, Topic.WEATHER_FORECASTS: 3}


async def ensure_topics(bootstrap_servers: str, prefix: str = "") -> None:
    admin = AIOKafkaAdminClient(bootstrap_servers=bootstrap_servers)
    await admin.start()
    try:
        existing = set(await admin.list_topics())
        wanted = [_topic(prefix + t.value, PARTITIONS.get(t, 1), RETENTION_MS) for t in Topic]
        wanted.append(_topic(prefix + DEAD_LETTER_TOPIC, 1, DEAD_LETTER_RETENTION_MS))
        missing = [t for t in wanted if t.name not in existing]
        if missing:
            await admin.create_topics(missing)
        logger.info("topics_ready", extra={"new_topics": [t.name for t in missing]})
    finally:
        await admin.close()


def _topic(name: str, partitions: int, retention_ms: int) -> NewTopic:
    return NewTopic(
        name=name,
        num_partitions=partitions,
        replication_factor=1,
        topic_configs={"retention.ms": str(retention_ms)},
    )


if __name__ == "__main__":
    settings = get_settings()
    configure_logging(settings.log_level)
    asyncio.run(ensure_topics(settings.kafka_bootstrap_servers, settings.kafka_topic_prefix))
