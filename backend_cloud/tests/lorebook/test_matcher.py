from __future__ import annotations

from types import SimpleNamespace

import pytest

from app.contracts.runtime import CharacterRuntimeState
from app.core.errors import ValidationError
from app.lorebook.matcher import LorebookMatcher


class FakeRepository:
    def __init__(self, rows: list[object]) -> None:
        self.rows = rows
        self.calls: list[dict[str, object]] = []

    async def list_enabled_entries(self, db, *, character_id, limit=100):  # type: ignore[no-untyped-def]
        self.calls.append({"db": db, "character_id": character_id, "limit": limit})
        return self.rows


def make_state(text: str) -> CharacterRuntimeState:
    return CharacterRuntimeState(
        user_id=1,
        character_id=10,
        conversation_id=100,
        current_user_message=text,
        current_message_time=None,
        trace_id="trace",
    )


def make_row(**kwargs: object) -> SimpleNamespace:
    values = {
        "id": 1,
        "title": "台北生活",
        "content": "冰冰住在台北。",
        "trigger_type": "keyword",
        "trigger_keys": ["台北"],
        "regex_pattern": None,
        "priority": 50,
        "token_budget": 120,
        "enabled": True,
    }
    values.update(kwargs)
    return SimpleNamespace(**values)


@pytest.mark.asyncio
async def test_lorebook_matcher_matches_keyword_entries() -> None:
    repository = FakeRepository(
        [
            make_row(id=1, title="台北生活", trigger_keys=["台北", "中山區"], priority=60),
            make_row(id=2, title="美甲职业", content="冰冰是行动美甲师。", trigger_keys=["美甲"], priority=90),
            make_row(id=3, title="未触发", trigger_keys=["夜市"], priority=100),
        ]
    )
    matcher = LorebookMatcher(repository=repository, max_entries=3)  # type: ignore[arg-type]

    entries = await matcher.match(object(), state=make_state("今天想聊台北美甲"))

    assert [entry.entry_id for entry in entries] == [2, 1]
    assert entries[0].matched_keys == ["美甲"]
    assert repository.calls[0]["character_id"] == 10


@pytest.mark.asyncio
async def test_lorebook_matcher_supports_always_and_regex() -> None:
    repository = FakeRepository(
        [
            make_row(id=4, title="常驻设定", trigger_type="always", trigger_keys=[], priority=30),
            make_row(id=5, title="台北区域", trigger_type="regex", regex_pattern="中山[區区]", priority=80),
        ]
    )
    matcher = LorebookMatcher(repository=repository)  # type: ignore[arg-type]

    entries = await matcher.match(object(), state=make_state("你住中山區吗"))

    assert [entry.entry_id for entry in entries] == [5, 4]
    assert entries[0].matched_keys == ["中山[區区]"]
    assert entries[1].matched_keys == ["always"]


@pytest.mark.asyncio
async def test_lorebook_matcher_ignores_disabled_and_empty_entries() -> None:
    repository = FakeRepository(
        [
            make_row(id=6, enabled=False, trigger_keys=["台北"]),
            make_row(id=7, content="", trigger_keys=["台北"]),
        ]
    )
    matcher = LorebookMatcher(repository=repository)  # type: ignore[arg-type]

    entries = await matcher.match(object(), state=make_state("台北"))

    assert entries == []


@pytest.mark.asyncio
async def test_lorebook_matcher_raises_invalid_stored_regex() -> None:
    repository = FakeRepository([make_row(id=8, trigger_type="regex", regex_pattern="[", priority=100)])
    matcher = LorebookMatcher(repository=repository)  # type: ignore[arg-type]

    with pytest.raises(ValidationError) as exc_info:
        await matcher.match(object(), state=make_state("台北"))

    assert exc_info.value.code == "LOREBOOK_REGEX_PATTERN_INVALID"


@pytest.mark.asyncio
async def test_lorebook_matcher_raises_missing_regex_pattern() -> None:
    repository = FakeRepository([make_row(id=9, trigger_type="regex", regex_pattern="")])
    matcher = LorebookMatcher(repository=repository)  # type: ignore[arg-type]

    with pytest.raises(ValidationError) as exc_info:
        await matcher.match(object(), state=make_state("台北"))

    assert exc_info.value.code == "LOREBOOK_REGEX_PATTERN_REQUIRED"


@pytest.mark.asyncio
async def test_lorebook_matcher_raises_invalid_trigger_type() -> None:
    repository = FakeRepository([make_row(id=10, trigger_type="semantic")])
    matcher = LorebookMatcher(repository=repository)  # type: ignore[arg-type]

    with pytest.raises(ValidationError) as exc_info:
        await matcher.match(object(), state=make_state("台北"))

    assert exc_info.value.code == "LOREBOOK_TRIGGER_TYPE_INVALID"


@pytest.mark.asyncio
async def test_lorebook_matcher_raises_invalid_entry_id() -> None:
    repository = FakeRepository([make_row(id=None, trigger_type="always", trigger_keys=[])])
    matcher = LorebookMatcher(repository=repository)  # type: ignore[arg-type]

    with pytest.raises(ValidationError) as exc_info:
        await matcher.match(object(), state=make_state("台北"))

    assert exc_info.value.code == "LOREBOOK_ENTRY_ID_INVALID"


@pytest.mark.asyncio
async def test_lorebook_matcher_raises_invalid_token_budget() -> None:
    repository = FakeRepository([make_row(id=11, token_budget=0)])
    matcher = LorebookMatcher(repository=repository)  # type: ignore[arg-type]

    with pytest.raises(ValidationError) as exc_info:
        await matcher.match(object(), state=make_state("台北"))

    assert exc_info.value.code == "LOREBOOK_ENTRY_NUMBER_INVALID"


@pytest.mark.asyncio
async def test_lorebook_matcher_raises_empty_keyword_keys() -> None:
    repository = FakeRepository([make_row(id=12, trigger_keys=[""])])
    matcher = LorebookMatcher(repository=repository)  # type: ignore[arg-type]

    with pytest.raises(ValidationError) as exc_info:
        await matcher.match(object(), state=make_state("台北"))

    assert exc_info.value.code == "LOREBOOK_TRIGGER_KEYS_INVALID"
