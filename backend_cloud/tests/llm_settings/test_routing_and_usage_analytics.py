from __future__ import annotations

import asyncio
import json
import socket
from contextlib import asynccontextmanager
from datetime import datetime, timezone

import httpx
import pytest
from pydantic import BaseModel

from app.core.config import settings
from app.llm_gateway.contracts import LLMCallContext, LLMMessage
from app.llm_gateway.errors import (
    LLMIncompleteResponseError,
    LLMJSONDecodeError,
    LLMSchemaValidationError,
)
from app.llm_gateway.public import (
    LLMAuthenticationError,
    LLMConfigurationError,
    build_llm_runtime,
)
from app.llm_settings.crypto import compute_key_fingerprint, encrypt_api_key, mask_api_key
from app.llm_settings.repository import UsageSummaryAggregates
from app.llm_settings.routing import DatabaseUserRouteHooks
from app.llm_settings.security import SSRFBlockedError, SSRFSafeNetworkBackend
from app.llm_settings.usage_ledger import UsageLedgerRecorder
from app.llm_settings.usage_service import UsageSummaryService
from app.models.llm_settings import LLMUsageLedger, UserLLMSlotConfig


class _DummyStructured(BaseModel):
    answer: str


class _InMemoryFullRepo:
    def __init__(self) -> None:
        self.slots: dict[tuple[int, str], UserLLMSlotConfig] = {}
        self.ledger: list[LLMUsageLedger] = []

    async def get_slot_config(self, db, *, user_id: int, slot: str):  # type: ignore[no-untyped-def]
        return self.slots.get((user_id, slot))

    async def save_slot_config(self, db, *, record: UserLLMSlotConfig):  # type: ignore[no-untyped-def]
        self.slots[(int(record.user_id), str(record.slot))] = record
        return record

    async def insert_usage_ledger(self, db, **kwargs):  # type: ignore[no-untyped-def]
        created_at = kwargs.pop("created_at", None) or datetime.now(timezone.utc)
        row = LLMUsageLedger(id=len(self.ledger) + 1, created_at=created_at, **kwargs)
        self.ledger.append(row)
        return row

    async def get_usage_summary_aggregates(
        self,
        db,
        *,
        user_id: int,
        today_start_utc: datetime,
        month_start_utc: datetime,
    ) -> UsageSummaryAggregates:  # type: ignore[no-untyped-def]
        _ = db
        rows = [row for row in self.ledger if row.user_id == user_id]
        today_rows = [r for r in rows if r.created_at.astimezone(timezone.utc) >= today_start_utc]
        month_rows = [r for r in rows if r.created_at.astimezone(timezone.utc) >= month_start_utc]
        return UsageSummaryAggregates(
            today_tokens=sum(r.total_tokens for r in today_rows),
            today_requests=len(today_rows),
            month_tokens=sum(r.total_tokens for r in month_rows),
            month_requests=len(month_rows),
            total_tokens=sum(r.total_tokens for r in rows),
            total_requests=len(rows),
        )


class _DummySession:
    async def commit(self) -> None:
        return None

    async def rollback(self) -> None:
        return None


@asynccontextmanager
async def _dummy_session_factory():
    yield _DummySession()


