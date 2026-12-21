from __future__ import annotations

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

from app.contracts.runtime import CharacterRuntimeState, RuntimeIntent
from app.memory.retriever import MemoryRetriever, _tokenize


class FakeRepository:
    async def list_character_memories(self, db, *, user_id, character_id, limit=60):  # type: ignore[no-untyped-def]
        _ = db, user_id, character_id, limit
        return [
            SimpleNamespace(
                id=1,
                category="profile",
                content="用户喜欢黑咖啡",
                pinned=False,
                salience=90,
                capture_key=None,
                updated_at=datetime.now(timezone.utc) - timedelta(days=1),
            ),
            SimpleNamespace(
                id=2,
                category="profile",
                content="用户讨厌太甜的饮料",
                pinned=False,
                salience=40,
                capture_key=None,
                updated_at=datetime.now(timezone.utc) - timedelta(days=60),
            ),
            SimpleNamespace(
                id=3,
                category="event",
                content="用户昨天因为项目压力向角色寻求安慰",
                pinned=False,
                salience=80,
                capture_key=None,
                updated_at=datetime.now(timezone.utc) - timedelta(days=2),
            ),
            SimpleNamespace(
                id=4,
                category="note",
                content="下周提醒用户交报告",
                pinned=True,
                salience=60,
                capture_key=None,
                updated_at=datetime.now(timezone.utc) - timedelta(days=10),
            ),
        ]

    async def get_conversation_summary(self, db, *, conversation_id):  # type: ignore[no-untyped-def]
        _ = db, conversation_id
        return SimpleNamespace(id=5, summary_text="用户正在重构 EchoMate。", token_estimate=12)


def make_state(text: str = "你还记得我喜欢什么咖啡吗") -> CharacterRuntimeState:
    return CharacterRuntimeState(
        user_id=1,
        character_id=10,
        conversation_id=100,
        current_user_message=text,
        current_message_time=None,
        trace_id="trace",
    )


async def test_memory_retriever_returns_top_memories_with_pinned_priority_and_summary() -> None:
    retriever = MemoryRetriever(repository=FakeRepository(), top_k=2)  # type: ignore[arg-type]

    result = await retriever.retrieve(
        object(),  # type: ignore[arg-type]
        state=make_state(),
        intent=RuntimeIntent(needs_memory=True),
    )

    assert len(result.memories) == 2
    assert {item.memory_id for item in result.memories} == {1, 4}
    fact_item = next(item for item in result.memories if item.memory_id == 1)
    assert fact_item.memory_type == "profile"
    assert fact_item.keyword_score is not None
    assert fact_item.salience_score == 0.9
    assert fact_item.recency_score is not None
    assert fact_item.matched_terms
    assert fact_item.reason is not None
    assert result.conversation_summary is not None
    assert result.conversation_summary.summary_text == "用户正在重构 EchoMate。"


async def test_memory_retriever_skips_when_intent_does_not_need_memory() -> None:
    retriever = MemoryRetriever(repository=FakeRepository())  # type: ignore[arg-type]

    result = await retriever.retrieve(
        object(),  # type: ignore[arg-type]
        state=make_state("晚安"),
        intent=RuntimeIntent(needs_memory=False),
    )

    assert result.memories == []
    assert result.conversation_summary is None


async def test_memory_retriever_tokenizes_cjk_bigrams_and_skips_summary_when_disabled() -> None:
    tokens = _tokenize("CONTACT_USER 喜欢喝手冲咖啡")
    assert "contact_user" not in tokens
    assert "咖啡" in tokens and "手冲" in tokens

    summary_called = False

    class SummarySpyRepository(FakeRepository):
        async def get_conversation_summary(self, db, *, conversation_id):  # type: ignore[no-untyped-def]
            nonlocal summary_called
            summary_called = True
            return await super().get_conversation_summary(db, conversation_id=conversation_id)

    result = await MemoryRetriever(repository=SummarySpyRepository(), top_k=2).retrieve(  # type: ignore[arg-type]
        object(),  # type: ignore[arg-type]
        state=make_state("喝黑咖啡"),
        intent=RuntimeIntent(needs_memory=True),
        include_summary=False,
    )

    assert {item.memory_id for item in result.memories} == {1, 4}
    assert result.conversation_summary is None
    assert summary_called is False
