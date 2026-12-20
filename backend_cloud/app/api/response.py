from __future__ import annotations

from contextvars import ContextVar, Token
from typing import Generic, Literal, TypeVar, TypedDict

T = TypeVar("T")
_response_trace_id: ContextVar[str | None] = ContextVar("response_trace_id", default=None)


class ResponseMeta(TypedDict):
    trace_id: str | None


class SuccessBody(TypedDict, Generic[T]):
    success: Literal[True]
    message: str
    data: T
    meta: ResponseMeta


class ErrorInfo(TypedDict):
    code: str
    details: object | None


class ErrorBody(TypedDict):
    success: Literal[False]
    message: str
    error: ErrorInfo
    meta: ResponseMeta


def success_response(
    data: T,
    message: str = "success",
    *,
    trace_id: str | None = None,
) -> SuccessBody[T]:
    return {
        "success": True,
        "message": message,
        "data": data,
        "meta": {
            "trace_id": trace_id if trace_id is not None else _response_trace_id.get(),
        },
    }


def error_response(
    message: str,
    *,
    code: str,
    details: object | None = None,
    trace_id: str | None = None,
) -> ErrorBody:
    return {
        "success": False,
        "message": message,
        "error": {
            "code": code,
            "details": details,
        },
        "meta": {
            "trace_id": trace_id if trace_id is not None else _response_trace_id.get(),
        },
    }


def set_response_trace_id(trace_id: str) -> Token[str | None]:
    return _response_trace_id.set(trace_id)


def reset_response_trace_id(token: Token[str | None]) -> None:
    _response_trace_id.reset(token)
