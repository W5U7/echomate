"""屏幕观察调试记录 Repository 的行为基线。"""

from __future__ import annotations

from datetime import datetime, timezone
from types import SimpleNamespace

from app.db.database import import_models
from app.screen_observation.infrastructure.debug_record_repository import (
    cancel_uploaded_screen_observation_debug_record,
    complete_direct_screen_observation_debug_record,
    create_direct_screen_observation_debug_record,
    fail_direct_screen_observation_debug_record,
    get_active_screen_observation_session_analysis,
    get_owned_screen_observation_debug_record_for_update,
    get_screen_observation_debug_record_by_observation_id,
    get_screen_observation_reference_record,
    list_screen_observation_debug_records,
)


class FakeScalarResult:
    def __init__(self, value: object | list[object] | None) -> None:
        self.value = value

    def scalars(self) -> FakeScalarResult:
        return self

    def first(self) -> object | None:
        if isinstance(self.value, list):
            return self.value[0] if self.value else None
        return self.value

    def all(self) -> list[object]:
        if isinstance(self.value, list):
            return self.value
        return [] if self.value is None else [self.value]


class FakeSession:
    def __init__(self, result_value: object | list[object] | None = None) -> None:
        self.result_value = result_value
        self.rows: list[object] = []
        self.flush_count = 0
        self.execute_count = 0
        self.statements: list[object] = []

    def add(self, row: object) -> None:
        self.rows.append(row)

    async def execute(self, statement: object) -> FakeScalarResult:
        self.execute_count += 1
        self.statements.append(statement)
        return FakeScalarResult(self.result_value)

    async def flush(self) -> None:
        self.flush_count += 1


def assert_statement_filters(statement: object, *, columns: set[str], values: set[object]) -> None:
    whereclause = getattr(statement, "whereclause")
    where_sql = str(whereclause)
    for column in columns:
        assert f"screen_observation_debug_records.{column}" in where_sql
    compiled_values = list(statement.compile().params.values())  # type: ignore[attr-defined]
    assert all(value in compiled_values for value in values)


async def test_create_direct_screen_observation_debug_record_maps_snapshot_without_committing() -> None:
    import_models()
    captured_at = datetime(2026, 7, 10, 8, 30, tzinfo=timezone.utc)
    db = FakeSession()

    row = await create_direct_screen_observation_debug_record(
        db,  # type: ignore[arg-type]
        observation_id="observation-1",
        trace_id="trace-screen",
        user_id=2,
        character_id=3,
        conversation_id=4,
        capture_session_id="capture-session-1",
        file_url="",
        content_type="image/jpeg",
        size=128,
        width=1280,
        height=720,
        source_name="VS Code",
        app_name="Code.exe",
        captured_at=captured_at,
        model_name="qwen3-vl-flash",
        base_url="https://example.com/v1",
        analysis_mode="vlm_direct",
        perceptual_fingerprint="dhash256-v1:abc",
        hash_similarity=0.88,
        changed_pixel_ratio=0.12,
        max_block_changed_ratio=0.35,
        local_suppressed_count=2,
        reference_observation_id="observation-0",
    )

    assert db.rows == [row]
    assert db.flush_count == 1
    assert row.trace_id == "trace-screen"
    assert row.user_id == 2
    assert row.character_id == 3
    assert row.conversation_id == 4
    assert row.observation_id == "observation-1"
    assert row.capture_session_id == "capture-session-1"
    assert row.file_url == ""
    assert row.content_type == "image/jpeg"
    assert row.size == 128
    assert row.width == 1280
    assert row.height == 720
    assert row.source_name == "VS Code"
    assert row.app_name == "Code.exe"
    assert row.captured_at == captured_at
    assert row.model_name == "qwen3-vl-flash"
    assert row.base_url == "https://example.com/v1"
    assert row.analysis_mode == "vlm_direct"
    assert row.local_suppressed_count == 2
    assert row.status == "processing"
    assert row.request_json == {}
    assert row.response_json == {}


