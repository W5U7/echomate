"""Live2D 主动消息候选 ID 的共享纯函数。"""

from __future__ import annotations

import re
from uuid import uuid4

from app.core.errors import ValidationError


def normalize_candidate_id(candidate_id: str | None) -> str:
    """规范化候选 ID；缺失时生成服务端 ID，拒绝不安全的持久化字符。"""
    value = candidate_id.strip() if isinstance(candidate_id, str) else ""
    if not value:
        return uuid4().hex
    if len(value) > 64 or re.fullmatch(r"[A-Za-z0-9_-]+", value) is None:
        raise ValidationError(
            "Live2D proactive candidate_id is invalid",
            code="LIVE2D_CANDIDATE_ID_INVALID",
        )
    return value
