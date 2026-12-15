from __future__ import annotations

import json
from collections import Counter
from datetime import datetime, timezone

import pytest

from app.message.processor.history_summary import (
    SummaryHistoryTurn,
    SummaryInput,
    SummaryRunner,
)
from app.message.processor.history_summary.documents import conversation_summary_doc_from_blob
from app.core.errors import ValidationError
from app.llm_gateway.public import LLMCallContext, LLMMessage, StructuredLLMResponse


class FakeSummaryLLM:
    def __init__(self, contents: dict[str, object]) -> None:
        self.contents = contents
        self.calls: list[dict[str, object]] = []

    async def complete_structured(
        self,
        messages: object,
        *,
        schema: object,
        context: LLMCallContext,
        options: object | None = None,
    ) -> StructuredLLMResponse:
        self.calls.append(
            {
                "messages": messages,
                "schema": schema,
                "context": context,
                "options": options,
            }
        )
        value = self.contents[context.purpose]
        return StructuredLLMResponse(
            parsed=_structured_payload(value),
            raw_content=value if isinstance(value, str) else json.dumps(value, ensure_ascii=False),
        )


def _call_purposes(llm: FakeSummaryLLM) -> list[str]:
    return [_call_context(call).purpose for call in llm.calls]


def _find_call(llm: FakeSummaryLLM, purpose: str) -> dict[str, object]:
    return next(call for call in llm.calls if _call_context(call).purpose == purpose)


def _call_context(call: dict[str, object]) -> LLMCallContext:
    context = call["context"]
    assert isinstance(context, LLMCallContext)
    return context


def _structured_payload(value: object) -> object:
    if isinstance(value, str):
        return json.loads(value)
    return value


def test_conversation_summary_blob_requires_structured_json() -> None:
    doc = conversation_summary_doc_from_blob({"text": "用户之前说工作很忙。"})

    assert doc.items == []


@pytest.mark.asyncio
async def test_summary_runner_outputs_conversation_summary() -> None:
    llm = FakeSummaryLLM(
        {
            "history_conversation_summary": json.dumps(
                {
                    "items": [
                        {
                            "date": "2026-05-06",
                            "event": "用户告诉我最近在准备考试，我答应陪他一起复习。",
                        }
                    ]
                },
                ensure_ascii=False,
            ),
        }
    )

    output = await SummaryRunner(llm=llm).run(
        SummaryInput(
            conversation_summary={
                "text": "[2026-05-05]：用户说最近工作很忙。",
                "json": {"items": [{"date": "2026-05-05", "event": "用户说最近工作很忙。"}]},
            },
            histories=[
                SummaryHistoryTurn(
                    turn_index=1,
                    user_content="我最近在准备考试",
                    assistant_content="我陪你一起复习",
                    created_at=datetime(2026, 5, 6, 13, 43, 52, tzinfo=timezone.utc),
                )
            ],
            metadata={"user_id": 1, "trace_id": "trace-summary"},
        )
    )

    assert output is not None
    assert output["text"] == (
        "[2026-05-05]：用户说最近工作很忙。\n"
        "[2026-05-06]：用户告诉我最近在准备考试，我答应陪他一起复习。"
    )
    assert output["json"]["items"] == [
        {"date": "2026-05-05", "event": "用户说最近工作很忙。"},
        {"date": "2026-05-06", "event": "用户告诉我最近在准备考试，我答应陪他一起复习。"},
    ]
    assert Counter(_call_purposes(llm)) == Counter(["history_conversation_summary"])
    summary_call = _find_call(llm, "history_conversation_summary")
    messages = summary_call["messages"]
    assert isinstance(messages, list)
    assert all(isinstance(message, LLMMessage) for message in messages)
    assert [message.role for message in messages] == ["system", "user"]
    assert "时间=2026-05-06T21:43:52+08:00" in messages[1].content
    assert "CONTACT_USER -> SELF_BOT" in messages[1].content
    assert "SELF_BOT -> CONTACT_USER" in messages[1].content


@pytest.mark.asyncio
async def test_summary_runner_prefers_structured_output() -> None:
    llm = FakeSummaryLLM(
        {
            "history_conversation_summary": {
                "items": [
                    {
                        "date": "2026-05-07",
                        "event": "用户说今天工作很顺，我陪他聊了庆祝晚餐。",
                    }
                ]
            },
        }
    )

    output = await SummaryRunner(llm=llm).run(
        SummaryInput(
            conversation_summary=None,
            histories=[
                SummaryHistoryTurn(
                    turn_index=1,
                    user_content="今天工作很顺",
                    assistant_content="那晚餐可以吃点好的庆祝",
                )
            ],
            metadata={"user_id": 3, "trace_id": "trace-structured-summary"},
        )
    )

    assert output is not None
    assert output["json"]["items"] == [
        {"date": "2026-05-07", "event": "用户说今天工作很顺，我陪他聊了庆祝晚餐。"}
    ]
    assert Counter(_call_purposes(llm)) == Counter(["history_conversation_summary"])
    summary_call = llm.calls[0]
    schema = summary_call["schema"]
    assert isinstance(schema, type)
    assert schema.__name__ == "ConversationSummaryDoc"
    assert summary_call["options"] is None


