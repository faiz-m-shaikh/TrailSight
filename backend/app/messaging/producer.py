from aiokafka import AIOKafkaProducer
from pydantic import BaseModel

from app.messaging.events import Event


class EventPublisher:
    def __init__(self, bootstrap_servers: str, topic_prefix: str = "") -> None:
        self._prefix = topic_prefix
        self._producer = AIOKafkaProducer(
            bootstrap_servers=bootstrap_servers,
            # Idempotence implies acks=all and stops retries from duplicating messages.
            enable_idempotence=True,
            compression_type="gzip",
            max_request_size=2_000_000,
        )

    async def start(self) -> None:
        await self._producer.start()

    async def stop(self) -> None:
        await self._producer.stop()

    async def publish[P: BaseModel](self, key: str, event: Event[P]) -> None:
        """Events that share a key stay in order on one partition."""
        await self._producer.send_and_wait(
            self._prefix + event.event_type.value,
            value=event.model_dump_json().encode(),
            key=key.encode(),
        )
