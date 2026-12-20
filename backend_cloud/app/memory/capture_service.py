from __future__ import annotations

from collections.abc import Callable
from contextlib import AbstractAsyncContextManager
import re

from sqlalchemy.ext.asyncio import AsyncSession

from app.contracts.message import PendingMessageBatch
from app.contracts.runtime import RuntimeReplyResult
from app.memory.idempotency import build_memory_capture_key
from app.memory.llm_extractor import MemoryLLMExtractor
from app.memory.repository import MemoryRepository
from app.memory.screen_observation_capture import (
    SCREEN_OBSERVATION_MAX_SALIENCE,
    build_daily_screen_digest_capture_key,
    build_screen_observation_capture_text,
    prepare_screen_observation_candidates,
    screen_observation_digest_day,
)
from app.memory.types import MemoryCaptureResult, MemoryExtractionCandidate, MemoryRecord


_MIN_CAPTURE_CONFIDENCE = 60
_QUESTION_RE = re.compile(r"[?？]$")


class MemoryCaptureService:
    """从对话或屏幕观察中抽取长期记忆并直接幂等写入统一 character_memories 表。"""

    def __init__(
        self,
        *,
        llm_extractor: MemoryLLMExtractor,
        repository: MemoryRepository | None = None,
    ) -> None:
        self._llm_extractor = llm_extractor
        self._repository = repository or MemoryRepository()

    async def capture_turn_with_short_transactions(
        self,
        *,
        session_factory: Callable[[], AbstractAsyncContextManager[AsyncSession]],
        batch: PendingMessageBatch,
        runtime_result: RuntimeReplyResult,
    ) -> MemoryCaptureResult:
        """短事务记忆捕获：LLM 抽取期间不持有任何数据库连接。"""
        if batch.turn_kind == "proactive":
            return await self._capture_screen_observation_turn_short_tx(
                session_factory=session_factory,
                batch=batch,
                runtime_result=runtime_result,
            )

        extract_kwargs: dict[str, object] = {
            "user_text": batch.merged_text,
            "assistant_text": runtime_result.visible_text,
        }
        if isinstance(self._llm_extractor, MemoryLLMExtractor):
            extract_kwargs["user_id"] = batch.user_id
            extract_kwargs["trace_id"] = batch.trace_id
        candidates = await self._llm_extractor.extract(**extract_kwargs)  # type: ignore[arg-type]
        accepted = [item for item in candidates if _is_persistable_candidate(item)]
        if not accepted:
            return MemoryCaptureResult(candidates=candidates, created_records=[])

        async with session_factory() as write_db:
            try:
                created = await self._persist_candidates(
                    db=write_db,
                    batch=batch,
                    candidates=accepted,
                )
                await write_db.commit()
                return MemoryCaptureResult(candidates=candidates, created_records=created)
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
            return MemoryCaptureResult(candidates=[], created_records=[])

        day = screen_observation_digest_day(batch.window_closed_at)
        capture_key = build_daily_screen_digest_capture_key(
            user_id=batch.user_id,
            character_id=batch.character_id,
            day=day,
        )
        async with session_factory() as read_db:
            existing = await self._repository.get_character_memory_by_capture_key(
                read_db,
                capture_key=capture_key,
            )
            if existing is not None and bool(getattr(existing, "locked_by_user", False)):
                return MemoryCaptureResult(candidates=[], created_records=[])
            existing_digest = existing.content if existing is not None else None

        screen_extract_kwargs: dict[str, object] = {
            "observation_text": observation_text,
            "assistant_text": runtime_result.visible_text,
            "existing_digest": existing_digest,
        }
        if isinstance(self._llm_extractor, MemoryLLMExtractor):
            screen_extract_kwargs["user_id"] = batch.user_id
            screen_extract_kwargs["trace_id"] = batch.trace_id
        candidates = prepare_screen_observation_candidates(
            await self._llm_extractor.extract_screen_observation(**screen_extract_kwargs)  # type: ignore[arg-type]
        )
        if not candidates:
            return MemoryCaptureResult(candidates=[], created_records=[])

        candidate = candidates[0]
        candidate_salience = min(
            int(candidate.salience),
            SCREEN_OBSERVATION_MAX_SALIENCE,
        )
        async with session_factory() as write_db:
            try:
                existing = await self._get_daily_screen_memory_for_update(
                    write_db,
                    capture_key=capture_key,
                )
                if existing is None:
                    record = await self._repository.insert_character_memory_on_conflict_do_nothing(
                        write_db,
                        user_id=batch.user_id,
                        character_id=batch.character_id,
                        conversation_id=batch.conversation_id,
                        category="event",
                        content=candidate.content,
                        capture_key=capture_key,
                        salience=candidate_salience,
                    )
                    if record is not None:
                        await write_db.commit()
                        return MemoryCaptureResult(
                            candidates=candidates,
                            created_records=[record],
                        )
                    # Concurrent writer inserted the daily digest between SELECT and INSERT;
                    # re-acquire FOR UPDATE so the update preserves boosted salience.
                    existing = await self._get_daily_screen_memory_for_update(
                        write_db,
                        capture_key=capture_key,
                    )
                    if existing is None:
                        await write_db.commit()
                        return MemoryCaptureResult(candidates=candidates, created_records=[])

                if bool(getattr(existing, "locked_by_user", False)):
                    return MemoryCaptureResult(candidates=candidates, created_records=[])
                if existing.content.strip() == candidate.content.strip():
                    return MemoryCaptureResult(candidates=candidates, created_records=[])
                raw_existing_salience = getattr(existing, "salience", None)
                existing_salience = (
                    0 if raw_existing_salience is None else int(raw_existing_salience)
                )
                updated = await self._repository.update_character_memory(
                    write_db,
                    memory=existing,
                    content=candidate.content,
                    salience=max(existing_salience, candidate_salience),
                )
                await write_db.commit()
                return MemoryCaptureResult(candidates=candidates, created_records=[updated])
            except Exception:
                await write_db.rollback()
                raise

    async def _get_daily_screen_memory_for_update(
        self,
        db: AsyncSession,
        *,
        capture_key: str,
    ) -> MemoryRecord | None:
        if isinstance(self._repository, MemoryRepository):
            return await self._repository.get_character_memory_by_capture_key(
                db,
                capture_key=capture_key,
                for_update=True,
            )
        return await self._repository.get_character_memory_by_capture_key(
            db,
            capture_key=capture_key,
        )

    async def _persist_candidates(
        self,
        *,
        db: AsyncSession,
        batch: PendingMessageBatch,
        candidates: list[MemoryExtractionCandidate],
    ) -> list[MemoryRecord]:
        created: list[MemoryRecord] = []
        for candidate in candidates:
            memory_type = candidate.fact_type or candidate.event_type or candidate.note_type
            capture_key = build_memory_capture_key(
                memory_kind=candidate.kind.value,
                user_id=batch.user_id,
                character_id=batch.character_id,
                conversation_id=batch.conversation_id if candidate.kind.category != "profile" else None,
                memory_type=memory_type,
                content=candidate.content,
            )
            record = await self._repository.insert_character_memory_on_conflict_do_nothing(
                db,
                user_id=batch.user_id,
                character_id=batch.character_id,
                conversation_id=batch.conversation_id if candidate.kind.category != "profile" else None,
                category=candidate.kind.category,
                content=candidate.content,
                capture_key=capture_key,
                salience=candidate.salience,
            )
            if record is not None:
                created.append(record)
        return created


def _is_persistable_candidate(candidate: MemoryExtractionCandidate) -> bool:
    content = " ".join((candidate.content or "").split()).strip()
    if not content or len(content) < 2:
        return False
    if _QUESTION_RE.search(content):
        return False
    return int(candidate.confidence) >= _MIN_CAPTURE_CONFIDENCE
