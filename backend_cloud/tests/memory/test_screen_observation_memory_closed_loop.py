"""用例 E：分层屏幕记忆闭环（陈述句规范化、增量重审激活、正向反馈晋升、人工编辑防覆写、双路召回）。"""

from __future__ import annotations

from contextlib import asynccontextmanager
from datetime import datetime, timezone
from uuid import uuid4

from app.character_runtime.context_planner import ContextPlanner
from app.character_runtime.intent_classifier import IntentClassifier
from app.contracts.message import (
    InboundUserMessageCommand,
    PendingMessageBatch,
    ProactiveRuntimeContext,
)
from app.contracts.runtime import (
    CharacterRuntimeState,
    RetrievedMemory,
    RuntimeReplyResult,
)
from app.db.database import import_models
from app.memory.capture_service import MemoryCaptureService
from app.memory.llm_extractor import MemoryDigestCandidatePayload, is_unusable_memory_text
from app.memory.repository import MemoryRepository
from app.memory.screen_observation_capture import (
    SCREEN_OBSERVATION_EVENT_TYPE,
    SCREEN_OBSERVATION_MAX_SALIENCE,
    normalize_screen_observation_statement,
    prepare_screen_observation_candidates,
)
from app.memory.types import MemoryCandidateKind, MemoryExtractionCandidate
from app.models.enums import MemoryRecordStatus
from app.models.memory import RelationshipEvent


import_models()


class _FakeDb:
    def __init__(self) -> None:
        self.flush_count = 0

    async def flush(self) -> None:
        self.flush_count += 1

    async def commit(self) -> None:
        return None

    async def rollback(self) -> None:
        return None


def _session_factory(db: object):
    @asynccontextmanager
    async def _ctx():
        yield db

    return _ctx


class _InMemoryEventRepository:
    """支持真实 RelationshipEvent 模型字段（merge_count / locked_by_user / status）的状态化内存仓库。"""

    def __init__(self) -> None:
        self._next_id = 1
        self.by_capture_key: dict[str, RelationshipEvent] = {}
        self.events: list[RelationshipEvent] = []
        self._real_repo = MemoryRepository()

    async def get_relationship_event_by_capture_key(
        self,
        db: object,
        *,
        capture_key: str,
    ) -> RelationshipEvent | None:
        return self.by_capture_key.get(capture_key)

    async def insert_relationship_event_on_conflict_do_nothing(
        self,
        db: object,
        *,
        user_id: int,
        character_id: int,
        conversation_id: int | None,
        event_type: str,
        content: str,
        event_date: datetime,
        source_message_ids: list[int],
        capture_key: str,
        confidence: int,
        salience: int,
        status: MemoryRecordStatus,
        title: str | None = None,
    ) -> RelationshipEvent:
        row = RelationshipEvent(
            id=self._next_id,
            user_id=user_id,
            character_id=character_id,
            conversation_id=conversation_id,
            event_type=event_type,
            title=title,
            content=content,
            event_date=event_date,
            source_message_ids=list(source_message_ids),
            capture_key=capture_key,
            confidence=confidence,
            salience=salience,
            status=status,
            merge_count=1,
            locked_by_user=False,
        )
        self._next_id += 1
        self.events.append(row)
        self.by_capture_key[capture_key] = row
        return row

    async def replace_relationship_event_digest(
        self,
        db: object,
        *,
        event: RelationshipEvent,
        content: str,
        title: str | None = None,
        confidence: int,
        salience: int,
        merge_count: int | None = None,
    ) -> RelationshipEvent:
        return await self._real_repo.replace_relationship_event_digest(
            db,  # type: ignore[arg-type]
            event=event,
            content=content,
            title=title,
            confidence=confidence,
            salience=salience,
            merge_count=merge_count,
        )

    async def update_relationship_event(
        self,
        db: object,
        *,
        event: RelationshipEvent,
        updates: dict[str, object],
    ) -> RelationshipEvent:
        return await self._real_repo.update_relationship_event(
            db,  # type: ignore[arg-type]
            event=event,
            updates=updates,
        )

    async def list_active_relationship_events(
        self,
        db: object,
        *,
        user_id: int,
        character_id: int,
        limit: int = 50,
    ) -> list[RelationshipEvent]:
        return [
            item
            for item in self.events
            if item.user_id == user_id
            and item.character_id == character_id
            and item.status == MemoryRecordStatus.ACTIVE
        ][:limit]

    async def set_relationship_event_status(
        self,
        db: object,
        *,
        event: RelationshipEvent,
        status: MemoryRecordStatus,
    ) -> RelationshipEvent:
        event.status = status
        return event


