from __future__ import annotations

import hashlib
from datetime import datetime

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.chat import MergeHistory
from app.models.enums import MergeHistoryStatus


def build_merge_history_idempotency_key(
    *,
    conversation_id: int,
    source_user_message_ids: list[int],
) -> str | None:
    """根据会话和源用户消息 ID 生成 merge history 幂等键。"""
    if not source_user_message_ids:
        return None

    normalized_source_ids = ",".join(str(item) for item in sorted(source_user_message_ids))
    raw_key = f"{conversation_id}:{normalized_source_ids}"
    return hashlib.sha256(raw_key.encode("utf-8")).hexdigest()


def build_live2d_proactive_idempotency_key(*, task_id: str) -> str:
    """Build the stable reply key shared by all attempts of one proactive task."""
    normalized_task_id = task_id.strip()
    if not normalized_task_id:
        raise ValueError("task_id must not be empty")
    raw_key = f"live2d-proactive:{normalized_task_id}"
    return hashlib.sha256(raw_key.encode("utf-8")).hexdigest()


async def get_next_turn_index(
    db: AsyncSession,
    *,
    conversation_id: int,
) -> int:
    """计算指定会话的下一轮对话序号。"""
    stmt = select(func.max(MergeHistory.turn_index)).where(MergeHistory.conversation_id == conversation_id)
    max_turn = (await db.execute(stmt)).scalar_one_or_none()
    return int(max_turn or 0) + 1


async def create_merge_history(
    db: AsyncSession,
    *,
    conversation_id: int,
    character_id: int,
    turn_index: int,
    idempotency_key: str | None,
    source_user_message_ids: list[int],
    source_assistant_message_ids: list[int],
    merged_user_content: str,
    assistant_content: str,
    assistant_chunks: list[str],
    request_ids: list[str],
    source: str = "user_message",
    turn_kind: str = "user",
    trace_id: str | None = None,
    status: MergeHistoryStatus = MergeHistoryStatus.COMPLETED,
) -> MergeHistory:
    """创建一轮合并历史，记录输入、完整回复、分片和链路 ID。"""
    row = MergeHistory(
        conversation_id=conversation_id,
        character_id=character_id,
        turn_index=turn_index,
        idempotency_key=idempotency_key,
        source_user_message_ids=source_user_message_ids,
        source_assistant_message_ids=source_assistant_message_ids,
        merged_user_content=merged_user_content,
        assistant_content=assistant_content,
        assistant_chunks=assistant_chunks,
        request_ids=request_ids,
        source=source,
        turn_kind=turn_kind,
        trace_id=trace_id,
        status=status,
    )
    db.add(row)
    await db.flush()
    return row


async def list_completed_merge_histories_by_conversation(
    db: AsyncSession,
    *,
    conversation_id: int,
    limit: int = 50,
) -> list[MergeHistory]:
    """读取未压缩的已完成合并历史，作为 prompt 最近历史来源。"""
    safe_limit = min(max(limit, 1), 500)
    stmt = (
        select(MergeHistory)
        .where(
            MergeHistory.conversation_id == conversation_id,
            MergeHistory.status == MergeHistoryStatus.COMPLETED,
            MergeHistory.compressed_at.is_(None),
        )
        .order_by(MergeHistory.turn_index.desc())
        .limit(safe_limit)
    )
    result = await db.execute(stmt)
    rows = list(result.scalars().all())
    rows.reverse()
    return rows


async def count_uncompressed_completed_merge_histories_by_conversation(
    db: AsyncSession,
    *,
    conversation_id: int,
) -> int:
    """统计指定会话中尚未压缩的已完成合并历史数量。"""
    stmt = select(func.count(MergeHistory.id)).where(
        MergeHistory.conversation_id == conversation_id,
        MergeHistory.status == MergeHistoryStatus.COMPLETED,
        MergeHistory.compressed_at.is_(None),
    )
    return int((await db.execute(stmt)).scalar_one() or 0)


async def list_oldest_uncompressed_completed_merge_histories_by_conversation(
    db: AsyncSession,
    *,
    conversation_id: int,
    limit: int,
) -> list[MergeHistory]:
    """读取最早的未压缩已完成合并历史，供摘要压缩任务处理。"""
    safe_limit = min(max(limit, 1), 500)
    stmt = (
        select(MergeHistory)
        .where(
            MergeHistory.conversation_id == conversation_id,
            MergeHistory.status == MergeHistoryStatus.COMPLETED,
            MergeHistory.compressed_at.is_(None),
        )
        .order_by(MergeHistory.turn_index.asc())
        .limit(safe_limit)
    )
    result = await db.execute(stmt)
    return list(result.scalars().all())


async def mark_merge_histories_compressed(
    db: AsyncSession,
    *,
    merge_history_ids: list[int],
    compressed_at: datetime,
) -> int:
    """把指定合并历史标记为已压缩，并返回实际更新数量。"""
    if not merge_history_ids:
        return 0

    stmt = (
        update(MergeHistory)
        .where(
            MergeHistory.id.in_(merge_history_ids),
            MergeHistory.compressed_at.is_(None),
        )
        .values(compressed_at=compressed_at)
    )
    result = await db.execute(stmt)
    return int(result.rowcount or 0)


async def get_completed_merge_history_by_source_user_message_ids(
    db: AsyncSession,
    *,
    conversation_id: int,
    source_user_message_ids: list[int],
) -> MergeHistory | None:
    """按源用户消息 ID 查询已完成合并历史，用于避免重复处理同一批输入。"""
    if not source_user_message_ids:
        return None

    stmt = (
        select(MergeHistory)
        .where(
            MergeHistory.conversation_id == conversation_id,
            MergeHistory.status == MergeHistoryStatus.COMPLETED,
            MergeHistory.source_user_message_ids == source_user_message_ids,
        )
        .order_by(MergeHistory.id.desc())
        .limit(1)
    )
    result = await db.execute(stmt)
    return result.scalars().first()


async def get_completed_merge_history_by_idempotency_key(
    db: AsyncSession,
    *,
    conversation_id: int,
    idempotency_key: str | None,
) -> MergeHistory | None:
    """按幂等键查询已完成合并历史。"""
    if not idempotency_key:
        return None

    stmt = (
        select(MergeHistory)
        .where(
            MergeHistory.conversation_id == conversation_id,
            MergeHistory.status == MergeHistoryStatus.COMPLETED,
            MergeHistory.idempotency_key == idempotency_key,
        )
        .order_by(MergeHistory.id.desc())
        .limit(1)
    )
    result = await db.execute(stmt)
    return result.scalars().first()
