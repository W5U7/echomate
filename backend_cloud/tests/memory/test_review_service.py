from __future__ import annotations

from types import SimpleNamespace

import pytest

from app.memory.review_service import MemoryReviewService
from app.memory.types import MemoryCandidateKind, MemoryExtractionCandidate, MemoryReviewAction
from app.models.enums import MemoryRecordStatus


class FakeRepository:
    def __init__(self) -> None:
        self.active_profile_records: list[object] = []
        self.active_event_records: list[object] = []
        self.active_note_records: list[object] = []
        self.status_calls: list[dict[str, object]] = []

    async def list_active_user_profile_facts(self, db, *, user_id, character_id, limit=50):  # type: ignore[no-untyped-def]
        return self.active_profile_records

    async def list_active_relationship_events(self, db, *, user_id, character_id, limit=50):  # type: ignore[no-untyped-def]
        return self.active_event_records

    async def list_active_explicit_notes(self, db, *, user_id, character_id, limit=50):  # type: ignore[no-untyped-def]
        return self.active_note_records

    async def set_user_profile_fact_status(self, db, *, fact, status):  # type: ignore[no-untyped-def]
        fact.status = status
        self.status_calls.append({"record": fact, "status": status})
        return fact

    async def set_relationship_event_status(self, db, *, event, status):  # type: ignore[no-untyped-def]
        event.status = status
        self.status_calls.append({"record": event, "status": status})
        return event

    async def set_explicit_note_status(self, db, *, note, status):  # type: ignore[no-untyped-def]
        note.status = status
        self.status_calls.append({"record": note, "status": status})
        return note


def make_profile_record(
    *,
    content: str = "\u7528\u6237\u559c\u6b22\u9ed1\u5496\u5561",
    fact_type: str = "like",
    confidence: int = 75,
    status: MemoryRecordStatus = MemoryRecordStatus.CANDIDATE,
) -> object:
    return SimpleNamespace(
        user_id=1,
        character_id=10,
        fact_type=fact_type,
        content=content,
        confidence=confidence,
        salience=70,
        status=status,
    )


async def test_memory_review_service_activates_high_confidence_profile_fact() -> None:
    repository = FakeRepository()
    service = MemoryReviewService(repository=repository)  # type: ignore[arg-type]
    record = make_profile_record(confidence=95)
    candidate = MemoryExtractionCandidate(
        kind=MemoryCandidateKind.USER_PROFILE_FACT,
        content=record.content,
        confidence=record.confidence,
        salience=70,
        reason="profile_pattern",
        fact_type="like",
    )

    result = await service.review_created_records(
        db=object(),  # type: ignore[arg-type]
        candidates=[candidate],
        records=[record],
    )

    assert result.decisions[0].action == MemoryReviewAction.ACTIVATED
    assert record.status == MemoryRecordStatus.ACTIVE
    assert repository.status_calls[0]["status"] == MemoryRecordStatus.ACTIVE


async def test_memory_review_service_rejects_mismatched_candidates_and_records() -> None:
    service = MemoryReviewService(repository=FakeRepository())  # type: ignore[arg-type]
    candidate = MemoryExtractionCandidate(
        kind=MemoryCandidateKind.USER_PROFILE_FACT,
        content="用户喜欢黑咖啡",
        confidence=95,
        salience=70,
        reason="profile_pattern",
        fact_type="like",
    )

    with pytest.raises(ValueError, match="same length"):
        await service.review_created_records(
            db=object(),  # type: ignore[arg-type]
            candidates=[candidate],
            records=[],
        )


async def test_memory_review_service_activates_medium_confidence_profile_fact_by_default() -> None:
    repository = FakeRepository()
    service = MemoryReviewService(repository=repository)  # type: ignore[arg-type]
    record = make_profile_record(confidence=75)
    candidate = MemoryExtractionCandidate(
        kind=MemoryCandidateKind.USER_PROFILE_FACT,
        content=record.content,
        confidence=record.confidence,
        salience=70,
        reason="profile_pattern",
        fact_type="like",
    )

    result = await service.review_created_records(
        db=object(),  # type: ignore[arg-type]
        candidates=[candidate],
        records=[record],
    )

    assert result.decisions[0].action == MemoryReviewAction.ACTIVATED
    assert result.decisions[0].reason == "auto_activated"
    assert record.status == MemoryRecordStatus.ACTIVE
    assert repository.status_calls[0]["status"] == MemoryRecordStatus.ACTIVE


async def test_memory_review_service_activates_explicit_note_by_default() -> None:
    repository = FakeRepository()
    service = MemoryReviewService(repository=repository)  # type: ignore[arg-type]
    record = SimpleNamespace(
        user_id=1,
        character_id=10,
        note_type="memo",
        content="用户不喜欢连续追问",
        confidence=70,
        salience=65,
        status=MemoryRecordStatus.CANDIDATE,
    )
    candidate = MemoryExtractionCandidate(
        kind=MemoryCandidateKind.EXPLICIT_NOTE,
        content=record.content,
        confidence=70,
        salience=65,
        reason="explicit_memory_directive",
        note_type="memo",
    )

    result = await service.review_created_records(
        db=object(),  # type: ignore[arg-type]
        candidates=[candidate],
        records=[record],
    )

    assert result.decisions[0].action == MemoryReviewAction.ACTIVATED
    assert record.status == MemoryRecordStatus.ACTIVE
    assert repository.status_calls[0]["status"] == MemoryRecordStatus.ACTIVE