@pytest.mark.asyncio
async def test_summary_runner_appends_incremental_summary_for_same_date() -> None:
    llm = FakeSummaryLLM(
        {
            "history_conversation_summary": json.dumps(
                {
                    "items": [
                        {
                            "date": "2026-05-06",
                            "event": "他后来又告诉我喜欢喝茶。",
                        }
                    ]
                },
                ensure_ascii=False,
            ),
        }
    )

    output = await SummaryRunner(llm=llm).run(
        SummaryInput(
            conversation_summary={
                "text": "[2026-05-06]：他告诉我最近在准备考试，我答应陪他复习。",
                "json": {
                    "items": [
                        {
                            "date": "2026-05-06",
                            "event": "他告诉我最近在准备考试，我答应陪他复习。",
                        }
                    ]
                },
            },
            histories=[],
            metadata={},
        )
    )

    assert output is not None
    assert output["text"] == (
        "[2026-05-06]：他告诉我最近在准备考试，我答应陪他复习。；"
        "他后来又告诉我喜欢喝茶。"
    )
    assert output["json"]["items"] == [
        {
            "date": "2026-05-06",
            "event": "他告诉我最近在准备考试，我答应陪他复习。；他后来又告诉我喜欢喝茶。",
        }
    ]
    assert Counter(_call_purposes(llm)) == Counter(["history_conversation_summary"])


@pytest.mark.asyncio
async def test_summary_runner_ignores_existing_summary_without_json() -> None:
    llm = FakeSummaryLLM(
        {
            "history_conversation_summary": json.dumps(
                {
                    "items": [
                        {
                            "date": "2026-05-06",
                            "event": "他告诉我最近在准备考试。",
                        }
                    ]
                },
                ensure_ascii=False,
            ),
        }
    )

    output = await SummaryRunner(llm=llm).run(
        SummaryInput(
            conversation_summary={"text": "[2026-05-05]：他之前说工作很忙。"},
            histories=[],
            metadata={},
        )
    )

    assert output is not None
    assert output["text"].startswith("[2026-05-06]")
    items = output["json"]["items"]
    assert len(items) == 1
    assert items[0]["date"] == "2026-05-06"

@pytest.mark.asyncio
async def test_summary_runner_treats_valid_empty_summary_as_no_progress() -> None:
    llm = FakeSummaryLLM({"history_conversation_summary": '{"items": []}'})

    output = await SummaryRunner(llm=llm).run(
        SummaryInput(
            conversation_summary=None,
            histories=[],
            metadata={},
        )
    )

    assert output is None
    assert Counter(_call_purposes(llm)) == Counter(["history_conversation_summary"])


@pytest.mark.asyncio
async def test_summary_runner_rejects_old_conversation_summary_schema() -> None:
    llm = FakeSummaryLLM(
        {
            "history_conversation_summary": json.dumps(
                {
                    "conversation_summary": "用户在准备考试。",
                    "open_threads": ["继续复习计划"],
                },
                ensure_ascii=False,
            ),
        }
    )

    with pytest.raises(ValidationError) as exc_info:
        await SummaryRunner(llm=llm).run(
            SummaryInput(
                conversation_summary=None,
                histories=[],
                metadata={},
            )
        )

    assert exc_info.value.code == "SUMMARY_CONVERSATION_SUMMARY_INVALID"
    assert Counter(_call_purposes(llm)) == Counter(["history_conversation_summary"])


@pytest.mark.asyncio
async def test_summary_runner_rejects_non_object_conversation_summary_output() -> None:
    llm = FakeSummaryLLM({"history_conversation_summary": '["invalid"]'})

    with pytest.raises(ValidationError) as exc_info:
        await SummaryRunner(llm=llm).run(
            SummaryInput(
                conversation_summary=None,
                histories=[],
                metadata={},
            )
        )

    assert exc_info.value.code == "SUMMARY_CONVERSATION_SUMMARY_INVALID"
    assert Counter(_call_purposes(llm)) == Counter(["history_conversation_summary"])


@pytest.mark.asyncio
async def test_summary_runner_requires_injected_project_llm_client() -> None:
    with pytest.raises(ValidationError) as exc_info:
        SummaryRunner(llm=None)  # type: ignore[arg-type]

    assert exc_info.value.code == "SUMMARY_LLM_STRUCTURED_OUTPUT_UNSUPPORTED"
