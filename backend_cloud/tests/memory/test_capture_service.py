from __future__ import annotations

from contextlib import asynccontextmanager
from datetime import datetime, timezone
from types import SimpleNamespace
from uuid import uuid4

from app.contracts.runtime import RuntimeReplyResult
from app.memory.capture_service import MemoryCaptureService
from app.memory.types import MemoryCandidateKind, MemoryExtractionCandidate, MemoryReviewAction
from app.models.enums import MemoryRecordStatus
from app.contracts.message import InboundUserMessageCommand, PendingMessageBatch, ProactiveRuntimeContext


class _FakeDb:
    async def commit(self) -> None:
        return None

    async def rollback(self) -> None:
        return None


def _session_factory(db: object | None = None):
    target = db if db is not None else _FakeDb()

    @asynccontextmanager
    async def _ctx():
        yield target

    return _ctx


class FakeRepository:
    def __init__(self) -> None:
        self.profile_calls: list[dict[str, object]] = []
        self.event_calls: list[dict[str, object]] = []
        self.note_calls: list[dict[str, object]] = []
        self.status_calls: list[dict[str, object]] = []
        self.update_calls: list[dict[str, object]] = []
        self.active_profile_records: list[object] = []
        self.active_event_records: list[object] = []
        self.active_note_records: list[object] = []
        self.existing_by_capture_key: dict[str, object] = {}

    async def insert_user_profile_fact_on_conflict_do_nothing(self, db, **kwargs):  # type: ignore[no-untyped-def]
        key = str(kwargs["capture_key"])
        if key in self.existing_by_capture_key:
            return None
        self.profile_calls.append({"db": db, **kwargs})
        row = SimpleNamespace(kind="profile", **kwargs)
        self.existing_by_capture_key[key] = row
        return row

    async def insert_relationship_event_on_conflict_do_nothing(self, db, **kwargs):  # type: ignore[no-untyped-def]
        key = str(kwargs["capture_key"])
        if key in self.existing_by_capture_key:
            return None
        self.event_calls.append({"db": db, **kwargs})
        row = SimpleNamespace(kind="event", **kwargs)
        self.existing_by_capture_key[key] = row
        return row

    async def insert_explicit_note_on_conflict_do_nothing(self, db, **kwargs):  # type: ignore[no-untyped-def]
        key = str(kwargs["capture_key"])
        if key in self.existing_by_capture_key:
            return None
        self.note_calls.append({"db": db, **kwargs})
        row = SimpleNamespace(kind="note", **kwargs)
        self.existing_by_capture_key[key] = row
        return row

    async def get_relationship_event_by_capture_key(self, db, *, capture_key):  # type: ignore[no-untyped-def]
        return self.existing_by_capture_key.get(capture_key)

    async def list_active_user_profile_facts(self, db, *, user_id, character_id, limit=50):  # type: ignore[no-untyped-def]
        return self.active_profile_records

    async def list_active_relationship_events(self, db, *, user_id, character_id, limit=50):  # type: ignore[no-untyped-def]
        return self.active_event_records

    async def list_active_explicit_notes(self, db, *, user_id, character_id, limit=50):  # type: ignore[no-untyped-def]
        return self.active_note_records

    async def set_user_profile_fact_status(self, db, *, fact, status):  # type: ignore[no-untyped-def]
        fact.status = status
        self.status_calls.append({"db": db, "record": fact, "status": status})
        return fact

    async def set_relationship_event_status(self, db, *, event, status):  # type: ignore[no-untyped-def]
        event.status = status
        self.status_calls.append({"db": db, "record": event, "status": status})
        return event

    async def set_explicit_note_status(self, db, *, note, status):  # type: ignore[no-untyped-def]
        note.status = status
        self.status_calls.append({"db": db, "record": note, "status": status})
        return note

    async def replace_relationship_event_digest(  # type: ignore[no-untyped-def]
        self, db, *, event, content, title, confidence, salience
    ):
        event.content = content
        event.title = title
        event.confidence = confidence
        event.salience = salience
        self.update_calls.append(
            {
                "db": db,
                "event": event,
                "content": content,
                "title": title,
                "confidence": confidence,
                "salience": salience,
            }
        )
        return event


