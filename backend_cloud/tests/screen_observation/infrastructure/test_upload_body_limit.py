"""屏幕截图 multipart 解析前请求体限制合同。"""

from __future__ import annotations

import json
from collections import deque

import httpx
import pytest
from fastapi import FastAPI, File, UploadFile

from app.api.middleware.screen_observation_upload_limit import (
    SCREEN_OBSERVATION_MAX_REQUEST_BYTES,
    ScreenObservationUploadBodyLimitMiddleware,
)


def _scope(
    *,
    path: str = "/api/aichat/conversations/by-character/3/live2d/proactive-observe",
    method: str = "POST",
    content_length: int | None = None,
) -> dict[str, object]:
    headers: list[tuple[bytes, bytes]] = [(b"x-trace-id", b"trace-upload-limit")]
    if content_length is not None:
        headers.append((b"content-length", str(content_length).encode("ascii")))
    return {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": method,
        "scheme": "http",
        "path": path,
        "raw_path": path.encode("ascii"),
        "query_string": b"",
        "headers": headers,
        "client": ("127.0.0.1", 1234),
        "server": ("testserver", 80),
    }


async def _invoke(
    middleware: ScreenObservationUploadBodyLimitMiddleware,
    *,
    scope: dict[str, object],
    chunks: list[bytes],
) -> list[dict[str, object]]:
    messages = deque(
        {
            "type": "http.request",
            "body": chunk,
            "more_body": index < len(chunks) - 1,
        }
        for index, chunk in enumerate(chunks)
    )
    sent: list[dict[str, object]] = []

    async def receive() -> dict[str, object]:
        return messages.popleft() if messages else {
            "type": "http.request",
            "body": b"",
            "more_body": False,
        }

    async def send(message: dict[str, object]) -> None:
        sent.append(message)

    await middleware(scope, receive, send)
    return sent


def _response(sent: list[dict[str, object]]) -> tuple[int, dict[str, object]]:
    start = next(message for message in sent if message["type"] == "http.response.start")
    body = b"".join(
        message.get("body", b"")  # type: ignore[arg-type]
        for message in sent
        if message["type"] == "http.response.body"
    )
    return int(start["status"]), json.loads(body) if body else {}


@pytest.mark.asyncio
async def test_known_oversized_body_is_rejected_before_downstream_runs() -> None:
    downstream_calls = 0

    async def downstream(*_: object) -> None:
        nonlocal downstream_calls
        downstream_calls += 1

    middleware = ScreenObservationUploadBodyLimitMiddleware(
        downstream,  # type: ignore[arg-type]
        max_request_bytes=10,
    )
    sent = await _invoke(
        middleware,
        scope=_scope(content_length=11),
        chunks=[b"ignored"],
    )

    status, payload = _response(sent)
    assert status == 413
    assert payload["error"]["code"] == "SCREEN_OBSERVATION_REQUEST_TOO_LARGE"  # type: ignore[index]
    assert payload["meta"]["trace_id"] == "trace-upload-limit"  # type: ignore[index]
    assert downstream_calls == 0


@pytest.mark.asyncio
async def test_chunked_body_is_stopped_when_accumulated_bytes_exceed_limit() -> None:
    downstream_chunks: list[bytes] = []

    async def downstream(
        _: object,
        receive: object,
        send: object,
    ) -> None:
        while True:
            message = await receive()  # type: ignore[operator]
            downstream_chunks.append(message.get("body", b""))
            if not message.get("more_body", False):
                break
        await send({"type": "http.response.start", "status": 204, "headers": []})  # type: ignore[operator]
        await send({"type": "http.response.body", "body": b""})  # type: ignore[operator]

    middleware = ScreenObservationUploadBodyLimitMiddleware(
        downstream,  # type: ignore[arg-type]
        max_request_bytes=10,
    )
    sent = await _invoke(
        middleware,
        scope=_scope(),
        chunks=[b"123456", b"78901"],
    )

    status, payload = _response(sent)
    assert status == 413
    assert payload["error"]["code"] == "SCREEN_OBSERVATION_REQUEST_TOO_LARGE"  # type: ignore[index]
    assert downstream_chunks == [b"123456"]


@pytest.mark.asyncio
async def test_streaming_limit_interrupts_real_multipart_parser() -> None:
    app = FastAPI()
    app.add_middleware(
        ScreenObservationUploadBodyLimitMiddleware,
        max_request_bytes=96,
    )
    route_calls = 0

    @app.post("/api/aichat/conversations/by-character/3/live2d/proactive-observe")
    async def upload(file: UploadFile = File(...)) -> dict[str, bool]:
        nonlocal route_calls
        route_calls += 1
        return {"called": True}

    boundary = "p0-6-boundary"
    body = (
        f"--{boundary}\r\n"
        'Content-Disposition: form-data; name="file"; filename="screen.png"\r\n'
        "Content-Type: image/png\r\n\r\n"
    ).encode("ascii") + (b"x" * 128) + f"\r\n--{boundary}--\r\n".encode("ascii")

    async def stream_body():
        for offset in range(0, len(body), 32):
            yield body[offset : offset + 32]

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.post(
            "/api/aichat/conversations/by-character/3/live2d/proactive-observe",
            content=stream_body(),
            headers={
                "Content-Type": f"multipart/form-data; boundary={boundary}",
                "X-Trace-Id": "trace-stream-limit",
            },
        )

    assert response.status_code == 413
    assert response.json()["error"]["code"] == "SCREEN_OBSERVATION_REQUEST_TOO_LARGE"
    assert route_calls == 0


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("scope", "chunks"),
    (
        (_scope(content_length=10), [b"12345", b"67890"]),
        (_scope(path="/api/other", content_length=100), [b"x" * 100]),
        (_scope(method="GET", content_length=100), [b"x" * 100]),
    ),
)
async def test_allowed_or_unrelated_requests_pass_through(
    scope: dict[str, object],
    chunks: list[bytes],
) -> None:
    received = bytearray()

    async def downstream(
        _: object,
        receive: object,
        send: object,
    ) -> None:
        while True:
            message = await receive()  # type: ignore[operator]
            received.extend(message.get("body", b""))
            if not message.get("more_body", False):
                break
        await send({"type": "http.response.start", "status": 204, "headers": []})  # type: ignore[operator]
        await send({"type": "http.response.body", "body": b""})  # type: ignore[operator]

    middleware = ScreenObservationUploadBodyLimitMiddleware(
        downstream,  # type: ignore[arg-type]
        max_request_bytes=10,
    )
    sent = await _invoke(middleware, scope=scope, chunks=chunks)

    status, _ = _response(sent)
    assert status == 204
    assert received == b"".join(chunks)


def test_default_upload_limit_aligns_with_dual_frame_4mb_current_plus_2mb_anchor() -> None:
    assert SCREEN_OBSERVATION_MAX_REQUEST_BYTES == 6 * 1024 * 1024 + 128 * 1024
