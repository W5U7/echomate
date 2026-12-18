from __future__ import annotations

from datetime import datetime
from types import SimpleNamespace

import pytest

from app.db.database import import_models
from app.memory.repository import MemoryRepository
from app.models.enums import MemoryRecordStatus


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

    def scalar_one(self) -> object | None:
        return self.value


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


async def test_insert_user_profile_fact_rejects_invalid_scores() -> None:
    import_models()

    with pytest.raises(ValueError, match="confidence"):
        await MemoryRepository().insert_user_profile_fact_on_conflict_do_nothing(
            FakeDB(),  # type: ignore[arg-type]
            user_id=1,
            character_id=10,
            fact_type="like",
            content="用户喜欢黑咖啡",
            source_message_ids=[501],
            confidence=120,
            salience=50,
            status=MemoryRecordStatus.ACTIVE,
        )

    with pytest.raises(ValueError, match="salience"):
        await MemoryRepository().insert_user_profile_fact_on_conflict_do_nothing(
            FakeDB(),  # type: ignore[arg-type]
            user_id=1,
            character_id=10,
            fact_type="like",
            content="用户喜欢黑咖啡",
            source_message_ids=[501],
            confidence=80,
            salience=-1,
            status=MemoryRecordStatus.ACTIVE,
        )


async def test_insert_user_profile_fact_rejects_missing_character_id() -> None:
    import_models()

    with pytest.raises(ValueError):
        await MemoryRepository().insert_user_profile_fact_on_conflict_do_nothing(
            FakeDB(),  # type: ignore[arg-type]
            user_id=1,
            character_id=None,  # type: ignore[arg-type]
            fact_type="like",
            content="用户喜欢黑咖啡",
        )


async def test_insert_relationship_event_on_conflict_builds_insert_statement() -> None:
    import_models()
    expected = SimpleNamespace(capture_key="relationship_event:abc", event_date=datetime.now())
    db = FakeDB(execute_result=FakeResult(value=expected))

    event = await MemoryRepository().insert_relationship_event_on_conflict_do_nothing(
        db,  # type: ignore[arg-type]
        user_id=1,
        character_id=10,
        conversation_id=100,
        event_type="comfort",
        content="用户向角色寻求安慰",
        source_message_ids=[501, 701],
    )

    assert event is expected
    assert len(db.statements) == 1
    assert "ON CONFLICT" in str(db.statements[0])


async def test_insert_explicit_note_on_conflict_builds_insert_statement() -> None:
    import_models()
    expected = SimpleNamespace(character_id=10, content="下周交报告", status=MemoryRecordStatus.CANDIDATE)
    db = FakeDB(execute_result=FakeResult(value=expected))

    note = await MemoryRepository().insert_explicit_note_on_conflict_do_nothing(
        db,  # type: ignore[arg-type]
        user_id=1,
        character_id=10,
        conversation_id=100,
        content="下周交报告",
        note_type="memo",
        source_message_id=501,
        status=MemoryRecordStatus.CANDIDATE,
    )

    assert note is expected
    assert len(db.statements) == 1
    assert "ON CONFLICT" in str(db.statements[0])


async def test_upsert_conversation_summary_creates_when_missing() -> None:
    import_models()
    db = FakeDB(execute_result=FakeResult(value=None))

    summary = await MemoryRepository().upsert_conversation_summary(
        db,  # type: ignore[arg-type]
        conversation_id=100,
        user_id=1,
        character_id=10,
        summary_text="用户正在重构项目",
        summary_json={"items": [{"date": "2026-05-06", "event": "refactor"}]},
        open_threads=[{"topic": "项目重构", "status": "active"}],
        last_message_id=701,
        covered_message_ids=[501, 701],
        token_estimate=-1,
    )

    assert db.rows == [summary]
    assert db.flush_count == 1
    assert summary.summary_json == {"items": [{"date": "2026-05-06", "event": "refactor"}]}
    assert summary.token_estimate == 0
    assert summary.covered_message_ids == [501, 701]


