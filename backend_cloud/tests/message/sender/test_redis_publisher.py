from __future__ import annotations

import asyncio
import json

import pytest

from app.message.sender.publisher import SSEEventPublisher


def parse_sse(raw_event: str) -> dict[str, object]:
    parsed: dict[str, object] = {}
    for line in raw_event.strip().splitlines():
        if line.startswith("id: "):
            parsed["id"] = line.removeprefix("id: ")
        elif line.startswith("event: "):
            parsed["event"] = line.removeprefix("event: ")
        elif line.startswith("data: "):
            parsed["data"] = json.loads(line.removeprefix("data: "))
    return parsed


@pytest.mark.asyncio
async def test_publish_then_stream_receives_event(
    redis_sse_publisher: SSEEventPublisher,
) -> None:
    stream = redis_sse_publisher.stream_events(1)
    connected = parse_sse(await asyncio.wait_for(anext(stream), timeout=1))
    assert connected["event"] == "connected"

    event_task = asyncio.create_task(anext(stream))
    await redis_sse_publisher.publish(
        1,
        event="reply_chunk",
        data={"chunk_text": "你好", "chunk_index": 1},
    )
    event = parse_sse(await asyncio.wait_for(event_task, timeout=1))
    await stream.aclose()

    assert event["event"] == "reply_chunk"
    assert isinstance(event["id"], str)
    assert event["data"] == {"chunk_text": "你好", "chunk_index": 1}


@pytest.mark.asyncio
async def test_stream_preserves_event_order(
    redis_sse_publisher: SSEEventPublisher,
) -> None:
    stream = redis_sse_publisher.stream_events(1)
    await asyncio.wait_for(anext(stream), timeout=1)

    event_task = asyncio.create_task(anext(stream))
    await redis_sse_publisher.publish(1, event="processing", data={"step": 1})
    first = parse_sse(await asyncio.wait_for(event_task, timeout=1))

    event_task = asyncio.create_task(anext(stream))
    await redis_sse_publisher.publish(1, event="reply_chunk", data={"step": 2})
    second = parse_sse(await asyncio.wait_for(event_task, timeout=1))

    event_task = asyncio.create_task(anext(stream))
    await redis_sse_publisher.publish(1, event="reply_done", data={"step": 3})
    third = parse_sse(await asyncio.wait_for(event_task, timeout=1))
    await stream.aclose()

    assert [first["event"], second["event"], third["event"]] == [
        "processing",
        "reply_chunk",
        "reply_done",
    ]
    assert [first["data"], second["data"], third["data"]] == [
        {"step": 1},
        {"step": 2},
        {"step": 3},
    ]


@pytest.mark.asyncio
async def test_streams_are_isolated_by_user_id(
    redis_sse_publisher: SSEEventPublisher,
) -> None:
    stream = redis_sse_publisher.stream_events(1)
    await asyncio.wait_for(anext(stream), timeout=1)

    event_task = asyncio.create_task(anext(stream))
    await redis_sse_publisher.publish(2, event="reply_chunk", data={"user": 2})
    await redis_sse_publisher.publish(1, event="reply_chunk", data={"user": 1})
    event = parse_sse(await asyncio.wait_for(event_task, timeout=1))
    await stream.aclose()

    assert event["event"] == "reply_chunk"
    assert event["data"] == {"user": 1}


@pytest.mark.asyncio
async def test_stream_emits_heartbeat_when_no_event(
    redis_sse_publisher: SSEEventPublisher,
) -> None:
    stream = redis_sse_publisher.stream_events(1)
    await asyncio.wait_for(anext(stream), timeout=1)

    event = parse_sse(await asyncio.wait_for(anext(stream), timeout=1))
    await stream.aclose()

    assert event["event"] == "heartbeat"
    assert isinstance(event["data"], dict)
    assert isinstance(event["data"]["event_id"], str)
    assert isinstance(event["data"]["ts"], str)


@pytest.mark.asyncio
async def test_stream_does_not_replay_events_published_before_connection(
    redis_sse_publisher: SSEEventPublisher,
) -> None:
    await redis_sse_publisher.publish(1, event="reply_chunk", data={"old": True})

    stream = redis_sse_publisher.stream_events(1)
    await asyncio.wait_for(anext(stream), timeout=1)

    event_task = asyncio.create_task(anext(stream))
    await redis_sse_publisher.publish(1, event="reply_chunk", data={"new": True})
    event = parse_sse(await asyncio.wait_for(event_task, timeout=1))
    await stream.aclose()

    assert event["event"] == "reply_chunk"
    assert event["data"] == {"new": True}


@pytest.mark.asyncio
async def test_stream_resumes_after_last_event_id(
    redis_sse_publisher: SSEEventPublisher,
) -> None:
    await redis_sse_publisher.publish(1, event="reply_chunk", data={"old": True})

    first_stream = redis_sse_publisher.stream_events(1)
    connected = parse_sse(await asyncio.wait_for(anext(first_stream), timeout=1))
    await first_stream.aclose()

    await redis_sse_publisher.publish(1, event="reply_done", data={"new": True})

    resumed_stream = redis_sse_publisher.stream_events(1, last_event_id=str(connected["id"]))
    await asyncio.wait_for(anext(resumed_stream), timeout=1)
    event = parse_sse(await asyncio.wait_for(anext(resumed_stream), timeout=1))
    await resumed_stream.aclose()

    assert event["event"] == "reply_done"
    assert event["data"] == {"new": True}


@pytest.mark.asyncio
async def test_stream_emits_error_for_invalid_redis_payload(
    redis_sse_publisher: SSEEventPublisher,
) -> None:
    stream = redis_sse_publisher.stream_events(1)
    await asyncio.wait_for(anext(stream), timeout=1)

    event_task = asyncio.create_task(anext(stream))
    await redis_sse_publisher._redis.xadd(
        redis_sse_publisher._stream_key(1),
        fields={
            "event": "reply_chunk",
            "data": "{invalid-json",
        },
    )
    event = parse_sse(await asyncio.wait_for(event_task, timeout=1))
    await stream.aclose()

    assert event["event"] == "error"
    assert event["data"]["code"] == "INVALID_SSE_EVENT_PAYLOAD"
    assert event["data"]["raw_event"] == "reply_chunk"
    assert event["data"]["message"] == "SSE stream data is invalid JSON"
