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
async def test_lorebook_matcher_skips_malformed_rows_without_aborting_valid_entries(
    caplog: pytest.LogCaptureFixture,
) -> None:
    repository = FakeRepository(
        [
            make_row(id=8, trigger_type="regex", regex_pattern="[", priority=100),
            make_row(id=9, trigger_type="regex", regex_pattern="", priority=95),
            make_row(id=10, trigger_type="semantic", priority=90),
            make_row(id=None, trigger_type="always", trigger_keys=[], priority=85),
            make_row(id=11, token_budget=0, priority=80),
            make_row(id=12, trigger_keys=[""], priority=75),
            make_row(id=13, title="有效设定", content="冰冰住在台北。", trigger_keys=["台北"], priority=50),
        ]
    )
    matcher = LorebookMatcher(repository=repository)  # type: ignore[arg-type]

    with caplog.at_level("WARNING"):
        entries = await matcher.match(object(), state=make_state("台北"))

    assert [entry.entry_id for entry in entries] == [13]
    assert "LOREBOOK_REGEX_PATTERN_INVALID" in caplog.text
    assert "LOREBOOK_TRIGGER_TYPE_INVALID" in caplog.text


@pytest.mark.asyncio
async def test_lorebook_matcher_enforces_global_total_token_budget() -> None:
    repository = FakeRepository(
        [
            make_row(
                id=1,
                title="高优条目",
                content="世" * 800,
                trigger_keys=["台北"],
                priority=90,
                token_budget=1000,
            ),
            make_row(
                id=2,
                title="中优条目",
                content="界" * 800,
                trigger_keys=["台北"],
                priority=70,
                token_budget=1000,
            ),
            make_row(
                id=3,
                title="低优超额条目",
                content="观" * 800,
                trigger_keys=["台北"],
                priority=50,
                token_budget=1000,
            ),
            make_row(
                id=4,
                title="低优精简条目",
                content="短设定",
                trigger_keys=["台北"],
                priority=40,
                token_budget=100,
            ),
        ]
    )
    matcher = LorebookMatcher(
        repository=repository,  # type: ignore[arg-type]
        max_entries=6,
        max_total_tokens=1700,
    )

    entries = await matcher.match(object(), state=make_state("台北"))

    assert [entry.entry_id for entry in entries] == [1, 2, 4]


@pytest.mark.asyncio
async def test_lorebook_matcher_strict_mode_raises_invalid_stored_regex() -> None:
    repository = FakeRepository([make_row(id=8, trigger_type="regex", regex_pattern="[", priority=100)])
    matcher = LorebookMatcher(repository=repository, strict=True)  # type: ignore[arg-type]

    with pytest.raises(ValidationError) as exc_info:
        await matcher.match(object(), state=make_state("台北"))

    assert exc_info.value.code == "LOREBOOK_REGEX_PATTERN_INVALID"


@pytest.mark.asyncio
async def test_lorebook_matcher_strict_mode_raises_missing_regex_pattern() -> None:
    repository = FakeRepository([make_row(id=9, trigger_type="regex", regex_pattern="")])
    matcher = LorebookMatcher(repository=repository, strict=True)  # type: ignore[arg-type]

    with pytest.raises(ValidationError) as exc_info:
        await matcher.match(object(), state=make_state("台北"))

    assert exc_info.value.code == "LOREBOOK_REGEX_PATTERN_REQUIRED"


@pytest.mark.asyncio
async def test_lorebook_matcher_strict_mode_raises_invalid_trigger_type() -> None:
    repository = FakeRepository([make_row(id=10, trigger_type="semantic")])
    matcher = LorebookMatcher(repository=repository, strict=True)  # type: ignore[arg-type]

    with pytest.raises(ValidationError) as exc_info:
        await matcher.match(object(), state=make_state("台北"))

    assert exc_info.value.code == "LOREBOOK_TRIGGER_TYPE_INVALID"