async def test_complete_and_fail_direct_screen_observation_debug_record_filter_by_owner() -> None:
    completed_row = SimpleNamespace(id=9, status="success")
    db = FakeSession(result_value=completed_row)

    completed = await complete_direct_screen_observation_debug_record(
        db,  # type: ignore[arg-type]
        observation_id="observation-9",
        user_id=2,
        character_id=3,
        model_name="vision-model-2",
        base_url="https://example.com/v2",
        request_json={"request": True},
        response_json={"response": True},
        raw_text="raw",
        parsed_json={"summary": "coding"},
        summary="coding",
        activity="work",
        confidence=90,
        suggested_topic="task",
        should_comment=True,
        change_level="major",
        change_summary="切换到新代码页",
        action="bubble_comment",
        visual_evidence="编辑器显示单测失败",
        compact_text="编辑器显示单测失败",
        topic_tag="pytest",
        app_category="coding",
        analysis_mode="vlm_direct",
        latency_ms=123,
    )
    assert completed is completed_row
    assert db.execute_count == 1
    assert_statement_filters(
        db.statements[0],
        columns={"observation_id", "user_id", "character_id"},
        values={"observation-9", 2, 3},
    )

    failed_row = SimpleNamespace(id=9, status="failed")
    db.result_value = failed_row
    failed = await fail_direct_screen_observation_debug_record(
        db,  # type: ignore[arg-type]
        observation_id="observation-9",
        user_id=2,
        character_id=3,
        error_code="VISION_FAILED",
        error_message="provider failed",
        latency_ms=50,
    )
    assert failed is failed_row
    assert db.execute_count == 2
    assert_statement_filters(
        db.statements[1],
        columns={"observation_id", "user_id", "character_id"},
        values={"observation-9", 2, 3},
    )


async def test_reference_record_query_is_strictly_scoped() -> None:
    previous = SimpleNamespace(id=8, observation_id="observation-8")
    db = FakeSession(result_value=previous)
    result = await get_screen_observation_reference_record(
        db,  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        capture_session_id="11111111-1111-4111-8111-111111111111",
        observation_id="observation-8",
        before_id=9,
    )
    assert result is previous
    assert_statement_filters(
        db.statements[0],
        columns={
            "user_id",
            "character_id",
            "capture_session_id",
            "observation_id",
            "id",
            "status",
        },
        values={
            2,
            3,
            "11111111-1111-4111-8111-111111111111",
            "observation-8",
            9,
            "success",
        },
    )


async def test_cancel_uploaded_screen_observation_is_conditional_update() -> None:
    cancelled_row = SimpleNamespace(id=9, status="superseded")
    db = FakeSession(result_value=cancelled_row)
    cancelled = await cancel_uploaded_screen_observation_debug_record(
        db,  # type: ignore[arg-type]
        record_id=9,
        user_id=2,
        character_id=3,
    )
    assert cancelled is cancelled_row
    assert_statement_filters(
        db.statements[0],
        columns={"id", "user_id", "character_id", "status"},
        values={9, 2, 3, "uploaded"},
    )


async def test_active_session_analysis_requires_an_unexpired_lease() -> None:
    active = SimpleNamespace(id=8, status="analyzing")
    db = FakeSession(result_value=active)

    result = await get_active_screen_observation_session_analysis(
        db,  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        capture_session_id="11111111-1111-4111-8111-111111111111",
    )

    assert result is active
    assert_statement_filters(
        db.statements[0],
        columns={
            "user_id",
            "character_id",
            "capture_session_id",
            "status",
            "analysis_expires_at",
        },
        values={2, 3, "11111111-1111-4111-8111-111111111111", "analyzing"},
    )
    statement_sql = str(db.statements[0])
    assert "analysis_expires_at IS NOT NULL" in statement_sql
    assert "analysis_expires_at >" in statement_sql


async def test_owned_record_lock_filters_observation_and_character() -> None:
    row = SimpleNamespace(id=9)
    db = FakeSession(result_value=row)
    result = await get_owned_screen_observation_debug_record_for_update(
        db,  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        observation_id="observation-1",
    )
    assert result is row
    assert_statement_filters(
        db.statements[0],
        columns={"user_id", "character_id", "observation_id"},
        values={2, 3, "observation-1"},
    )
    assert "FOR UPDATE" in str(db.statements[0])


async def test_get_screen_observation_debug_record_filters_by_owner_and_observation_id() -> None:
    row = SimpleNamespace(observation_id="observation-1")
    db = FakeSession(result_value=row)

    result = await get_screen_observation_debug_record_by_observation_id(
        db,  # type: ignore[arg-type]
        user_id=2,
        observation_id="observation-1",
    )

    assert result is row
    assert db.flush_count == 0
    assert_statement_filters(
        db.statements[0],
        columns={"user_id", "observation_id"},
        values={2, "observation-1"},
    )
    statement_sql = str(db.statements[0])
    assert "screen_observation_debug_records.created_at DESC" in statement_sql
    assert "screen_observation_debug_records.id DESC" in statement_sql


async def test_list_screen_observation_debug_records_filters_owner_orders_and_clamps_limit() -> None:
    rows = [SimpleNamespace(id=2), SimpleNamespace(id=1)]
    db = FakeSession(result_value=rows)

    result = await list_screen_observation_debug_records(
        db,  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        limit=1000,
    )

    assert result == rows
    assert db.flush_count == 0
    assert_statement_filters(
        db.statements[0],
        columns={"user_id", "character_id"},
        values={2, 3, 100},
    )
    statement_sql = str(db.statements[0])
    assert "screen_observation_debug_records.created_at DESC" in statement_sql
    assert "screen_observation_debug_records.id DESC" in statement_sql
