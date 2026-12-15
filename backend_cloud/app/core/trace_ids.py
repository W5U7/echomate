"""Shared trace ID normalization policy."""

from __future__ import annotations

from uuid import uuid4


TRACE_ID_MAX_LENGTH = 64


def normalize_trace_id(value: object) -> str:
    """Trim and bound caller-provided IDs, or create one when absent."""
    normalized = value.strip() if isinstance(value, str) else ""
    return normalized[:TRACE_ID_MAX_LENGTH] if normalized else str(uuid4())


__all__ = ["TRACE_ID_MAX_LENGTH", "normalize_trace_id"]