class FakeLLMExtractor:
    def __init__(self, candidates: list[MemoryExtractionCandidate]) -> None:
        self.candidates = candidates
        self.calls: list[dict[str, object]] = []
        self.screen_calls: list[dict[str, object]] = []

    async def extract(
        self,
        *,
        user_text: str,
        assistant_text: str | None = None,
    ) -> list[MemoryExtractionCandidate]:
        self.calls.append(
            {
                "user_text": user_text,
                "assistant_text": assistant_text,
            }
        )
        return self.candidates

    async def extract_screen_observation(
        self,
        *,
        observation_text: str,
        assistant_text: str | None = None,
        existing_digest: str | None = None,
    ) -> list[MemoryExtractionCandidate]:
        self.screen_calls.append(
            {
                "observation_text": observation_text,
                "assistant_text": assistant_text,
                "existing_digest": existing_digest,
            }
        )
        return self.candidates


def make_batch(text: str) -> PendingMessageBatch:
    received_at = datetime(2026, 5, 24, 12, 0, tzinfo=timezone.utc)
    command = InboundUserMessageCommand(
        user_id=1,
        character_id=10,
        conversation_id=100,
        user_message_id=501,
        raw_text=text,
        normalized_text=text,
        request_id=uuid4().hex,
        trace_id="trace-memory-capture",
        received_at=received_at,
    )
    return PendingMessageBatch(
        user_id=command.user_id,
        character_id=command.character_id,
        conversation_id=command.conversation_id or 100,
        request_ids=[command.request_id],
        messages=[command],
        merged_text=command.normalized_text,
        window_started_at=received_at,
        window_closed_at=received_at,
        trace_id=command.trace_id,
    )


def make_runtime_result() -> RuntimeReplyResult:
    return RuntimeReplyResult(
        raw_output_text='{"visible_text": "ok", "emotion": "calm"}',
        visible_text="ok",
        emotion="calm",
    )


async def test_memory_capture_service_writes_profile_fact_as_candidate() -> None:
    repository = FakeRepository()
    llm_extractor = FakeLLMExtractor(
        [
            MemoryExtractionCandidate(
                kind=MemoryCandidateKind.USER_PROFILE_FACT,
                content="CONTACT_USER 喜欢黑咖啡",
                confidence=86,
                salience=70,
                reason="llm_extraction",
                fact_type="like",
            )
        ]
    )
    service = MemoryCaptureService(repository=repository, llm_extractor=llm_extractor)  # type: ignore[arg-type]
    db = _FakeDb()

    result = await service.capture_turn_with_short_transactions(
        session_factory=_session_factory(db),  # type: ignore[arg-type]
        batch=make_batch("\u8bf7\u8bb0\u4f4f\u6211\u559c\u6b22\u9ed1\u5496\u5561"),
        runtime_result=make_runtime_result(),
    )

    assert len(result.created_records) == 1
    assert len(repository.profile_calls) == 1
    call = repository.profile_calls[0]
    assert call["db"] is db
    assert call["character_id"] == 10
    assert call["fact_type"] == "like"
    assert call["content"] == "CONTACT_USER 喜欢黑咖啡"
    assert call["source_message_ids"] == [501]
    assert str(call["capture_key"]).startswith("user_profile_fact:")
    assert call["status"] == MemoryRecordStatus.CANDIDATE
    assert result.review_result is not None
    assert result.review_result.decisions[0].action == MemoryReviewAction.ACTIVATED
    assert result.created_records[0].status == MemoryRecordStatus.ACTIVE
    assert repository.status_calls[0]["status"] == MemoryRecordStatus.ACTIVE
    assert len(llm_extractor.calls) == 1


