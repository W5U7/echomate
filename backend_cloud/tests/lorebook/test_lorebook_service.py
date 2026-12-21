from __future__ import annotations

from datetime import datetime, timezone
from types import SimpleNamespace

import pytest

from app.core.errors import ValidationError
from app.schemas.lorebook_model import LorebookEntryCreateRequest, LorebookEntryUpdateRequest
from app.services import lorebook_service


class FakeDb:
    def __init__(self, *, fail_commit: bool = False) -> None:
        self.committed = False
        self.rolled_back = False
        self.refreshed: object | None = None
        self.fail_commit = fail_commit

    async def commit(self) -> None:
        if self.fail_commit:
            raise RuntimeError("commit failed")
        self.committed = True

    async def rollback(self) -> None:
        self.rolled_back = True

    async def refresh(self, row: object) -> None:
        self.refreshed = row


class FakeRepository:
    def __init__(self) -> None:
        self.created_values: dict[str, object] | None = None
        self.updated_values: dict[str, object] | None = None
        self.deleted_entry_id: int | None = None
        self.entry = make_entry()

    async def list_entries(self, db, *, character_id, limit=100):  # type: ignore[no-untyped-def]
        return [self.entry]

    async def create_entry(self, db, **kwargs):  # type: ignore[no-untyped-def]
        self.created_values = kwargs
        self.entry = make_entry(
            id=11,
            character_id=kwargs["character_id"],
            title=kwargs["title"],
            content=kwargs["content"],
            trigger_type=kwargs["trigger_type"],
            trigger_keys=kwargs["keys"],
            regex_pattern=kwargs["regex_pattern"],
            priority=kwargs["priority"],
            token_budget=kwargs["token_budget"],
            enabled=kwargs["enabled"],
        )
        return self.entry

    async def get_entry_by_id(self, db, *, entry_id):  # type: ignore[no-untyped-def]
        return self.entry if entry_id == self.entry.id else None

    async def update_entry(self, db, *, entry, values):  # type: ignore[no-untyped-def]
        self.updated_values = values
        for key, value in values.items():
            if key == "keys":
                entry.trigger_keys = value
            else:
                setattr(entry, key, value)
        return entry

    async def delete_entry(self, db, *, entry_id):  # type: ignore[no-untyped-def]
        self.deleted_entry_id = entry_id
        return 1 if entry_id == self.entry.id else 0


def make_entry(**overrides: object) -> SimpleNamespace:
    now = datetime(2026, 6, 2, 12, 0, tzinfo=timezone.utc)
    values = {
        "id": 7,
        "character_id": 3,
        "title": "住址细节",
        "content": "追问台北哪一区时才回答中山區。",
        "trigger_type": "keyword",
        "trigger_keys": ["哪區"],
        "regex_pattern": None,
        "priority": 90,
        "token_budget": 120,
        "enabled": True,
        "created_at": now,
        "updated_at": now,
    }
    values.update(overrides)
    return SimpleNamespace(**values)


@pytest.fixture
def owned_character_patch(monkeypatch: pytest.MonkeyPatch):
    calls: list[dict[str, int]] = []

    async def fake_get_owned_character(*, db, user_id, character_id):  # type: ignore[no-untyped-def]
        calls.append({"user_id": user_id, "character_id": character_id})
        return SimpleNamespace(id=character_id, user_id=user_id)

    monkeypatch.setattr(lorebook_service, "assert_character_owned", fake_get_owned_character)
    return calls


