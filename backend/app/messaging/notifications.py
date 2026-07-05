"""Fan-out from the processor to every API instance, over Redis pub/sub.

Sent only after the database commit, so a browser that refetches sees the new data. Delivery
is best effort: a missed message only delays the update until the next refetch.
"""

import logging
from collections.abc import AsyncIterator
from datetime import datetime

from pydantic import BaseModel
from redis.asyncio import Redis
from redis.exceptions import RedisError

from app.messaging.events import Topic

logger = logging.getLogger(__name__)

CHANNEL = "environmental-updates"
POLL_SECONDS = 15.0


class UpdateNotice(BaseModel):
    topic: Topic
    key: str
    observed_at: datetime


async def publish_notice(redis: Redis, notice: UpdateNotice) -> None:
    try:
        await redis.publish(CHANNEL, notice.model_dump_json())
    except RedisError as exc:
        logger.warning("notice_not_sent", extra={"reason": str(exc)})


async def subscribe(redis: Redis) -> AsyncIterator[UpdateNotice | None]:
    """Yields notices as they arrive, and None on idle so callers can send a keep-alive."""
    async with redis.pubsub(ignore_subscribe_messages=True) as pubsub:
        await pubsub.subscribe(CHANNEL)
        while True:
            message = await pubsub.get_message(timeout=POLL_SECONDS)
            yield UpdateNotice.model_validate_json(message["data"]) if message else None
