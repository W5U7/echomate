"""用例 E：统一 character_memories 表下的屏幕纪要闭环（规范化、同日覆盖、正向反馈提权、人工编辑锁定、双路召回）。"""

from __future__ import annotations

from contextlib import asynccontextmanager
from datetime import datetime, timezone
from uuid import uuid4

from app.character_runtime.context_planner import ContextPlanner
from app.contracts.message import (
    InboundUserMessageCommand,
    PendingMessageBatch,
    ProactiveRuntimeContext,
)
from app.contracts.runtime import (
    CharacterRuntimeState,
    RuntimeIntent,
    RuntimeReplyResult,
)
from app.db.database import import_models
from app.memory.capture_service import MemoryCaptureService
from app.memory.llm_extractor import MemoryDigestCandidatePayload, is_unusable_memory_text
from app.memory.retriever import MemoryRetriever
from app.memory.screen_observation_capture import (
    SCREEN_OBSERVATION_EVENT_TYPE,
    normalize_screen_observation_statement,
    promote_daily_screen_observation_on_feedback,
)
from app.memory.types import MemoryCandidateKind, MemoryExtractionCandidate
from app.models.memory import CharacterMemory


import_models()


class _FakeDb:
    async def flush(self) -> None:
        return None

    async def commit(self) -> None:
        return None

    async def rollback(self) -> None:
        return None


def _session_factory(db: object):
    @asynccontextmanager
    async def _ctx():
        yield db

    return _ctx


class _InMemoryMemoryRepository:
    def __init__(self) -> None:
        self._next_id = 1
        self.by_capture_key: dict[str, CharacterMemory] = {}
        self.memories: list[CharacterMemory] = []

    async def get_character_memory_by_capture_key(self, db: object, *, capture_key: str) -> CharacterMemory | None:
        _ = db
        return self.by_capture_key.get(capture_key)

    async def insert_character_memory_on_conflict_do_nothing(
        self,
        db: object,
        *,
        user_id: int,
        character_id: int,
        category: str,
        content: str,
        capture_key: str,
        conversation_id: int | None = None,
        pinned: bool = False,
        locked_by_user: bool = False,
        salience: int = 60,
    ) -> CharacterMemory | None:
        _ = db
        if capture_key in self.by_capture_key:
            return None
        now = datetime.now(timezone.utc)
        row = CharacterMemory(
            id=self._next_id,
            user_id=user_id,
            character_id=character_id,
            conversation_id=conversation_id,
            category=category,
            content=content,
            capture_key=capture_key,
            pinned=pinned,
            locked_by_user=locked_by_user,
            salience=salience,
            created_at=now,
            updated_at=now,
        )
        self._next_id += 1
        self.memories.append(row)
        self.by_capture_key[capture_key] = row
        return row

    async def update_character_memory(
        self,
        db: object,
        *,
        memory: CharacterMemory,
        content: str | None = None,
        category: str | None = None,
        pinned: bool | None = None,
        locked_by_user: bool | None = None,
        salience: int | None = None,
    ) -> CharacterMemory:
        _ = db
        if content is not None:
            memory.content = content
        if category is not None:
            memory.category = category
        if pinned is not None:
            memory.pinned = pinned
        if locked_by_user is not None:
            memory.locked_by_user = locked_by_user
        if salience is not None:
            memory.salience = salience
        return memory

    async def list_character_memories(
        self,
        db: object,
        *,
        user_id: int,
        character_id: int,
        limit: int = 60,
    ) -> list[CharacterMemory]:
        _ = db
        return [
            m
            for m in self.memories
            if m.user_id == user_id and m.character_id == character_id
        ][:limit]

    async def get_conversation_summary(self, db: object, *, conversation_id: int) -> None:
        _ = db, conversation_id
        return None


class _StubScreenExtractor:
    def __init__(self, payloads: list[list[MemoryExtractionCandidate]]) -> None:
        self._payloads = list(payloads)

    async def extract_screen_observation(self, **_kwargs: object) -> list[MemoryExtractionCandidate]:
        return self._payloads.pop(0)


def _make_screen_batch(summary: str) -> PendingMessageBatch:
    now = datetime(2026, 5, 24, 14, 0, tzinfo=timezone.utc)
    return PendingMessageBatch(
        user_id=2,
        character_id=3,
        conversation_id=41,
        request_ids=[f"req_{uuid4().hex[:8]}"],
        messages=[
            InboundUserMessageCommand(
                user_id=2,
                character_id=3,
                conversation_id=41,
                user_message_id=None,
                raw_text=summary,
                normalized_text=summary,
                request_id=f"req_{uuid4().hex[:8]}",
                trace_id="trace_mem_e",
                received_at=now,
            )
        ],
        merged_text=summary,
        window_started_at=now,
        window_closed_at=now,
        trace_id="trace_mem_e",
        source="proactive_screen_observation",
        display_target="live2d",
        trigger_type="screen",
        observation_id=f"obs_{uuid4().hex[:8]}",
        companion_mode=True,
        proactive_context=ProactiveRuntimeContext(
            source="proactive_screen_observation",
            trigger_type="screen",
            display_target="live2d",
            companion_mode=True,
            interaction_type="screen_comment",
            observation_id="obs_mem_e",
            screen_summary=summary,
            screen_activity="coding",
            screen_change_summary="编辑器出现异步连接报错",
        ),
        turn_kind="proactive",
    )


