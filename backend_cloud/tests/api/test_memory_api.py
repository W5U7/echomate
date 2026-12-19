from __future__ import annotations

from datetime import datetime, timezone
from types import SimpleNamespace

import pytest

from app.api.v1 import memory
from app.api.v1.router import api_router
from app.core.errors import ForbiddenError, NotFoundError, ValidationError
from app.services import memory_service


class FakeDb:
    def __init__(self, *, fail_commit: bool = False) -> None:
        self.committed = False
        self.rolled_back = False
        self.fail_commit = fail_commit

    async def commit(self) -> None:
        if self.fail_commit:
            raise RuntimeError("commit failed")
        self.committed = True

    async def rollback(self) -> None:
        self.rolled_back = True


class FakeMemoryRepository:
    def __init__(self, record_user_id: int = 2) -> None:
        created_at = datetime(2026, 5, 26, 12, 0, tzinfo=timezone.utc)
        self.memories = [
            SimpleNamespace(
                id=11,
                user_id=record_user_id,
                character_id=3,
                conversation_id=100,
                category="profile",
                content="用户喜欢黑咖啡",
                pinned=True,
                locked_by_user=False,
                salience=75,
                created_at=created_at,
                updated_at=created_at,
            ),
            SimpleNamespace(
                id=21,
                user_id=record_user_id,
                character_id=3,
                conversation_id=100,
                category="event",
                content="用户分享了重要进展",
                pinned=False,
                locked_by_user=False,
                salience=70,
                created_at=created_at,
                updated_at=created_at,
            ),
        ]
        self.deleted: list[object] = []

    async def list_character_memories(
        self,
        db,
        *,
        user_id: int,
        character_id: int,
        limit: int = 100,
        category: str | None = None,
    ):  # type: ignore[no-untyped-def]
        _ = db
        rows = [
            m
            for m in self.memories
            if m.user_id == user_id
            and m.character_id == character_id
            and (category is None or m.category == category)
        ]
        return rows[:limit]

    async def get_character_memory_by_id(self, db, *, memory_id: int):  # type: ignore[no-untyped-def]
        _ = db
        return next((m for m in self.memories if m.id == memory_id), None)

    async def create_character_memory(self, db, **kwargs):  # type: ignore[no-untyped-def]
        _ = db
        now = datetime(2026, 5, 26, 13, 0, tzinfo=timezone.utc)
        row = SimpleNamespace(id=31, created_at=now, updated_at=now, **kwargs)
        self.memories.append(row)
        return row

    async def update_character_memory(
        self,
        db,
        *,
        memory,
        content=None,
        category=None,
        pinned=None,
        locked_by_user=None,
        salience=None,
    ):  # type: ignore[no-untyped-def]
        _ = db
        if content is not None:
            memory.content = content
        if category is not None:
            memory.category = category
        if pinned is not None:
            memory.pinned = pinned
        if locked_by_user is not None:
            memory.locked_by_user = locked_by_user
        if salience is not None:
            memory.salience = salience
        return memory

    async def delete_character_memory(self, db, *, memory):  # type: ignore[no-untyped-def]
        _ = db
        self.deleted.append(memory)
        self.memories = [m for m in self.memories if m.id != memory.id]

    async def get_conversation_summary(self, db, *, conversation_id: int):  # type: ignore[no-untyped-def]
        _ = db
        return SimpleNamespace(
            id=20,
            conversation_id=conversation_id,
            user_id=2,
            character_id=3,
            summary_text="用户正在测试记忆功能。",
            token_estimate=12,
            created_at=None,
            updated_at=None,
        )


def test_memory_router_registered() -> None:
    paths = {route.path for route in api_router.routes}
    assert "/memory/characters/{character_id}" in paths
    assert "/memory/{memory_id}" in paths
    assert "/memory/{memory_type}/{memory_id}/status" not in paths
    assert "/memory/relationship_events/{event_id}" not in paths
    assert "/memory/user_profile_facts/{fact_id}" not in paths
    assert "/memory/explicit_notes/{note_id}" not in paths


