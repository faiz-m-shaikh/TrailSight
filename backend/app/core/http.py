"""HTTP client for upstream providers: timeouts, bounded retries and error mapping."""

import asyncio
import random
from typing import Any

import httpx

from app.core.errors import ProviderError

RETRYABLE_STATUS = frozenset({429, 500, 502, 503, 504})
MAX_BACKOFF_SECONDS = 8.0


def create_http_client(user_agent: str) -> httpx.AsyncClient:
    return httpx.AsyncClient(
        headers={"User-Agent": user_agent},
        timeout=httpx.Timeout(15.0, connect=5.0),
        limits=httpx.Limits(max_connections=40),
        follow_redirects=True,
    )


class ProviderClient:
    """Requests on behalf of one named provider. Every failure surfaces as ProviderError."""

    def __init__(
        self,
        provider: str,
        http: httpx.AsyncClient,
        *,
        attempts: int = 3,
        backoff_seconds: float = 0.5,
    ) -> None:
        self.provider = provider
        self._http = http
        self._attempts = attempts
        self._backoff = backoff_seconds

    async def request(self, method: str, url: str, **kwargs: Any) -> httpx.Response:
        reason = "no attempts made"
        for attempt in range(self._attempts):
            retry_after: float | None = None
            try:
                response = await self._http.request(method, url, **kwargs)
                if response.is_success:
                    return response
                reason = f"HTTP {response.status_code}"
                if response.status_code not in RETRYABLE_STATUS:
                    break
                retry_after = _retry_after(response)
            except httpx.TimeoutException:
                reason = "timed out"
            except httpx.TransportError as exc:
                reason = f"network error ({type(exc).__name__})"
            if attempt + 1 < self._attempts:
                await asyncio.sleep(self._delay(attempt, retry_after))
        raise ProviderError(self.provider, reason)

    async def get_json(self, url: str, **kwargs: Any) -> Any:
        return self.decode_json(await self.request("GET", url, **kwargs))

    def decode_json(self, response: httpx.Response) -> Any:
        try:
            return response.json()
        except ValueError as exc:
            raise ProviderError(self.provider, "response was not valid JSON") from exc

    def _delay(self, attempt: int, retry_after: float | None) -> float:
        backoff = self._backoff * 2**attempt
        delay = max(backoff + random.uniform(0, backoff), retry_after or 0)
        return min(delay, MAX_BACKOFF_SECONDS)


def _retry_after(response: httpx.Response) -> float | None:
    try:
        return float(response.headers["Retry-After"])
    except (KeyError, ValueError):
        return None
