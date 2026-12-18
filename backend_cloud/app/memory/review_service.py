from __future__ import annotations

from collections.abc import Sequence
from typing import cast

from sqlalchemy.ext.asyncio import AsyncSession

from app.memory.llm_extractor import is_unusable_memory_text
from app.memory.repository import MemoryRepository
from app.memory.types import (
    MemoryRecord,
    MemoryCandidateKind,
    MemoryExtractionCandidate,
    MemoryReviewAction,
    MemoryReviewDecision,
    MemoryReviewResult,
)
from app.models.enums import MemoryRecordStatus
from app.models.memory import ExplicitNote, RelationshipEvent, UserProfileFact


_PROFILE_FACT_AUTO_ACTIVATION_MIN_CONFIDENCE = 70
_EXPLICIT_NOTE_AUTO_ACTIVATION_MIN_CONFIDENCE = 70
_SCREEN_OBSERVATION_AUTO_ACTIVATION_MIN_CONFIDENCE = 85
_SINGLE_VALUE_PROFILE_FACT_TYPES = {
    "name",
    "nickname",
    "birthday",
    "occupation",
    "location",
    "address",
}


class MemoryReviewService:
    """审核记忆候选，决定激活、保留候选、归档或替换冲突记录。"""

    def __init__(
        self,
        *,
        repository: MemoryRepository | None = None,
        activation_min_confidence: int = 90,
        duplicate_lookup_limit: int = 100,
    ) -> None:
        """初始化记忆审核依赖和自动激活阈值。"""
        self._repository = repository or MemoryRepository()
        self._activation_min_confidence = max(0, min(100, int(activation_min_confidence)))
        self._duplicate_lookup_limit = max(1, int(duplicate_lookup_limit))

    async def review_created_records(
        self,
        *,
        db: AsyncSession,
        candidates: Sequence[MemoryExtractionCandidate],
        records: Sequence[MemoryRecord],
    ) -> MemoryReviewResult:
        """审核本轮刚创建的记忆候选记录，批次内复用活跃记录缓存避免重复查库。"""
        if len(candidates) != len(records):
            raise ValueError("Memory review candidates and records must have the same length")
        active_cache: dict[tuple[MemoryCandidateKind, int, int], list[MemoryRecord]] = {}
        decisions: list[MemoryReviewDecision] = []
        for candidate, record in zip(candidates, records, strict=True):
            decisions.append(
                await self._review_one(
                    db=db,
                    candidate=candidate,
                    record=record,
                    active_cache=active_cache,
                )
            )
        return MemoryReviewResult(decisions=decisions)

    async def _review_one(
        self,
        *,
        db: AsyncSession,
        candidate: MemoryExtractionCandidate,
        record: MemoryRecord,
        active_cache: dict[tuple[MemoryCandidateKind, int, int], list[MemoryRecord]] | None = None,
    ) -> MemoryReviewDecision:
        """审核单条记忆候选并写入最终状态。"""
        if is_unusable_memory_text(record.content):
            await self._set_status(db=db, candidate=candidate, record=record, status=MemoryRecordStatus.ARCHIVED)
            return MemoryReviewDecision(
                action=MemoryReviewAction.ARCHIVED_INVALID,
                candidate=candidate,
                record=record,
                reason="invalid_memory_content",
            )

        if await self._has_active_duplicate(
            db=db,
            candidate=candidate,
            record=record,
            active_cache=active_cache,
        ):
            await self._set_status(db=db, candidate=candidate, record=record, status=MemoryRecordStatus.ARCHIVED)
            return MemoryReviewDecision(
                action=MemoryReviewAction.ARCHIVED_DUPLICATE,
                candidate=candidate,
                record=record,
                reason="duplicate_active_memory",
            )

        if not self._should_activate(candidate):
            return MemoryReviewDecision(
                action=MemoryReviewAction.KEPT_CANDIDATE,
                candidate=candidate,
                record=record,
                reason="low_confidence",
            )

        contradicted_count = await self._contradict_conflicting_profile_facts(
            db=db,
            candidate=candidate,
            record=record,
            active_cache=active_cache,
        )

        await self._set_status(db=db, candidate=candidate, record=record, status=MemoryRecordStatus.ACTIVE)
        if active_cache is not None:
            cache_key = (candidate.kind, int(record.user_id), int(record.character_id))
            cached_rows = active_cache.get(cache_key)
            if cached_rows is not None and record not in cached_rows:
                cached_rows.append(record)
        return MemoryReviewDecision(
            action=MemoryReviewAction.ACTIVATED,
            candidate=candidate,
            record=record,
            reason="conflicting_active_memory_replaced" if contradicted_count else "auto_activated",
        )

    def _should_activate(self, candidate: MemoryExtractionCandidate) -> bool:
        """根据候选类型和置信度判断是否自动激活。"""
        if candidate.kind == MemoryCandidateKind.USER_PROFILE_FACT:
            return candidate.confidence >= _PROFILE_FACT_AUTO_ACTIVATION_MIN_CONFIDENCE
        if candidate.kind == MemoryCandidateKind.EXPLICIT_NOTE:
            return candidate.confidence >= _EXPLICIT_NOTE_AUTO_ACTIVATION_MIN_CONFIDENCE
        if (
            candidate.kind == MemoryCandidateKind.RELATIONSHIP_EVENT
            and candidate.event_type == "screen_observation"
        ):
            return candidate.confidence >= _SCREEN_OBSERVATION_AUTO_ACTIVATION_MIN_CONFIDENCE
        return candidate.confidence >= self._activation_min_confidence

    async def contradict_conflicting_profile_fact(
        self,
        *,
        db: AsyncSession,
        fact: UserProfileFact,
        active_rows: list[UserProfileFact] | None = None,
    ) -> int:
        """将与指定单值用户画像事实冲突的旧生效记录标记为已冲突（供自动与人工审批共用）。"""
        fact_type = fact.fact_type
        if fact_type not in _SINGLE_VALUE_PROFILE_FACT_TYPES:
            return 0

        rows = (
            active_rows
            if active_rows is not None
            else await self._repository.list_active_user_profile_facts(
                db,
                user_id=fact.user_id,
                character_id=fact.character_id,
                limit=self._duplicate_lookup_limit,
            )
        )
        fact_id = getattr(fact, "id", None)
        contradicted_count = 0
        contradicted_rows: list[UserProfileFact] = []
        for row in rows:
            if row is fact or (fact_id is not None and getattr(row, "id", None) == fact_id):
                continue
            if row.fact_type != fact_type:
                continue
            if self._same_text(row, fact):
                continue
            await self._repository.set_user_profile_fact_status(
                db,
                fact=row,
                status=MemoryRecordStatus.CONTRADICTED,
            )
            contradicted_rows.append(row)
            contradicted_count += 1
        if active_rows is not None and contradicted_rows:
            for row in contradicted_rows:
                if row in active_rows:
                    active_rows.remove(row)
        return contradicted_count

    async def _contradict_conflicting_profile_facts(
        self,
        *,
        db: AsyncSession,
        candidate: MemoryExtractionCandidate,
        record: MemoryRecord,
        active_cache: dict[tuple[MemoryCandidateKind, int, int], list[MemoryRecord]] | None = None,
    ) -> int:
        """将与单值用户画像事实冲突的旧记录标记为已冲突。"""
        if candidate.kind != MemoryCandidateKind.USER_PROFILE_FACT:
            return 0

        fact = _as_profile_fact(record)
        cached_rows = (
            cast(
                list[UserProfileFact],
                await self._load_active_rows(
                    db=db,
                    kind=MemoryCandidateKind.USER_PROFILE_FACT,
                    user_id=fact.user_id,
                    character_id=fact.character_id,
                    active_cache=active_cache,
                ),
            )
            if active_cache is not None
            else None
        )
        return await self.contradict_conflicting_profile_fact(
            db=db,
            fact=fact,
            active_rows=cached_rows,
        )

    async def _load_active_rows(
        self,
        *,
        db: AsyncSession,
        kind: MemoryCandidateKind,
        user_id: int,
        character_id: int,
        active_cache: dict[tuple[MemoryCandidateKind, int, int], list[MemoryRecord]] | None = None,
    ) -> list[MemoryRecord]:
        cache_key = (kind, int(user_id), int(character_id))
        if active_cache is not None and cache_key in active_cache:
            return active_cache[cache_key]
        if kind == MemoryCandidateKind.USER_PROFILE_FACT:
            rows: list[MemoryRecord] = list(
                await self._repository.list_active_user_profile_facts(
                    db,
                    user_id=user_id,
                    character_id=character_id,
                    limit=self._duplicate_lookup_limit,
                )
            )
        elif kind == MemoryCandidateKind.RELATIONSHIP_EVENT:
            rows = list(
                await self._repository.list_active_relationship_events(
                    db,
                    user_id=user_id,
                    character_id=character_id,
                    limit=self._duplicate_lookup_limit,
                )
            )
        else:
            rows = list(
                await self._repository.list_active_explicit_notes(
                    db,
                    user_id=user_id,
                    character_id=character_id,
                    limit=self._duplicate_lookup_limit,
                )
            )
        if active_cache is not None:
            active_cache[cache_key] = rows
        return rows

    async def _has_active_duplicate(
        self,
        *,
        db: AsyncSession,
        candidate: MemoryExtractionCandidate,
        record: MemoryRecord,
        active_cache: dict[tuple[MemoryCandidateKind, int, int], list[MemoryRecord]] | None = None,
    ) -> bool:
        """判断当前候选是否已存在同类型同内容的生效记忆。"""
        if candidate.kind == MemoryCandidateKind.USER_PROFILE_FACT:
            fact = _as_profile_fact(record)
            rows = await self._load_active_rows(
                db=db,
                kind=candidate.kind,
                user_id=fact.user_id,
                character_id=fact.character_id,
                active_cache=active_cache,
            )
            return any(
                not self._is_same_record(row, record)
                and self._same_text(row, record)
                and _as_profile_fact(row).fact_type == fact.fact_type
                for row in rows
            )
        if candidate.kind == MemoryCandidateKind.RELATIONSHIP_EVENT:
            event = _as_relationship_event(record)
            rows = await self._load_active_rows(
                db=db,
                kind=candidate.kind,
                user_id=event.user_id,
                character_id=event.character_id,
                active_cache=active_cache,
            )
            return any(
                not self._is_same_record(row, record)
                and self._same_text(row, record)
                and _as_relationship_event(row).event_type == event.event_type
                for row in rows
            )
        if candidate.kind == MemoryCandidateKind.EXPLICIT_NOTE:
            note = _as_explicit_note(record)
            rows = await self._load_active_rows(
                db=db,
                kind=candidate.kind,
                user_id=note.user_id,
                character_id=note.character_id,
                active_cache=active_cache,
            )
            return any(
                not self._is_same_record(row, record)
                and self._same_text(row, record)
                and _as_explicit_note(row).note_type == note.note_type
                for row in rows
            )
        return False

    async def _set_status(
        self,
        *,
        db: AsyncSession,
        candidate: MemoryExtractionCandidate,
        record: MemoryRecord,
        status: MemoryRecordStatus,
    ) -> MemoryRecord:
        """按记忆类型调用对应仓储方法更新状态。"""
        if candidate.kind == MemoryCandidateKind.USER_PROFILE_FACT:
            return await self._repository.set_user_profile_fact_status(
                db,
                fact=_as_profile_fact(record),
                status=status,
            )
        if candidate.kind == MemoryCandidateKind.RELATIONSHIP_EVENT:
            return await self._repository.set_relationship_event_status(
                db,
                event=_as_relationship_event(record),
                status=status,
            )
        if candidate.kind == MemoryCandidateKind.EXPLICIT_NOTE:
            return await self._repository.set_explicit_note_status(
                db,
                note=_as_explicit_note(record),
                status=status,
            )
        raise ValueError(f"Unsupported memory candidate kind: {candidate.kind}")

    @staticmethod
    def _is_same_record(left: MemoryRecord, right: MemoryRecord) -> bool:
        if left is right:
            return True
        left_id = getattr(left, "id", None)
        right_id = getattr(right, "id", None)
        return left_id is not None and right_id is not None and int(left_id) == int(right_id)

    @staticmethod
    def _same_text(left: MemoryRecord, right: MemoryRecord) -> bool:
        """比较两条记忆内容在去首尾空白后是否一致。"""
        return left.content.strip() == right.content.strip()


def _as_profile_fact(record: MemoryRecord) -> UserProfileFact:
    """将通用记忆记录视为用户画像事实。"""
    return cast(UserProfileFact, record)


def _as_relationship_event(record: MemoryRecord) -> RelationshipEvent:
    """将通用记忆记录视为关系事件。"""
    return cast(RelationshipEvent, record)


def _as_explicit_note(record: MemoryRecord) -> ExplicitNote:
    """将通用记忆记录视为显式笔记。"""
    return cast(ExplicitNote, record)
