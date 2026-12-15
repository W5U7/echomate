"""会话历史应用用例的行为契约。"""

from __future__ import annotations

from datetime import datetime, timezone
from types import SimpleNamespace

import pytest

from app.conversation.application import _transaction as transaction
from app.conversation.application import history
from app.conversation.contracts import ConversationDTO, MessageDTO
from app.core.errors import AppError
from app.db.database import import_models
from app.models.chat import Conversation


import_models()


def make_message(message_id: int) -> SimpleNamespace:
    return SimpleNamespace(
        id=message_id,
        conversation_id=10,
        sender_type="user",
        content=f"message-{message_id}",
        emotion=None,
        merge_history_id=None,
        turn_sequence=None,
        message_group_type="raw_user",
        created_at=datetime(2026, 7, 10, 12, 0, tzinfo=timezone.utc),
    )


class RecordingDb:
    def __init__(self, events: list[str], *, commit_error: Exception | None = None) -> None:
        self.events = events
        self.commit_error = commit_error
        self.commit_count = 0
        self.rollback_count = 0

    async def commit(self) -> None:
        self.events.append("commit")
        self.commit_count += 1
        if self.commit_error is not None:
            raise self.commit_error

    async def rollback(self) -> None:
        self.events.append("rollback")
        self.rollback_count += 1


