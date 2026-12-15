"""Prompt 组装审计报告的数据访问函数。"""

from __future__ import annotations

from dataclasses import asdict

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.contracts.prompting import PromptAssemblyReport
from app.models.chat import Conversation
from app.models.debug import PromptAssemblyReportRecord
from app.models.enums import ConversationChannel


async def create_prompt_assembly_report(
    db: AsyncSession,
    *,
    report: PromptAssemblyReport,
    input_message_id: int | None = None,
    total_output_tokens: int | None = None,
) -> PromptAssemblyReportRecord:
    """保存本轮 prompt 组装报告。"""
    row = PromptAssemblyReportRecord(
        trace_id=report.trace_id,
        user_id=report.user_id,
        character_id=report.character_id,
        conversation_id=report.conversation_id,
        input_message_id=input_message_id,
        model_name=report.model_name,
        total_input_tokens=report.total_input_tokens,
        total_output_tokens=total_output_tokens,
        prompt_messages=report.prompt_messages,
        included_blocks=[asdict(item) for item in report.included_blocks],
        included_memory_ids=[_asdict_without_none(item) for item in report.included_memory_refs],
        included_lorebook_refs=[_asdict_without_none(item) for item in report.included_lorebook_refs],
        recent_history_count=report.recent_history_count,
    )
    db.add(row)
    await db.flush()
    return row


async def get_prompt_assembly_report_by_trace_id(
    db: AsyncSession,
    *,
    trace_id: str,
    user_id: int | None = None,
) -> PromptAssemblyReportRecord | None:
    """按 trace_id 查询最近一条 prompt 组装报告。"""
    stmt = (
        select(PromptAssemblyReportRecord)
        .where(PromptAssemblyReportRecord.trace_id == trace_id)
        .order_by(PromptAssemblyReportRecord.created_at.desc(), PromptAssemblyReportRecord.id.desc())
        .limit(1)
    )
    if user_id is not None:
        stmt = stmt.where(PromptAssemblyReportRecord.user_id == user_id)
    result = await db.execute(stmt)
    return result.scalars().first()


async def list_prompt_assembly_reports(
    db: AsyncSession,
    *,
    user_id: int,
    character_id: int,
    limit: int = 20,
    channel: ConversationChannel = ConversationChannel.CHAT,
) -> list[PromptAssemblyReportRecord]:
    """查询某个用户与角色最近的 prompt 调试报告列表。"""
    stmt = (
        select(PromptAssemblyReportRecord)
        .join(Conversation, PromptAssemblyReportRecord.conversation_id == Conversation.id)
        .where(
            PromptAssemblyReportRecord.user_id == user_id,
            PromptAssemblyReportRecord.character_id == character_id,
            Conversation.channel == channel.value,
        )
        .order_by(PromptAssemblyReportRecord.created_at.desc(), PromptAssemblyReportRecord.id.desc())
        .limit(min(max(1, int(limit)), 100))
    )
    result = await db.execute(stmt)
    return list(result.scalars().all())


def _asdict_without_none(value: object) -> dict[str, object]:
    """把 dataclass 转为字典，并移除值为 None 的字段。"""
    return {key: item for key, item in asdict(value).items() if item is not None}