async def test_memory_capture_service_writes_explicit_note_as_candidate() -> None:
    repository = FakeRepository()
    llm_extractor = FakeLLMExtractor(
        [
            MemoryExtractionCandidate(
                kind=MemoryCandidateKind.EXPLICIT_NOTE,
                content="CONTACT_USER 请求 SELF_BOT 提醒：下周交报告",
                confidence=82,
                salience=80,
                reason="llm_extraction",
                note_type="reminder",
            )
        ]
    )
    service = MemoryCaptureService(repository=repository, llm_extractor=llm_extractor)  # type: ignore[arg-type]

    result = await service.capture_turn_with_short_transactions(
        session_factory=_session_factory(),  # type: ignore[arg-type]
        batch=make_batch("\u522b\u5fd8\u4e86\u4e0b\u5468\u63d0\u9192\u6211\u4ea4\u62a5\u544a"),
        runtime_result=make_runtime_result(),
    )

    assert len(repository.note_calls) == 1
    call = repository.note_calls[0]
    assert call["character_id"] == 10
    assert call["conversation_id"] == 100
    assert call["content"] == "CONTACT_USER 请求 SELF_BOT 提醒：下周交报告"
    assert call["note_type"] == "reminder"
    assert call["source_message_id"] == 501
    assert str(call["capture_key"]).startswith("explicit_note:")
    assert call["status"] == MemoryRecordStatus.CANDIDATE
    assert result.review_result is not None
    assert result.review_result.decisions[0].action == MemoryReviewAction.ACTIVATED
    assert result.created_records[0].status == MemoryRecordStatus.ACTIVE
    assert repository.status_calls[0]["status"] == MemoryRecordStatus.ACTIVE
    assert len(llm_extractor.calls) == 1


async def test_memory_capture_service_skips_plain_small_talk() -> None:
    repository = FakeRepository()
    llm_extractor = FakeLLMExtractor([])
    service = MemoryCaptureService(repository=repository, llm_extractor=llm_extractor)  # type: ignore[arg-type]

    result = await service.capture_turn_with_short_transactions(
        session_factory=_session_factory(),  # type: ignore[arg-type]
        batch=make_batch("\u665a\u4e0a\u597d"),
        runtime_result=make_runtime_result(),
    )

    assert result.candidates == []
    assert result.created_records == []
    assert result.review_result is None
    assert repository.profile_calls == []
    assert repository.event_calls == []
    assert repository.note_calls == []


async def test_memory_capture_service_uses_llm_extractor() -> None:
    repository = FakeRepository()
    llm_extractor = FakeLLMExtractor(
        [
            MemoryExtractionCandidate(
                kind=MemoryCandidateKind.USER_PROFILE_FACT,
                content="CONTACT_USER 平常喝冰美式",
                confidence=86,
                salience=70,
                reason="llm_extraction",
                fact_type="preference",
            )
        ]
    )
    service = MemoryCaptureService(repository=repository, llm_extractor=llm_extractor)  # type: ignore[arg-type]

    result = await service.capture_turn_with_short_transactions(
        session_factory=_session_factory(),  # type: ignore[arg-type]
        batch=make_batch("我平常都喝冰美式，不太碰奶茶"),
        runtime_result=make_runtime_result(),
    )

    assert len(llm_extractor.calls) == 1
    assert len(repository.profile_calls) == 1
    assert repository.profile_calls[0]["character_id"] == 10
    assert repository.profile_calls[0]["content"] == "CONTACT_USER 平常喝冰美式"
    assert repository.profile_calls[0]["fact_type"] == "preference"
    assert result.review_result is not None
    assert result.review_result.decisions[0].action == MemoryReviewAction.ACTIVATED
    assert result.created_records[0].status == MemoryRecordStatus.ACTIVE


async def test_memory_capture_service_skips_existing_capture_key() -> None:
    repository = FakeRepository()
    llm_extractor = FakeLLMExtractor(
        [
            MemoryExtractionCandidate(
                kind=MemoryCandidateKind.USER_PROFILE_FACT,
                content="CONTACT_USER 喜欢黑咖啡",
                confidence=86,
                salience=70,
                reason="llm_extraction",
                fact_type="like",
            )
        ]
    )
    service = MemoryCaptureService(repository=repository, llm_extractor=llm_extractor)  # type: ignore[arg-type]
    batch = make_batch("\u8bf7\u8bb0\u4f4f\u6211\u559c\u6b22\u9ed1\u5496\u5561")

    first_result = await service.capture_turn_with_short_transactions(
        session_factory=_session_factory(),  # type: ignore[arg-type]
        batch=batch,
        runtime_result=make_runtime_result(),
    )
    second_result = await service.capture_turn_with_short_transactions(
        session_factory=_session_factory(),  # type: ignore[arg-type]
        batch=batch,
        runtime_result=make_runtime_result(),
    )

    assert len(first_result.created_records) == 1
    assert second_result.candidates
    assert second_result.created_records == []
    assert second_result.review_result is None
    assert len(repository.profile_calls) == 1