async def test_get_or_create_conversation_commits_and_reloads_new_record(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    events: list[str] = []
    db = RecordingDb(events)
    created = Conversation(id=10, user_id=2, character_id=3, channel="live2d")
    reloaded = Conversation(id=10, user_id=2, character_id=3, channel="live2d")

    async def fake_get_owned_character(*, db: object, user_id: int, character_id: int) -> object:
        assert user_id == 2
        assert character_id == 3
        events.append("owner")
        return object()

    async def fake_get_or_create_conversation(
        *,
        db: object,
        user_id: int,
        character_id: int,
        channel: str,
    ) -> tuple[Conversation, bool]:
        assert user_id == 2
        assert character_id == 3
        assert channel == "live2d"
        events.append("get_or_create")
        return created, True

    async def fake_get_conversation_by_id(*, db: object, conversation_id: int) -> Conversation:
        assert conversation_id == created.id
        events.append("reload")
        return reloaded

    monkeypatch.setattr(history, "get_owned_character", fake_get_owned_character)
    monkeypatch.setattr(history, "get_or_create_conversation", fake_get_or_create_conversation)
    monkeypatch.setattr(transaction, "get_conversation_by_id", fake_get_conversation_by_id)

    result = await history.get_or_create_character_conversation(
        db=db,  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        channel="live2d",
    )

    assert result is reloaded
    assert events == ["owner", "get_or_create", "commit", "reload"]
    assert db.commit_count == 1
    assert db.rollback_count == 0


async def test_get_or_create_conversation_rolls_back_when_commit_fails(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    error = RuntimeError("commit failed")
    db = RecordingDb([], commit_error=error)
    conversation = Conversation(id=10, user_id=2, character_id=3, channel="chat")

    async def fake_get_owned_character(**_: object) -> object:
        return object()

    async def fake_get_or_create_conversation(**_: object) -> tuple[Conversation, bool]:
        return conversation, True

    async def fail_reload(**_: object) -> Conversation:
        raise AssertionError("reload must not run after a failed commit")

    monkeypatch.setattr(history, "get_owned_character", fake_get_owned_character)
    monkeypatch.setattr(history, "get_or_create_conversation", fake_get_or_create_conversation)
    monkeypatch.setattr(transaction, "get_conversation_by_id", fail_reload)

    with pytest.raises(RuntimeError, match="commit failed"):
        await history.get_or_create_character_conversation(
            db=db,  # type: ignore[arg-type]
            user_id=2,
            character_id=3,
        )

    assert db.commit_count == 1
    assert db.rollback_count == 1


async def test_get_or_create_conversation_raises_when_committed_record_cannot_reload(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = RecordingDb([])
    conversation = Conversation(id=10, user_id=2, character_id=3, channel="chat")

    async def fake_get_owned_character(**_: object) -> object:
        return object()

    async def fake_get_or_create_conversation(**_: object) -> tuple[Conversation, bool]:
        return conversation, True

    async def fake_get_conversation_by_id(**_: object) -> None:
        return None

    monkeypatch.setattr(history, "get_owned_character", fake_get_owned_character)
    monkeypatch.setattr(history, "get_or_create_conversation", fake_get_or_create_conversation)
    monkeypatch.setattr(transaction, "get_conversation_by_id", fake_get_conversation_by_id)

    with pytest.raises(AppError) as exc_info:
        await history.get_or_create_character_conversation(
            db=db,  # type: ignore[arg-type]
            user_id=2,
            character_id=3,
        )

    assert exc_info.value.code == "CONVERSATION_RELOAD_FAILED"
    assert exc_info.value.status_code == 500
    assert exc_info.value.details == {"conversation_id": conversation.id}
    assert db.commit_count == 1
    assert db.rollback_count == 0


@pytest.mark.parametrize(
    ("messages", "has_more", "expected_next_before_id"),
    (
        ([make_message(21), make_message(22)], True, 21),
        ([make_message(21)], False, None),
        ([], True, None),
    ),
)
async def test_get_conversation_messages_preserves_pagination_cursor(
    monkeypatch: pytest.MonkeyPatch,
    messages: list[SimpleNamespace],
    has_more: bool,
    expected_next_before_id: int | None,
) -> None:
    events: list[str] = []
    db = RecordingDb(events)
    conversation = Conversation(id=10, user_id=2, character_id=3, channel="chat")

    async def fake_get_owned_character(*, db: object, user_id: int, character_id: int) -> object:
        assert user_id == 2
        assert character_id == 3
        events.append("owner")
        return object()

    async def fake_get_or_create_conversation(**_: object) -> tuple[Conversation, bool]:
        events.append("get_or_create")
        return conversation, False

    async def fake_list_messages_by_conversation(
        *,
        db: object,
        conversation_id: int,
        limit: int,
        before_id: int | None,
    ) -> tuple[list[SimpleNamespace], bool]:
        assert conversation_id == conversation.id
        assert limit == 50
        assert before_id == 30
        events.append("list_messages")
        return messages, has_more

    monkeypatch.setattr(history, "get_owned_character", fake_get_owned_character)
    monkeypatch.setattr(history, "get_or_create_conversation", fake_get_or_create_conversation)
    monkeypatch.setattr(history, "list_messages_by_conversation", fake_list_messages_by_conversation)

    result = await history.get_conversation_messages(
        db=db,  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        limit=50,
        before_id=30,
    )

    assert isinstance(result.conversation, ConversationDTO)
    assert result.conversation.id == conversation.id
    assert all(isinstance(item, MessageDTO) for item in result.messages)
    assert [item.id for item in result.messages] == [item.id for item in messages]
    assert result.has_more is has_more
    assert result.next_before_id == expected_next_before_id
    assert db.commit_count == 0
    assert events == ["owner", "get_or_create", "list_messages"]


async def test_clear_conversation_messages_returns_zero_without_commit_when_missing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    events: list[str] = []
    db = RecordingDb(events)

    async def fake_get_owned_character(*, db: object, user_id: int, character_id: int) -> object:
        assert user_id == 2
        assert character_id == 3
        events.append("owner")
        return object()

    async def fake_get_conversation_by_user_character(**_: object) -> None:
        events.append("find_conversation")
        return None

    async def fail_clear(**_: object) -> tuple[int, int]:
        raise AssertionError("missing conversation must not be cleared")

    monkeypatch.setattr(history, "get_owned_character", fake_get_owned_character)
    monkeypatch.setattr(history, "get_conversation_by_user_character", fake_get_conversation_by_user_character)
    monkeypatch.setattr(history, "clear_messages_and_merge_history_by_conversation", fail_clear)

    result = await history.clear_conversation_messages(
        db=db,  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
    )

    assert result.conversation is None
    assert result.deleted_message_count == 0
    assert result.deleted_merge_history_count == 0
    assert db.commit_count == 0
    assert db.rollback_count == 0
    assert events == ["owner", "find_conversation"]


async def test_clear_conversation_messages_resets_summary_fields_and_reloads(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    events: list[str] = []
    db = RecordingDb(events)
    now = datetime(2026, 7, 10, 12, 0, tzinfo=timezone.utc)
    conversation = Conversation(
        id=10,
        user_id=2,
        character_id=3,
        channel="chat",
        last_message_content="old message",
        last_message_at=now,
        context_compressed_at=now,
    )

    async def fake_get_owned_character(*, db: object, user_id: int, character_id: int) -> object:
        assert user_id == 2
        assert character_id == 3
        events.append("owner")
        return object()

    async def fake_get_conversation_by_user_character(**_: object) -> Conversation:
        events.append("find_conversation")
        return conversation

    async def fake_clear(*, db: object, conversation_id: int) -> tuple[int, int]:
        assert conversation_id == conversation.id
        events.append("clear")
        return 4, 2

    async def fake_get_conversation_by_id(*, db: object, conversation_id: int) -> Conversation:
        assert conversation_id == conversation.id
        events.append("reload")
        return conversation

    monkeypatch.setattr(history, "get_owned_character", fake_get_owned_character)
    monkeypatch.setattr(history, "get_conversation_by_user_character", fake_get_conversation_by_user_character)
    monkeypatch.setattr(history, "clear_messages_and_merge_history_by_conversation", fake_clear)
    monkeypatch.setattr(transaction, "get_conversation_by_id", fake_get_conversation_by_id)

    result = await history.clear_conversation_messages(
        db=db,  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
    )

    assert isinstance(result.conversation, ConversationDTO)
    assert result.conversation.id == conversation.id
    assert result.deleted_message_count == 4
    assert result.deleted_merge_history_count == 2
    assert conversation.last_message_content is None
    assert conversation.last_message_at is None
    assert conversation.context_compressed_at is None
    assert events == ["owner", "find_conversation", "clear", "commit", "reload"]


async def test_clear_conversation_messages_rolls_back_when_commit_fails(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    error = RuntimeError("commit failed")
    events: list[str] = []
    db = RecordingDb(events, commit_error=error)
    conversation = Conversation(
        id=10,
        user_id=2,
        character_id=3,
        channel="chat",
        last_message_content="old message",
    )

    async def fake_get_owned_character(*, db: object, user_id: int, character_id: int) -> object:
        assert user_id == 2
        assert character_id == 3
        events.append("owner")
        return object()

    async def fake_get_conversation_by_user_character(**_: object) -> Conversation:
        events.append("find_conversation")
        return conversation

    async def fake_clear(**_: object) -> tuple[int, int]:
        events.append("clear")
        return 4, 2

    monkeypatch.setattr(history, "get_owned_character", fake_get_owned_character)
    monkeypatch.setattr(history, "get_conversation_by_user_character", fake_get_conversation_by_user_character)
    monkeypatch.setattr(history, "clear_messages_and_merge_history_by_conversation", fake_clear)

    with pytest.raises(RuntimeError, match="commit failed"):
        await history.clear_conversation_messages(
            db=db,  # type: ignore[arg-type]
            user_id=2,
            character_id=3,
        )

    assert db.commit_count == 1
    assert db.rollback_count == 1
    assert events == ["owner", "find_conversation", "clear", "commit", "rollback"]
