from __future__ import annotations

from datetime import datetime, timezone
from uuid import uuid4

from app.core.errors import ValidationError
from app.contracts.message import InboundUserMessageCommand


class InboundMessageFactory:
    """把 HTTP 输入转换成后续链路统一使用的入站消息命令。"""

    def create(
        self,
        *,
        user_id: int,
        character_id: int,
        conversation_id: int | None,
        raw_text: str,
        trace_id: str | None,
    ) -> InboundUserMessageCommand:
        """校验并标准化用户输入，同时生成 request_id 和接收时间。"""
        normalized_text = raw_text.strip()
        if not normalized_text:
            raise ValidationError("消息不能为空", code="EMPTY_MESSAGE")

        return InboundUserMessageCommand(
            user_id=user_id,
            character_id=character_id,
            conversation_id=conversation_id,
            user_message_id=None,
            raw_text=raw_text,
            normalized_text=normalized_text,
            request_id=uuid4().hex,
            trace_id=trace_id,
            received_at=datetime.now(timezone.utc),
        )
