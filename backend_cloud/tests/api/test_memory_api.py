from __future__ import annotations

from datetime import datetime, timezone
from types import SimpleNamespace

import pytest

from app.api.v1 import memory
from app.api.v1.router import api_router
from app.core.errors import ForbiddenError, ValidationError
from app.memory.inspection import normalize_memory_type
from app.models.enums import MemoryRecordStatus
from app.services import memory_service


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

    async def refresh(self, record: object) -> None:
        self.refreshed = record


class FakeMemoryRepository:
    def __init__(self, record_user_id: int = 2) -> None:
        created_at = datetime(2026, 5, 26, 12, 0, tzinfo=timezone.utc)
        self.fact = SimpleNamespace(
            id=11,
            user_id=record_user_id,
            character_id=3,
            fact_type="preference",
            content="用户喜欢黑咖啡",
            normalized_value=None,
            source_message_ids=[501],
            confidence=80,
            salience=75,
            status=MemoryRecordStatus.CANDIDATE,
            expires_at=None,
            created_at=created_at,
            updated_at=created_at,
        )
        self.event = SimpleNamespace(
            id=21,
            user_id=record_user_id,
            character_id=3,
            conversation_id=None,
            event_type="important_share",
            content="用户分享了重要进展",
            event_date=None,
            source_message_ids=[502],
            title=None,
            confirmed=False,
            confirmed_at=None,
            impact_scope=None,
            topic_tags=None,
            confidence=80,
            salience=70,
            status=MemoryRecordStatus.CANDIDATE,
            created_at=created_at,
            updated_at=created_at,
        )
        self.note = SimpleNamespace(
            id=31,
            user_id=record_user_id,
            character_id=3,
            conversation_id=None,
            content="用户要求下周提醒交报告",
            note_type="reminder",
            source_message_id=503,
            status=MemoryRecordStatus.ACTIVE,
            created_at=created_at,
            updated_at=created_at,
        )
        self.active_facts: list[object] = []
        self.deleted_events: list[object] = []
        self.deleted_facts: list[object] = []
        self.deleted_notes: list[object] = []

    async def get_conversation_summary(self, db, *, conversation_id):  # type: ignore[no-untyped-def]
        return SimpleNamespace(
            id=20,
            conversation_id=conversation_id,
            user_id=2,
            character_id=3,
            summary_text="用户正在测试冰冰记忆。",
            open_threads=[],
            last_message_id=None,
            covered_message_ids=[],
            token_estimate=12,
            created_at=None,
            updated_at=None,
        )

    async def list_user_profile_facts_by_status(self, db, *, user_id, character_id, status, limit=50):  # type: ignore[no-untyped-def]
        if status == self.fact.status:
            return [self.fact]
        return []

    async def list_relationship_events_by_status(self, db, *, user_id, character_id, status, limit=50):  # type: ignore[no-untyped-def]
        return []

    async def list_explicit_notes_by_status(self, db, *, user_id, character_id, status, limit=50):  # type: ignore[no-untyped-def]
        return []

    async def get_user_profile_fact_by_id(self, db, *, fact_id):  # type: ignore[no-untyped-def]
        return self.fact if fact_id == self.fact.id else None

    async def get_relationship_event_by_id(self, db, *, event_id):  # type: ignore[no-untyped-def]
        return self.event if event_id == self.event.id else None

    async def update_relationship_event(  # type: ignore[no-untyped-def]
        self,
        db,
        *,
        event,
        updates,
    ):
        for field, value in updates.items():
            setattr(event, field, value)
        return event

    async def delete_relationship_event(self, db, *, event):  # type: ignore[no-untyped-def]
        self.deleted_events.append(event)

    async def list_active_user_profile_facts(self, db, *, user_id, character_id, limit=50):  # type: ignore[no-untyped-def]
        return list(self.active_facts)

    async def get_explicit_note_by_id(self, db, *, note_id):  # type: ignore[no-untyped-def]
        return self.note if note_id == self.note.id else None

    async def update_user_profile_fact(self, db, *, fact, updates):  # type: ignore[no-untyped-def]
        for field, value in updates.items():
            setattr(fact, field, value)
        return fact

    async def delete_user_profile_fact(self, db, *, fact):  # type: ignore[no-untyped-def]
        self.deleted_facts.append(fact)

    async def update_explicit_note(self, db, *, note, updates):  # type: ignore[no-untyped-def]
        for field, value in updates.items():
            setattr(note, field, value)
        return note

    async def delete_explicit_note(self, db, *, note):  # type: ignore[no-untyped-def]
        self.deleted_notes.append(note)

    async def set_user_profile_fact_status(self, db, *, fact, status):  # type: ignore[no-untyped-def]
        fact.status = status
        return fact

    async def set_relationship_event_status(self, db, *, event, status):  # type: ignore[no-untyped-def]
        event.status = status
        return event