@pytest.mark.asyncio
async def test_create_lorebook_entry_checks_owner_and_commits(owned_character_patch) -> None:  # type: ignore[no-untyped-def]
    db = FakeDb()
    repository = FakeRepository()
    payload = LorebookEntryCreateRequest(
        title="  住址细节  ",
        content="  追问台北哪一区时才回答中山區。  ",
        keys=["哪區", "哪區", "  "],
        priority=90,
    )

    response = await lorebook_service.create_lorebook_entry(
        db=db,  # type: ignore[arg-type]
        current_user=SimpleNamespace(id=2),  # type: ignore[arg-type]
        character_id=3,
        payload=payload,
        repository=repository,  # type: ignore[arg-type]
    )

    assert owned_character_patch == [{"user_id": 2, "character_id": 3}]
    assert repository.created_values is not None
    assert repository.created_values["keys"] == ["哪區"]
    assert db.refreshed is repository.entry
    assert db.committed is True
    assert response.title == "住址细节"
    assert response.keys == ["哪區"]


@pytest.mark.asyncio
async def test_create_lorebook_entry_rolls_back_on_commit_error(owned_character_patch) -> None:  # type: ignore[no-untyped-def]
    db = FakeDb(fail_commit=True)
    repository = FakeRepository()
    payload = LorebookEntryCreateRequest(
        title="住址细节",
        content="追问台北哪一区时才回答中山區。",
        keys=["哪區"],
    )

    with pytest.raises(RuntimeError, match="commit failed"):
        await lorebook_service.create_lorebook_entry(
            db=db,  # type: ignore[arg-type]
            current_user=SimpleNamespace(id=2),  # type: ignore[arg-type]
            character_id=3,
            payload=payload,
            repository=repository,  # type: ignore[arg-type]
        )

    assert db.rolled_back is True


@pytest.mark.asyncio
async def test_update_lorebook_entry_revalidates_merged_trigger_config(owned_character_patch) -> None:  # type: ignore[no-untyped-def]
    db = FakeDb()
    repository = FakeRepository()

    with pytest.raises(ValidationError):
        await lorebook_service.update_lorebook_entry(
            db=db,  # type: ignore[arg-type]
            current_user=SimpleNamespace(id=2),  # type: ignore[arg-type]
            entry_id=7,
            payload=LorebookEntryUpdateRequest(trigger_type="regex"),
            repository=repository,  # type: ignore[arg-type]
        )

    assert owned_character_patch == [{"user_id": 2, "character_id": 3}]
    assert db.committed is False


@pytest.mark.asyncio
async def test_update_lorebook_entry_commits_owned_entry(owned_character_patch) -> None:  # type: ignore[no-untyped-def]
    db = FakeDb()
    repository = FakeRepository()

    response = await lorebook_service.update_lorebook_entry(
        db=db,  # type: ignore[arg-type]
        current_user=SimpleNamespace(id=2),  # type: ignore[arg-type]
        entry_id=7,
        payload=LorebookEntryUpdateRequest(enabled=False, priority=40),
        repository=repository,  # type: ignore[arg-type]
    )

    assert repository.updated_values == {"priority": 40, "enabled": False}
    assert db.refreshed is repository.entry
    assert db.committed is True
    assert response.enabled is False
    assert response.priority == 40


@pytest.mark.asyncio
async def test_update_lorebook_entry_rolls_back_on_commit_error(owned_character_patch) -> None:  # type: ignore[no-untyped-def]
    db = FakeDb(fail_commit=True)
    repository = FakeRepository()

    with pytest.raises(RuntimeError, match="commit failed"):
        await lorebook_service.update_lorebook_entry(
            db=db,  # type: ignore[arg-type]
            current_user=SimpleNamespace(id=2),  # type: ignore[arg-type]
            entry_id=7,
            payload=LorebookEntryUpdateRequest(enabled=False),
            repository=repository,  # type: ignore[arg-type]
        )

    assert db.rolled_back is True