def make_proactive_batch(
    *,
    source: str = "proactive_screen_observation",
    trigger_type: str = "screen",
    screen_summary: str | None = "VS Code 正在编辑 Python 文件",
    screen_activity: str | None = "coding",
    screen_change_summary: str | None = None,
) -> PendingMessageBatch:
    received_at = datetime(2026, 5, 24, 12, 0, tzinfo=timezone.utc)
    return PendingMessageBatch(
        user_id=1,
        character_id=10,
        conversation_id=100,
        request_ids=["proactive-1"],
        messages=[],
        merged_text="请只依据提供的屏幕观察事实，做一句自然、克制的轻量评论。",
        window_started_at=received_at,
        window_closed_at=received_at,
        trace_id="trace-screen-memory",
        source=source,  # type: ignore[arg-type]
        display_target="live2d",
        trigger_type=trigger_type,  # type: ignore[arg-type]
        companion_mode=True,
        turn_kind="proactive",
        observation_id="obs-1",
        proactive_context=ProactiveRuntimeContext(
            source=source,  # type: ignore[arg-type]
            trigger_type=trigger_type,  # type: ignore[arg-type]
            display_target="live2d",
            companion_mode=True,
            interaction_type="screen_comment" if trigger_type == "screen" else "periodic_checkin",
            observation_id="obs-1",
            screen_summary=screen_summary,
            screen_activity=screen_activity,
            screen_change_summary=screen_change_summary,
        ),
    )


async def test_memory_capture_service_writes_screen_observation_as_review_candidate() -> None:
    repository = FakeRepository()
    llm_extractor = FakeLLMExtractor(
        [
            MemoryExtractionCandidate(
                kind=MemoryCandidateKind.RELATIONSHIP_EVENT,
                content="CONTACT_USER 正在使用代码编辑器",
                confidence=92,
                salience=70,
                reason="llm_extraction",
                event_type="important_share",
            ),
            MemoryExtractionCandidate(
                kind=MemoryCandidateKind.USER_PROFILE_FACT,
                content="CONTACT_USER 是程序员",
                confidence=90,
                salience=80,
                reason="llm_extraction",
                fact_type="occupation",
            ),
        ]
    )
    service = MemoryCaptureService(repository=repository, llm_extractor=llm_extractor)  # type: ignore[arg-type]

    result = await service.capture_turn_with_short_transactions(
        session_factory=_session_factory(),  # type: ignore[arg-type]
        batch=make_proactive_batch(),
        runtime_result=make_runtime_result(),
    )

    assert llm_extractor.calls == []
    assert len(llm_extractor.screen_calls) == 1
    assert "画面摘要：VS Code 正在编辑 Python 文件" in str(
        llm_extractor.screen_calls[0]["observation_text"]
    )
    assert "请只依据提供的屏幕观察事实" not in str(llm_extractor.screen_calls[0]["observation_text"])
    assert len(repository.event_calls) == 1
    assert repository.profile_calls == []
    call = repository.event_calls[0]
    assert call["event_type"] == "screen_observation"
    assert call["content"] == "CONTACT_USER 正在使用代码编辑器"
    assert call["confidence"] == 75
    assert call["status"] == MemoryRecordStatus.CANDIDATE
    assert call["title"] == "2026-05-24 屏幕纪要"
    assert call["capture_key"] == "relationship_event:daily_screen:1:10:2026-05-24"
    assert result.review_result is not None
    assert result.review_result.decisions[0].action == MemoryReviewAction.KEPT_CANDIDATE
    assert result.created_records[0].status == MemoryRecordStatus.CANDIDATE


