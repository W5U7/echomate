"""运行时审计 Repository 的查询与事务行为基线。"""

from __future__ import annotations

from types import SimpleNamespace

from app.db.database import import_models
from app.models.enums import ConversationChannel
from app.runtime_observability.public import (
    get_llm_raw_output_by_trace_id,
    get_prompt_assembly_report_by_trace_id,
    list_prompt_assembly_reports,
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
    def __init__(self, result_value: object | list[object] | None) -> None:
        self.result_value = result_value
        self.statements: list[object] = []

    async def execute(self, statement: object) -> FakeScalarResult:
        self.statements.append(statement)
        return FakeScalarResult(self.result_value)


def compiled_values(statement: object) -> set[object]:
    return set(statement.compile().params.values())  # type: ignore[attr-defined]


async def test_get_prompt_report_filters_trace_and_optional_owner_without_committing() -> None:
    import_models()
    row = SimpleNamespace(trace_id="trace-prompt")
    db = FakeSession(row)

    result = await get_prompt_assembly_report_by_trace_id(
        db,  # type: ignore[arg-type]
        trace_id="trace-prompt",
        user_id=2,
    )

    assert result is row
    statement = db.statements[0]
    where_sql = str(getattr(statement, "whereclause"))
    assert "prompt_assembly_reports.trace_id" in where_sql
    assert "prompt_assembly_reports.user_id" in where_sql
    assert {"trace-prompt", 2, 1} <= compiled_values(statement)
    statement_sql = str(statement)
    assert "prompt_assembly_reports.created_at DESC" in statement_sql
    assert "prompt_assembly_reports.id DESC" in statement_sql


async def test_get_llm_output_applies_optional_owner_filter_only_when_provided() -> None:
    row = SimpleNamespace(trace_id="trace-output")
    db = FakeSession(row)

    await get_llm_raw_output_by_trace_id(
        db,  # type: ignore[arg-type]
        trace_id="trace-output",
        user_id=2,
    )
    await get_llm_raw_output_by_trace_id(
        db,  # type: ignore[arg-type]
        trace_id="trace-output",
    )

    owned_where_sql = str(getattr(db.statements[0], "whereclause"))
    unscoped_where_sql = str(getattr(db.statements[1], "whereclause"))
    assert "llm_raw_outputs.trace_id" in owned_where_sql
    assert "llm_raw_outputs.user_id" in owned_where_sql
    assert "llm_raw_outputs.trace_id" in unscoped_where_sql
    assert "llm_raw_outputs.user_id" not in unscoped_where_sql
    assert {"trace-output", 2, 1} <= compiled_values(db.statements[0])


async def test_list_prompt_reports_filters_owner_character_channel_and_clamps_limit() -> None:
    rows = [SimpleNamespace(id=2), SimpleNamespace(id=1)]
    db = FakeSession(rows)

    result = await list_prompt_assembly_reports(
        db,  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        channel=ConversationChannel.LIVE2D,
        limit=1000,
    )

    assert result == rows
    statement = db.statements[0]
    where_sql = str(getattr(statement, "whereclause"))
    assert "prompt_assembly_reports.user_id" in where_sql
    assert "prompt_assembly_reports.character_id" in where_sql
    assert "conversations.channel" in where_sql
    assert {2, 3, "live2d", 100} <= compiled_values(statement)
    statement_sql = str(statement)
    assert "JOIN conversations" in statement_sql
    assert "prompt_assembly_reports.created_at DESC" in statement_sql
    assert "prompt_assembly_reports.id DESC" in statement_sql