@pytest.mark.asyncio
async def test_delete_lorebook_entry_checks_owner_and_commits(owned_character_patch) -> None:  # type: ignore[no-untyped-def]
    db = FakeDb()
    repository = FakeRepository()

    response = await lorebook_service.delete_lorebook_entry(
        db=db,  # type: ignore[arg-type]
        current_user=SimpleNamespace(id=2),  # type: ignore[arg-type]
        entry_id=7,
        repository=repository,  # type: ignore[arg-type]
    )

    assert owned_character_patch == [{"user_id": 2, "character_id": 3}]
    assert repository.deleted_entry_id == 7
    assert db.committed is True
    assert response.result == "deleted"


@pytest.mark.asyncio
async def test_delete_lorebook_entry_rolls_back_on_commit_error(owned_character_patch) -> None:  # type: ignore[no-untyped-def]
    db = FakeDb(fail_commit=True)
    repository = FakeRepository()

    with pytest.raises(RuntimeError, match="commit failed"):
        await lorebook_service.delete_lorebook_entry(
            db=db,  # type: ignore[arg-type]
            current_user=SimpleNamespace(id=2),  # type: ignore[arg-type]
            entry_id=7,
            repository=repository,  # type: ignore[arg-type]
        )

    assert db.rolled_back is True


@pytest.mark.asyncio
async def test_preview_lorebook_entries_uses_matcher_and_owner(owned_character_patch) -> None:  # type: ignore[no-untyped-def]
    from app.contracts.runtime import TriggeredLorebookEntry

    class FakeMatcher:
        def __init__(self) -> None:
            self.calls: list[dict[str, object]] = []

        async def match(self, db, *, state):  # type: ignore[no-untyped-def]
            self.calls.append({"db": db, "state": state})
            return [
                TriggeredLorebookEntry(
                    entry_id=9,
                    title="奶茶设定",
                    content="用户聊奶茶时，可以参考无糖或三分糖的偏好。",
                    priority=80,
                    token_budget=120,
                    trigger_type="keyword",
                    matched_keys=["奶茶"],
                )
            ]

    db = FakeDb()
    matcher = FakeMatcher()

    response = await lorebook_service.preview_lorebook_entries(
        db=db,  # type: ignore[arg-type]
        current_user=SimpleNamespace(id=2),  # type: ignore[arg-type]
        character_id=3,
        text="今天想喝奶茶",
        matcher=matcher,  # type: ignore[arg-type]
    )

    assert owned_character_patch == [{"user_id": 2, "character_id": 3}]
    assert matcher.calls[0]["db"] is db
    state = matcher.calls[0]["state"]
    assert state.current_user_message == "今天想喝奶茶"
    assert response.matched_entries[0].entry_id == 9
    assert response.matched_entries[0].matched_keys == ["奶茶"]


