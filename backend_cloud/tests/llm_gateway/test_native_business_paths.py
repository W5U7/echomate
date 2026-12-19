from __future__ import annotations

import json
from collections import deque
from datetime import datetime, timezone

import httpx
import pytest

from app.character_runtime.service import CharacterRuntimeService
from app.contracts.message import InboundUserMessageCommand, PendingMessageBatch
from app.llm_gateway import runtime as runtime_module
from app.llm_gateway.contracts import LLMUserRouteDecision, LLMUserRouteOverride
from app.llm_gateway.public import build_llm_runtime
from app.memory.llm_extractor import MemoryLLMExtractor
from app.memory.types import MemoryCandidateKind
from app.message.processor.history_summary import (
    SummaryHistoryTurn,
    SummaryInput,
    SummaryRunner,
)


def _deepseek_response(content: str, *, response_id: str) -> dict[str, object]:
    return {
        "id": response_id,
        "object": "chat.completion",
        "model": "native-acceptance-model",
        "choices": [
            {
                "index": 0,
                "finish_reason": "stop",
                "message": {
                    "role": "assistant",
                    "content": content,
                    "reasoning_content": "internal reasoning",
                },
            }
        ],
        "usage": {
            "prompt_tokens": 10,
            "completion_tokens": 5,
            "total_tokens": 15,
        },
    }


def _message_batch() -> PendingMessageBatch:
    received_at = datetime(2026, 7, 24, 12, 0, tzinfo=timezone.utc)
    command = InboundUserMessageCommand(
        user_id=7,
        character_id=12,
        conversation_id=21,
        user_message_id=34,
        raw_text="Hello",
        normalized_text="Hello",
        request_id="request-native-acceptance",
        trace_id="trace-native-acceptance",
        received_at=received_at,
    )
    return PendingMessageBatch(
        user_id=command.user_id,
        character_id=command.character_id,
        conversation_id=command.conversation_id or 21,
        request_ids=[command.request_id],
        messages=[command],
        merged_text=command.normalized_text,
        window_started_at=received_at,
        window_closed_at=received_at,
        trace_id=command.trace_id,
    )


def _system_prompt(body: dict[str, object]) -> str:
    messages = body.get("messages")
    assert isinstance(messages, list)
    assert messages
    system_message = messages[0]
    assert isinstance(system_message, dict)
    content = system_message.get("content")
    assert isinstance(content, str)
    return content


@pytest.mark.asyncio
async def test_native_runtime_serves_all_business_purposes_with_one_http_client(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    response_contents = deque(
        (
            '{"visible_text":"Native reply","emotion":"happy"}',
            (
                '{"candidates":[{"type":"user_profile_fact",'
                '"fact_type":"preference","event_type":null,"note_type":null,'
                '"content":"CONTACT_USER prefers quiet conversations",'
                '"confidence":90,"salience":75}]}'
            ),
            (
                '{"items":[{"date":"2026-07-24",'
                '"event":"CONTACT_USER shared an update and SELF_BOT responded."}]}'
            ),
        )
    )
    request_bodies: list[dict[str, object]] = []
    created_clients: list[httpx.AsyncClient] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        assert isinstance(body, dict)
        request_bodies.append(body)
        content = response_contents.popleft()
        return httpx.Response(
            200,
            json=_deepseek_response(
                content,
                response_id=f"native-response-{len(request_bodies)}",
            ),
        )

    real_async_client = httpx.AsyncClient
    transport = httpx.MockTransport(handler)

    def create_async_client(*, timeout: object, limits: object = None) -> httpx.AsyncClient:
        kwargs: dict[str, object] = {"transport": transport, "timeout": timeout}
        if limits is not None:
            kwargs["limits"] = limits
        client = real_async_client(**kwargs)  # type: ignore[arg-type]
        created_clients.append(client)
        return client

    def fail_sync_client(**kwargs: object) -> object:
        pytest.fail("native runtime must not create a sync HTTP client")

    monkeypatch.setattr(runtime_module.httpx, "AsyncClient", create_async_client)
    monkeypatch.setattr(runtime_module.httpx, "Client", fail_sync_client)

    class _StaticUserHooks:
        async def resolve_route(self, *, user_id: int, purpose: str) -> LLMUserRouteDecision:
            _ = user_id, purpose
            return LLMUserRouteDecision(
                slot="text_primary",
                override=LLMUserRouteOverride(
                    slot="text_primary",
                    provider_preset="deepseek",
                    base_url="https://native.example/v1",
                    model="native-acceptance-model",
                    api_key="native-acceptance-key",
                    compat_send_thinking=True,
                    compat_json_object=True,
                ),
            )

        async def validate_override_url(self, base_url: str) -> str:
            return base_url.rstrip("/")

        async def record_usage(self, **kwargs: object) -> None:
            return None

        async def record_slot_error(self, **kwargs: object) -> None:
            return None

    runtime = build_llm_runtime(user_hooks=_StaticUserHooks())
    await runtime.startup()
    try:
        assert len(created_clients) == 1

        runtime_service = CharacterRuntimeService(llm_client=runtime.client)
        batch = _message_batch()
        prepared_prompt = await runtime_service.prepare_prompt(batch)
        character_result = await runtime_service.complete_prepared_prompt(
            batch,
            prompt_assembly=prepared_prompt,
        )
        memory_result = await MemoryLLMExtractor(llm_client=runtime.client).extract(
            user_text="I prefer quiet conversations.",
            user_id=7,
        )
        summary_result = await SummaryRunner(llm=runtime.client).run(
            SummaryInput(
                conversation_summary=None,
                histories=[
                    SummaryHistoryTurn(
                        turn_index=1,
                        user_content="I finished an important task.",
                        assistant_content="You handled it well.",
                        created_at=datetime(2026, 7, 24, 12, 0, tzinfo=timezone.utc),
                    )
                ],
                metadata={
                    "user_id": 7,
                    "trace_id": "trace-native-summary",
                },
            )
        )

        assert character_result.visible_text == "Native reply"
        assert character_result.emotion == "happy"
        assert (
            character_result.response_metadata["model_name"]
            == "native-acceptance-model"
        )
        assert (
            character_result.additional_kwargs["reasoning_content"]
            == "internal reasoning"
        )
        assert len(memory_result) == 1
        assert memory_result[0].kind == MemoryCandidateKind.USER_PROFILE_FACT
        assert memory_result[0].content == "CONTACT_USER prefers quiet conversations"
        assert summary_result is not None
        assert summary_result["json"]["items"] == [
            {
                "date": "2026-07-24",
                "event": "CONTACT_USER shared an update and SELF_BOT responded.",
            }
        ]

        assert len(request_bodies) == 3
        assert not response_contents
        assert len(created_clients) == 1
        assert all(
            body["model"] == "native-acceptance-model"
            for body in request_bodies
        )
        assert all(body["stream"] is False for body in request_bodies)
        assert all(
            body["response_format"] == {"type": "json_object"}
            for body in request_bodies
        )
        assert request_bodies[0]["thinking"] == {"type": "enabled"}
        assert request_bodies[1]["thinking"] == {"type": "disabled"}
        assert request_bodies[2]["thinking"] == {"type": "disabled"}
        assert all("JSON" in _system_prompt(body) for body in request_bodies)

        assert created_clients[0].is_closed is False
    finally:
        await runtime.shutdown()

    assert created_clients[0].is_closed is True
