"""屏幕截图 multipart 请求在 API 框架解析前的总量保护。"""

from __future__ import annotations

import re
from collections.abc import Awaitable, Callable
from typing import Any, TypeAlias

from fastapi.responses import JSONResponse

from app.api.response import error_response
from app.core.trace_ids import normalize_trace_id
from app.screen_observation.public import SCREEN_OBSERVATION_MAX_BYTES


SCREEN_OBSERVATION_MULTIPART_OVERHEAD_BYTES = 64 * 1024
SCREEN_OBSERVATION_MAX_REQUEST_BYTES = (
    SCREEN_OBSERVATION_MAX_BYTES + SCREEN_OBSERVATION_MULTIPART_OVERHEAD_BYTES
)

_UPLOAD_PATH = re.compile(
    r"^/api/aichat/conversations/by-character/[^/]+/screen-observations/?$"
)

ASGIScope: TypeAlias = dict[str, Any]
ASGIMessage: TypeAlias = dict[str, Any]
ASGIReceive: TypeAlias = Callable[[], Awaitable[ASGIMessage]]
ASGISend: TypeAlias = Callable[[ASGIMessage], Awaitable[None]]
ASGIApp: TypeAlias = Callable[[ASGIScope, ASGIReceive, ASGISend], Awaitable[None]]


class _ScreenObservationBodyTooLarge(BaseException):
    """只在本中间件 receive 包装器与外层控制流之间传递。"""


class ScreenObservationUploadBodyLimitMiddleware:
    """在 FastAPI/Starlette 解析 multipart 前限制截图上传请求总字节数。"""

    def __init__(
        self,
        app: ASGIApp,
        *,
        max_request_bytes: int = SCREEN_OBSERVATION_MAX_REQUEST_BYTES,
    ) -> None:
        if max_request_bytes <= 0:
            raise ValueError("max_request_bytes must be positive")
        self.app = app
        self.max_request_bytes = max_request_bytes

    async def __call__(
        self,
        scope: ASGIScope,
        receive: ASGIReceive,
        send: ASGISend,
    ) -> None:
        if not _is_screen_observation_upload(scope):
            await self.app(scope, receive, send)
            return

        content_length = _content_length(scope)
        if content_length is not None and content_length > self.max_request_bytes:
            await _send_too_large(scope, receive, send)
            return

        received_bytes = 0
        response_started = False

        async def limited_receive() -> ASGIMessage:
            nonlocal received_bytes
            message = await receive()
            if message.get("type") == "http.request":
                body = message.get("body", b"")
                if isinstance(body, (bytes, bytearray, memoryview)):
                    received_bytes += len(body)
                if received_bytes > self.max_request_bytes:
                    raise _ScreenObservationBodyTooLarge
            return message

        async def tracking_send(message: ASGIMessage) -> None:
            nonlocal response_started
            if message.get("type") == "http.response.start":
                response_started = True
            await send(message)

        try:
            await self.app(scope, limited_receive, tracking_send)
        except _ScreenObservationBodyTooLarge:
            if response_started:
                raise RuntimeError(
                    "screen observation body exceeded limit after response start"
                ) from None
            await _send_too_large(scope, receive, send)


def _is_screen_observation_upload(scope: ASGIScope) -> bool:
    return bool(
        scope.get("type") == "http"
        and scope.get("method") == "POST"
        and _UPLOAD_PATH.fullmatch(str(scope.get("path", "")))
    )


def _content_length(scope: ASGIScope) -> int | None:
    for raw_name, raw_value in scope.get("headers", ()):  # type: ignore[misc]
        if raw_name.lower() != b"content-length":
            continue
        try:
            parsed = int(raw_value.decode("ascii"))
        except (UnicodeDecodeError, ValueError):
            return None
        return parsed if parsed >= 0 else None
    return None


def _request_trace_id(scope: ASGIScope) -> str:
    state = scope.get("state")
    if isinstance(state, dict):
        state_trace_id = state.get("trace_id")
        if isinstance(state_trace_id, str) and state_trace_id.strip():
            return normalize_trace_id(state_trace_id)
    for raw_name, raw_value in scope.get("headers", ()):  # type: ignore[misc]
        if raw_name.lower() == b"x-trace-id":
            return normalize_trace_id(raw_value.decode("ascii", errors="ignore"))
    return normalize_trace_id(None)


async def _send_too_large(
    scope: ASGIScope,
    receive: ASGIReceive,
    send: ASGISend,
) -> None:
    trace_id = _request_trace_id(scope)
    response = JSONResponse(
        status_code=413,
        content=error_response(
            "屏幕截图上传请求过大",
            code="SCREEN_OBSERVATION_REQUEST_TOO_LARGE",
            trace_id=trace_id,
        ),
        headers={"X-Trace-Id": trace_id},
    )
    await response(scope, receive, send)


__all__ = [
    "SCREEN_OBSERVATION_MAX_REQUEST_BYTES",
    "SCREEN_OBSERVATION_MULTIPART_OVERHEAD_BYTES",
    "ScreenObservationUploadBodyLimitMiddleware",
]