async def test_memory_capture_service_updates_same_day_screen_digest() -> None:
    repository = FakeRepository()
    first_extractor = FakeLLMExtractor(
        [
            MemoryExtractionCandidate(
                kind=MemoryCandidateKind.RELATIONSHIP_EVENT,
                content="CONTACT_USER 今天主要在使用代码编辑器",
                confidence=70,
                salience=55,
                reason="llm_extraction",
                event_type="screen_observation",
            )
        ]
    )
    service = MemoryCaptureService(repository=repository, llm_extractor=first_extractor)  # type: ignore[arg-type]
    await service.capture_turn_with_short_transactions(
        session_factory=_session_factory(),  # type: ignore[arg-type]
        batch=make_proactive_batch(),
        runtime_result=make_runtime_result(),
    )

    second_extractor = FakeLLMExtractor(
        [
            MemoryExtractionCandidate(
                kind=MemoryCandidateKind.RELATIONSHIP_EVENT,
                content="CONTACT_USER 今天先写代码，后来改去浏览文档",
                confidence=70,
                salience=55,
                reason="llm_extraction",
                event_type="screen_observation",
            )
        ]
    )
    service = MemoryCaptureService(repository=repository, llm_extractor=second_extractor)  # type: ignore[arg-type]
    result = await service.capture_turn_with_short_transactions(
        session_factory=_session_factory(),  # type: ignore[arg-type]
        batch=make_proactive_batch(
            screen_summary="浏览器打开着文档站点",
            screen_activity="browsing",
            screen_change_summary="从编辑器切到浏览器",
        ),
        runtime_result=make_runtime_result(),
    )

    assert len(repository.event_calls) == 1
    assert len(repository.update_calls) == 1
    assert second_extractor.screen_calls[0]["existing_digest"] == "CONTACT_USER 今天主要在使用代码编辑器"
    assert repository.update_calls[0]["content"] == "CONTACT_USER 今天先写代码，后来改去浏览文档"
    assert result.review_result is not None
    assert result.review_result.decisions[0].action == MemoryReviewAction.KEPT_CANDIDATE
    assert result.created_records[0].content == "CONTACT_USER 今天先写代码，后来改去浏览文档"


async def test_memory_capture_service_does_not_rewrite_user_locked_daily_digest() -> None:
    repository = FakeRepository()
    existing = SimpleNamespace(
        status=MemoryRecordStatus.ACTIVE,
        locked_by_user=True,
        content="CONTACT_USER 今天已经手工修订确认的纪要",
        capture_key="relationship_event:daily_screen:1:10:2026-05-24",
    )
    repository.existing_by_capture_key[existing.capture_key] = existing
    llm_extractor = FakeLLMExtractor(
        [
            MemoryExtractionCandidate(
                kind=MemoryCandidateKind.RELATIONSHIP_EVENT,
                content="CONTACT_USER 又打开了编辑器",
                confidence=70,
                salience=55,
                reason="llm_extraction",
                event_type="screen_observation",
            )
        ]
    )
    service = MemoryCaptureService(repository=repository, llm_extractor=llm_extractor)  # type: ignore[arg-type]

    result = await service.capture_turn_with_short_transactions(
        session_factory=_session_factory(),  # type: ignore[arg-type]
        batch=make_proactive_batch(),
        runtime_result=make_runtime_result(),
    )

    assert existing.content == "CONTACT_USER 今天已经手工修订确认的纪要"
    assert repository.update_calls == []
    assert len(repository.event_calls) == 1
    assert repository.event_calls[0]["capture_key"] == "relationship_event:daily_screen:1:10:2026-05-24:auto_ext"
    assert result.created_records[0].content == "CONTACT_USER 又打开了编辑器"


async def test_memory_capture_service_skips_idle_proactive_without_screen_facts() -> None:
    repository = FakeRepository()
    llm_extractor = FakeLLMExtractor(
        [
            MemoryExtractionCandidate(
                kind=MemoryCandidateKind.RELATIONSHIP_EVENT,
                content="CONTACT_USER 今天心情不错",
                confidence=80,
                salience=50,
                reason="llm_extraction",
                event_type="emotional_state",
            )
        ]
    )
    service = MemoryCaptureService(repository=repository, llm_extractor=llm_extractor)  # type: ignore[arg-type]

    result = await service.capture_turn_with_short_transactions(
        session_factory=_session_factory(),  # type: ignore[arg-type]
        batch=make_proactive_batch(
            source="proactive_idle",
            trigger_type="idle",
            screen_summary=None,
            screen_activity=None,
        ),
        runtime_result=make_runtime_result(),
    )

    assert result.candidates == []
    assert result.created_records == []
    assert llm_extractor.calls == []
    assert llm_extractor.screen_calls == []
    assert repository.event_calls == []
