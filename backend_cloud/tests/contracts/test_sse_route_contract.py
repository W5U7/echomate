"""聊天 SSE HTTP 边界契约。"""

from __future__ import annotations

from types import SimpleNamespace

import pytest
from starlette.requests import Request

from app.api.v1 import chat_messages


@pytest.mark.parametrize(
    ("query_cursor", "header_cursor", "expected_cursor"),
    (
        ("query-cursor", "header-cursor", "query-cursor"),
        (None, "header-cursor", "header-cursor"),
        ("", "header-cursor", "header-cursor"),
        (None, None, None),
    ),
)
async def test_stream_message_events_preserves_media_headers_and_cursor_priority(
    monkeypatch: pytest.MonkeyPatch,
    query_cursor: str | None,
    header_cursor: str | None,
    expected_cursor: str | None,
) -> None:
    calls: list[tuple[int, str | None]] = []

    async def fake_stream_events(user_id: int, *, last_event_id: str | None = None):  # type: ignore[no-untyped-def]
        calls.append((user_id, last_event_id))
        yield "event: connected\ndata: {}\n\n"
        yield "event: processing\ndata: {\"step\": 1}\n\n"
        yield "event: reply_done\ndata: {\"step\": 2}\n\n"

    monkeypatch.setattr(chat_messages.chat_flow_service, "stream_events", fake_stream_events)
    request = Request(
        {
            "type": "http",
            "method": "GET",
            "path": "/api/aichat/events/stream",
            "headers": (
                [(b"last-event-id", header_cursor.encode())]
                if header_cursor is not None
                else []
            ),
            "query_string": b"",
            "scheme": "http",
            "server": ("testserver", 80),
            "client": ("testclient", 50000),
            "root_path": "",
        }
    )

    response = await chat_messages.stream_message_events(
        request,
        last_event_id=query_cursor,
        current_user=SimpleNamespace(id=2),  # type: ignore[arg-type]
    )
    assert calls == []

    chunks = [chunk async for chunk in response.body_iterator]

    assert chunks == [
        "event: connected\ndata: {}\n\n",
        "event: processing\ndata: {\"step\": 1}\n\n",
        "event: reply_done\ndata: {\"step\": 2}\n\n",
    ]
    assert calls == [(2, expected_cursor)]
    assert response.status_code == 200
    assert response.media_type == "text/event-stream"
    assert response.headers["cache-control"] == "no-cache"
    assert response.headers["connection"] == "keep-alive"
    assert response.headers["x-accel-buffering"] == "no"
    assert response.headers["content-type"] == "text/event-stream; charset=utf-8"
