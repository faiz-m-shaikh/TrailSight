import logging
from collections.abc import AsyncIterator
from datetime import UTC, datetime

from app.core.errors import ProviderError
from app.schemas.assistant import (
    ChatEvent,
    ChatRequest,
    DeltaEvent,
    DoneEvent,
    ErrorEvent,
    MetaEvent,
)
from app.services.assistant import rules
from app.services.assistant.claude import ClaudeEngine
from app.services.assistant.grounding import GroundingService

logger = logging.getLogger(__name__)


class AssistantService:
    """Answers from the same grounded facts, through Claude when configured or fixed rules."""

    def __init__(self, grounding: GroundingService, claude: ClaudeEngine | None) -> None:
        self._grounding = grounding
        self._claude = claude

    async def chat(self, request: ChatRequest) -> AsyncIterator[ChatEvent]:
        facts = await self._grounding.gather(request, broad=self._claude is not None)
        now = datetime.now(UTC)
        if self._claude:
            yield MetaEvent(engine="claude", sources=facts.sources, generated_at=now)
            answered = False
            try:
                async for text in self._claude.stream(request, facts):
                    answered = True
                    yield DeltaEvent(text=text)
                yield DoneEvent()
                return
            except ProviderError as exc:
                logger.warning("assistant_fallback", extra={"reason": exc.reason})
                if answered:
                    yield ErrorEvent(message="The answer was interrupted. Please ask again.")
                    return
        # A second meta event tells the client that the engine changed.
        yield MetaEvent(engine="rules", sources=facts.sources, generated_at=now)
        yield DeltaEvent(text=rules.answer(facts))
        yield DoneEvent()
