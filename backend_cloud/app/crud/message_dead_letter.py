from __future__ import annotations

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.chat import MessageDeadLetter
from app.models.enums import MessageDeadLetterStatus


async def create_message_dead_letter(
    db: AsyncSession,
    *,
    user_id: int,
    character_id: int,
    conversation_id: int,
    request_ids: list[str],
    source_user_message_ids: list[int],
    merged_text: str,
    trace_id: str | None,
    retry_count: int,
    error_message: str,
    status: MessageDeadLetterStatus = MessageDeadLetterStatus.PENDING,
) -> MessageDeadLetter:
    row = MessageDeadLetter(
        user_id=user_id,
        character_id=character_id,
        conversation_id=conversation_id,
        request_ids=request_ids,
        source_user_message_ids=source_user_message_ids,
        merged_text=merged_text,
        trace_id=trace_id,
        retry_count=retry_count,
        error_message=error_message,
        status=status,
    )
    db.add(row)
    await db.flush()
    return row
