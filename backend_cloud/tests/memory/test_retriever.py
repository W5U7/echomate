from __future__ import annotations

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

from app.contracts.runtime import CharacterRuntimeState, RuntimeIntent
from app.memory.retriever import MemoryRetriever


class FakeRepository:
    async def list_active_user_profile_facts(self, db, *, user_id, character_id, limit=50):  # type: ignore[no-untyped-def]
        return [
            SimpleNamespace(
                id=1,
                content="用户喜欢黑咖啡",
                salience=90,
                updated_at=datetime.now(timezone.utc) - timedelta(days=1),
            ),
            SimpleNamespace(
                id=2,
                content="用户讨厌太甜的饮料",
                salience=40,
                updated_at=datetime.now(timezone.utc) - timedelta(days=60),
            ),
        ]

    async def list_active_relationship_events(self, db, *, user_id, character_id, limit=50):  # type: ignore[no-untyped-def]
        return [
            SimpleNamespace(
                id=3,
                content="用户昨天因为项目压力向角色寻求安慰",
                salience=80,
                event_date=datetime.now(timezone.utc) - timedelta(days=2),
            )
        ]

    async def list_active_explicit_notes(self, db, *, user_id, character_id, limit=50):  # type: ignore[no-untyped-def]
        return [
            SimpleNamespace(
                id=4,
                content="下周提醒用户交报告",
                updated_at=datetime.now(timezone.utc),
            )
        ]

    async def get_conversation_summary(self, db, *, conversation_id):  # type: ignore[no-untyped-def]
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


async def test_memory_retriever_returns_top_memories_and_summary() -> None:
    retriever = MemoryRetriever(repository=FakeRepository(), top_k=2)  # type: ignore[arg-type]

    result = await retriever.retrieve(
        object(),  # type: ignore[arg-type]
        state=make_state(),
        intent=RuntimeIntent(needs_memory=True),
    )

    assert [item.memory_id for item in result.memories] == [1, 3]
    assert result.memories[0].memory_type == "user_profile_fact"
    assert result.memories[0].keyword_score is not None
    assert result.memories[0].salience_score == 0.9
    assert result.memories[0].recency_score is not None
    assert result.memories[0].matched_terms
    assert result.memories[0].reason is not None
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