class _StubScreenExtractor:
    def __init__(self, payloads: list[list[MemoryExtractionCandidate]]) -> None:
        self._payloads = list(payloads)
        self.calls: list[dict[str, object]] = []

    async def extract_screen_observation(
        self,
        *,
        observation_text: str,
        assistant_text: str | None = None,
        existing_digest: str | None = None,
    ) -> list[MemoryExtractionCandidate]:
        self.calls.append(
            {
                "observation_text": observation_text,
                "assistant_text": assistant_text,
                "existing_digest": existing_digest,
            }
        )
        return self._payloads.pop(0)


def _make_screen_batch(
    *,
    user_id: int,
    character_id: int,
    conversation_id: int,
    summary: str,
) -> PendingMessageBatch:
    now = datetime(2026, 5, 24, 14, 0, tzinfo=timezone.utc)
    return PendingMessageBatch(
        user_id=user_id,
        character_id=character_id,
        conversation_id=conversation_id,
        request_ids=[f"req_{uuid4().hex[:8]}"],
        messages=[
            InboundUserMessageCommand(
                user_id=user_id,
                character_id=character_id,
                conversation_id=conversation_id,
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


def test_vlm_question_style_summary_is_normalized_and_passes_review_validators() -> None:
    raw_vlm_summary = "在 VS Code 中排查为什么异步数据库连接超时，怎么修好呢？"
    normalized = normalize_screen_observation_statement(raw_vlm_summary)

    assert "CONTACT_USER" in normalized
    assert "为什么" not in normalized
    assert "怎么" not in normalized
    assert "?" not in normalized and "？" not in normalized
    assert is_unusable_memory_text(normalized) is False

    # MemoryDigestCandidatePayload 校验器自动规范化并放行
    payload = MemoryDigestCandidatePayload.model_validate(
        {
            "type": "relationship_event",
            "event_type": "screen_observation",
            "content": raw_vlm_summary,
            "confidence": 75,
            "salience": 65,
        }
    )
    assert payload.content.startswith("CONTACT_USER")
    assert is_unusable_memory_text(payload.content) is False

    prepared = prepare_screen_observation_candidates(
        [
            MemoryExtractionCandidate(
                kind=MemoryCandidateKind.RELATIONSHIP_EVENT,
                content=raw_vlm_summary,
                confidence=75,
                salience=70,
                reason="vlm_screen",
                event_type="screen_observation",
            )
        ]
    )
    assert len(prepared) == 1
    assert prepared[0].salience <= SCREEN_OBSERVATION_MAX_SALIENCE
    assert is_unusable_memory_text(prepared[0].content) is False


async def test_screen_observation_incremental_consolidation_promotes_and_respects_user_lock() -> None:
    db = _FakeDb()
    repo = _InMemoryEventRepository()
    extractor = _StubScreenExtractor(
        [
            [
                MemoryExtractionCandidate(
                    kind=MemoryCandidateKind.RELATIONSHIP_EVENT,
                    content="在 VS Code 中排查为什么数据库连接超时",
                    confidence=72,
                    salience=65,
                    reason="vlm",
                    event_type=SCREEN_OBSERVATION_EVENT_TYPE,
                )
            ],
            [
                MemoryExtractionCandidate(
                    kind=MemoryCandidateKind.RELATIONSHIP_EVENT,
                    content="CONTACT_USER 先排查连接池超时，又修改了异步事务配置",
                    confidence=74,
                    salience=60,
                    reason="vlm",
                    event_type=SCREEN_OBSERVATION_EVENT_TYPE,
                )
            ],
            [
                MemoryExtractionCandidate(
                    kind=MemoryCandidateKind.RELATIONSHIP_EVENT,
                    content="CONTACT_USER 连续排查连接池超时、修改异步配置并运行 pytest 回归",
                    confidence=75,
                    salience=60,
                    reason="vlm",
                    event_type=SCREEN_OBSERVATION_EVENT_TYPE,
                )
            ],
            [
                MemoryExtractionCandidate(
                    kind=MemoryCandidateKind.RELATIONSHIP_EVENT,
                    content="CONTACT_USER 下午继续重构前端渲染器并通过了全部单测",
                    confidence=75,
                    salience=55,
                    reason="vlm",
                    event_type=SCREEN_OBSERVATION_EVENT_TYPE,
                )
            ],
            [
                MemoryExtractionCandidate(
                    kind=MemoryCandidateKind.RELATIONSHIP_EVENT,
                    content="CONTACT_USER 晚上开始编写盲测评测脚本",
                    confidence=75,
                    salience=55,
                    reason="vlm",
                    event_type=SCREEN_OBSERVATION_EVENT_TYPE,
                )
            ],
        ]
    )
    service = MemoryCaptureService(repository=repo, llm_extractor=extractor)  # type: ignore[arg-type]
    runtime_result = RuntimeReplyResult(raw_output_text="{}", visible_text="辛苦啦", emotion="calm")

    # 第 1 次观察：保持 CANDIDATE（防止碎屏污染）
    r1 = await service.capture_turn_with_short_transactions(
        session_factory=_session_factory(db),  # type: ignore[arg-type]
        batch=_make_screen_batch(
            user_id=1,
            character_id=10,
            conversation_id=100,
            summary="第1帧：VS Code 连接超时",
        ),
        runtime_result=runtime_result,
    )
    event = r1.created_records[0]
    assert isinstance(event, RelationshipEvent)
    assert event.status == MemoryRecordStatus.CANDIDATE
    assert event.salience <= SCREEN_OBSERVATION_MAX_SALIENCE
    assert event.merge_count == 1

    # 第 2 次合并：仍为 CANDIDATE，但显式执行审核
    r2 = await service.capture_turn_with_short_transactions(
        session_factory=_session_factory(db),  # type: ignore[arg-type]
        batch=_make_screen_batch(
            user_id=1,
            character_id=10,
            conversation_id=100,
            summary="第2帧：修改异步事务配置",
        ),
        runtime_result=runtime_result,
    )
    assert r2.review_result is not None
    assert event.merge_count == 2
    assert event.status == MemoryRecordStatus.CANDIDATE

    # 第 3 次合并：merge_count == 3 -> 置信度巩固至 >=85 并自动晋升 ACTIVE
    r3 = await service.capture_turn_with_short_transactions(
        session_factory=_session_factory(db),  # type: ignore[arg-type]
        batch=_make_screen_batch(
            user_id=1,
            character_id=10,
            conversation_id=100,
            summary="第3帧：运行 pytest 回归",
        ),
        runtime_result=runtime_result,
    )
    assert r3.review_result is not None
    assert event.merge_count == 3
    assert event.confidence >= 85
    assert event.status == MemoryRecordStatus.ACTIVE
    assert event.locked_by_user is False

    # 第 4 次合并：已自动 ACTIVE 但未人工锁定 -> 允许继续增量更新（不丢下午活动）
    await service.capture_turn_with_short_transactions(
        session_factory=_session_factory(db),  # type: ignore[arg-type]
        batch=_make_screen_batch(
            user_id=1,
            character_id=10,
            conversation_id=100,
            summary="第4帧：重构前端渲染器",
        ),
        runtime_result=runtime_result,
    )
    assert "重构前端渲染器" in event.content
    assert event.merge_count == 4

    # 用户手工修订纪要 -> MemoryRepository.update_relationship_event 将 locked_by_user 置为 True
    await repo.update_relationship_event(
        db,
        event=event,
        updates={"content": "CONTACT_USER 今天手动确认的重点：完成异步连接池修复"},
    )
    assert event.locked_by_user is True

    # 此后绝不覆写原记录，新观察写入 :auto_ext
    r5 = await service.capture_turn_with_short_transactions(
        session_factory=_session_factory(db),  # type: ignore[arg-type]
        batch=_make_screen_batch(
            user_id=1,
            character_id=10,
            conversation_id=100,
            summary="第5帧：编写盲测评测脚本",
        ),
        runtime_result=runtime_result,
    )
    assert event.content == "CONTACT_USER 今天手动确认的重点：完成异步连接池修复"
    assert len(r5.created_records) == 1
    ext_event = r5.created_records[0]
    assert isinstance(ext_event, RelationshipEvent)
    assert ext_event.id != event.id
    assert ext_event.capture_key.endswith(":auto_ext")
    assert "盲测评测脚本" in ext_event.content


async def test_positive_feedback_boosts_candidate_digest_to_active() -> None:
    db = _FakeDb()
    repo = _InMemoryEventRepository()
    extractor = _StubScreenExtractor(
        [
            [
                MemoryExtractionCandidate(
                    kind=MemoryCandidateKind.RELATIONSHIP_EVENT,
                    content="CONTACT_USER 在排查 TypeScript 类型错误 TS2345",
                    confidence=75,
                    salience=55,
                    reason="vlm",
                    event_type=SCREEN_OBSERVATION_EVENT_TYPE,
                )
            ]
        ]
    )
    service = MemoryCaptureService(repository=repo, llm_extractor=extractor)  # type: ignore[arg-type]
    now = datetime(2026, 5, 24, 14, 0, tzinfo=timezone.utc)
    r1 = await service.capture_turn_with_short_transactions(
        session_factory=_session_factory(db),  # type: ignore[arg-type]
        batch=_make_screen_batch(
            user_id=1,
            character_id=10,
            conversation_id=100,
            summary="排查 TS2345",
        ),
        runtime_result=RuntimeReplyResult(raw_output_text="{}", visible_text="加油", emotion="calm"),
    )
    event = r1.created_records[0]
    assert event.status == MemoryRecordStatus.CANDIDATE

    promoted = await service.promote_daily_screen_observation_on_feedback(
        db=db,  # type: ignore[arg-type]
        user_id=1,
        character_id=10,
        now=now,
    )
    assert promoted is not None
    assert promoted.id == event.id
    assert promoted.confidence == 95
    assert promoted.status == MemoryRecordStatus.ACTIVE


def test_dual_path_recall_tags_screen_observation_in_proactive_and_regular_chat() -> None:
    screen_memory = RetrievedMemory(
        memory_type="relationship_event",
        memory_id=42,
        content="CONTACT_USER 昨天在 VS Code 中排查 TS2345 空值错误",
        score=0.91,
        salience=55,
        source=RelationshipEvent(
            id=42,
            user_id=1,
            character_id=10,
            event_type="screen_observation",
            content="CONTACT_USER 昨天在 VS Code 中排查 TS2345 空值错误",
            confidence=90,
            salience=55,
            status=MemoryRecordStatus.ACTIVE,
        ),
    )

    classifier = IntentClassifier()
    planner = ContextPlanner()

    # 路径 1：后续主动话题互动召回
    screen_state = CharacterRuntimeState(
        user_id=1,
        character_id=10,
        conversation_id=100,
        current_user_message="",
        current_message_time=None,
        trace_id="trace_recall_screen",
        turn_kind="proactive",
        retrieval_query="VS Code TS2345",
        proactive_context=ProactiveRuntimeContext(
            source="system_nudge",
            trigger_type="manual",
            display_target="live2d",
            companion_mode=True,
            interaction_type="manual_topic",
            suggested_topic="VS Code 修复类型问题",
        ),
        retrieved_memories=[screen_memory],
    )
    screen_intent = classifier.classify(screen_state)
    assert screen_intent.needs_memory is True
    screen_plan = planner.plan(state=screen_state, intent=screen_intent)
    memory_blocks = [b for b in screen_plan.blocks if b.name == "relevant_user_facts"]
    assert len(memory_blocks) == 1
    assert "[过往屏幕纪要（系统曾观察到，非用户口述）:42]" in memory_blocks[0].content

    # 路径 2：日常主聊天 chat 召回
    chat_state = CharacterRuntimeState(
        user_id=1,
        character_id=10,
        conversation_id=101,
        current_user_message="昨晚那个 TypeScript 报错我终于修完啦",
        current_message_time=None,
        trace_id="trace_recall_chat",
        turn_kind="user",
        retrieved_memories=[screen_memory],
    )
    chat_intent = classifier.classify(chat_state)
    assert chat_intent.needs_memory is True
    chat_plan = planner.plan(state=chat_state, intent=chat_intent)
    chat_memory_blocks = [b for b in chat_plan.blocks if b.name == "relevant_user_facts"]
    assert len(chat_memory_blocks) == 1
    assert "[过往屏幕纪要（系统曾观察到，非用户口述）:42]" in chat_memory_blocks[0].content
