"""Shared access policy for Debug API endpoints."""

from app.core.config import settings
from app.core.errors import ForbiddenError


def _ensure_debug_enabled() -> None:
    """阻止生产环境访问 Debug 接口。"""
    if settings.ENV.lower() == "production":
        raise ForbiddenError(
            "Debug endpoints are disabled in production",
            code="DEBUG_DISABLED",
        )


__all__ = ["_ensure_debug_enabled", "settings"]
