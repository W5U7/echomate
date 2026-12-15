"""屏幕观察调试记录 Repository 的行为基线。"""

from __future__ import annotations

from datetime import datetime, timezone
from types import SimpleNamespace

from app.db.database import import_models
from app.screen_observation.infrastructure.debug_record_repository import (
    cancel_uploaded_screen_observation_debug_record,
    claim_screen_observation_debug_record,
    complete_screen_observation_debug_record,
    create_screen_observation_debug_record,
    fail_screen_observation_debug_record,
    get_active_screen_observation_session_analysis,
    get_owned_screen_observation_debug_record_for_update,
    get_previous_successful_screen_observation,
    get_screen_observation_reference_record,
    get_screen_observation_debug_record_by_observation_id,
    get_screen_observation_session_blocker,
    get_successful_screen_observation_in_session,
    list_screen_observation_debug_records,
    recover_stale_screen_observation_session_records,
    renew_screen_observation_debug_claim,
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


async def test_create_screen_observation_debug_record_maps_snapshot_without_committing() -> None:
    import_models()
    captured_at = datetime(2026, 7, 10, 8, 30, tzinfo=timezone.utc)
    observation = SimpleNamespace(
        observation_id="observation-1",
        file_url="/api/debug/screen-observations/observation-1/image",
        content_type="image/png",
        size=128,
        width=1920,
        height=1080,
        source_name="Screen 1",
        captured_at=captured_at,
    )
    db = FakeSession()

    row = await create_screen_observation_debug_record(
        db,  # type: ignore[arg-type]
        trace_id="trace-screen",
        user_id=2,
        character_id=3,
        conversation_id=4,
        observation=observation,
        capture_session_id="capture-session-1",
        model_name="vision-model",
        base_url="https://example.com/v1",
        summary="正在编写代码",
        confidence=95,
    )

    assert db.rows == [row]
    assert db.flush_count == 1
    assert row.trace_id == "trace-screen"
    assert row.user_id == 2
    assert row.character_id == 3
    assert row.conversation_id == 4
    assert row.observation_id == "observation-1"
    assert row.capture_session_id == "capture-session-1"
    assert row.file_url == observation.file_url
    assert row.content_type == "image/png"
    assert row.size == 128
    assert row.width == 1920
    assert row.height == 1080
    assert row.source_name == "Screen 1"
    assert row.captured_at == captured_at
    assert row.model_name == "vision-model"
    assert row.base_url == "https://example.com/v1"
    assert row.summary == "正在编写代码"
    assert row.confidence == 95
    assert row.status == "uploaded"
    assert row.request_json == {}
    assert row.response_json == {}


async def test_screen_observation_debug_record_claim_uses_owner_status_and_fencing_cas() -> None:
    row = SimpleNamespace(id=9, status="analyzing")
    db = FakeSession(result_value=row)

    claimed = await claim_screen_observation_debug_record(
        db,  # type: ignore[arg-type]
        record_id=9,
        user_id=2,
        character_id=3,
        trace_id="analysis-trace",
        model_name="vision-model-2",
        base_url="https://example.com/v2",
        analysis_token="claim-token",
        reference_observation_id="observation-8",
        semantic_anchor_observation_id="observation-4",
    )
    assert claimed is row
    assert db.execute_count == 1
    assert_statement_filters(
        db.statements[0],
        columns={"id", "user_id", "character_id", "status", "analysis_expires_at"},
        values={9, 2, 3, "uploaded", "analyzing"},
    )
    statement_sql = str(db.statements[0])
    assert "analysis_token" in statement_sql
    assert "INTERVAL '2 minutes'" in statement_sql


async def test_screen_observation_debug_record_completion_is_fenced() -> None:
    row = SimpleNamespace(id=9, status="success")
    db = FakeSession(result_value=row)

    completed = await complete_screen_observation_debug_record(
        db,  # type: ignore[arg-type]
        record_id=9,
        user_id=2,
        character_id=3,
        analysis_token="claim-token",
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
        exact_fingerprint=f"rgbhmac256-v1:k1:{'1' * 64}",
        perceptual_fingerprint=f"dhash256-v1:{'2' * 64}",
        reference_observation_id="observation-8",
        comparison_anchor_observation_id="observation-4",
        provider_reference_observation_id="observation-8",
        semantic_anchor_observation_id="observation-4",
        hash_similarity=0.95,
        changed_pixel_ratio=0.02,
        anchor_hash_similarity=0.90,
        anchor_changed_pixel_ratio=0.08,
        change_level="minor",
        similar_streak=2,
        semantic_reuse_count=0,
        analysis_mode="dual",
        change_summary="仍在同一任务中查看结果",
        latency_ms=123,
    )
    assert completed is row
    assert db.execute_count == 1
    assert db.flush_count == 0
    assert_statement_filters(
        db.statements[0],
        columns={"id", "user_id", "character_id", "status", "analysis_token", "analysis_expires_at"},
        values={9, 2, 3, "analyzing", "claim-token"},
    )
    statement_sql = str(db.statements[0])
    assert "analysis_expires_at >" in statement_sql
    assert "status" in statement_sql
    for field in (
        "exact_fingerprint",
        "perceptual_fingerprint",
        "reference_observation_id",
        "comparison_anchor_observation_id",
        "provider_reference_observation_id",
        "semantic_anchor_observation_id",
        "change_level",
        "similar_streak",
        "semantic_reuse_count",
        "analysis_mode",
        "change_summary",
    ):
        assert field in statement_sql


async def test_previous_and_anchor_queries_are_strictly_scoped() -> None:
    previous = SimpleNamespace(id=8, observation_id="observation-8")
    db = FakeSession(result_value=previous)
    result = await get_previous_successful_screen_observation(
        db,  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        capture_session_id="11111111-1111-4111-8111-111111111111",
        before_id=9,
    )
    assert result is previous
    assert_statement_filters(
        db.statements[0],
        columns={"user_id", "character_id", "capture_session_id", "id", "status"},
        values={2, 3, "11111111-1111-4111-8111-111111111111", 9, "success"},
    )
    statement_sql = str(db.statements[0])
    assert "screen_observation_debug_records.id DESC" in statement_sql
    assert "exact_fingerprint" not in str(db.statements[0].whereclause)

    anchor = SimpleNamespace(id=4, observation_id="observation-4")
    db.result_value = anchor
    result = await get_successful_screen_observation_in_session(
        db,  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        capture_session_id="11111111-1111-4111-8111-111111111111",
        observation_id="observation-4",
    )
    assert result is anchor
    assert_statement_filters(
        db.statements[1],
        columns={"user_id", "character_id", "capture_session_id", "observation_id", "status"},
        values={2, 3, "11111111-1111-4111-8111-111111111111", "observation-4", "success"},
    )

    db.result_value = previous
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
        db.statements[2],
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


async def test_screen_observation_debug_record_failure_is_terminal() -> None:
    row = SimpleNamespace(id=9, status="failed")
    db = FakeSession(result_value=row)

    failed = await fail_screen_observation_debug_record(
        db,  # type: ignore[arg-type]
        record_id=9,
        user_id=2,
        character_id=3,
        analysis_token="claim-token",
        error_code="VISION_FAILED",
        error_message="provider failed",
        latency_ms=50,
    )

    assert failed is row
    assert db.execute_count == 1
    assert db.flush_count == 0
    assert_statement_filters(
        db.statements[0],
        columns={"id", "user_id", "character_id", "status", "analysis_token", "analysis_expires_at"},
        values={9, 2, 3, "analyzing", "claim-token"},
    )


async def test_screen_observation_claim_renewal_and_cancel_are_conditional_updates() -> None:
    db = FakeSession(result_value=9)
    assert await renew_screen_observation_debug_claim(
        db,  # type: ignore[arg-type]
        record_id=9,
        user_id=2,
        character_id=3,
        analysis_token="claim-token",
    )
    assert_statement_filters(
        db.statements[0],
        columns={"id", "user_id", "character_id", "status", "analysis_token", "analysis_expires_at"},
        values={9, 2, 3, "analyzing", "claim-token"},
    )

    cancelled_row = SimpleNamespace(id=9, status="superseded")
    db.result_value = cancelled_row
    cancelled = await cancel_uploaded_screen_observation_debug_record(
        db,  # type: ignore[arg-type]
        record_id=9,
        user_id=2,
        character_id=3,
    )
    assert cancelled is cancelled_row
    assert_statement_filters(
        db.statements[1],
        columns={"id", "user_id", "character_id", "status"},
        values={9, 2, 3, "uploaded"},
    )


async def test_session_recovery_and_blocker_queries_are_scoped_and_ordered() -> None:
    db = FakeSession(result_value=[])
    recovered = await recover_stale_screen_observation_session_records(
        db,  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        capture_session_id="11111111-1111-4111-8111-111111111111",
        current_record_id=9,
    )
    assert recovered == ()
    assert db.execute_count == 2
    for statement in db.statements:
        assert_statement_filters(
            statement,
            columns={"user_id", "character_id", "capture_session_id", "status"},
            values={2, 3, "11111111-1111-4111-8111-111111111111"},
        )

    blocker = SimpleNamespace(id=8, status="uploaded")
    db.result_value = blocker
    result = await get_screen_observation_session_blocker(
        db,  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        capture_session_id="11111111-1111-4111-8111-111111111111",
        current_record_id=9,
    )
    assert result is blocker
    assert "screen_observation_debug_records.id ASC" in str(db.statements[2])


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