async def test_memory_review_service_contradicts_old_single_value_fact() -> None:
    repository = FakeRepository()
    old_record = make_profile_record(
        content="用户叫阿明",
        fact_type="name",
        status=MemoryRecordStatus.ACTIVE,
    )
    repository.active_profile_records = [old_record]
    service = MemoryReviewService(repository=repository)  # type: ignore[arg-type]
    new_record = make_profile_record(
        content="用户叫小明",
        fact_type="name",
        confidence=75,
    )
    candidate = MemoryExtractionCandidate(
        kind=MemoryCandidateKind.USER_PROFILE_FACT,
        content=new_record.content,
        confidence=new_record.confidence,
        salience=70,
        reason="profile_pattern",
        fact_type="name",
    )

    result = await service.review_created_records(
        db=object(),  # type: ignore[arg-type]
        candidates=[candidate],
        records=[new_record],
    )

    assert result.decisions[0].action == MemoryReviewAction.ACTIVATED
    assert result.decisions[0].reason == "conflicting_active_memory_replaced"
    assert old_record.status == MemoryRecordStatus.CONTRADICTED
    assert new_record.status == MemoryRecordStatus.ACTIVE
    assert [call["status"] for call in repository.status_calls] == [
        MemoryRecordStatus.CONTRADICTED,
        MemoryRecordStatus.ACTIVE,
    ]


async def test_memory_review_service_archives_duplicate_profile_fact() -> None:
    repository = FakeRepository()
    repository.active_profile_records = [make_profile_record(status=MemoryRecordStatus.ACTIVE)]
    service = MemoryReviewService(repository=repository)  # type: ignore[arg-type]
    record = make_profile_record(confidence=95)
    candidate = MemoryExtractionCandidate(
        kind=MemoryCandidateKind.USER_PROFILE_FACT,
        content=record.content,
        confidence=record.confidence,
        salience=70,
        reason="profile_pattern",
        fact_type="like",
    )

    result = await service.review_created_records(
        db=object(),  # type: ignore[arg-type]
        candidates=[candidate],
        records=[record],
    )

    assert result.decisions[0].action == MemoryReviewAction.ARCHIVED_DUPLICATE
    assert record.status == MemoryRecordStatus.ARCHIVED


async def test_memory_review_service_archives_question_like_profile_fact() -> None:
    repository = FakeRepository()
    service = MemoryReviewService(repository=repository)  # type: ignore[arg-type]
    record = make_profile_record(content="用户喜欢喝什么吗", confidence=95)
    candidate = MemoryExtractionCandidate(
        kind=MemoryCandidateKind.USER_PROFILE_FACT,
        content=record.content,
        confidence=record.confidence,
        salience=70,
        reason="profile_pattern",
        fact_type="like",
    )

    result = await service.review_created_records(
        db=object(),  # type: ignore[arg-type]
        candidates=[candidate],
        records=[record],
    )

    assert result.decisions[0].action == MemoryReviewAction.ARCHIVED_INVALID
    assert result.decisions[0].reason == "invalid_memory_content"
    assert record.status == MemoryRecordStatus.ARCHIVED


async def test_memory_review_service_keeps_low_confidence_relationship_event() -> None:
    repository = FakeRepository()
    service = MemoryReviewService(repository=repository)  # type: ignore[arg-type]
    record = SimpleNamespace(
        user_id=1,
        character_id=10,
        event_type="emotional_state",
        content="\u7528\u6237\u8868\u8fbe\u4e86\u538b\u529b",
        confidence=55,
        salience=55,
        status=MemoryRecordStatus.CANDIDATE,
    )
    candidate = MemoryExtractionCandidate(
        kind=MemoryCandidateKind.RELATIONSHIP_EVENT,
        content=record.content,
        confidence=55,
        salience=55,
        reason="emotion_signal",
        event_type="emotional_state",
    )

    result = await service.review_created_records(
        db=object(),  # type: ignore[arg-type]
        candidates=[candidate],
        records=[record],
    )

    assert result.decisions[0].action == MemoryReviewAction.KEPT_CANDIDATE
    assert record.status == MemoryRecordStatus.CANDIDATE
    assert repository.status_calls == []


async def test_memory_review_service_activates_relationship_event() -> None:
    repository = FakeRepository()
    service = MemoryReviewService(repository=repository)  # type: ignore[arg-type]
    record = SimpleNamespace(
        user_id=1,
        character_id=10,
        event_type="important_share",
        content="\u7528\u6237\u5206\u4eab\u4e86\u91cd\u8981\u8fdb\u5c55",
        confidence=95,
        salience=80,
        status=MemoryRecordStatus.CANDIDATE,
    )
    candidate = MemoryExtractionCandidate(
        kind=MemoryCandidateKind.RELATIONSHIP_EVENT,
        content=record.content,
        confidence=95,
        salience=80,
        reason="emotion_signal",
        event_type="important_share",
    )

    result = await service.review_created_records(
        db=object(),  # type: ignore[arg-type]
        candidates=[candidate],
        records=[record],
    )

    assert result.decisions[0].action == MemoryReviewAction.ACTIVATED
    assert record.status == MemoryRecordStatus.ACTIVE
