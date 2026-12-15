from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
from typing import cast

from sqlalchemy.ext.asyncio import AsyncSession

from app.message.processor.history_summary import (
    SummaryHistoryTurn,
    SummaryInput,
    SummaryRunnerPort,
)
from app.message.processor.history_summary.documents import (
    conversation_summary_doc_from_payload,
    conversation_summary_doc_to_text,
)
from app.message.processor.history_summary.types import SummaryJSONObject
from app.crud.character import get_profile_by_character_id
from app.crud.conversation import get_conversation_by_id
from app.crud.merge_history import (
    count_uncompressed_completed_merge_histories_by_conversation,
    list_oldest_uncompressed_completed_merge_histories_by_conversation,
    mark_merge_histories_compressed,
)
from app.models.chat import MergeHistory
from app.models.memory import ConversationSummary
from app.memory.repository import MemoryRepository


@dataclass(slots=True)
class ConversationCompressionResult:
    compressed: bool
    compressed_turn_count: int = 0


class ConversationHistoryCompressor:
    """在历史轮次过多时，把旧 merge_history 压缩进 conversation_summaries。"""

    def __init__(
        self,
        *,
        summary_runner: SummaryRunnerPort,
        memory_repository: MemoryRepository | None = None,
        threshold_turns: int = 20,
        compress_turns: int = 10,
    ) -> None:
        """初始化摘要压缩执行器、记忆仓储和压缩阈值。"""
        self._summary_runner = summary_runner
        self._memory_repository = memory_repository or MemoryRepository()
        self._threshold_turns = max(1, int(threshold_turns))
        self._compress_turns = max(1, int(compress_turns))

    async def compress_if_needed(
        self,
        *,
        db: AsyncSession,
        conversation_id: int,
        character_id: int,
        user_id: int | None = None,
        trace_id: str | None = None,
    ) -> ConversationCompressionResult:
        """在未压缩历史轮次超过阈值时生成会话摘要。"""
        uncompressed_count = await count_uncompressed_completed_merge_histories_by_conversation(
            db=db,
            conversation_id=conversation_id,
        )
        if uncompressed_count <= self._threshold_turns:
            return ConversationCompressionResult(compressed=False)

        conversation = await get_conversation_by_id(db=db, conversation_id=conversation_id)
        if conversation is None or conversation.character_id != character_id:
            return ConversationCompressionResult(compressed=False)

        profile = await get_profile_by_character_id(db=db, character_id=character_id)
        if profile is None:
            return ConversationCompressionResult(compressed=False)

        histories = await list_oldest_uncompressed_completed_merge_histories_by_conversation(
            db=db,
            conversation_id=conversation_id,
            limit=self._compress_turns,
        )
        if not histories:
            return ConversationCompressionResult(compressed=False)

        existing_conversation_summary = await self._memory_repository.get_conversation_summary(
            db,
            conversation_id=conversation_id,
        )
        summary = await self._summary_runner.run(
            SummaryInput(
                conversation_summary=_summary_payload(existing_conversation_summary),
                histories=[_build_summary_turn(item) for item in histories],
                metadata={
                    "user_id": user_id,
                    "trace_id": trace_id,
                },
            )
        )
        if summary is None:
            return ConversationCompressionResult(compressed=False)

        summary_text = _summary_text(summary)
        if not summary_text:
            return ConversationCompressionResult(compressed=False)

        compressed_at = datetime.now(timezone.utc)
        compressed_count = await mark_merge_histories_compressed(
            db=db,
            merge_history_ids=[item.id for item in histories],
            compressed_at=compressed_at,
        )
        if compressed_count <= 0:
            return ConversationCompressionResult(compressed=False)

        summary_json = _summary_json(summary)
        await self._memory_repository.upsert_conversation_summary(
            db,
            conversation_id=conversation_id,
            user_id=user_id if user_id is not None else int(getattr(conversation, "user_id", 0) or 0),
            character_id=character_id,
            summary_text=summary_text,
            summary_json=summary_json,
            covered_message_ids=_covered_message_ids(histories),
            token_estimate=max(1, len(summary_text) // 4),
        )
        conversation.context_compressed_at = compressed_at
        await db.flush()
        return ConversationCompressionResult(
            compressed=compressed_count > 0,
            compressed_turn_count=compressed_count,
        )


def _build_summary_turn(item: MergeHistory) -> SummaryHistoryTurn:
    """将一条 merge_history 转换为摘要图输入轮次。"""
    return SummaryHistoryTurn(
        turn_index=item.turn_index,
        user_content=item.merged_user_content,
        assistant_content=item.assistant_content,
        created_at=item.created_at,
    )


def _summary_payload(summary: ConversationSummary | None) -> SummaryJSONObject | None:
    """将已有会话摘要转换为摘要图可继续压缩的输入。"""
    if summary is None:
        return None
    doc = conversation_summary_doc_from_payload(summary.summary_json)
    if doc is None or not doc.items:
        return None
    return {"text": conversation_summary_doc_to_text(doc), "json": doc.model_dump(mode="json")}


def _summary_text(value: SummaryJSONObject) -> str:
    """从摘要图输出中读取可持久化的摘要文本。"""
    text = value.get("text")
    return text.strip() if isinstance(text, str) else ""


def _summary_json(value: SummaryJSONObject) -> dict[str, object]:
    """从摘要图输出中读取并校验结构化摘要 JSON。"""
    doc = conversation_summary_doc_from_payload(value.get("json"))
    if doc is None:
        raise ValueError("conversation_summary.json must match ConversationSummaryDoc")
    return cast(dict[str, object], doc.model_dump(mode="json"))


def _covered_message_ids(histories: list[MergeHistory]) -> list[int]:
    """汇总本次压缩覆盖的用户消息 ID。"""
    covered: list[int] = []
    for item in histories:
        for message_id in getattr(item, "source_user_message_ids", None) or []:
            try:
                covered.append(int(message_id))
            except (TypeError, ValueError):
                continue
    return covered
