"""Application boundary for the shared message event stream."""

from __future__ import annotations

from collections.abc import AsyncIterator
from typing import Protocol


class MessageEventPublishPort(Protocol):
    """Publish-only capability required by message senders."""

    async def publish(
        self,
        user_id: int,
        *,
        event: str,
        data: dict[str, object],
    ) -> None: ...


class MessageEventPublisherPort(MessageEventPublishPort, Protocol):
    """Full publisher capabilities required by the shared event stream."""

    def stream_events(
        self,
        user_id: int,
        *,
        last_event_id: str | None = None,
    ) -> AsyncIterator[str]: ...

    async def shutdown(self) -> None: ...


class MessageEventStream:
    """Own the application-facing lifecycle of one shared event publisher."""

    def __init__(self, publisher: MessageEventPublisherPort) -> None:
        self._publisher = publisher

    @property
    def publisher(self) -> MessageEventPublisherPort:
        """Expose the wrapped publisher for composition-root identity checks."""
        return self._publisher

    async def publish(
        self,
        user_id: int,
        *,
        event: str,
        data: dict[str, object],
    ) -> None:
        """Publish one event without interpreting its business payload."""
        await self._publisher.publish(user_id, event=event, data=data)

    async def stream_events(
        self,
        user_id: int,
        *,
        last_event_id: str | None = None,
    ) -> AsyncIterator[str]:
        """Yield publisher events while preserving async-generator semantics."""
        async for event in self._publisher.stream_events(
            user_id,
            last_event_id=last_event_id,
        ):
            yield event

    async def shutdown(self) -> None:
        """Close the wrapped publisher resource."""
        await self._publisher.shutdown()


__all__ = [
    "MessageEventPublishPort",
    "MessageEventPublisherPort",
    "MessageEventStream",
]
