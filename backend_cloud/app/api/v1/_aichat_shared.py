"""Shared dependencies and request helpers for AI chat HTTP routes."""

from __future__ import annotations

from fastapi import Request

from app.core.errors import AppError
from app.services.chat_flow_service import chat_flow_service


def _request_trace_id(request: Request) -> str:
    """从请求状态中读取已注入的 trace_id。"""
    value = request.state.trace_id
    if not isinstance(value, str) or not value.strip():
        raise AppError("Request trace_id is missing", code="REQUEST_TRACE_ID_MISSING", status_code=500)
    return value.strip()[:64]


__all__ = ["_request_trace_id", "chat_flow_service"]
