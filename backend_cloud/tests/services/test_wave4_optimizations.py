from __future__ import annotations

from datetime import datetime, timezone
from types import SimpleNamespace

import pytest

from app.contracts.runtime import CharacterRuntimeState, RuntimeIntent
from app.core.errors import ValidationError
from app.lorebook.matcher import LorebookMatcher
from app.memory.llm_extractor import is_unusable_memory_text
from app.memory.retriever import MemoryRetriever, _tokenize
from app.memory.review_service import MemoryReviewService
from app.memory.types import MemoryCandidateKind, MemoryExtractionCandidate, MemoryReviewAction
from app.models.enums import MemoryRecordStatus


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


@pytest.mark.asyncio
async def test_memory_review_unified_filter_and_batch_cache() -> None:
    assert is_unusable_memory_text("用户周末常去清吧") is False
    assert is_unusable_memory_text("用户家里养了几只猫") is False
    assert is_unusable_memory_text("用户喜欢喝什么吗") is True

    active_list_calls = 0

    class CountingRepo:
        async def list_active_user_profile_facts(self, *_args: object, **_kwargs: object) -> list[object]:
            nonlocal active_list_calls
            active_list_calls += 1
            return []

        async def set_user_profile_fact_status(self, _db: object, *, fact: object, status: MemoryRecordStatus) -> object:
            fact.status = status  # type: ignore[attr-defined]
            return fact

    service = MemoryReviewService(repository=CountingRepo())  # type: ignore[arg-type]
    c1 = MemoryExtractionCandidate(MemoryCandidateKind.USER_PROFILE_FACT, "用户周末常去清吧", 85, 70, "r", fact_type="like")
    c2 = MemoryExtractionCandidate(MemoryCandidateKind.USER_PROFILE_FACT, "用户叫小明", 85, 70, "r", fact_type="name")
    r1 = SimpleNamespace(id=1, user_id=1, character_id=2, fact_type="like", content=c1.content, status=MemoryRecordStatus.CANDIDATE)
    r2 = SimpleNamespace(id=2, user_id=1, character_id=2, fact_type="name", content=c2.content, status=MemoryRecordStatus.CANDIDATE)

    result = await service.review_created_records(db=object(), candidates=[c1, c2], records=[r1, r2])  # type: ignore[arg-type]
    assert [d.action for d in result.decisions] == [MemoryReviewAction.ACTIVATED, MemoryReviewAction.ACTIVATED]
    assert active_list_calls == 1


@pytest.mark.asyncio
async def test_memory_retriever_bigram_tokens_and_optional_summary_skip() -> None:
    tokens = _tokenize("CONTACT_USER 喜欢喝手冲咖啡")
    assert "contact_user" not in tokens
    assert "咖啡" in tokens and "手冲" in tokens

    summary_called = False

    class FakeRepo:
        async def list_active_user_profile_facts(self, *_a: object, **_kw: object) -> list[object]:
            return [SimpleNamespace(id=1, content="喜欢手冲咖啡", salience=80, updated_at=datetime.now(timezone.utc))]

        async def list_active_relationship_events(self, *_a: object, **_kw: object) -> list[object]:
            return []

        async def list_active_explicit_notes(self, *_a: object, **_kw: object) -> list[object]:
            return []

        async def get_conversation_summary(self, *_a: object, **_kw: object) -> None:
            nonlocal summary_called
            summary_called = True
            return None

    state = CharacterRuntimeState(1, 2, 3, "喝手冲咖啡", None, "t")
    res = await MemoryRetriever(repository=FakeRepo()).retrieve(  # type: ignore[arg-type]
        object(), state=state, intent=RuntimeIntent(needs_memory=True), include_summary=False  # type: ignore[arg-type]
    )
    assert [m.memory_id for m in res.memories] == [1]
    assert summary_called is False
