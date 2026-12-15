"""LLM 原始输出审计记录的数据访问函数。"""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.debug import LLMRawOutput


async def create_llm_raw_output(
    db: AsyncSession,
    *,
    trace_id: str | None,
    user_id: int,
    character_id: int,
    conversation_id: int,
    raw_text: str,
    parsed_json: dict[str, object] | None,
    visible_text: str,
    response_type: str | None = None,
    response_metadata: dict[str, object] | None = None,
    additional_kwargs: dict[str, object] | None = None,
) -> LLMRawOutput:
    """保存模型原始输出与结构化解析结果。"""
    row = LLMRawOutput(
        trace_id=trace_id,
        user_id=user_id,
        character_id=character_id,
        conversation_id=conversation_id,
        raw_text=raw_text,
        parsed_json=parsed_json,
        visible_text=visible_text,
        response_type=response_type,
        response_metadata=response_metadata or {},
        additional_kwargs=additional_kwargs or {},
    )
    db.add(row)
    await db.flush()
    return row


async def get_llm_raw_output_by_trace_id(
    db: AsyncSession,
    *,
    trace_id: str,
    user_id: int | None = None,
) -> LLMRawOutput | None:
    """按 trace_id 查询最近一条 LLM 原始输出记录。"""
    stmt = (
        select(LLMRawOutput)
        .where(LLMRawOutput.trace_id == trace_id)
        .order_by(LLMRawOutput.created_at.desc(), LLMRawOutput.id.desc())
        .limit(1)
    )
    if user_id is not None:
        stmt = stmt.where(LLMRawOutput.user_id == user_id)
    result = await db.execute(stmt)
    return result.scalars().first()