@pytest.mark.asyncio
async def test_lorebook_matcher_strict_mode_raises_invalid_entry_id() -> None:
    repository = FakeRepository([make_row(id=None, trigger_type="always", trigger_keys=[])])
    matcher = LorebookMatcher(repository=repository, strict=True)  # type: ignore[arg-type]

    with pytest.raises(ValidationError) as exc_info:
        await matcher.match(object(), state=make_state("台北"))

    assert exc_info.value.code == "LOREBOOK_ENTRY_ID_INVALID"


@pytest.mark.asyncio
async def test_lorebook_matcher_strict_mode_raises_invalid_token_budget() -> None:
    repository = FakeRepository([make_row(id=11, token_budget=0)])
    matcher = LorebookMatcher(repository=repository, strict=True)  # type: ignore[arg-type]

    with pytest.raises(ValidationError) as exc_info:
        await matcher.match(object(), state=make_state("台北"))

    assert exc_info.value.code == "LOREBOOK_ENTRY_NUMBER_INVALID"


@pytest.mark.asyncio
async def test_lorebook_matcher_strict_mode_raises_empty_keyword_keys() -> None:
    repository = FakeRepository([make_row(id=12, trigger_keys=[""])])
    matcher = LorebookMatcher(repository=repository, strict=True)  # type: ignore[arg-type]

    with pytest.raises(ValidationError) as exc_info:
        await matcher.match(object(), state=make_state("台北"))

    assert exc_info.value.code == "LOREBOOK_TRIGGER_KEYS_INVALID"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "bad_pattern",
    [
        "a" * 257,
        "(a+)+",
        "(.*)*",
        "([a-z]+){2,}",
        "((a+))+",
        "(?:a+b)+",
        "(a?)+",
        "(a|a)+",
        "(foo|foobar)+",
        "([a-z]|[a-m])+",
        "((a|a))+",
        "(?:[一-龥]|你好)+",
        r"(?:[\u4e00-\u9fff]|你好)+",
        r"(?:[\u4e00-\u9fff]|.)+",
        "(a{,5})+",
        ".*.*foo",
        ".*?.*?x",
        ".+?.+?x",
        "(?:.*).*x",
        "(?P<x>.*)(?P<y>.*)",
        r"[\s\S]*[\s\S]*x",
        r"(\w+)\1+",
        r"(a)(b)(c)(d)(e)(f)(g)(h)(i)(j)\10+",
    ],
)
async def test_lorebook_matcher_strict_mode_rejects_oversized_and_redos_regexes(
    bad_pattern: str,
) -> None:
    repository = FakeRepository([make_row(id=20, trigger_type="regex", regex_pattern=bad_pattern)])
    matcher = LorebookMatcher(repository=repository, strict=True)  # type: ignore[arg-type]

    with pytest.raises(ValidationError) as exc_info:
        await matcher.match(object(), state=make_state("aaaaaa"))

    assert exc_info.value.code == "LOREBOOK_REGEX_PATTERN_INVALID"


@pytest.mark.asyncio
async def test_lorebook_matcher_allows_safe_regex_variants_consistent_with_schema() -> None:
    repository = FakeRepository(
        [
            make_row(id=21, trigger_type="regex", regex_pattern="(?:foo|bar)+", priority=80),
            make_row(id=22, trigger_type="regex", regex_pattern=r"(\+)+", priority=70),
            make_row(id=23, trigger_type="regex", regex_pattern="([+])+", priority=60),
            make_row(id=24, trigger_type="regex", regex_pattern=r"(\d{2}:){2}\d{2}", priority=50),
            make_row(id=25, trigger_type="regex", regex_pattern="(?:[\u4e00-\u9fff]|[0-9])+", priority=40),
            make_row(id=26, trigger_type="regex", regex_pattern="(?:[\u4e00-\u9fff]|[\u3040-\u309f])+", priority=30),
            make_row(id=27, trigger_type="regex", regex_pattern=r"\.+.*", priority=20),
        ]
    )
    matcher = LorebookMatcher(repository=repository, max_entries=10, strict=True)  # type: ignore[arg-type]

    entries = await matcher.match(object(), state=make_state("foobar +++ 12:34:56 你好あ ...ok"))
    assert [entry.entry_id for entry in entries] == [21, 22, 23, 24, 25, 26, 27]
