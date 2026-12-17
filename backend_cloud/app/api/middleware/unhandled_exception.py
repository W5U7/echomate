"""Convert otherwise-unhandled HTTP exceptions into readable API responses.

This middleware must be installed *inside* ``CORSMiddleware``. Starlette's
outer ``ServerErrorMiddleware`` generates 500 responses outside the regular
middleware stack, which means those responses otherwise miss CORS headers.
"""

from __future__ import annotations

import logging
import re
from collections.abc import Awaitable, Callable
from typing import Any, TypeAlias

from fastapi.responses import JSONResponse

from app.api.response import error_response
from app.core.trace_ids import normalize_trace_id


logger = logging.getLogger(__name__)

_SCREEN_OBSERVATION_UPLOAD_PATH = re.compile(
    r"^/api/aichat/conversations/by-character/[^/]+/(?:live2d/proactive-observe|screen-observations)/?$"
)

ASGIScope: TypeAlias = dict[str, Any]
ASGIMessage: TypeAlias = dict[str, Any]
ASGIReceive: TypeAlias = Callable[[], Awaitable[ASGIMessage]]
ASGISend: TypeAlias = Callable[[ASGIMessage], Awaitable[None]]
ASGIApp: TypeAlias = Callable[[ASGIScope, ASGIReceive, ASGISend], Awaitable[None]]


class UnhandledHttpExceptionMiddleware:
    """Return the standard 500 envelope before the response leaves CORS."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(
        self,
        scope: ASGIScope,
        receive: ASGIReceive,
        send: ASGISend,
    ) -> None:
        if scope.get("type") != "http":
            await self.app(scope, receive, send)
            return

        response_started = False

        async def tracking_send(message: ASGIMessage) -> None:
            nonlocal response_started
            if message.get("type") == "http.response.start":
                response_started = True
            await send(message)

        try:
            await self.app(scope, receive, tracking_send)
        except Exception as exc:
            if response_started:
                raise

            trace_id = _scope_trace_id(scope)
            _log_unhandled_http_exception(scope, trace_id=trace_id, exc=exc)
            response = JSONResponse(
                status_code=500,
                content=error_response(
                    "Internal server error",
                    code="INTERNAL_SERVER_ERROR",
                    trace_id=trace_id,
                ),
                headers={"X-Trace-Id": trace_id},
            )
            await response(scope, receive, send)


def _scope_trace_id(scope: ASGIScope) -> str:
    state = scope.get("state")
    if isinstance(state, dict):
        candidate = state.get("trace_id")
        if isinstance(candidate, str) and candidate.strip():
            return normalize_trace_id(candidate)

    for raw_name, raw_value in scope.get("headers", ()):
        if raw_name.lower() == b"x-trace-id":
            return normalize_trace_id(raw_value.decode("ascii", errors="ignore"))
    return normalize_trace_id(None)


def _log_unhandled_http_exception(
    scope: ASGIScope,
    *,
    trace_id: str,
    exc: Exception,
) -> None:
    method = str(scope.get("method", "UNKNOWN"))
    path = str(scope.get("path", ""))
    exception_type = type(exc).__name__
    if method == "POST" and _SCREEN_OBSERVATION_UPLOAD_PATH.fullmatch(path):
        # Upload exceptions can contain window titles, source paths or multipart
        # details. Keep this boundary log deliberately metadata-only.
        logger.error(
            "screen_observation_upload_http_failed "
            "trace_id=%s stage=request_dispatch exception_type=%s",
            trace_id,
            exception_type,
        )
        return

    logger.exception(
        "unhandled_http_exception trace_id=%s method=%s path=%s exception_type=%s",
        trace_id,
        method,
        path,
        exception_type,
        exc_info=exc,
    )


__all__ = ["UnhandledHttpExceptionMiddleware"]
