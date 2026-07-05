"""Consumer loop: at-least-once delivery made effectively-once by the event id table.

Offsets are committed only after a message is fully dealt with, meaning stored, recognised as
a duplicate, or written to the dead-letter topic. A crash in between redelivers the message,
and the duplicate check absorbs it.
"""

import asyncio
import json
import logging
from collections.abc import Awaitable, Callable
from enum import StrEnum

from aiokafka import AIOKafkaConsumer, AIOKafkaProducer, ConsumerRecord, TopicPartition
from pydantic import ValidationError
from sqlalchemy.exc import DataError, DBAPIError, IntegrityError

from app.messaging.events import DEAD_LETTER_TOPIC, Event, Payload, Topic, parse_event

logger = logging.getLogger(__name__)

CONSUMER_GROUP = "environmental-processor"
MAX_RETRY_DELAY_SECONDS = 30.0


class Outcome(StrEnum):
    STORED = "stored"
    DUPLICATE = "duplicate"
    DEAD_LETTERED = "dead_lettered"


Handler = Callable[[Event[Payload], str], Awaitable[Outcome]]


class EventConsumer:
    def __init__(
        self,
        bootstrap_servers: str,
        handler: Handler,
        *,
        topic_prefix: str = "",
        group_id: str = CONSUMER_GROUP,
    ) -> None:
        self._prefix = topic_prefix
        self._handler = handler
        self._consumer = AIOKafkaConsumer(
            *[topic_prefix + t.value for t in Topic],
            bootstrap_servers=bootstrap_servers,
            group_id=topic_prefix + group_id,
            enable_auto_commit=False,
            auto_offset_reset="earliest",
        )
        self._dead_letters = AIOKafkaProducer(
            bootstrap_servers=bootstrap_servers, enable_idempotence=True, compression_type="gzip"
        )

    async def start(self) -> None:
        await self._dead_letters.start()
        await self._consumer.start()

    async def stop(self) -> None:
        await self._consumer.stop()
        await self._dead_letters.stop()

    async def run(self) -> None:
        async for record in self._consumer:
            outcome = await self.process(record)
            partition = TopicPartition(record.topic, record.partition)
            await self._consumer.commit({partition: record.offset + 1})
            logger.info(
                "event_processed",
                extra={
                    "topic": record.topic,
                    "partition": record.partition,
                    "offset": record.offset,
                    "outcome": outcome,
                },
            )

    async def process(self, record: ConsumerRecord) -> Outcome:
        key = (record.key or b"").decode(errors="replace")
        try:
            event = parse_event(Topic(record.topic.removeprefix(self._prefix)), record.value or b"")
        except ValidationError as exc:
            return await self._dead_letter(record, f"invalid event: {_summarise(exc)}")

        delay = 1.0
        while True:
            try:
                return await self._handler(event, key)
            except (IntegrityError, DataError) as exc:
                # The data itself is unacceptable, for example a deleted location. Retrying
                # would block the partition for good.
                return await self._dead_letter(record, f"rejected by database: {exc.orig}")
            except (DBAPIError, OSError) as exc:
                logger.warning(
                    "event_retry", extra={"topic": record.topic, "reason": type(exc).__name__}
                )
                await asyncio.sleep(delay)
                delay = min(delay * 2, MAX_RETRY_DELAY_SECONDS)

    async def _dead_letter(self, record: ConsumerRecord, reason: str) -> Outcome:
        origin = {"topic": record.topic, "partition": record.partition, "offset": record.offset}
        logger.error("event_dead_lettered", extra={**origin, "reason": reason})
        await self._dead_letters.send_and_wait(
            self._prefix + DEAD_LETTER_TOPIC,
            value=record.value,
            key=record.key,
            headers=[
                ("reason", reason[:500].encode()),
                ("origin", json.dumps(origin).encode()),
            ],
        )
        return Outcome.DEAD_LETTERED


def _summarise(error: ValidationError) -> str:
    first = error.errors(include_url=False, include_input=False)[0]
    location = ".".join(map(str, first["loc"])) or "message"
    return f"{location}: {first['msg']} ({error.error_count()} issues)"
