from __future__ import annotations

from contextlib import asynccontextmanager
from datetime import datetime, timezone
from types import SimpleNamespace
from uuid import uuid4

from app.contracts.message import InboundUserMessageCommand, PendingMessageBatch, ProactiveRuntimeContext
from app.contracts.runtime import RuntimeReplyResult
from app.memory.capture_service import MemoryCaptureService
from app.memory.types import MemoryExtractionCandidate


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
        self.inserted: list[dict[str, object]] = []
        self.updated: list[dict[str, object]] = []
        self.by_capture_key: dict[str, SimpleNamespace] = {}

    async def insert_character_memory_on_conflict_do_nothing(self, db, **kwargs):  # type: ignore[no-untyped-def]
        key = str(kwargs["capture_key"])
        if key in self.by_capture_key:
            return None
        row = SimpleNamespace(id=len(self.inserted) + 1, locked_by_user=False, **kwargs)
        self.inserted.append({"db": db, **kwargs})
        self.by_capture_key[key] = row
        return row

    async def get_character_memory_by_capture_key(self, db, *, capture_key: str):  # type: ignore[no-untyped-def]
        _ = db
        return self.by_capture_key.get(capture_key)

    async def update_character_memory(self, db, *, memory, **kwargs):  # type: ignore[no-untyped-def]
        for k, v in kwargs.items():
            if v is not None:
                setattr(memory, k, v)
        self.updated.append({"db": db, "memory": memory, **kwargs})
        return memory


class FakeLLMExtractor:
    def __init__(self, candidates: list[MemoryExtractionCandidate]) -> None:
        self.candidates = candidates
        self.calls: list[dict[str, object]] = []
        self.screen_calls: list[dict[str, object]] = []

    async def extract(self, **kwargs: object) -> list[MemoryExtractionCandidate]:
        self.calls.append(kwargs)
        return self.candidates

    async def extract_screen_observation(self, **kwargs: object) -> list[MemoryExtractionCandidate]:
        self.screen_calls.append(kwargs)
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


async def test_memory_capture_service_persists_valid_candidates_and_filters_low_confidence_or_questions() -> None:
    repository = FakeRepository()
    llm_extractor = FakeLLMExtractor(
        [
            MemoryExtractionCandidate(
                category="profile",
                content="CONTACT_USER 喜欢黑咖啡",
                confidence=86,
                salience=70,
                reason="llm_extraction",
            ),
            MemoryExtractionCandidate(
                category="note",
                content="CONTACT_USER 下周五要交毕业论文",
                confidence=90,
                salience=80,
                reason="llm_extraction",
            ),
            MemoryExtractionCandidate(
                category="profile",
                content="CONTACT_USER 喜欢喝茶吗？",
                confidence=95,
                salience=70,
                reason="question_should_be_dropped",
            ),
            MemoryExtractionCandidate(
                category="event",
                content="低置信度猜测",
                confidence=40,
                salience=50,
                reason="low_confidence_should_be_dropped",
            ),
        ]
    )
    service = MemoryCaptureService(repository=repository, llm_extractor=llm_extractor)  # type: ignore[arg-type]
    db = _FakeDb()

    result = await service.capture_turn_with_short_transactions(
        session_factory=_session_factory(db),  # type: ignore[arg-type]
        batch=make_batch("我喜欢黑咖啡，下周五要交毕业论文"),
        runtime_result=make_runtime_result(),
    )

    assert len(result.created_records) == 2
    assert [row["category"] for row in repository.inserted] == ["profile", "note"]
    assert repository.inserted[0]["conversation_id"] is None
    assert repository.inserted[1]["conversation_id"] == 100

    # Re-running with identical candidate hits capture_key idempotency
    replay = await service.capture_turn_with_short_transactions(
        session_factory=_session_factory(db),  # type: ignore[arg-type]
        batch=make_batch("我喜欢黑咖啡，下周五要交毕业论文"),
        runtime_result=make_runtime_result(),
    )
    assert replay.created_records == []


async def test_screen_observation_daily_digest_updates_in_place_and_respects_user_lock() -> None:
    repository = FakeRepository()
    extractor = FakeLLMExtractor(
        [
            MemoryExtractionCandidate(
                category="event",
                content="CONTACT_USER 正在 VS Code 中调试后端代码",
                confidence=75,
                salience=55,
                reason="screen_digest",
            )
        ]
    )
    service = MemoryCaptureService(repository=repository, llm_extractor=extractor)  # type: ignore[arg-type]
    now = datetime(2026, 5, 24, 14, 0, tzinfo=timezone.utc)
    batch = PendingMessageBatch(
        user_id=1,
        character_id=10,
        conversation_id=100,
        request_ids=["req-1"],
        messages=[],
        merged_text="screen",
        window_started_at=now,
        window_closed_at=now,
        trace_id="trace-screen",
        source="proactive_screen_observation",
        display_target="live2d",
        trigger_type="screen",
        companion_mode=True,
        turn_kind="proactive",
        proactive_context=ProactiveRuntimeContext(
            source="proactive_screen_observation",
            trigger_type="screen",
            display_target="live2d",
            companion_mode=True,
            interaction_type="screen_comment",
            screen_summary="正在 VS Code 中调试后端代码",
        ),
    )

    first = await service.capture_turn_with_short_transactions(
        session_factory=_session_factory(),  # type: ignore[arg-type]
        batch=batch,
        runtime_result=make_runtime_result(),
    )
    assert len(first.created_records) == 1
    assert first.created_records[0].category == "event"

    # Second observation on same day updates the existing digest in place
    extractor.candidates = [
        MemoryExtractionCandidate(
            category="event",
            content="CONTACT_USER 正在 VS Code 中运行 pytest 并修复测试",
            confidence=75,
            salience=55,
            reason="screen_digest",
        )
    ]
    second = await service.capture_turn_with_short_transactions(
        session_factory=_session_factory(),  # type: ignore[arg-type]
        batch=batch,
        runtime_result=make_runtime_result(),
    )
    assert len(second.created_records) == 1
    assert len(repository.updated) == 1
    assert "pytest" in second.created_records[0].content

    # Once user edits and locks the memory, subsequent screen captures skip overwriting it
    first.created_records[0].locked_by_user = True
    third = await service.capture_turn_with_short_transactions(
        session_factory=_session_factory(),  # type: ignore[arg-type]
        batch=batch,
        runtime_result=make_runtime_result(),
    )
    assert third.created_records == []
    assert len(extractor.screen_calls) == 2


async def test_memory_capture_short_transactions_hold_zero_db_during_llm_extraction() -> None:
    active_sessions = 0
    sessions_open_during_llm: list[int] = []

    @asynccontextmanager
    async def tracking_session_factory():
        nonlocal active_sessions
        active_sessions += 1
        try:
            yield _FakeDb()
        finally:
            active_sessions -= 1

    class TrackingExtractor:
        async def extract(self, **_kwargs: object) -> list[MemoryExtractionCandidate]:
            sessions_open_during_llm.append(active_sessions)
            return []

    service = MemoryCaptureService(llm_extractor=TrackingExtractor())  # type: ignore[arg-type]
    result = await service.capture_turn_with_short_transactions(
        session_factory=tracking_session_factory,  # type: ignore[arg-type]
        batch=make_batch("今天完成记忆短事务测试"),
        runtime_result=make_runtime_result(),
    )

    assert result.created_records == []
    assert sessions_open_during_llm == [0]
    assert active_sessions == 0