async def test_upsert_conversation_summary_updates_existing() -> None:
    import_models()
    existing = await MemoryRepository().upsert_conversation_summary(
        FakeDB(execute_result=FakeResult(value=None)),  # type: ignore[arg-type]
        conversation_id=100,
        user_id=1,
        character_id=10,
        summary_text="旧摘要",
        summary_json={"items": [{"date": "2026-05-05", "event": "old"}]},
    )
    db = FakeDB(execute_result=FakeResult(value=existing))

    summary = await MemoryRepository().upsert_conversation_summary(
        db,  # type: ignore[arg-type]
        conversation_id=100,
        user_id=1,
        character_id=10,
        summary_text="新摘要",
        summary_json={"items": [{"date": "2026-05-06", "event": "new"}]},
        token_estimate=12,
    )

    assert db.rows == []
    assert summary is existing
    assert summary.summary_text == "新摘要"
    assert summary.summary_json == {"items": [{"date": "2026-05-06", "event": "new"}]}
    assert summary.token_estimate == 12


async def test_status_setters_update_records() -> None:
    import_models()
    db = FakeDB()
    repo = MemoryRepository()
    fact = SimpleNamespace(status=MemoryRecordStatus.CANDIDATE)

    await repo.set_user_profile_fact_status(
        db,  # type: ignore[arg-type]
        fact=fact,  # type: ignore[arg-type]
        status=MemoryRecordStatus.ARCHIVED,
    )

    assert fact.status == MemoryRecordStatus.ARCHIVED
    assert db.flush_count == 1


async def test_list_memory_records_by_status_returns_rows() -> None:
    rows = [SimpleNamespace(id=1)]
    db = FakeDB(execute_result=FakeResult(values=rows))
    repo = MemoryRepository()

    facts = await repo.list_user_profile_facts_by_status(
        db,  # type: ignore[arg-type]
        user_id=1,
        character_id=10,
        status=MemoryRecordStatus.ARCHIVED,
    )
    events = await repo.list_relationship_events_by_status(
        db,  # type: ignore[arg-type]
        user_id=1,
        character_id=10,
        status=MemoryRecordStatus.CONTRADICTED,
    )
    notes = await repo.list_explicit_notes_by_status(
        db,  # type: ignore[arg-type]
        user_id=1,
        character_id=10,
        status=MemoryRecordStatus.CANDIDATE,
    )

    assert facts == rows
    assert events == rows
    assert notes == rows
    assert len(db.statements) == 3
    assert "IS NULL" not in str(db.statements[0]).upper()
    assert "IS NULL" not in str(db.statements[2]).upper()


async def test_get_memory_records_by_id_returns_first_row() -> None:
    row = SimpleNamespace(id=1)
    db = FakeDB(execute_result=FakeResult(value=row))
    repo = MemoryRepository()

    fact = await repo.get_user_profile_fact_by_id(db, fact_id=1)  # type: ignore[arg-type]
    event = await repo.get_relationship_event_by_id(db, event_id=1)  # type: ignore[arg-type]
    note = await repo.get_explicit_note_by_id(db, note_id=1)  # type: ignore[arg-type]

    assert fact is row
    assert event is row
    assert note is row
    assert len(db.statements) == 3


async def test_get_memory_records_by_capture_key_returns_first_row() -> None:
    row = SimpleNamespace(id=1)
    db = FakeDB(execute_result=FakeResult(value=row))
    repo = MemoryRepository()

    fact = await repo.get_user_profile_fact_by_capture_key(  # type: ignore[arg-type]
        db,
        capture_key="user_profile_fact:test",
    )
    event = await repo.get_relationship_event_by_capture_key(  # type: ignore[arg-type]
        db,
        capture_key="relationship_event:test",
    )
    note = await repo.get_explicit_note_by_capture_key(  # type: ignore[arg-type]
        db,
        capture_key="explicit_note:test",
    )

    assert fact is row
    assert event is row
    assert note is row
    assert len(db.statements) == 3


async def test_active_relationship_event_queries_do_not_filter_confirmed() -> None:
    import_models()
    db = FakeDB()
    repo = MemoryRepository()

    await repo.list_active_relationship_events(
        db,  # type: ignore[arg-type]
        user_id=1,
        character_id=10,
    )

    rendered = " ".join(str(stmt) for stmt in db.statements)
    assert "confirmed IS" not in rendered
    assert len(db.statements) == 1


async def test_update_relationship_event_edits_fields() -> None:
    import_models()
    db = FakeDB()
    event = SimpleNamespace(
        title="旧标题",
        content="旧内容",
        impact_scope=None,
        topic_tags=None,
    )

    updated = await MemoryRepository().update_relationship_event(
        db,  # type: ignore[arg-type]
        event=event,
        updates={
            "title": "新标题",
            "content": "新内容",
            "impact_scope": "日常",
            "topic_tags": ["闲聊"],
        },
    )

    assert updated is event
    assert updated.title == "新标题"
    assert updated.content == "新内容"
    assert updated.impact_scope == "日常"
    assert updated.topic_tags == ["闲聊"]
    assert db.flush_count == 1