class FakeResponseModel:
    def __init__(self, payload: dict[str, object]) -> None:
        self.payload = payload

    def model_dump(self, **_: object) -> dict[str, object]:
        return self.payload


def test_memory_router_registered() -> None:
    paths = {route.path for route in api_router.routes}

    assert "/memory/characters/{character_id}" in paths
    assert "/memory/{memory_type}/{memory_id}/status" in paths
    assert "/memory/relationship_events/{event_id}" in paths


@pytest.mark.asyncio
async def test_memory_routes_only_delegate_and_serialize(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[dict[str, object]] = []

    async def fake_snapshot(**kwargs: object) -> FakeResponseModel:
        calls.append(kwargs)
        return FakeResponseModel({"user_id": 2, "character_id": 3})

    async def fake_update(**kwargs: object) -> FakeResponseModel:
        calls.append(kwargs)
        return FakeResponseModel({"memory_type": "user_profile_fact", "record": {"id": 11}})

    async def fake_edit(**kwargs: object) -> FakeResponseModel:
        calls.append(kwargs)
        return FakeResponseModel({"event": {"id": 21, "title": "一起备考"}})

    async def fake_delete(**kwargs: object) -> FakeResponseModel:
        calls.append(kwargs)
        return FakeResponseModel({"result": "deleted", "event_id": 21})

    monkeypatch.setattr(memory.memory_service, "get_character_memory_snapshot", fake_snapshot)
    monkeypatch.setattr(memory.memory_service, "update_memory_status", fake_update)
    monkeypatch.setattr(memory.memory_service, "update_relationship_event", fake_edit)
    monkeypatch.setattr(memory.memory_service, "delete_relationship_event", fake_delete)
    db = FakeDb()
    current_user = SimpleNamespace(id=2)

    snapshot_response = await memory.get_character_memory_snapshot(
        character_id=3,
        limit=25,
        db=db,  # type: ignore[arg-type]
        current_user=current_user,  # type: ignore[arg-type]
    )
    update_response = await memory.update_memory_status(
        memory_type="user_profile_fact",
        memory_id=11,
        payload=memory.MemoryStatusUpdateRequest(status=MemoryRecordStatus.ACTIVE),
        db=db,  # type: ignore[arg-type]
        current_user=current_user,  # type: ignore[arg-type]
    )
    edit_response = await memory.edit_relationship_event(
        event_id=21,
        payload=memory.RelationshipEventEditRequest(title="一起备考", content="用户分享了重要进展"),
        db=db,  # type: ignore[arg-type]
        current_user=current_user,  # type: ignore[arg-type]
    )
    delete_response = await memory.delete_relationship_event(
        event_id=21,
        db=db,  # type: ignore[arg-type]
        current_user=current_user,  # type: ignore[arg-type]
    )

    assert calls[0] == {
        "db": db,
        "user_id": 2,
        "character_id": 3,
        "limit": 25,
    }
    assert calls[1] == {
        "db": db,
        "user_id": 2,
        "memory_type": "user_profile_fact",
        "memory_id": 11,
        "status": MemoryRecordStatus.ACTIVE,
    }
    assert calls[2] == {
        "db": db,
        "user_id": 2,
        "event_id": 21,
        "updates": {"title": "一起备考", "content": "用户分享了重要进展"},
    }
    assert calls[3] == {
        "db": db,
        "user_id": 2,
        "event_id": 21,
    }
    assert snapshot_response["data"]["character_id"] == 3  # type: ignore[index]
    assert update_response["data"]["memory_type"] == "user_profile_fact"  # type: ignore[index]
    assert edit_response["data"]["event"]["title"] == "一起备考"  # type: ignore[index]
    assert delete_response["data"]["result"] == "deleted"  # type: ignore[index]


def test_normalize_memory_type_rejects_aliases() -> None:
    assert normalize_memory_type("user_profile_fact") == "user_profile_fact"

    with pytest.raises(ValidationError):
        normalize_memory_type("user_profile_facts")

    with pytest.raises(ValidationError):
        normalize_memory_type("user-profile-fact")


def test_relationship_event_edit_request_tracks_clearable_fields() -> None:
    payload = memory.RelationshipEventEditRequest(
        title=None,
        impact_scope=None,
        topic_tags=[" 学习 ", "学习"],
    )

    assert payload.model_dump(exclude_unset=True) == {
        "title": None,
        "impact_scope": None,
        "topic_tags": ["学习"],
    }

    with pytest.raises(ValueError):
        memory.RelationshipEventEditRequest()
    with pytest.raises(ValueError):
        memory.RelationshipEventEditRequest(content=None)


@pytest.mark.asyncio
async def test_get_character_memory_snapshot_uses_current_user(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[tuple[int, int]] = []
    repository = FakeMemoryRepository()

    async def fake_get_owned_character(*, db, user_id, character_id):  # type: ignore[no-untyped-def]
        calls.append((user_id, character_id))
        return SimpleNamespace(id=character_id, user_id=user_id)

    async def fake_get_conversation_by_user_character(*, db, user_id, character_id):  # type: ignore[no-untyped-def]
        return SimpleNamespace(id=4, user_id=user_id, character_id=character_id)

    monkeypatch.setattr(memory_service, "get_owned_character", fake_get_owned_character)
    monkeypatch.setattr(memory_service, "get_conversation_by_user_character", fake_get_conversation_by_user_character)

    response = await memory_service.get_character_memory_snapshot(
        character_id=3,
        user_id=2,
        repository=repository,  # type: ignore[arg-type]
        db=FakeDb(),  # type: ignore[arg-type]
    )

    assert calls == [(2, 3)]
    assert response.user_id == 2
    assert response.conversation_summary is not None
    assert response.conversation_summary.summary_text == "用户正在测试冰冰记忆。"
    assert response.user_profile_facts.candidate[0].content == "用户喜欢黑咖啡"


@pytest.mark.asyncio
async def test_update_memory_status_blocks_other_users_memory(monkeypatch: pytest.MonkeyPatch) -> None:
    db = FakeDb()
    repository = FakeMemoryRepository(record_user_id=9)

    with pytest.raises(ForbiddenError):
        await memory_service.update_memory_status(
            memory_type="user_profile_fact",
            memory_id=11,
            status=MemoryRecordStatus.ACTIVE,
            user_id=2,
            repository=repository,  # type: ignore[arg-type]
            db=db,  # type: ignore[arg-type]
        )

    assert db.committed is False


@pytest.mark.asyncio
async def test_update_memory_status_commits_owned_memory(monkeypatch: pytest.MonkeyPatch) -> None:
    db = FakeDb()
    repository = FakeMemoryRepository(record_user_id=2)

    response = await memory_service.update_memory_status(
        memory_type="user_profile_fact",
        memory_id=11,
        status=MemoryRecordStatus.ACTIVE,
        user_id=2,
        repository=repository,  # type: ignore[arg-type]
        db=db,  # type: ignore[arg-type]
    )

    assert db.committed is True
    assert db.refreshed is repository.fact
    assert repository.fact.status == MemoryRecordStatus.ACTIVE
    assert response.record.status == MemoryRecordStatus.ACTIVE


@pytest.mark.asyncio
async def test_update_memory_status_rolls_back_on_commit_error(monkeypatch: pytest.MonkeyPatch) -> None:
    db = FakeDb(fail_commit=True)
    repository = FakeMemoryRepository(record_user_id=2)

    with pytest.raises(RuntimeError, match="commit failed"):
        await memory_service.update_memory_status(
            memory_type="user_profile_fact",
            memory_id=11,
            status=MemoryRecordStatus.ACTIVE,
            user_id=2,
            repository=repository,  # type: ignore[arg-type]
            db=db,  # type: ignore[arg-type]
        )

    assert db.rolled_back is True


@pytest.mark.asyncio
async def test_update_relationship_event_edits_owned_event(monkeypatch: pytest.MonkeyPatch) -> None:
    db = FakeDb()
    repository = FakeMemoryRepository(record_user_id=2)

    response = await memory_service.update_relationship_event(
        event_id=21,
        user_id=2,
        updates={
            "title": "一起备考",
            "content": "用户分享了重要进展",
            "topic_tags": ["考试"],
        },
        repository=repository,  # type: ignore[arg-type]
        db=db,  # type: ignore[arg-type]
    )

    assert db.committed is True
    assert repository.event.title == "一起备考"
    assert repository.event.content == "用户分享了重要进展"
    assert repository.event.topic_tags == ["考试"]
    assert response.event.title == "一起备考"


@pytest.mark.asyncio
async def test_update_relationship_event_blocks_other_users_memory(monkeypatch: pytest.MonkeyPatch) -> None:
    db = FakeDb()
    repository = FakeMemoryRepository(record_user_id=9)

    with pytest.raises(ForbiddenError):
        await memory_service.update_relationship_event(
            event_id=21,
            user_id=2,
            updates={"title": "新标题"},
            repository=repository,  # type: ignore[arg-type]
            db=db,  # type: ignore[arg-type]
        )

    assert db.committed is False


@pytest.mark.asyncio
async def test_delete_relationship_event_deletes_owned_event() -> None:
    db = FakeDb()
    repository = FakeMemoryRepository(record_user_id=2)

    response = await memory_service.delete_relationship_event(
        event_id=21,
        user_id=2,
        repository=repository,  # type: ignore[arg-type]
        db=db,  # type: ignore[arg-type]
    )

    assert repository.deleted_events == [repository.event]
    assert db.committed is True
    assert response.result == "deleted"
    assert response.event_id == 21


@pytest.mark.asyncio
async def test_delete_relationship_event_blocks_other_users_memory() -> None:
    db = FakeDb()
    repository = FakeMemoryRepository(record_user_id=9)

    with pytest.raises(ForbiddenError):
        await memory_service.delete_relationship_event(
            event_id=21,
            user_id=2,
            repository=repository,  # type: ignore[arg-type]
            db=db,  # type: ignore[arg-type]
        )

    assert repository.deleted_events == []
    assert db.committed is False


@pytest.mark.asyncio
async def test_delete_relationship_event_rolls_back_on_commit_error() -> None:
    db = FakeDb(fail_commit=True)
    repository = FakeMemoryRepository(record_user_id=2)

    with pytest.raises(RuntimeError, match="commit failed"):
        await memory_service.delete_relationship_event(
            event_id=21,
            user_id=2,
            repository=repository,  # type: ignore[arg-type]
            db=db,  # type: ignore[arg-type]
        )

    assert db.rolled_back is True


@pytest.mark.asyncio
async def test_manual_activation_contradicts_old_single_value_fact_and_confirms_event() -> None:
    db = FakeDb()
    repository = FakeMemoryRepository(record_user_id=2)
    old_name_fact = SimpleNamespace(
        id=9,
        user_id=2,
        character_id=3,
        fact_type="name",
        content="CONTACT_USER 叫旧名字",
        status=MemoryRecordStatus.ACTIVE,
    )
    repository.fact.fact_type = "name"
    repository.fact.content = "CONTACT_USER 叫新名字"
    repository.active_facts = [old_name_fact]

    await memory_service.update_memory_status(
        memory_type="user_profile_fact",
        memory_id=11,
        status=MemoryRecordStatus.ACTIVE,
        user_id=2,
        repository=repository,  # type: ignore[arg-type]
        db=db,  # type: ignore[arg-type]
    )

    assert old_name_fact.status == MemoryRecordStatus.CONTRADICTED
    assert repository.fact.status == MemoryRecordStatus.ACTIVE

    event_response = await memory_service.update_memory_status(
        memory_type="relationship_event",
        memory_id=21,
        status=MemoryRecordStatus.ACTIVE,
        user_id=2,
        repository=repository,  # type: ignore[arg-type]
        db=FakeDb(),  # type: ignore[arg-type]
    )

    assert repository.event.status == MemoryRecordStatus.ACTIVE
    assert repository.event.confirmed is True
    assert repository.event.confirmed_at is not None
    assert event_response.record.confirmed is True


@pytest.mark.asyncio
async def test_edit_and_delete_user_profile_fact_and_explicit_note() -> None:
    db = FakeDb()
    repository = FakeMemoryRepository(record_user_id=2)

    fact_edit = await memory_service.update_user_profile_fact(
        db=db,  # type: ignore[arg-type]
        user_id=2,
        fact_id=11,
        updates={"content": "CONTACT_USER 喜欢拿铁", "fact_type": "like"},
        repository=repository,  # type: ignore[arg-type]
    )
    note_edit = await memory_service.update_explicit_note(
        db=FakeDb(),  # type: ignore[arg-type]
        user_id=2,
        note_id=31,
        updates={"content": "CONTACT_USER 要求周五提醒交周报"},
        repository=repository,  # type: ignore[arg-type]
    )
    fact_del = await memory_service.delete_user_profile_fact(
        db=FakeDb(),  # type: ignore[arg-type]
        user_id=2,
        fact_id=11,
        repository=repository,  # type: ignore[arg-type]
    )
    note_del = await memory_service.delete_explicit_note(
        db=FakeDb(),  # type: ignore[arg-type]
        user_id=2,
        note_id=31,
        repository=repository,  # type: ignore[arg-type]
    )

    assert fact_edit.fact.content == "CONTACT_USER 喜欢拿铁"
    assert note_edit.note.content == "CONTACT_USER 要求周五提醒交周报"
    assert fact_del.result == "deleted" and fact_del.fact_id == 11
    assert note_del.result == "deleted" and note_del.note_id == 31
    assert repository.deleted_facts == [repository.fact]
    assert repository.deleted_notes == [repository.note]
