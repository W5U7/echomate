from __future__ import annotations

from collections.abc import Callable
from contextlib import AbstractAsyncContextManager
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

    async def compress_if_needed_with_short_transactions(
        self,
        *,
        session_factory: Callable[[], AbstractAsyncContextManager[AsyncSession]],
        conversation_id: int,
        character_id: int,
        user_id: int | None = None,
        trace_id: str | None = None,
    ) -> ConversationCompressionResult:
        """三段式短事务压缩：短读 → 0 DB 连接调用摘要 LLM → 短写并提交。"""
        async with session_factory() as read_db:
            prepared = await self._load_compression_input(
                db=read_db,
                conversation_id=conversation_id,
                character_id=character_id,
                user_id=user_id,
                trace_id=trace_id,
            )
        if prepared is None:
            return ConversationCompressionResult(compressed=False)

        summary = await self._summary_runner.run(prepared.summary_input)
        if summary is None:
            return ConversationCompressionResult(compressed=False)
        summary_doc = conversation_summary_doc_from_payload(summary.get("json"))
        if summary_doc is None:
            return ConversationCompressionResult(compressed=False)

        async with session_factory() as write_db:
            try:
                result = await self._persist_compression_result(
                    db=write_db,
                    conversation_id=conversation_id,
                    character_id=character_id,
                    effective_user_id=prepared.effective_user_id,
                    history_ids=prepared.history_ids,
                    covered_message_ids=prepared.covered_message_ids,
                    summary=summary,
                    summary_doc=summary_doc,
                )
                if result.compressed:
                    await write_db.commit()
                return result
            except Exception:
                await write_db.rollback()
                raise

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
        prepared = await self._load_compression_input(
            db=db,
            conversation_id=conversation_id,
            character_id=character_id,
            user_id=user_id,
            trace_id=trace_id,
        )
        if prepared is None:
            return ConversationCompressionResult(compressed=False)

        summary = await self._summary_runner.run(prepared.summary_input)
        if summary is None:
            return ConversationCompressionResult(compressed=False)
        summary_doc = conversation_summary_doc_from_payload(summary.get("json"))
        if summary_doc is None:
            return ConversationCompressionResult(compressed=False)

        return await self._persist_compression_result(
            db=db,
            conversation_id=conversation_id,
            character_id=character_id,
            effective_user_id=prepared.effective_user_id,
            history_ids=prepared.history_ids,
            covered_message_ids=prepared.covered_message_ids,
            summary=summary,
            summary_doc=summary_doc,
            conversation=prepared.conversation,
        )

    async def _load_compression_input(
        self,
        *,
        db: AsyncSession,
        conversation_id: int,
        character_id: int,
        user_id: int | None,
        trace_id: str | None,
    ) -> _PreparedCompression | None:
        uncompressed_count = await count_uncompressed_completed_merge_histories_by_conversation(
            db=db,
            conversation_id=conversation_id,
        )
        if uncompressed_count <= self._threshold_turns:
            return None

        conversation = await get_conversation_by_id(db=db, conversation_id=conversation_id)
        if conversation is None or conversation.character_id != character_id:
            return None

        profile = await get_profile_by_character_id(db=db, character_id=character_id)
        if profile is None:
            return None

        histories = await list_oldest_uncompressed_completed_merge_histories_by_conversation(
            db=db,
            conversation_id=conversation_id,
            limit=self._compress_turns,
        )
        if not histories:
            return None

        existing_conversation_summary = await self._memory_repository.get_conversation_summary(
            db,
            conversation_id=conversation_id,
        )
        return _PreparedCompression(
            conversation=conversation,
            effective_user_id=(
                user_id if user_id is not None else int(getattr(conversation, "user_id", 0) or 0)
            ),
            history_ids=[item.id for item in histories],
            covered_message_ids=_covered_message_ids(histories),
            summary_input=SummaryInput(
                conversation_summary=_summary_payload(existing_conversation_summary),
                histories=[_build_summary_turn(item) for item in histories],
                metadata={"user_id": user_id, "trace_id": trace_id},
            ),
        )

    async def _persist_compression_result(
        self,
        *,
        db: AsyncSession,
        conversation_id: int,
        character_id: int,
        effective_user_id: int,
        history_ids: list[int],
        covered_message_ids: list[int],
        summary: SummaryJSONObject,
        summary_doc: object,
        conversation: object | None = None,
    ) -> ConversationCompressionResult:
        summary_text = _summary_text(summary)
        compressed_at = datetime.now(timezone.utc)
        compressed_count = await mark_merge_histories_compressed(
            db=db,
            merge_history_ids=history_ids,
            compressed_at=compressed_at,
        )
        if compressed_count <= 0:
            return ConversationCompressionResult(compressed=False)

        if summary_text:
            summary_json = cast(dict[str, object], summary_doc.model_dump(mode="json"))  # type: ignore[attr-defined]
            await self._memory_repository.upsert_conversation_summary(
                db,
                conversation_id=conversation_id,
                user_id=effective_user_id,
                character_id=character_id,
                summary_text=summary_text,
                summary_json=summary_json,
                covered_message_ids=covered_message_ids,
                token_estimate=max(1, len(summary_text) // 4),
            )
        target_conversation = conversation or await get_conversation_by_id(
            db=db,
            conversation_id=conversation_id,
        )
        if target_conversation is not None:
            target_conversation.context_compressed_at = compressed_at
        await db.flush()
        return ConversationCompressionResult(
            compressed=compressed_count > 0,
            compressed_turn_count=compressed_count,
        )


@dataclass(slots=True)
class _PreparedCompression:
    conversation: object
    effective_user_id: int
    history_ids: list[int]
    covered_message_ids: list[int]
    summary_input: SummaryInput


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
