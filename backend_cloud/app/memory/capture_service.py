from __future__ import annotations

from collections.abc import Callable
from contextlib import AbstractAsyncContextManager
from dataclasses import replace
from datetime import datetime, timezone

from sqlalchemy.ext.asyncio import AsyncSession

from app.contracts.runtime import RuntimeReplyResult
from app.memory.idempotency import build_memory_capture_key
from app.memory.llm_extractor import MemoryLLMExtractor
from app.memory.repository import MemoryRepository
from app.memory.review_service import MemoryReviewService
from app.memory.screen_observation_capture import (
    SCREEN_OBSERVATION_CONSOLIDATION_MERGE_COUNT,
    SCREEN_OBSERVATION_EVENT_TYPE,
    SCREEN_OBSERVATION_MAX_SALIENCE,
    build_daily_screen_digest_capture_key,
    build_daily_screen_digest_title,
    build_screen_observation_capture_text,
    digest_event_datetime,
    prepare_screen_observation_candidates,
    promote_daily_screen_observation_on_feedback as promote_daily_screen_digest,
    screen_observation_digest_day,
)
from app.memory.types import MemoryCandidateKind, MemoryCaptureResult, MemoryExtractionCandidate, MemoryRecord
from app.contracts.message import PendingMessageBatch
from app.models.enums import MemoryRecordStatus


