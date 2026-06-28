"""Shared process plumbing for the workers."""

import asyncio
import signal
from collections.abc import Awaitable, Callable


async def run_until_stopped(*tasks: Callable[[], Awaitable[None]]) -> None:
    """Run tasks until SIGINT or SIGTERM, or until one of them fails.

    A failed task ends the process so that its supervisor can restart it cleanly.
    """
    stop = asyncio.Event()
    loop = asyncio.get_running_loop()
    for name in (signal.SIGINT, signal.SIGTERM):
        loop.add_signal_handler(name, stop.set)

    running = [asyncio.ensure_future(task()) for task in tasks]
    stopping = asyncio.ensure_future(stop.wait())
    try:
        await asyncio.wait([*running, stopping], return_when=asyncio.FIRST_COMPLETED)
    finally:
        for task in (*running, stopping):
            task.cancel()
        results = await asyncio.gather(*running, return_exceptions=True)
    for result in results:
        if isinstance(result, Exception):
            raise result
