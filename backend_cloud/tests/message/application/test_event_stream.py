from __future__ import annotations

import pytest

from app.message.application.event_stream import MessageEventStream


class FakePublisher:
    def __init__(self) -> None:
        self.publish_calls: list[tuple[int, str, dict[str, object]]] = []
        self.stream_calls: list[tuple[int, str | None]] = []
        self.shutdown_count = 0

    async def publish(
        self,
        user_id: int,
        *,
        event: str,
        data: dict[str, object],
    ) -> None:
        self.publish_calls.append((user_id, event, data))

    async def stream_events(self, user_id: int, *, last_event_id: str | None = None):
        self.stream_calls.append((user_id, last_event_id))
        yield "event: connected\ndata: {}\n\n"
        yield "event: heartbeat\ndata: {}\n\n"

    async def shutdown(self) -> None:
        self.shutdown_count += 1


@pytest.mark.asyncio
async def test_event_stream_delegates_publish_stream_and_shutdown() -> None:
    publisher = FakePublisher()
    event_stream = MessageEventStream(publisher)
    payload = {"request_id": "request-1"}

    await event_stream.publish(3, event="processing", data=payload)
    events = [
        event
        async for event in event_stream.stream_events(
            3,
            last_event_id="10-2",
        )
    ]
    await event_stream.shutdown()

    assert publisher.publish_calls == [(3, "processing", payload)]
    assert publisher.stream_calls == [(3, "10-2")]
    assert events == [
        "event: connected\ndata: {}\n\n",
        "event: heartbeat\ndata: {}\n\n",
    ]
    assert publisher.shutdown_count == 1
