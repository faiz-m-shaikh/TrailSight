"""Server-sent events: the assistant's answers and live pipeline updates."""

import logging
from collections.abc import AsyncIterator

from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse
from redis.exceptions import RedisError

from app.api.dependencies import ServicesDep
from app.messaging.notifications import subscribe
from app.schemas.assistant import ChatRequest, ErrorEvent

logger = logging.getLogger(__name__)
router = APIRouter()

SSE_HEADERS = {"Cache-Control": "no-cache", "X-Accel-Buffering": "no"}


def _sse(events: AsyncIterator[str]) -> StreamingResponse:
    return StreamingResponse(events, media_type="text/event-stream", headers=SSE_HEADERS)


@router.post("/assistant/chat", tags=["assistant"], response_class=StreamingResponse)
async def chat(services: ServicesDep, body: ChatRequest) -> StreamingResponse:
    """Streams `ChatEvent` objects: meta, then deltas, then done or error."""

    async def events() -> AsyncIterator[str]:
        try:
            async for event in services.assistant.chat(body):
                yield f"data: {event.model_dump_json()}\n\n"
        except Exception:
            # The 200 status is already sent, so the failure has to travel in the stream.
            logger.exception("assistant_failed")
            failure = ErrorEvent(message="The assistant ran into a problem. Please try again.")
            yield f"data: {failure.model_dump_json()}\n\n"

    return _sse(events())


@router.get("/stream/environmental", tags=["environmental"], response_class=StreamingResponse)
async def environmental(request: Request) -> StreamingResponse:
    """Announces newly stored data so that clients know what to refetch."""

    async def events() -> AsyncIterator[str]:
        yield "retry: 10000\n\n"
        try:
            async for notice in subscribe(request.app.state.redis):
                yield f"data: {notice.model_dump_json()}\n\n" if notice else ": keep-alive\n\n"
        except RedisError as exc:
            # Closing the stream makes EventSource reconnect after the retry interval.
            logger.warning("update_stream_closed", extra={"reason": str(exc)})

    return _sse(events())