@pytest.mark.asyncio
async def test_memory_service_crud_and_ownership_guards(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def fake_owned(**_kwargs: object) -> SimpleNamespace:
        return SimpleNamespace(id=3, user_id=2)

    async def fake_conv(**_kwargs: object) -> SimpleNamespace:
        return SimpleNamespace(id=100)

    monkeypatch.setattr(memory_service, "assert_character_owned", fake_owned)
    monkeypatch.setattr(memory_service, "get_conversation_by_user_character", fake_conv)

    repo = FakeMemoryRepository(record_user_id=2)
    db = FakeDb()

    # 1. List snapshot (memories + independent conversation_summary)
    snapshot = await memory_service.get_character_memory_snapshot(
        db=db,  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        repository=repo,  # type: ignore[arg-type]
    )
    assert len(snapshot.memories) == 2
    assert snapshot.memories[0].pinned is True
    assert snapshot.conversation_summary is not None
    assert snapshot.conversation_summary.summary_text == "用户正在测试记忆功能。"

    # 2. Create manual memory
    created = await memory_service.create_character_memory(
        db=db,  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        category="note",
        content="下周三记得交报告",
        pinned=True,
        repository=repo,  # type: ignore[arg-type]
    )
    assert created.memory.category == "note"
    assert created.memory.pinned is True
    assert db.committed is True

    # 3. Update content + pin sets locked_by_user=True
    updated = await memory_service.update_character_memory(
        db=db,  # type: ignore[arg-type]
        user_id=2,
        memory_id=21,
        updates={"content": "用户完成了关键里程碑", "pinned": True},
        repository=repo,  # type: ignore[arg-type]
    )
    assert updated.memory.content == "用户完成了关键里程碑"
    assert updated.memory.pinned is True
    assert next(m for m in repo.memories if m.id == 21).locked_by_user is True

    # 4. Empty update rejected
    with pytest.raises(ValidationError) as exc_empty:
        await memory_service.update_character_memory(
            db=db,  # type: ignore[arg-type]
            user_id=2,
            memory_id=21,
            updates={},
            repository=repo,  # type: ignore[arg-type]
        )
    assert exc_empty.value.code == "EMPTY_MEMORY_UPDATE"

    # 5. Cross-user edit/delete forbidden
    with pytest.raises(ForbiddenError) as exc_forbidden:
        await memory_service.delete_character_memory(
            db=db,  # type: ignore[arg-type]
            user_id=999,
            memory_id=21,
            repository=repo,  # type: ignore[arg-type]
        )
    assert exc_forbidden.value.code == "MEMORY_RECORD_FORBIDDEN"

    # 6. Delete owned memory
    deleted = await memory_service.delete_character_memory(
        db=db,  # type: ignore[arg-type]
        user_id=2,
        memory_id=21,
        repository=repo,  # type: ignore[arg-type]
    )
    assert deleted.result == "deleted"
    assert deleted.memory_id == 21

    # 7. Missing record -> NotFoundError
    with pytest.raises(NotFoundError):
        await memory_service.delete_character_memory(
            db=db,  # type: ignore[arg-type]
            user_id=2,
            memory_id=9999,
            repository=repo,  # type: ignore[arg-type]
        )

    # 8. Explicit null update values are rejected by both schema and service without mutating locked_by_user
    import pydantic

    with pytest.raises(pydantic.ValidationError):
        memory.CharacterMemoryUpdateRequest.model_validate({"content": None})
    with pytest.raises(pydantic.ValidationError):
        memory.CharacterMemoryUpdateRequest.model_validate({"pinned": None})
    with pytest.raises(pydantic.ValidationError):
        memory.CharacterMemoryUpdateRequest.model_validate({"category": None})

    target_before = next(m for m in repo.memories if m.id == 11)
    assert target_before.locked_by_user is False
    with pytest.raises(ValidationError) as exc_null:
        await memory_service.update_character_memory(
            db=db,  # type: ignore[arg-type]
            user_id=2,
            memory_id=11,
            updates={"content": None},
            repository=repo,  # type: ignore[arg-type]
        )
    assert exc_null.value.code == "INVALID_MEMORY_UPDATE"
    assert target_before.locked_by_user is False


@pytest.mark.asyncio
async def test_memory_routes_delegate_to_service(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[tuple[str, dict[str, object]]] = []

    class _FakeResp:
        def __init__(self, data: dict[str, object]) -> None:
            self._data = data

        def model_dump(self, **_: object) -> dict[str, object]:
            return self._data

    async def fake_snapshot(**kw: object) -> _FakeResp:
        calls.append(("snapshot", kw))
        return _FakeResp({"user_id": 2, "character_id": 3, "memories": []})

    async def fake_create(**kw: object) -> _FakeResp:
        calls.append(("create", kw))
        return _FakeResp({"memory": {"id": 31, "category": "note", "content": "hi"}})

    async def fake_update(**kw: object) -> _FakeResp:
        calls.append(("update", kw))
        return _FakeResp({"memory": {"id": 31, "pinned": True}})

    async def fake_delete(**kw: object) -> _FakeResp:
        calls.append(("delete", kw))
        return _FakeResp({"result": "deleted", "memory_id": 31})

    monkeypatch.setattr(memory.memory_service, "get_character_memory_snapshot", fake_snapshot)
    monkeypatch.setattr(memory.memory_service, "create_character_memory", fake_create)
    monkeypatch.setattr(memory.memory_service, "update_character_memory", fake_update)
    monkeypatch.setattr(memory.memory_service, "delete_character_memory", fake_delete)

    db = FakeDb()
    user = SimpleNamespace(id=2)
    await memory.get_character_memory_snapshot(character_id=3, limit=50, category="profile", db=db, current_user=user)  # type: ignore[arg-type]
    await memory.create_character_memory(
        character_id=3,
        payload=memory.CharacterMemoryCreateRequest(category="note", content="记住这个", pinned=True),
        db=db,  # type: ignore[arg-type]
        current_user=user,  # type: ignore[arg-type]
    )
    await memory.update_character_memory(
        memory_id=31,
        payload=memory.CharacterMemoryUpdateRequest(pinned=False),
        db=db,  # type: ignore[arg-type]
        current_user=user,  # type: ignore[arg-type]
    )
    await memory.delete_character_memory(memory_id=31, db=db, current_user=user)  # type: ignore[arg-type]

    assert [name for name, _ in calls] == ["snapshot", "create", "update", "delete"]
    assert all(kw["user_id"] == 2 for _, kw in calls)