@pytest.mark.asyncio
async def test_user_configured_slots_route_text_and_vision_and_reject_unconfigured_slot(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    repo = _InMemoryFullRepo()
    text_secret = "sk-" + "custom-chat-key-9911"
    vision_secret = "sk-" + "custom-vision-key-2233"
    repo.slots[(1, "text_primary")] = UserLLMSlotConfig(
        user_id=1,
        slot="text_primary",
        enabled=True,
        provider_preset="openai_compat",
        base_url="https://user-text.example.com/v1",
        model="gpt-4o-mini",
        encrypted_api_key=encrypt_api_key(text_secret, user_id=1, slot="text_primary"),
        masked_key=mask_api_key(text_secret),
        key_fingerprint=compute_key_fingerprint(text_secret),
        compat_send_thinking=False,
        compat_json_object=False,
        verification_status="verified",
    )

    seen: list[tuple[str, str, dict[str, object]]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        seen.append((str(request.url), request.headers["authorization"], body))
        if "user-text.example.com" in str(request.url):
            # Simulate a third-party OpenAI-compatible gateway that omits `usage`
            return httpx.Response(
                200,
                json={
                    "id": "text-1",
                    "model": "gpt-4o-mini",
                    "choices": [
                        {
                            "index": 0,
                            "finish_reason": "stop",
                            "message": {"role": "assistant", "content": '{"answer":"from-user-text"}'},
                        }
                    ],
                },
            )
        return httpx.Response(
            200,
            json={
                "id": "vision-1",
                "model": "qwen3-vl-flash",
                "choices": [
                    {
                        "index": 0,
                        "finish_reason": "stop",
                        "message": {"role": "assistant", "content": '{"answer":"from-user-vl"}'},
                    }
                ],
                "usage": {"prompt_tokens": 200, "completion_tokens": 50, "total_tokens": 250},
            },
        )

    hooks = DatabaseUserRouteHooks(
        session_factory=_dummy_session_factory,  # type: ignore[arg-type]
        repository=repo,  # type: ignore[arg-type]
        ledger_recorder=UsageLedgerRecorder(
            session_factory=_dummy_session_factory,  # type: ignore[arg-type]
            repository=repo,  # type: ignore[arg-type]
        ),
    )

    async def passthrough_validate(url: str) -> str:
        return url.rstrip("/")

    monkeypatch.setattr(hooks, "validate_override_url", passthrough_validate)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        runtime = build_llm_runtime(
            http_async_client=client,
            user_hooks=hooks,
        )
        await runtime.startup()
        try:
            chat_res = await runtime.client.complete_structured(
                [LLMMessage(role="user", content="hi")],
                schema=_DummyStructured,
                context=LLMCallContext(purpose="character_runtime", user_id=1, trace_id="tr-1"),
            )

            # Unconfigured vision slot fails cleanly with LLMConfigurationError (no platform fallback)
            with pytest.raises(LLMConfigurationError) as exc_info:
                await runtime.client.complete_structured(
                    [LLMMessage(role="user", content="observe")],
                    schema=_DummyStructured,
                    context=LLMCallContext(
                        purpose="screen_proactive_runtime",
                        user_id=1,
                        trace_id="tr-2",
                    ),
                )
            assert exc_info.value.details.get("reason") == "llm_slot_not_configured"
            assert exc_info.value.details.get("slot") == "vision_observation"

            # Once vision slot is configured, multimodal calls succeed via user's vision endpoint
            repo.slots[(1, "vision_observation")] = UserLLMSlotConfig(
                user_id=1,
                slot="vision_observation",
                enabled=True,
                provider_preset="dashscope",
                base_url="https://user-vision.example.com/v1",
                model="qwen3-vl-flash",
                encrypted_api_key=encrypt_api_key(vision_secret, user_id=1, slot="vision_observation"),
                masked_key=mask_api_key(vision_secret),
                key_fingerprint=compute_key_fingerprint(vision_secret),
                compat_send_thinking=False,
                compat_json_object=True,
                verification_status="verified",
            )
            vision_res = await runtime.client.complete_structured(
                [LLMMessage(role="user", content="observe")],
                schema=_DummyStructured,
                context=LLMCallContext(
                    purpose="screen_proactive_runtime",
                    user_id=1,
                    trace_id="tr-3",
                ),
            )
        finally:
            await runtime.shutdown()

    assert chat_res.parsed.answer == "from-user-text"
    assert vision_res.parsed.answer == "from-user-vl"
    # Verify compat_send_thinking=False and compat_json_object=False omitted both fields
    assert seen[0][0] == "https://user-text.example.com/v1/chat/completions"
    assert seen[0][1] == f"Bearer {text_secret}"
    assert "thinking" not in seen[0][2]
    assert "response_format" not in seen[0][2]
    assert seen[1][0] == "https://user-vision.example.com/v1/chat/completions"
    assert seen[1][1] == f"Bearer {vision_secret}"

    # Verify persistent ledger recorded both successful calls
    assert len(repo.ledger) == 2
    assert repo.ledger[0].user_id == 1
    assert repo.ledger[0].total_tokens == 0

    assert repo.ledger[1].user_id == 1
    assert repo.ledger[1].total_tokens == 250


@pytest.mark.asyncio
async def test_user_slot_auth_error_records_slot_failure_and_raises_without_fallback(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    repo = _InMemoryFullRepo()
    bad_secret = "sk-" + "expired-key-0001"
    repo.slots[(2, "text_primary")] = UserLLMSlotConfig(
        user_id=2,
        slot="text_primary",
        enabled=True,
        provider_preset="deepseek",
        base_url="https://bad-user.example.com/v1",
        model="deepseek-v4-flash",
        encrypted_api_key=encrypt_api_key(bad_secret, user_id=2, slot="text_primary"),
        masked_key=mask_api_key(bad_secret),
        key_fingerprint=compute_key_fingerprint(bad_secret),
        compat_send_thinking=True,
        compat_json_object=True,
        verification_status="verified",
    )

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(401, json={"error": {"message": "invalid key"}})

    hooks = DatabaseUserRouteHooks(
        session_factory=_dummy_session_factory,  # type: ignore[arg-type]
        repository=repo,  # type: ignore[arg-type]
        ledger_recorder=UsageLedgerRecorder(
            session_factory=_dummy_session_factory,  # type: ignore[arg-type]
            repository=repo,  # type: ignore[arg-type]
        ),
    )

    async def passthrough_validate(url: str) -> str:
        return url.rstrip("/")

    monkeypatch.setattr(hooks, "validate_override_url", passthrough_validate)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        runtime = build_llm_runtime(
            http_async_client=client,
            user_hooks=hooks,
        )
        await runtime.startup()
        try:
            with pytest.raises(LLMAuthenticationError):
                await runtime.client.complete(
                    [LLMMessage(role="user", content="hello")],
                    context=LLMCallContext(purpose="character_runtime", user_id=2),
                )
            assert repo.slots[(2, "text_primary")].last_error_code == "AUTH_FAILED"
            assert repo.slots[(2, "text_primary")].verification_status == "failed"
            assert len(repo.ledger) == 0

            # Disabled slot raises LLMConfigurationError without making any HTTP call
            repo.slots[(2, "text_primary")].enabled = False
            with pytest.raises(LLMConfigurationError) as exc_info:
                await runtime.client.complete(
                    [LLMMessage(role="user", content="disabled")],
                    context=LLMCallContext(purpose="character_runtime", user_id=2),
                )
            assert exc_info.value.details.get("reason") == "llm_slot_not_configured"
        finally:
            await runtime.shutdown()


@pytest.mark.asyncio
async def test_usage_summary_aggregates_today_month_and_all_time_with_timezone() -> None:
    repo = _InMemoryFullRepo()
    # 2026-12-17 16:30 UTC == 2026-12-18 00:30 Asia/Shanghai (counts toward today & month)
    repo.ledger.append(
        LLMUsageLedger(
            id=1,
            user_id=5,
            total_tokens=850,
            created_at=datetime(2026, 12, 17, 16, 30, tzinfo=timezone.utc),
        )
    )
    # 2026-12-15 05:00 UTC (same month, not today; unreported usage still increments request_count)
    repo.ledger.append(
        LLMUsageLedger(
            id=2,
            user_id=5,
            total_tokens=0,
            created_at=datetime(2026, 12, 15, 5, 0, tzinfo=timezone.utc),
        )
    )
    # Previous month (all_time only)
    repo.ledger.append(
        LLMUsageLedger(
            id=3,
            user_id=5,
            total_tokens=1500,
            created_at=datetime(2026, 11, 20, 12, 0, tzinfo=timezone.utc),
        )
    )
    # Another user's row must be isolated
    repo.ledger.append(
        LLMUsageLedger(
            id=4,
            user_id=99,
            total_tokens=10000,
            created_at=datetime(2026, 12, 18, 1, 0, tzinfo=timezone.utc),
        )
    )

    service = UsageSummaryService(repository=repo)  # type: ignore[arg-type]
    now_utc = datetime(2026, 12, 18, 6, 20, tzinfo=timezone.utc)  # 14:20 Asia/Shanghai

    summary = await service.get_summary(
        db=_DummySession(),  # type: ignore[arg-type]
        user_id=5,
        tz_name="Asia/Shanghai",
        now_utc=now_utc,
    )
    assert summary.timezone == "Asia/Shanghai"
    assert summary.today.total_tokens == 850
    assert summary.today.request_count == 1
    assert summary.month.total_tokens == 850
    assert summary.month.request_count == 2
    assert summary.all_time.total_tokens == 2350
    assert summary.all_time.request_count == 3

    # In UTC, 2026-12-17 16:30Z is yesterday, not today!
    utc_summary = await service.get_summary(
        db=_DummySession(),  # type: ignore[arg-type]
        user_id=5,
        tz_name="UTC",
        now_utc=now_utc,
    )
    assert utc_summary.timezone == "UTC"
    assert utc_summary.today.total_tokens == 0
    assert utc_summary.today.request_count == 0
    assert utc_summary.month.total_tokens == 850
    assert utc_summary.month.request_count == 2

    # Invalid timezone gracefully falls back to Asia/Shanghai
    fallback = await service.get_summary(
        db=_DummySession(),  # type: ignore[arg-type]
        user_id=5,
        tz_name="Invalid/Timezone",
        now_utc=now_utc,
    )
    assert fallback.timezone == "Asia/Shanghai"
    assert fallback.today.total_tokens == 850


@pytest.mark.asyncio
async def test_route_hooks_attach_ssrf_safe_transport_and_block_dns_ssrf_at_runtime(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    repo = _InMemoryFullRepo()
    secret = "sk-" + "ssrf-runtime-key-7777"
    repo.slots[(7, "text_primary")] = UserLLMSlotConfig(
        user_id=7,
        slot="text_primary",
        enabled=True,
        provider_preset="custom",
        base_url="http://rebind-meta.nip.io/v1",
        model="gpt-4o-mini",
        encrypted_api_key=encrypt_api_key(secret, user_id=7, slot="text_primary"),
        masked_key=mask_api_key(secret),
        key_fingerprint=compute_key_fingerprint(secret),
        compat_send_thinking=False,
        compat_json_object=False,
        verification_status="verified",
    )

    hooks = DatabaseUserRouteHooks(
        session_factory=_dummy_session_factory,  # type: ignore[arg-type]
        repository=repo,  # type: ignore[arg-type]
        ledger_recorder=UsageLedgerRecorder(
            session_factory=_dummy_session_factory,  # type: ignore[arg-type]
            repository=repo,  # type: ignore[arg-type]
        ),
    )
    byok_client = hooks.get_byok_http_client()
    assert isinstance(byok_client._transport._pool._network_backend, SSRFSafeNetworkBackend)  # type: ignore[attr-defined]

    loop = asyncio.get_running_loop()

    async def fake_getaddrinfo(host: str, port: int, **_kwargs: object) -> list[tuple[object, ...]]:
        if host == "rebind-meta.nip.io":
            return [(socket.AF_INET, socket.SOCK_STREAM, 0, "", ("169.254.169.254", int(port)))]
        if host == "private-lan.nip.io":
            return [(socket.AF_INET, socket.SOCK_STREAM, 0, "", ("10.0.0.8", int(port)))]
        raise socket.gaierror(socket.EAI_NONAME, "not found")

    monkeypatch.setattr(loop, "getaddrinfo", fake_getaddrinfo)
    monkeypatch.setattr(settings, "LLM_ALLOW_PRIVATE_ENDPOINTS", False)

    with pytest.raises(SSRFBlockedError):
        await hooks.validate_override_url("http://private-lan.nip.io/v1")

    runtime = build_llm_runtime(user_hooks=hooks)
    await runtime.startup()
    try:
        with pytest.raises(LLMConfigurationError):
            await runtime.client.complete(
                [LLMMessage(role="user", content="hello")],
                context=LLMCallContext(purpose="character_runtime", user_id=7),
            )
        assert repo.slots[(7, "text_primary")].last_error_code == "SSRF_BLOCKED"
        assert repo.slots[(7, "text_primary")].verification_status == "failed"
    finally:
        await runtime.shutdown()


@pytest.mark.asyncio
async def test_user_slot_records_accumulated_usage_when_structured_validation_and_repair_fail(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    repo = _InMemoryFullRepo()
    secret = "sk-" + "repair-fail-key-4455"
    repo.slots[(11, "text_primary")] = UserLLMSlotConfig(
        user_id=11,
        slot="text_primary",
        enabled=True,
        provider_preset="deepseek",
        base_url="https://user-repair.example.com/v1",
        model="deepseek-chat",
        encrypted_api_key=encrypt_api_key(secret, user_id=11, slot="text_primary"),
        masked_key=mask_api_key(secret),
        key_fingerprint=compute_key_fingerprint(secret),
        compat_send_thinking=False,
        compat_json_object=True,
        verification_status="verified",
    )

    attempt = 0

    def handler(_request: httpx.Request) -> httpx.Response:
        nonlocal attempt
        attempt += 1
        if attempt == 1:
            return httpx.Response(
                200,
                json={
                    "id": "bad-json-1",
                    "model": "deepseek-chat",
                    "choices": [
                        {
                            "index": 0,
                            "finish_reason": "stop",
                            "message": {"role": "assistant", "content": "not-json-at-all"},
                        }
                    ],
                    "usage": {"prompt_tokens": 100, "completion_tokens": 20, "total_tokens": 120},
                },
            )
        return httpx.Response(
            200,
            json={
                "id": "bad-schema-2",
                "model": "deepseek-chat",
                "choices": [
                    {
                        "index": 0,
                        "finish_reason": "stop",
                        "message": {"role": "assistant", "content": '{"wrong_field": 123}'},
                    }
                ],
                "usage": {"prompt_tokens": 60, "completion_tokens": 20, "total_tokens": 80},
            },
        )

    hooks = DatabaseUserRouteHooks(
        session_factory=_dummy_session_factory,  # type: ignore[arg-type]
        repository=repo,  # type: ignore[arg-type]
        ledger_recorder=UsageLedgerRecorder(
            session_factory=_dummy_session_factory,  # type: ignore[arg-type]
            repository=repo,  # type: ignore[arg-type]
        ),
    )

    async def passthrough_validate(url: str) -> str:
        return url.rstrip("/")

    monkeypatch.setattr(hooks, "validate_override_url", passthrough_validate)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        runtime = build_llm_runtime(http_async_client=client, user_hooks=hooks)
        await runtime.startup()
        try:
            with pytest.raises((LLMJSONDecodeError, LLMSchemaValidationError)):
                await runtime.client.complete_structured(
                    [LLMMessage(role="user", content="hi")],
                    schema=_DummyStructured,
                    context=LLMCallContext(purpose="character_runtime", user_id=11, trace_id="tr-fail-1"),
                )
        finally:
            await runtime.shutdown()

    assert attempt == 2
    assert len(repo.ledger) == 1
    assert repo.ledger[0].user_id == 11
    assert repo.ledger[0].total_tokens == 200


@pytest.mark.asyncio
async def test_user_slot_records_usage_when_incomplete_response_fails(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    repo = _InMemoryFullRepo()
    secret = "sk-" + "incomplete-key-8899"
    repo.slots[(12, "text_primary")] = UserLLMSlotConfig(
        user_id=12,
        slot="text_primary",
        enabled=True,
        provider_preset="deepseek",
        base_url="https://user-trunc.example.com/v1",
        model="deepseek-chat",
        encrypted_api_key=encrypt_api_key(secret, user_id=12, slot="text_primary"),
        masked_key=mask_api_key(secret),
        key_fingerprint=compute_key_fingerprint(secret),
        compat_send_thinking=False,
        compat_json_object=False,
        verification_status="verified",
    )

    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "id": "trunc-1",
                "model": "deepseek-chat",
                "choices": [
                    {
                        "index": 0,
                        "finish_reason": "length",
                        "message": {"role": "assistant", "content": "cut off..."},
                    }
                ],
                "usage": {"prompt_tokens": 300, "completion_tokens": 33, "total_tokens": 333},
            },
        )

    hooks = DatabaseUserRouteHooks(
        session_factory=_dummy_session_factory,  # type: ignore[arg-type]
        repository=repo,  # type: ignore[arg-type]
        ledger_recorder=UsageLedgerRecorder(
            session_factory=_dummy_session_factory,  # type: ignore[arg-type]
            repository=repo,  # type: ignore[arg-type]
        ),
    )

    async def passthrough_validate(url: str) -> str:
        return url.rstrip("/")

    monkeypatch.setattr(hooks, "validate_override_url", passthrough_validate)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        runtime = build_llm_runtime(http_async_client=client, user_hooks=hooks)
        await runtime.startup()
        try:
            with pytest.raises(LLMIncompleteResponseError):
                await runtime.client.complete(
                    [LLMMessage(role="user", content="write long text")],
                    context=LLMCallContext(purpose="character_runtime", user_id=12, trace_id="tr-trunc-1"),
                )
        finally:
            await runtime.shutdown()

    assert len(repo.ledger) == 1
    assert repo.ledger[0].user_id == 12
    assert repo.ledger[0].total_tokens == 333


@pytest.mark.asyncio
async def test_user_slot_records_accumulated_usage_when_retryable_provider_response_then_succeeds(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    repo = _InMemoryFullRepo()
    secret = "sk-" + "retry-succeed-key-7788"
    repo.slots[(13, "text_primary")] = UserLLMSlotConfig(
        user_id=13,
        slot="text_primary",
        enabled=True,
        provider_preset="deepseek",
        base_url="https://user-retry-ok.example.com/v1",
        model="deepseek-chat",
        encrypted_api_key=encrypt_api_key(secret, user_id=13, slot="text_primary"),
        masked_key=mask_api_key(secret),
        key_fingerprint=compute_key_fingerprint(secret),
        compat_send_thinking=False,
        compat_json_object=True,
        verification_status="verified",
    )

    attempt = 0

    def handler(_request: httpx.Request) -> httpx.Response:
        nonlocal attempt
        attempt += 1
        if attempt == 1:
            return httpx.Response(
                200,
                json={
                    "id": "retryable-1",
                    "model": "deepseek-chat",
                    "choices": [
                        {
                            "index": 0,
                            "finish_reason": "insufficient_system_resource",
                            "message": {"role": "assistant", "content": ""},
                        }
                    ],
                    "usage": {"prompt_tokens": 300, "completion_tokens": 100, "total_tokens": 400},
                },
            )
        if attempt == 2:
            return httpx.Response(
                200,
                json={
                    "id": "bad-json-2",
                    "model": "deepseek-chat",
                    "choices": [
                        {
                            "index": 0,
                            "finish_reason": "stop",
                            "message": {"role": "assistant", "content": "not-json"},
                        }
                    ],
                    "usage": {"prompt_tokens": 200, "completion_tokens": 50, "total_tokens": 250},
                },
            )
        if attempt == 3:
            return httpx.Response(
                200,
                json={
                    "id": "retryable-3",
                    "model": "deepseek-chat",
                    "choices": [
                        {
                            "index": 0,
                            "finish_reason": "insufficient_system_resource",
                            "message": {"role": "assistant", "content": ""},
                        }
                    ],
                    "usage": {"prompt_tokens": 100, "completion_tokens": 50, "total_tokens": 150},
                },
            )
        return httpx.Response(
            200,
            json={
                "id": "ok-4",
                "model": "deepseek-chat",
                "choices": [
                    {
                        "index": 0,
                        "finish_reason": "stop",
                        "message": {"role": "assistant", "content": '{"answer": "done"}'},
                    }
                ],
                "usage": {"prompt_tokens": 400, "completion_tokens": 100, "total_tokens": 500},
            },
        )

    hooks = DatabaseUserRouteHooks(
        session_factory=_dummy_session_factory,  # type: ignore[arg-type]
        repository=repo,  # type: ignore[arg-type]
        ledger_recorder=UsageLedgerRecorder(
            session_factory=_dummy_session_factory,  # type: ignore[arg-type]
            repository=repo,  # type: ignore[arg-type]
        ),
    )

    async def passthrough_validate(url: str) -> str:
        return url.rstrip("/")

    async def no_sleep(_delay: float) -> None:
        return None

    monkeypatch.setattr(hooks, "validate_override_url", passthrough_validate)
    monkeypatch.setattr("app.llm_gateway.application.resilient_client.asyncio.sleep", no_sleep)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        runtime = build_llm_runtime(http_async_client=client, user_hooks=hooks)
        await runtime.startup()
        try:
            result = await runtime.client.complete_structured(
                [LLMMessage(role="user", content="hi")],
                schema=_DummyStructured,
                context=LLMCallContext(purpose="character_runtime", user_id=13, trace_id="tr-retry-ok"),
            )
        finally:
            await runtime.shutdown()

    assert result.parsed.answer == "done"
    assert attempt == 4
    assert len(repo.ledger) == 1
    assert repo.ledger[0].user_id == 13
    # 400 + 250 + 150 + 500 = 1300 total billed tokens across all retryable & repair attempts
    assert repo.ledger[0].total_tokens == 1300