async def test_replace_relationship_event_digest_updates_content_and_scores() -> None:
    db = FakeDB()
    event = SimpleNamespace(
        content="旧纪要",
        title="旧标题",
        confidence=60,
        salience=40,
    )

    updated = await MemoryRepository().replace_relationship_event_digest(
        db,  # type: ignore[arg-type]
        event=event,
        content="CONTACT_USER 今天主要在写代码",
        title="2026-05-24 屏幕纪要",
        confidence=75,
        salience=55,
    )

    assert updated is event
    assert updated.content == "CONTACT_USER 今天主要在写代码"
    assert updated.title == "2026-05-24 屏幕纪要"
    assert updated.confidence == 75
    assert updated.salience == 55
    assert db.flush_count == 1


async def test_update_relationship_event_only_updates_supplied_fields() -> None:
    db = FakeDB()
    event = SimpleNamespace(
        title="旧标题",
        content="旧内容",
        impact_scope="日常",
        topic_tags=["闲聊"],
    )

    await MemoryRepository().update_relationship_event(
        db,  # type: ignore[arg-type]
        event=event,
        updates={"title": None, "topic_tags": []},
    )

    assert event.title is None
    assert event.content == "旧内容"
    assert event.impact_scope == "日常"
    assert event.topic_tags == []


async def test_delete_relationship_event_deletes_and_flushes() -> None:
    db = FakeDB()
    event = SimpleNamespace(id=1)

    await MemoryRepository().delete_relationship_event(db, event=event)  # type: ignore[arg-type]

    assert db.deleted == [event]
    assert db.flush_count == 1


async def test_insert_on_conflict_do_nothing_emits_postgresql_upsert_sql() -> None:
    from sqlalchemy.dialects import postgresql

    import_models()
    db = FakeDB(execute_result=FakeResult(value=None))
    repo = MemoryRepository()

    fact = await repo.insert_user_profile_fact_on_conflict_do_nothing(
        db,  # type: ignore[arg-type]
        user_id=1,
        character_id=10,
        fact_type="like",
        content="CONTACT_USER 喜欢黑咖啡",
        capture_key="user_profile_fact:key1",
    )
    event = await repo.insert_relationship_event_on_conflict_do_nothing(
        db,  # type: ignore[arg-type]
        user_id=1,
        character_id=10,
        event_type="important_share",
        content="CONTACT_USER 分享了进展",
        capture_key="relationship_event:key1",
    )
    note = await repo.insert_explicit_note_on_conflict_do_nothing(
        db,  # type: ignore[arg-type]
        user_id=1,
        character_id=10,
        note_type="memo",
        content="CONTACT_USER 要求提醒交报告",
        capture_key="explicit_note:key1",
    )

    assert fact is None and event is None and note is None
    assert len(db.statements) == 3
    for stmt in db.statements:
        sql = str(stmt.compile(dialect=postgresql.dialect()))
        assert "ON CONFLICT (capture_key) DO NOTHING" in sql
        assert "RETURNING" in sql


async def test_update_and_delete_user_profile_fact_and_explicit_note() -> None:
    db = FakeDB()
    repo = MemoryRepository()
    fact = SimpleNamespace(id=1, fact_type="like", content="旧内容", normalized_value=None)
    note = SimpleNamespace(id=2, note_type="memo", content="旧备忘")

    await repo.update_user_profile_fact(
        db,  # type: ignore[arg-type]
        fact=fact,
        updates={"content": "新内容", "fact_type": "preference"},
    )
    await repo.update_explicit_note(
        db,  # type: ignore[arg-type]
        note=note,
        updates={"content": "新备忘", "note_type": "reminder"},
    )
    await repo.delete_user_profile_fact(db, fact=fact)  # type: ignore[arg-type]
    await repo.delete_explicit_note(db, note=note)  # type: ignore[arg-type]

    assert fact.content == "新内容"
    assert fact.fact_type == "preference"
    assert note.content == "新备忘"
    assert note.note_type == "reminder"
    assert db.deleted == [fact, note]
    assert db.flush_count == 4
