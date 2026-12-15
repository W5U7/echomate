"""Shared serialization helpers for Debug API responses."""

from __future__ import annotations

from datetime import datetime


def _isoformat(value: datetime | None) -> str | None:
    """将可空时间转换为 ISO 字符串。"""
    return value.isoformat() if value is not None else None


def _normalize_mapping(value: object) -> dict[str, object]:
    """把未知对象规范化为字典。"""
    return value if isinstance(value, dict) else {}


__all__ = ["_isoformat", "_normalize_mapping"]
