from __future__ import annotations

from datetime import datetime, timezone
from types import SimpleNamespace

import pytest

from app.contracts.runtime import CharacterRuntimeState, RuntimeIntent
from app.core.errors import ValidationError
from app.lorebook.matcher import LorebookMatcher
from app.memory.llm_extractor import is_unusable_memory_text
from app.memory.retriever import MemoryRetriever, _tokenize


def test_lorebook_matcher_blocks_nested_quantifier_redos_patterns() -> None:
    row = SimpleNamespace(
        id=1,
        enabled=True,
        title="danger",
        content="secret",
        priority=10,
        token_budget=100,
        trigger_type="regex",
        regex_pattern="(a+)+$",
        trigger_keys=[],
    )
    with pytest.raises(ValidationError) as exc_info:
        LorebookMatcher(strict=True)._match_row(row, query="aaaaaaaaaaaaaaaaaaaa!")  # type: ignore[arg-type]
    assert exc_info.value.code == "LOREBOOK_REGEX_PATTERN_INVALID"


def test_memory_unusable_text_filter_handles_statement_vs_question() -> None:
    assert is_unusable_memory_text("用户周末常去清吧") is False
    assert is_unusable_memory_text("用户家里养了几只猫") is False
    assert is_unusable_memory_text("用户喜欢喝什么吗") is True


@pytest.mark.asyncio
async def test_memory_retriever_bigram_tokens_pinned_priority_and_optional_summary_skip() -> None:
    tokens = _tokenize("CONTACT_USER 喜欢喝手冲咖啡")
    assert "contact_user" not in tokens
    assert "咖啡" in tokens and "手冲" in tokens

    summary_called = False

    class FakeRepo:
        async def list_character_memories(self, *_a: object, **_kw: object) -> list[object]:
            return [
                SimpleNamespace(
                    id=1,
                    category="profile",
                    content="喜欢手冲咖啡",
                    pinned=False,
                    salience=80,
                    capture_key=None,
                    updated_at=datetime.now(timezone.utc),
                ),
                SimpleNamespace(
                    id=2,
                    category="note",
                    content="置顶重要设定：绝对不要剧透",
                    pinned=True,
                    salience=60,
                    capture_key=None,
                    updated_at=datetime.now(timezone.utc),
                ),
            ]

        async def get_conversation_summary(self, *_a: object, **_kw: object) -> None:
            nonlocal summary_called
            summary_called = True
            return None

    state = CharacterRuntimeState(1, 2, 3, "喝手冲咖啡", None, "t")
    res = await MemoryRetriever(repository=FakeRepo()).retrieve(  # type: ignore[arg-type]
        object(), state=state, intent=RuntimeIntent(needs_memory=True), include_summary=False  # type: ignore[arg-type]
    )
    assert {m.memory_id for m in res.memories} == {1, 2}
    assert summary_called is False
