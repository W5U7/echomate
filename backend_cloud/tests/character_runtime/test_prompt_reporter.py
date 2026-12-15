from __future__ import annotations

from app.character_runtime.prompt_reporter import PromptReporter
from app.contracts.runtime import RuntimeReplyResult
from app.db.database import import_models
from app.contracts.prompting import PromptAssemblyReport
from app.contracts.prompting import IncludedPromptBlock
from app.contracts.prompting import LorebookReference, MemoryReference


class FakeDB:
    def __init__(self, *, fail_on_flush: int | None = None) -> None:
        self.rows: list[object] = []
        self.flush_count = 0
        self.fail_on_flush = fail_on_flush
        self.rollback_count = 0

    def add(self, row: object) -> None:
        self.rows.append(row)

    async def flush(self) -> None:
        self.flush_count += 1
        if self.flush_count == self.fail_on_flush:
            raise RuntimeError("debug write failed")

    def begin_nested(self) -> "FakeTransaction":
        return FakeTransaction(self)


class FakeTransaction:
    def __init__(self, db: FakeDB) -> None:
        self.db = db
        self.initial_row_count = len(db.rows)

    async def __aenter__(self) -> "FakeTransaction":
        return self

    async def __aexit__(self, exc_type: object, exc: object, traceback: object) -> bool:
        if exc_type is not None:
            del self.db.rows[self.initial_row_count :]
            self.db.rollback_count += 1
        return False


async def test_prompt_reporter_saves_prompt_report_and_raw_output() -> None:
    import_models()
    db = FakeDB()
    report = PromptAssemblyReport(
        trace_id="trace-report",
        user_id=1,
        character_id=10,
        conversation_id=100,
        model_name="test-model",
        total_input_tokens=123,
        prompt_messages=[{"index": 0, "role": "system", "content": "system prompt", "tokens": 10}],
        included_blocks=[IncludedPromptBlock(name="core_safety", tokens=10)],
        included_memory_refs=[
            MemoryReference(
                memory_type="user_profile_fact",
                memory_id=7,
                score=0.8,
                salience=90,
            )
        ],
        included_lorebook_refs=[
            LorebookReference(
                entry_id=9,
                title="咖啡设定",
                trigger_type="keyword",
                priority=80,
                token_budget=120,
                matched_keys=["咖啡"],
                content_preview="用户聊咖啡时使用。",
            )
        ],
        recent_history_count=1,
    )
    result = RuntimeReplyResult(
        raw_output_text='{"visible_text": "你好", "emotion": "calm"}',
        visible_text="你好",
        emotion="calm",
        parsed_json={"visible_text": "你好", "emotion": "calm"},
        prompt_report=report,
        response_type="AIMessage",
        response_metadata={"model_name": "test-model"},
        additional_kwargs={"finish_reason": "stop"},
    )

    await PromptReporter().save(db=db, result=result, input_message_id=501)  # type: ignore[arg-type]

    assert db.flush_count == 2
    assert len(db.rows) == 2
    prompt_row, output_row = db.rows
    assert prompt_row.trace_id == "trace-report"
    assert prompt_row.input_message_id == 501
    assert prompt_row.total_input_tokens == 123
    assert prompt_row.total_output_tokens > 0
    assert prompt_row.prompt_messages == [{"index": 0, "role": "system", "content": "system prompt", "tokens": 10}]
    assert prompt_row.included_blocks == [{"name": "core_safety", "tokens": 10, "role": "system"}]
    assert prompt_row.included_memory_ids == [
        {
            "memory_type": "user_profile_fact",
            "memory_id": 7,
            "score": 0.8,
            "salience": 90,
        }
    ]
    assert prompt_row.included_lorebook_refs == [
        {
            "entry_id": 9,
            "title": "咖啡设定",
            "trigger_type": "keyword",
            "priority": 80,
            "token_budget": 120,
            "matched_keys": ["咖啡"],
            "content_preview": "用户聊咖啡时使用。",
        }
    ]
    assert output_row.trace_id == "trace-report"
    assert output_row.raw_text == '{"visible_text": "你好", "emotion": "calm"}'
    assert output_row.parsed_json == {"visible_text": "你好", "emotion": "calm"}
    assert output_row.visible_text == "你好"
    assert output_row.response_type == "AIMessage"
    assert output_row.response_metadata == {"model_name": "test-model"}
    assert output_row.additional_kwargs == {"finish_reason": "stop"}


async def test_prompt_reporter_does_not_propagate_observability_write_failure() -> None:
    import_models()
    db = FakeDB(fail_on_flush=1)
    report = PromptAssemblyReport(
        trace_id="trace-failed-report",
        user_id=1,
        character_id=10,
        conversation_id=100,
        model_name="test-model",
        total_input_tokens=10,
        included_blocks=[],
    )
    result = RuntimeReplyResult(
        raw_output_text='{"visible_text": "你好", "emotion": "calm"}',
        visible_text="你好",
        emotion="calm",
        prompt_report=report,
    )

    await PromptReporter().save(db=db, result=result)  # type: ignore[arg-type]

    assert db.rollback_count == 1
    assert db.rows == []