def test_lorebook_schema_enforces_256_char_limit_and_blocks_redos_patterns() -> None:
    from pydantic import ValidationError as PydanticValidationError

    # 256-char safe regex succeeds
    safe_256 = "a" * 256
    created = LorebookEntryCreateRequest(
        title="边界长度",
        content="合法 256 字符正则",
        trigger_type="regex",
        regex_pattern=safe_256,
    )
    assert created.regex_pattern == safe_256

    # 257-char regex rejected on both create and update schemas
    too_long = "a" * 257
    with pytest.raises(PydanticValidationError):
        LorebookEntryCreateRequest(
            title="超长正则",
            content="应被拦截",
            trigger_type="regex",
            regex_pattern=too_long,
        )
    with pytest.raises(PydanticValidationError):
        LorebookEntryUpdateRequest(regex_pattern=too_long)

    # ReDoS nested quantifiers, overlapping repeating alternations, backrefs, and repeated wildcards
    # are rejected at BOTH create and update schema validation time
    for unsafe_pattern in (
        "(a+)+",
        "(.*)*",
        "([a-z]+){2,}",
        "((a+))+",
        "(?:a+b)+",
        "(a?)+",
        "(a|a)+",
        "(a|aa)+",
        "(foo|foobar)+",
        "([a-z]|[a-m])+",
        r"(\w|\d)+",
        "((a|a))+",
        "(?:[一-龥]|你好)+",
        r"(?:[\u4e00-\u9fff]|你好)+",
        "(?:[\u4e00-\u9fff]|[\u4e00-\u9fff])+",
        r"(?:[\u4e00-\u9fff]|.)+",
        r"(?:[\u4e00-\u9fff]|\w)+",
        r"(?:[\u4e00-\u9fff]|[\u4e00-\u9fa5])+",
        r"(?:\u4f60|你好)+",
        "(?:(a)|a)+",
        "(a{,5})+",
        "(a+){,5}",
        ".*.*foo",
        ".+.+bar",
        ".*?.*?x",
        ".+?.+?x",
        "(?:.*).*x",
        "(.*)(.*)x",
        "(?P<x>.*)(?P<y>.*)",
        r"[\s\S]*[\s\S]*x",
        ".*a.*b.*c.*d.*e",
        r"(\w+)\1+",
        r"(a)(b)(c)(d)(e)(f)(g)(h)(i)(j)\10+",
        r"(?P<w>\w+)(?P=w)+",
    ):
        with pytest.raises(PydanticValidationError):
            LorebookEntryCreateRequest(
                title="危险正则",
                content="应被拦截",
                trigger_type="regex",
                regex_pattern=unsafe_pattern,
            )
        with pytest.raises(PydanticValidationError):
            LorebookEntryUpdateRequest(regex_pattern=unsafe_pattern)

    # Safe regexes (including disjoint alternations, escaped +, char-class +, inline flags, fixed counts) pass
    for safe_pattern in (
        "中山[區区]",
        "(?:foo|bar)+",
        "(?:foo|far)+",
        "(?:你好|您好)+",
        r"(\+)+",
        "([+])+",
        "(?i)hello",
        "(a+)?",
        r"(\d{2}:){2}\d{2}",
        "foo.*bar",
        r"\.+.*",
        r"[.*.*]",
        r"(?:[0-9]|abc)+",
        "(?:[\u4e00-\u9fff]|[0-9])+",
        r"(?:[\u4e00-\u9fff]|[0-9])+",
        "(?:[\u4e00-\u9fff]|[\u3040-\u309f])+",
        r"(?:[\u4e00-\u9fff]|[\u3040-\u309f])+",
        r"(?:[\u0600-\u06ff]|[\u0900-\u097f])+",
    ):
        req = LorebookEntryCreateRequest(
            title="安全正则",
            content="应允许保存",
            trigger_type="regex",
            regex_pattern=safe_pattern,
        )
        assert req.regex_pattern == safe_pattern
        upd = LorebookEntryUpdateRequest(regex_pattern=safe_pattern)
        assert upd.regex_pattern == safe_pattern


@pytest.mark.asyncio
async def test_update_lorebook_entry_rejects_redos_regex_pattern(owned_character_patch) -> None:  # type: ignore[no-untyped-def]
    from pydantic import ValidationError as PydanticValidationError

    # 1. Direct update payload rejects ReDoS regex at schema level
    with pytest.raises(PydanticValidationError):
        LorebookEntryUpdateRequest(trigger_type="regex", regex_pattern="(a+)+")

    # 2. Merged revalidation also rejects legacy unsafe regex stored in DB when enabling/editing
    db = FakeDb()
    repository = FakeRepository()
    repository.entry = make_entry(trigger_type="regex", trigger_keys=[], regex_pattern="(a|a)+")

    with pytest.raises(ValidationError) as exc_info:
        await lorebook_service.update_lorebook_entry(
            db=db,  # type: ignore[arg-type]
            current_user=SimpleNamespace(id=2),  # type: ignore[arg-type]
            entry_id=7,
            payload=LorebookEntryUpdateRequest(priority=60),
            repository=repository,  # type: ignore[arg-type]
        )

    assert exc_info.value.code == "INVALID_LOREBOOK_ENTRY"
    assert db.committed is False
