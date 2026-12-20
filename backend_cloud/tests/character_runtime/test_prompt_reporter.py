from __future__ import annotations

import json
import logging

import pytest

from app.character_runtime import prompt_reporter as reporter_module
from app.character_runtime.prompt_reporter import PromptReporter
from app.contracts.runtime import RuntimeReplyResult
from app.contracts.prompting import PromptAssemblyReport
from app.contracts.prompting import IncludedPromptBlock
from app.contracts.prompting import LorebookReference, MemoryReference


class FakeDB:
    def __init__(self) -> None:
        self.flush_count = 0

    async def flush(self) -> None:
        self.flush_count += 1


async def test_prompt_reporter_emits_structured_json_trace_when_enabled(
    caplog: pytest.LogCaptureFixture,
) -> None:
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

    with caplog.at_level(logging.INFO, logger="echomate.llm_trace"):
        await PromptReporter(enabled=True).save(db=db, result=result, input_message_id=501)  # type: ignore[arg-type]

    # Zero DB writes; structured JSON emitted to echomate.llm_trace
    assert db.flush_count == 0
    assert len(caplog.records) == 1
    payload = json.loads(caplog.records[0].message)
    assert payload["event"] == "llm_prompt_trace"
    assert payload["trace_id"] == "trace-report"
    assert payload["input_message_id"] == 501
    assert payload["total_input_tokens"] == 123
    assert payload["total_output_tokens"] > 0
    assert payload["prompt_messages"] == [{"index": 0, "role": "system", "content": "system prompt", "tokens": 10}]
    assert payload["included_blocks"] == [{"name": "core_safety", "tokens": 10, "role": "system"}]
    assert payload["included_memory_refs"][0]["memory_type"] == "user_profile_fact"
    assert payload["included_memory_refs"][0]["memory_id"] == 7
    assert payload["included_lorebook_refs"][0]["entry_id"] == 9
    assert payload["raw_output_text"] == '{"visible_text": "你好", "emotion": "calm"}'
    assert payload["parsed_json"] == {"visible_text": "你好", "emotion": "calm"}
    assert payload["visible_text"] == "你好"
    assert payload["response_type"] == "AIMessage"


async def test_prompt_reporter_does_not_emit_when_disabled_and_never_propagates_log_errors(
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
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

    monkeypatch.setattr(reporter_module.settings, "DEBUG_LLM_TRACE", False)
    with caplog.at_level(logging.INFO, logger="echomate.llm_trace"):
        await PromptReporter().save(result=result)
    assert caplog.records == []

    def boom(*_args: object, **_kwargs: object) -> str:
        raise RuntimeError("json failed")

    monkeypatch.setattr(reporter_module.json, "dumps", boom)
    await PromptReporter(enabled=True).save(result=result)
