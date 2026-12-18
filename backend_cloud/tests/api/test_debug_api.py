from __future__ import annotations

from datetime import datetime, timezone
from types import SimpleNamespace

import pytest
from app.api.v1 import _debug_access, runtime_debug
from app.core.errors import ForbiddenError
from app.models.enums import ConversationChannel


def test_debug_endpoint_guard_blocks_production(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(_debug_access.settings, "ENV", "production")

    with pytest.raises(ForbiddenError):
        _debug_access._ensure_debug_enabled()


def test_debug_endpoint_guard_allows_non_production(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(_debug_access.settings, "ENV", "development")

    _debug_access._ensure_debug_enabled()


def test_serialize_prompt_report() -> None:
    created_at = datetime(2026, 5, 24, 12, 0, tzinfo=timezone.utc)
    report = SimpleNamespace(
        id=1,
        trace_id="trace",
        user_id=2,
        character_id=3,
        conversation_id=4,
        input_message_id=5,
        model_name="model",
        total_input_tokens=100,
        total_output_tokens=20,
        prompt_messages=[{"index": 0, "role": "system", "type": "SystemMessage", "content": "system", "tokens": 10}],
        included_blocks=[{"name": "core_safety", "tokens": 10}],
        included_memory_ids=[
            {
                "memory_type": "user_profile_fact",
                "memory_id": 12,
                "score": 0.9,
                "salience": 80,
                "content": "用户喜欢黑咖啡",
                "keyword_score": 0.5,
                "salience_score": 0.8,
                "recency_score": 0.9,
                "matched_terms": ["咖啡"],
                "reason": "命中词：咖啡",
            }
        ],
        included_lorebook_refs=[
            {
                "entry_id": 21,
                "title": "咖啡设定",
                "trigger_type": "keyword",
                "priority": 90,
                "token_budget": 120,
                "matched_keys": ["咖啡"],
                "content_preview": "用户聊咖啡时使用。",
            }
        ],
        recent_history_count=2,
        created_at=created_at,
    )

    payload = runtime_debug._serialize_prompt_report(report).model_dump(mode="json")  # type: ignore[arg-type]

    assert payload["trace_id"] == "trace"
    assert payload["prompt_messages"] == [
        {"index": 0, "role": "system", "type": "SystemMessage", "content": "system", "tokens": 10}
    ]
    assert payload["included_memory_refs"] == [
        {
            "memory_type": "user_profile_fact",
            "memory_id": 12,
            "score": 0.9,
            "salience": 80,
            "content": "用户喜欢黑咖啡",
            "keyword_score": 0.5,
            "salience_score": 0.8,
            "recency_score": 0.9,
            "matched_terms": ["咖啡"],
            "reason": "命中词：咖啡",
        }
    ]
    assert payload["included_lorebook_refs"] == [
        {
            "entry_id": 21,
            "title": "咖啡设定",
            "trigger_type": "keyword",
            "priority": 90,
            "token_budget": 120,
            "matched_keys": ["咖啡"],
            "content_preview": "用户聊咖啡时使用。",
        }
    ]
    assert payload["created_at"] == created_at.isoformat()


@pytest.mark.asyncio
async def test_list_character_prompt_reports_uses_owned_character(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: dict[str, object] = {}
    created_at = datetime(2026, 5, 24, 12, 0, tzinfo=timezone.utc)
    report = SimpleNamespace(
        id=1,
        trace_id="trace",
        user_id=2,
        character_id=3,
        conversation_id=4,
        input_message_id=5,
        model_name="model",
        total_input_tokens=100,
        total_output_tokens=20,
        prompt_messages=[],
        included_blocks=[],
        included_memory_ids=[],
        included_lorebook_refs=[],
        recent_history_count=0,
        created_at=created_at,
    )

    async def fake_get_owned_character(*, db, user_id, character_id):  # type: ignore[no-untyped-def]
        calls["owned"] = (db, user_id, character_id)
        return SimpleNamespace(id=character_id, user_id=user_id)

    async def fake_list_prompt_assembly_reports(db, *, user_id, character_id, limit, channel):  # type: ignore[no-untyped-def]
        calls["list"] = (db, user_id, character_id, limit, channel)
        return [report]

    monkeypatch.setattr(_debug_access.settings, "ENV", "development")
    monkeypatch.setattr(runtime_debug, "assert_character_owned", fake_get_owned_character)
    monkeypatch.setattr(runtime_debug, "list_prompt_assembly_reports", fake_list_prompt_assembly_reports)
    db = object()

    response = await runtime_debug.list_character_prompt_reports(
        character_id=3,
        limit=10,
        db=db,  # type: ignore[arg-type]
        current_user=SimpleNamespace(id=2),  # type: ignore[arg-type]
    )

    assert calls["owned"] == (db, 2, 3)
    assert calls["list"] == (db, 2, 3, 10, ConversationChannel.CHAT)
    assert response["data"][0]["trace_id"] == "trace"  # type: ignore[index]


def test_serialize_llm_output() -> None:
    created_at = datetime(2026, 5, 24, 12, 0, tzinfo=timezone.utc)
    output = SimpleNamespace(
        id=1,
        trace_id="trace",
        user_id=2,
        character_id=3,
        conversation_id=4,
        raw_text='{"visible_text": "你好"}',
        parsed_json={"visible_text": "你好"},
        visible_text="你好",
        response_type="AIMessage",
        response_metadata={
            "model_name": "test-model",
            "usage_metadata": {"input_tokens": 12, "output_tokens": 8, "total_tokens": 20},
            "token_usage": {
                "prompt_tokens": 12,
                "completion_tokens": 8,
                "total_tokens": 20,
                "completion_tokens_details": {"reasoning_tokens": 3},
            },
        },
        additional_kwargs={"finish_reason": "stop", "reasoning_content": "先判断用户在打招呼。"},
        created_at=created_at,
    )

    payload = runtime_debug._serialize_llm_output(output).model_dump(mode="json")  # type: ignore[arg-type]

    assert payload["visible_text"] == "你好"
    assert payload["response_type"] == "AIMessage"
    assert payload["response_metadata"]["model_name"] == "test-model"
    assert payload["additional_kwargs"]["finish_reason"] == "stop"
    assert payload["usage_metadata"] == {"input_tokens": 12, "output_tokens": 8, "total_tokens": 20}
    assert payload["token_usage"]["input_tokens"] == 12
    assert payload["token_usage"]["output_tokens"] == 8
    assert payload["token_usage"]["total_tokens"] == 20
    assert payload["token_usage"]["reasoning_tokens"] == 3
    assert payload["reasoning_content"] == "先判断用户在打招呼。"
    assert payload["created_at"] == created_at.isoformat()


def test_serialize_llm_output_reads_deepseek_usage_metadata_when_token_usage_absent() -> None:
    created_at = datetime(2026, 5, 24, 12, 0, tzinfo=timezone.utc)
    output = SimpleNamespace(
        id=2,
        trace_id="trace-deepseek",
        user_id=2,
        character_id=3,
        conversation_id=4,
        raw_text='{"visible_text": "你好", "emotion": "calm"}',
        parsed_json={"visible_text": "你好", "emotion": "calm"},
        visible_text="你好",
        response_type="chat.completion",
        response_metadata={
            "model_name": "deepseek-v4-flash",
            "finish_reason": "stop",
            "usage_metadata": {
                "input_tokens": 200,
                "output_tokens": 60,
                "total_tokens": 260,
                "reasoning_tokens": 40,
                "prompt_cache_hit_tokens": 160,
                "prompt_cache_miss_tokens": 40,
            },
        },
        additional_kwargs={"reasoning_content": "思考过程"},
        created_at=created_at,
    )

    payload = runtime_debug._serialize_llm_output(output).model_dump(mode="json")  # type: ignore[arg-type]

    assert payload["token_usage"] is not None
    assert payload["token_usage"]["input_tokens"] == 200
    assert payload["token_usage"]["output_tokens"] == 60
    assert payload["token_usage"]["total_tokens"] == 260
    assert payload["token_usage"]["reasoning_tokens"] == 40
    assert payload["token_usage"]["raw"]["prompt_cache_hit_tokens"] == 160
    assert payload["token_usage"]["raw"]["prompt_cache_miss_tokens"] == 40
