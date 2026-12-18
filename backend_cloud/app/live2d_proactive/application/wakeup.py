"""In-process wakeup signal for Live2D proactive workers on task enqueue."""

from __future__ import annotations

import asyncio


_WAITERS: set[asyncio.Event] = set()


def register_proactive_wakeup(event: asyncio.Event) -> None:
    _WAITERS.add(event)


def unregister_proactive_wakeup(event: asyncio.Event) -> None:
    _WAITERS.discard(event)


def notify_proactive_task_enqueued() -> None:
    for event in tuple(_WAITERS):
        event.set()