class MemoryCaptureService:
    """从一轮对话中抽取可沉淀的长期记忆候选。

    创建记录时使用 capture_key 做幂等，避免 worker 重试导致同一条事实重复入库。
    """

    def __init__(
        self,
        *,
        llm_extractor: MemoryLLMExtractor,
        repository: MemoryRepository | None = None,
        review_service: MemoryReviewService | None = None,
        auto_review: bool = True,
    ) -> None:
        """初始化记忆抽取、持久化和自动审核依赖。"""
        self._llm_extractor = llm_extractor
        self._repository = repository or MemoryRepository()
        self._review_service = review_service or MemoryReviewService(repository=self._repository)
        self._auto_review = auto_review

    async def capture_turn_with_short_transactions(
        self,
        *,
        session_factory: Callable[[], AbstractAsyncContextManager[AsyncSession]],
        batch: PendingMessageBatch,
        runtime_result: RuntimeReplyResult,
    ) -> MemoryCaptureResult:
        """三段式短事务记忆捕获：确保 20s LLM 提取期间不持有任何数据库连接。"""
        if batch.turn_kind == "proactive":
            return await self._capture_screen_observation_turn_short_tx(
                session_factory=session_factory,
                batch=batch,
                runtime_result=runtime_result,
            )

        # 普通聊天提取无需预读 DB，纯异步 LLM 提取完成后再开短事务落库
        candidates = await self._llm_extractor.extract(
            user_text=batch.merged_text,
            assistant_text=runtime_result.visible_text,
        )
        if not candidates:
            return MemoryCaptureResult(candidates=[], created_records=[], review_result=None)
        async with session_factory() as write_db:
            try:
                result = await self._persist_candidates(
                    db=write_db,
                    batch=batch,
                    candidates=candidates,
                )
                await write_db.commit()
                return result
            except Exception:
                await write_db.rollback()
                raise

    async def _capture_screen_observation_turn_short_tx(
        self,
        *,
        session_factory: Callable[[], AbstractAsyncContextManager[AsyncSession]],
        batch: PendingMessageBatch,
        runtime_result: RuntimeReplyResult,
    ) -> MemoryCaptureResult:
        observation_text = build_screen_observation_capture_text(batch)
        if observation_text is None:
            return MemoryCaptureResult(candidates=[], created_records=[], review_result=None)

        day = screen_observation_digest_day(batch.window_closed_at)
        async with session_factory() as read_db:
            capture_key, existing_digest, blocked = await self._load_daily_screen_digest_state(
                db=read_db,
                user_id=batch.user_id,
                character_id=batch.character_id,
                day=day,
            )
        if blocked:
            return MemoryCaptureResult(candidates=[], created_records=[], review_result=None)

        # 纯异步调用 DeepSeek 提取每日屏幕纪要（0 DB 连接）
        candidates = prepare_screen_observation_candidates(
            await self._llm_extractor.extract_screen_observation(
                observation_text=observation_text,
                assistant_text=runtime_result.visible_text,
                existing_digest=existing_digest,
            )
        )
        if not candidates:
            return MemoryCaptureResult(candidates=[], created_records=[], review_result=None)

        async with session_factory() as write_db:
            try:
                # 写前复查当前行（避免期间已被用户编辑锁定或归档）
                capture_key, _, blocked = await self._load_daily_screen_digest_state(
                    db=write_db,
                    user_id=batch.user_id,
                    character_id=batch.character_id,
                    day=day,
                )
                if blocked:
                    return MemoryCaptureResult(candidates=[], created_records=[], review_result=None)
                existing = await self._repository.get_relationship_event_by_capture_key(
                    write_db,
                    capture_key=capture_key,
                )
                result = await self._persist_screen_observation_candidate(
                    db=write_db,
                    batch=batch,
                    day=day,
                    capture_key=capture_key,
                    existing=existing,
                    candidates=candidates,
                )
                await write_db.commit()
                return result
            except Exception:
                await write_db.rollback()
                raise

    async def _load_daily_screen_digest_state(
        self,
        *,
        db: AsyncSession,
        user_id: int,
        character_id: int,
        day: object,
    ) -> tuple[str, str | None, bool]:
        capture_key = build_daily_screen_digest_capture_key(
            user_id=user_id,
            character_id=character_id,
            day=day,  # type: ignore[arg-type]
        )
        existing = await self._repository.get_relationship_event_by_capture_key(
            db,
            capture_key=capture_key,
        )
        if existing is not None and (
            existing.status == MemoryRecordStatus.ARCHIVED
            or bool(getattr(existing, "locked_by_user", False))
        ):
            capture_key = f"{capture_key}:auto_ext"
            existing = await self._repository.get_relationship_event_by_capture_key(
                db,
                capture_key=capture_key,
            )
            if existing is not None and (
                existing.status == MemoryRecordStatus.ARCHIVED
                or bool(getattr(existing, "locked_by_user", False))
            ):
                return capture_key, None, True
        return capture_key, (existing.content if existing is not None else None), False

    async def _persist_screen_observation_candidate(
        self,
        *,
        db: AsyncSession,
        batch: PendingMessageBatch,
        day: object,
        capture_key: str,
        existing: object | None,
        candidates: list[MemoryExtractionCandidate],
    ) -> MemoryCaptureResult:
        candidate = candidates[0]
        title = build_daily_screen_digest_title(day)  # type: ignore[arg-type]
        if existing is not None:
            next_merge_count = int(getattr(existing, "merge_count", 1) or 1) + 1
            consolidated_confidence = candidate.confidence
            if next_merge_count >= SCREEN_OBSERVATION_CONSOLIDATION_MERGE_COUNT:
                consolidated_confidence = max(
                    int(getattr(existing, "confidence", 0) or 0),
                    candidate.confidence,
                    min(88, 70 + next_merge_count * 5),
                )
            if hasattr(existing, "merge_count"):
                existing.merge_count = next_merge_count  # type: ignore[attr-defined]

            if (
                existing.content.strip() == candidate.content.strip()  # type: ignore[attr-defined]
                and consolidated_confidence <= int(getattr(existing, "confidence", 0) or 0)
            ):
                return MemoryCaptureResult(
                    candidates=candidates,
                    created_records=[],
                    review_result=None,
                )

            updated = await self._repository.replace_relationship_event_digest(
                db,
                event=existing,  # type: ignore[arg-type]
                content=candidate.content,
                title=title,
                confidence=consolidated_confidence,
                salience=min(candidate.salience, SCREEN_OBSERVATION_MAX_SALIENCE),
            )
            review_result = None
            if self._auto_review and updated.status == MemoryRecordStatus.CANDIDATE:
                review_candidate = replace(candidate, confidence=consolidated_confidence)
                review_result = await self._review_service.review_created_records(
                    db=db,
                    candidates=[review_candidate],
                    records=[updated],
                )
            return MemoryCaptureResult(
                candidates=candidates,
                created_records=[updated],
                review_result=review_result,
            )

        record = await self._repository.insert_relationship_event_on_conflict_do_nothing(
            db,
            user_id=batch.user_id,
            character_id=batch.character_id,
            conversation_id=batch.conversation_id,
            event_type=candidate.event_type or SCREEN_OBSERVATION_EVENT_TYPE,
            content=candidate.content,
            event_date=digest_event_datetime(day),  # type: ignore[arg-type]
            source_message_ids=[],
            capture_key=capture_key,
            confidence=candidate.confidence,
            salience=min(candidate.salience, SCREEN_OBSERVATION_MAX_SALIENCE),
            status=MemoryRecordStatus.CANDIDATE,
            title=title,
        )
        if record is None:
            return MemoryCaptureResult(candidates=candidates, created_records=[], review_result=None)
        review_result = None
        if self._auto_review:
            review_result = await self._review_service.review_created_records(
                db=db,
                candidates=[candidate],
                records=[record],
            )
        return MemoryCaptureResult(
            candidates=candidates,
            created_records=[record],
            review_result=review_result,
        )

    async def capture_turn(
        self,
        *,
        db: AsyncSession,
        batch: PendingMessageBatch,
        runtime_result: RuntimeReplyResult,
    ) -> MemoryCaptureResult:
        """抽取并持久化本轮 user/assistant 对话中的记忆候选。"""
        if batch.turn_kind == "proactive":
            return await self._capture_screen_observation_turn(
                db=db,
                batch=batch,
                runtime_result=runtime_result,
            )

        candidates = await self._llm_extractor.extract(
            user_text=batch.merged_text,
            assistant_text=runtime_result.visible_text,
        )
        return await self._persist_candidates(
            db=db,
            batch=batch,
            candidates=candidates,
        )

    async def _capture_screen_observation_turn(
        self,
        *,
        db: AsyncSession,
        batch: PendingMessageBatch,
        runtime_result: RuntimeReplyResult,
    ) -> MemoryCaptureResult:
        """把当天屏幕观察合并进一份每日纪要，不再每次观察新建审核条目。"""
        observation_text = build_screen_observation_capture_text(batch)
        if observation_text is None:
            return MemoryCaptureResult(candidates=[], created_records=[], review_result=None)

        day = screen_observation_digest_day(batch.window_closed_at)
        capture_key, existing_digest, blocked = await self._load_daily_screen_digest_state(
            db=db,
            user_id=batch.user_id,
            character_id=batch.character_id,
            day=day,
        )
        if blocked:
            return MemoryCaptureResult(candidates=[], created_records=[], review_result=None)

        candidates = prepare_screen_observation_candidates(
            await self._llm_extractor.extract_screen_observation(
                observation_text=observation_text,
                assistant_text=runtime_result.visible_text,
                existing_digest=existing_digest,
            )
        )
        if not candidates:
            return MemoryCaptureResult(candidates=[], created_records=[], review_result=None)

        existing = await self._repository.get_relationship_event_by_capture_key(
            db,
            capture_key=capture_key,
        )
        return await self._persist_screen_observation_candidate(
            db=db,
            batch=batch,
            day=day,
            capture_key=capture_key,
            existing=existing,
            candidates=candidates,
        )

    async def promote_daily_screen_observation_on_feedback(
        self,
        *,
        db: AsyncSession,
        user_id: int,
        character_id: int,
        now: datetime | None = None,
    ) -> MemoryRecord | None:
        """用户点击气泡续聊或点赞时，将当日候选屏幕纪要置信度 +20 并立即触发审核晋升。"""
        return await promote_daily_screen_digest(
            db=db,
            repository=self._repository,
            review_service=self._review_service,
            user_id=user_id,
            character_id=character_id,
            now=now,
        )

    async def _persist_candidates(
        self,
        *,
        db: AsyncSession,
        batch: PendingMessageBatch,
        candidates: list[MemoryExtractionCandidate],
    ) -> MemoryCaptureResult:
        """把抽取结果幂等写入记忆表，并按配置自动审核。"""
        created_records: list[MemoryRecord] = []
        source_message_ids = self._source_message_ids(batch)
        first_source_message_id = source_message_ids[0] if source_message_ids else None
        candidates_to_review: list[MemoryExtractionCandidate] = []

        for candidate in candidates:
            capture_key = self._build_capture_key(
                batch=batch,
                candidate=candidate,
                source_message_ids=source_message_ids,
                first_source_message_id=first_source_message_id,
            )
            existing = await self._get_existing_record(
                db=db,
                candidate=candidate,
                capture_key=capture_key,
            )
            if existing is not None:
                continue
            record = await self._create_candidate_record(
                db=db,
                batch=batch,
                candidate=candidate,
                capture_key=capture_key,
                source_message_ids=source_message_ids,
                first_source_message_id=first_source_message_id,
            )
            if record is None:
                continue
            created_records.append(record)
            candidates_to_review.append(candidate)

        review_result = None
        if self._auto_review and created_records:
            review_result = await self._review_service.review_created_records(
                db=db,
                candidates=candidates_to_review,
                records=created_records,
            )
        return MemoryCaptureResult(
            candidates=candidates,
            created_records=created_records,
            review_result=review_result,
        )

    async def _create_candidate_record(
        self,
        *,
        db: AsyncSession,
        batch: PendingMessageBatch,
        candidate: MemoryExtractionCandidate,
        capture_key: str,
        source_message_ids: list[int],
        first_source_message_id: int | None,
    ) -> MemoryRecord | None:
        """根据候选类型通过 ON CONFLICT DO NOTHING 幂等写入对应的记忆表。"""
        if candidate.kind == MemoryCandidateKind.USER_PROFILE_FACT:
            return await self._repository.insert_user_profile_fact_on_conflict_do_nothing(
                db,
                user_id=batch.user_id,
                character_id=batch.character_id,
                fact_type=candidate.fact_type or "general",
                content=candidate.content,
                source_message_ids=source_message_ids,
                capture_key=capture_key,
                confidence=candidate.confidence,
                salience=candidate.salience,
                status=MemoryRecordStatus.CANDIDATE,
            )
        if candidate.kind == MemoryCandidateKind.RELATIONSHIP_EVENT:
            return await self._repository.insert_relationship_event_on_conflict_do_nothing(
                db,
                user_id=batch.user_id,
                character_id=batch.character_id,
                conversation_id=batch.conversation_id,
                event_type=candidate.event_type or "conversation_event",
                content=candidate.content,
                event_date=batch.window_closed_at,
                source_message_ids=source_message_ids,
                capture_key=capture_key,
                confidence=candidate.confidence,
                salience=candidate.salience,
                status=MemoryRecordStatus.CANDIDATE,
            )
        if candidate.kind == MemoryCandidateKind.EXPLICIT_NOTE:
            return await self._repository.insert_explicit_note_on_conflict_do_nothing(
                db,
                user_id=batch.user_id,
                character_id=batch.character_id,
                conversation_id=batch.conversation_id,
                content=candidate.content,
                note_type=candidate.note_type or "memo",
                source_message_id=first_source_message_id,
                capture_key=capture_key,
                status=MemoryRecordStatus.CANDIDATE,
            )
        raise ValueError(f"Unsupported memory candidate kind: {candidate.kind}")

    async def _get_existing_record(
        self,
        *,
        db: AsyncSession,
        candidate: MemoryExtractionCandidate,
        capture_key: str,
    ) -> MemoryRecord | None:
        """通过 capture_key 查找已存在记录，用于保证记忆捕获幂等。"""
        if candidate.kind == MemoryCandidateKind.USER_PROFILE_FACT:
            return await self._repository.get_user_profile_fact_by_capture_key(
                db,
                capture_key=capture_key,
            )
        if candidate.kind == MemoryCandidateKind.RELATIONSHIP_EVENT:
            return await self._repository.get_relationship_event_by_capture_key(
                db,
                capture_key=capture_key,
            )
        if candidate.kind == MemoryCandidateKind.EXPLICIT_NOTE:
            return await self._repository.get_explicit_note_by_capture_key(
                db,
                capture_key=capture_key,
            )
        raise ValueError(f"Unsupported memory candidate kind: {candidate.kind}")

    def _build_capture_key(
        self,
        *,
        batch: PendingMessageBatch,
        candidate: MemoryExtractionCandidate,
        source_message_ids: list[int],
        first_source_message_id: int | None,
    ) -> str:
        """为不同记忆类型构造稳定幂等键。"""
        if candidate.kind == MemoryCandidateKind.USER_PROFILE_FACT:
            return build_memory_capture_key(
                memory_kind="user_profile_fact",
                user_id=batch.user_id,
                character_id=batch.character_id,
                memory_type=candidate.fact_type or "general",
                content=candidate.content,
                source_message_ids=source_message_ids,
            )
        if candidate.kind == MemoryCandidateKind.RELATIONSHIP_EVENT:
            return build_memory_capture_key(
                memory_kind="relationship_event",
                user_id=batch.user_id,
                character_id=batch.character_id,
                conversation_id=batch.conversation_id,
                memory_type=candidate.event_type or "conversation_event",
                content=candidate.content,
                source_message_ids=source_message_ids,
            )
        if candidate.kind == MemoryCandidateKind.EXPLICIT_NOTE:
            note_source_ids = [first_source_message_id] if first_source_message_id is not None else []
            return build_memory_capture_key(
                memory_kind="explicit_note",
                user_id=batch.user_id,
                character_id=batch.character_id,
                conversation_id=batch.conversation_id,
                memory_type=candidate.note_type or "memo",
                content=candidate.content,
                source_message_ids=note_source_ids,
            )
        raise ValueError(f"Unsupported memory candidate kind: {candidate.kind}")

    @staticmethod
    def _source_message_ids(batch: PendingMessageBatch) -> list[int]:
        """提取本轮 batch 对应的已落库用户消息 ID。"""
        return [
            int(message.user_message_id)
            for message in batch.messages
            if message.user_message_id is not None
        ]