def test_vlm_question_style_summary_is_normalized_cleanly() -> None:
    raw_vlm_summary = "在 VS Code 中排查为什么异步数据库连接超时，怎么修好呢？"
    normalized = normalize_screen_observation_statement(raw_vlm_summary)

    assert "CONTACT_USER" in normalized
    assert "为什么" not in normalized
    assert "怎么" not in normalized
    assert "?" not in normalized and "？" not in normalized
    assert is_unusable_memory_text(normalized) is False

    payload = MemoryDigestCandidatePayload(
        type="relationship_event",
        event_type=SCREEN_OBSERVATION_EVENT_TYPE,
        content=raw_vlm_summary,
        confidence=70,
        salience=55,
    )
    assert "CONTACT_USER" in payload.content
    assert "？" not in payload.content


async def test_screen_memory_capture_feedback_boost_lock_and_prompt_attribution() -> None:
    repo = _InMemoryMemoryRepository()
    db = _FakeDb()
    extractor = _StubScreenExtractor(
        [
            [
                MemoryExtractionCandidate(
                    kind=MemoryCandidateKind.RELATIONSHIP_EVENT,
                    content="CONTACT_USER 在 VS Code 中排查异步数据库连接超时",
                    confidence=72,
                    salience=55,
                    reason="screen_digest",
                    event_type=SCREEN_OBSERVATION_EVENT_TYPE,
                )
            ],
            [
                MemoryExtractionCandidate(
                    kind=MemoryCandidateKind.RELATIONSHIP_EVENT,
                    content="CONTACT_USER 在 VS Code 中修复了异步连接池超时问题",
                    confidence=74,
                    salience=55,
                    reason="screen_digest",
                    event_type=SCREEN_OBSERVATION_EVENT_TYPE,
                )
            ],
        ]
    )
    service = MemoryCaptureService(llm_extractor=extractor, repository=repo)  # type: ignore[arg-type]
    runtime_result = RuntimeReplyResult(raw_output_text="{}", visible_text="加油！", emotion="calm")

    # 1. Initial capture creates unified character_memories row with category='event'
    r1 = await service.capture_turn_with_short_transactions(
        session_factory=_session_factory(db),  # type: ignore[arg-type]
        batch=_make_screen_batch("排查数据库连接超时"),
        runtime_result=runtime_result,
    )
    assert len(r1.created_records) == 1
    record = r1.created_records[0]
    assert record.category == "event"
    assert record.salience == 55

    # 2. Positive feedback boosts salience on today's screen digest
    boosted = await promote_daily_screen_observation_on_feedback(
        db=db,  # type: ignore[arg-type]
        repository=repo,
        user_id=2,
        character_id=3,
        now=datetime(2026, 5, 24, 14, 5, tzinfo=timezone.utc),
    )
    assert boosted is record
    assert record.salience == 70

    # 3. Retriever returns screen_digest memory_type and ContextPlanner attributes it as observed (not spoken)
    retriever = MemoryRetriever(repository=repo)  # type: ignore[arg-type]
    state = CharacterRuntimeState(
        user_id=2,
        character_id=3,
        conversation_id=41,
        current_user_message="数据库连接超时修好了吗",
        current_message_time=None,
        trace_id="trace_recall",
    )
    recalled = await retriever.retrieve(
        db,  # type: ignore[arg-type]
        state=state,
        intent=RuntimeIntent(needs_memory=True),
    )
    assert len(recalled.memories) == 1
    assert recalled.memories[0].memory_type == "screen_digest"
    state.retrieved_memories = recalled.memories
    formatted = ContextPlanner._format_retrieved_memories(state)
    assert "过往屏幕纪要（系统曾观察到，非用户口述）" in formatted

    # 4. User edit locks the record so subsequent screen digests won't overwrite it
    await repo.update_character_memory(
        db,
        memory=record,
        content="用户手动备注：已改用连接池预热解决",
        locked_by_user=True,
    )
    r2 = await service.capture_turn_with_short_transactions(
        session_factory=_session_factory(db),  # type: ignore[arg-type]
        batch=_make_screen_batch("修复连接池超时"),
        runtime_result=runtime_result,
    )
    assert r2.created_records == []
    assert record.content == "用户手动备注：已改用连接池预热解决"
