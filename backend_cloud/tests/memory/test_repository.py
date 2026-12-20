from __future__ import annotations

from types import SimpleNamespace

import pytest

from app.db.database import import_models
from app.memory.repository import MemoryRepository


class FakeResult:
    def __init__(self, value: object | None = None, values: list[object] | None = None) -> None:
        self.value = value
        self.values = values or []

    def scalars(self) -> "FakeResult":
        return self

    def first(self) -> object | None:
        return self.value

    def all(self) -> list[object]:
        return self.values


class FakeDB:
    def __init__(self, *, execute_result: FakeResult | None = None) -> None:
        self.rows: list[object] = []
        self.deleted: list[object] = []
        self.statements: list[object] = []
        self.flush_count = 0
        self.execute_result = execute_result or FakeResult()

    def add(self, row: object) -> None:
        self.rows.append(row)

    async def flush(self) -> None:
        self.flush_count += 1

    async def execute(self, stmt: object) -> FakeResult:
        self.statements.append(stmt)
        return self.execute_result

    async def delete(self, row: object) -> None:
        self.deleted.append(row)


async def test_insert_character_memory_rejects_missing_character_id() -> None:
    import_models()
    with pytest.raises(ValueError):
        await MemoryRepository().insert_character_memory_on_conflict_do_nothing(
            FakeDB(),  # type: ignore[arg-type]
            user_id=1,
            character_id=None,  # type: ignore[arg-type]
            category="profile",
            content="用户喜欢黑咖啡",
            capture_key="profile:abc",
        )


async def test_insert_character_memory_on_conflict_uses_unique_capture_key() -> None:
    import_models()
    expected = SimpleNamespace(id=1, category="profile", content="用户喜欢黑咖啡")
    db = FakeDB(execute_result=FakeResult(value=expected))

    record = await MemoryRepository().insert_character_memory_on_conflict_do_nothing(
        db,  # type: ignore[arg-type]
        user_id=1,
        character_id=10,
        category="profile",
        content="用户喜欢黑咖啡",
        capture_key="user_profile_fact:abc",
        salience=120,
    )

    assert record is expected
    assert len(db.statements) == 1
    sql = str(db.statements[0])
    assert "ON CONFLICT" in sql
    assert "uk_character_memories_capture_key" in sql
    assert db.flush_count == 1


async def test_create_update_and_delete_character_memory() -> None:
    import_models()
    db = FakeDB()
    repo = MemoryRepository()

    created = await repo.create_character_memory(
        db,  # type: ignore[arg-type]
        user_id=1,
        character_id=10,
        category="note",
        content="记住下周开会",
        pinned=True,
        salience=80,
    )
    assert len(db.rows) == 1
    assert created.pinned is True
    assert created.locked_by_user is True

    await repo.update_character_memory(
        db,  # type: ignore[arg-type]
        memory=created,
        content="记住下周三开会",
        pinned=False,
    )
    assert created.content == "记住下周三开会"
    assert created.pinned is False

    await repo.delete_character_memory(db, memory=created)  # type: ignore[arg-type]
    assert db.deleted == [created]


async def test_list_character_memories_orders_pinned_first_and_filters_category() -> None:
    import_models()
    rows = [SimpleNamespace(id=1, pinned=True)]
    db = FakeDB(execute_result=FakeResult(values=rows))
    repo = MemoryRepository()

    result = await repo.list_character_memories(
        db,  # type: ignore[arg-type]
        user_id=1,
        character_id=10,
        category="event",
        limit=50,
    )
    assert result == rows
    sql = str(db.statements[0])
    assert "character_memories.pinned DESC" in sql
    assert "character_memories.category" in sql


async def test_upsert_conversation_summary_uses_atomic_on_conflict_upsert() -> None:
    import_models()
    db = FakeDB(execute_result=FakeResult(value=None))

    summary = await MemoryRepository().upsert_conversation_summary(
        db,  # type: ignore[arg-type]
        conversation_id=100,
        user_id=1,
        character_id=10,
        summary_text="用户正在重构项目",
        summary_json={"items": [{"date": "2026-05-06", "event": "refactor"}]},
        token_estimate=-1,
    )

    assert len(db.statements) == 1
    sql = str(db.statements[0])
    assert "ON CONFLICT" in sql
    assert "uk_conversation_summaries_conversation_id" in sql
    assert db.flush_count == 1
    assert summary.summary_json == {"items": [{"date": "2026-05-06", "event": "refactor"}]}
    assert summary.token_estimate == 0


async def test_upsert_conversation_summary_returns_persisted_row() -> None:
    import_models()
    returned = SimpleNamespace(
        conversation_id=100,
        summary_text="新摘要",
        summary_json={"items": [{"date": "2026-05-06", "event": "new"}]},
        token_estimate=12,
    )
    db = FakeDB(execute_result=FakeResult(value=returned))

    summary = await MemoryRepository().upsert_conversation_summary(
        db,  # type: ignore[arg-type]
        conversation_id=100,
        user_id=1,
        character_id=10,
        summary_text="新摘要",
        summary_json={"items": [{"date": "2026-05-06", "event": "new"}]},
        token_estimate=12,
    )

    assert summary is returned
    assert len(db.statements) == 1
    assert "ON CONFLICT" in str(db.statements[0])


async def test_get_character_memory_by_capture_key_supports_for_update() -> None:
    import_models()
    db = FakeDB(execute_result=FakeResult(value=None))
    repo = MemoryRepository()

    await repo.get_character_memory_by_capture_key(db, capture_key="k1")  # type: ignore[arg-type]
    await repo.get_character_memory_by_capture_key(db, capture_key="k1", for_update=True)  # type: ignore[arg-type]

    assert "FOR UPDATE" not in str(db.statements[0])
    assert "FOR UPDATE" in str(db.statements[1])
