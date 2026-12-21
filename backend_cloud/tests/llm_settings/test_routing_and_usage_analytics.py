from __future__ import annotations

import asyncio
import json
import socket
from collections.abc import Callable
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
        _ = db
        return self.slots.get((user_id, slot))

    async def save_slot_config(self, db, *, record: UserLLMSlotConfig):  # type: ignore[no-untyped-def]
        _ = db
        self.slots[(int(record.user_id), str(record.slot))] = record
        return record

    async def insert_usage_ledger(self, db, **kwargs):  # type: ignore[no-untyped-def]
        _ = db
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


def _seed_slot(
    repo: _InMemoryFullRepo,
    *,
    user_id: int,
    slot: str = "text_primary",
    secret: str,
    base_url: str,
    model: str = "deepseek-chat",
    provider_preset: str = "deepseek",
    compat_send_thinking: bool = False,
    compat_json_object: bool = True,
) -> UserLLMSlotConfig:
    record = UserLLMSlotConfig(
        user_id=user_id,
        slot=slot,
        enabled=True,
        provider_preset=provider_preset,
        base_url=base_url,
        model=model,
        encrypted_api_key=encrypt_api_key(secret, user_id=user_id, slot=slot),
        masked_key=mask_api_key(secret),
        key_fingerprint=compute_key_fingerprint(secret),
        compat_send_thinking=compat_send_thinking,
        compat_json_object=compat_json_object,
        verification_status="verified",
    )
    repo.slots[(user_id, slot)] = record
    return record


def _chat_response(
    response_id: str,
    content: str,
    *,
    model: str = "deepseek-chat",
    finish_reason: str = "stop",
    usage: tuple[int, int, int] | None = None,
) -> httpx.Response:
    payload: dict[str, object] = {
        "id": response_id,
        "model": model,
        "choices": [
            {
                "index": 0,
                "finish_reason": finish_reason,
                "message": {"role": "assistant", "content": content},
            }
        ],
    }
    if usage is not None:
        prompt_tokens, completion_tokens, total_tokens = usage
        payload["usage"] = {
            "prompt_tokens": prompt_tokens,
            "completion_tokens": completion_tokens,
            "total_tokens": total_tokens,
        }
    return httpx.Response(200, json=payload)


def _make_hooks(
    repo: _InMemoryFullRepo,
    monkeypatch: pytest.MonkeyPatch | None = None,
) -> DatabaseUserRouteHooks:
    hooks = DatabaseUserRouteHooks(
        session_factory=_dummy_session_factory,  # type: ignore[arg-type]
        repository=repo,  # type: ignore[arg-type]
        ledger_recorder=UsageLedgerRecorder(
            session_factory=_dummy_session_factory,  # type: ignore[arg-type]
            repository=repo,  # type: ignore[arg-type]
        ),
    )
    if monkeypatch is not None:
        async def passthrough_validate(url: str) -> str:
            return url.rstrip("/")

        monkeypatch.setattr(hooks, "validate_override_url", passthrough_validate)
    return hooks


@asynccontextmanager
async def _running_runtime(
    handler: Callable[[httpx.Request], httpx.Response],
    hooks: DatabaseUserRouteHooks,
):
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        runtime = build_llm_runtime(http_async_client=client, user_hooks=hooks)
        await runtime.startup()
        try:
            yield runtime
        finally:
            await runtime.shutdown()


@pytest.mark.asyncio
async def test_user_configured_slots_route_text_and_vision_and_reject_unconfigured_slot(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    repo = _InMemoryFullRepo()
    text_secret = "sk-custom-chat-key-9911"
    vision_secret = "sk-custom-vision-key-2233"
    _seed_slot(
        repo,
        user_id=1,
        slot="text_primary",
        secret=text_secret,
        provider_preset="openai_compat",
        base_url="https://user-text.example.com/v1",
        model="gpt-4o-mini",
        compat_send_thinking=False,
        compat_json_object=False,
    )

    seen: list[tuple[str, str, dict[str, object]]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        seen.append((str(request.url), request.headers["authorization"], body))
        if "user-text.example.com" in str(request.url):
            return _chat_response("text-1", '{"answer":"from-user-text"}', model="gpt-4o-mini")
        return _chat_response(
            "vision-1",
            '{"answer":"from-user-vl"}',
            model="qwen3-vl-flash",
            usage=(200, 50, 250),
        )

    hooks = _make_hooks(repo, monkeypatch)
    async with _running_runtime(handler, hooks) as runtime:
        chat_res = await runtime.client.complete_structured(
            [LLMMessage(role="user", content="hi")],
            schema=_DummyStructured,
            context=LLMCallContext(purpose="character_runtime", user_id=1, trace_id="tr-1"),
        )

        with pytest.raises(LLMConfigurationError) as exc_info:
            await runtime.client.complete_structured(
                [LLMMessage(role="user", content="observe")],
                schema=_DummyStructured,
                context=LLMCallContext(purpose="screen_proactive_runtime", user_id=1, trace_id="tr-2"),
            )
        assert exc_info.value.details.get("reason") == "llm_slot_not_configured"
        assert exc_info.value.details.get("slot") == "vision_observation"

        _seed_slot(
            repo,
            user_id=1,
            slot="vision_observation",
            secret=vision_secret,
            provider_preset="dashscope",
            base_url="https://user-vision.example.com/v1",
            model="qwen3-vl-flash",
        )
        vision_res = await runtime.client.complete_structured(
            [LLMMessage(role="user", content="observe")],
            schema=_DummyStructured,
            context=LLMCallContext(purpose="screen_proactive_runtime", user_id=1, trace_id="tr-3"),
        )

    assert chat_res.parsed.answer == "from-user-text"
    assert vision_res.parsed.answer == "from-user-vl"
    assert seen[0][0] == "https://user-text.example.com/v1/chat/completions"
    assert seen[0][1] == f"Bearer {text_secret}"
    assert "thinking" not in seen[0][2]
    assert "response_format" not in seen[0][2]
    assert seen[1][0] == "https://user-vision.example.com/v1/chat/completions"
    assert seen[1][1] == f"Bearer {vision_secret}"
    assert [(row.user_id, row.total_tokens) for row in repo.ledger] == [(1, 0), (1, 250)]


@pytest.mark.asyncio
async def test_user_slot_auth_error_records_slot_failure_and_raises_without_fallback(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    repo = _InMemoryFullRepo()
    _seed_slot(
        repo,
        user_id=2,
        secret="sk-expired-key-0001",
        base_url="https://bad-user.example.com/v1",
        model="deepseek-v4-flash",
        compat_send_thinking=True,
    )

    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(401, json={"error": {"message": "invalid key"}})

    hooks = _make_hooks(repo, monkeypatch)
    async with _running_runtime(handler, hooks) as runtime:
        with pytest.raises(LLMAuthenticationError):
            await runtime.client.complete(
                [LLMMessage(role="user", content="hello")],
                context=LLMCallContext(purpose="character_runtime", user_id=2),
            )
        assert repo.slots[(2, "text_primary")].last_error_code == "AUTH_FAILED"
        assert repo.slots[(2, "text_primary")].verification_status == "failed"
        assert len(repo.ledger) == 0

        repo.slots[(2, "text_primary")].enabled = False
        with pytest.raises(LLMConfigurationError) as exc_info:
            await runtime.client.complete(
                [LLMMessage(role="user", content="disabled")],
                context=LLMCallContext(purpose="character_runtime", user_id=2),
            )
        assert exc_info.value.details.get("reason") == "llm_slot_not_configured"


@pytest.mark.asyncio
async def test_usage_summary_aggregates_today_month_and_all_time_with_timezone() -> None:
    repo = _InMemoryFullRepo()
    repo.ledger.extend(
        [
            LLMUsageLedger(id=1, user_id=5, total_tokens=850, created_at=datetime(2026, 12, 17, 16, 30, tzinfo=timezone.utc)),
            LLMUsageLedger(id=2, user_id=5, total_tokens=0, created_at=datetime(2026, 12, 15, 5, 0, tzinfo=timezone.utc)),
            LLMUsageLedger(id=3, user_id=5, total_tokens=1500, created_at=datetime(2026, 11, 20, 12, 0, tzinfo=timezone.utc)),
            LLMUsageLedger(id=4, user_id=99, total_tokens=10000, created_at=datetime(2026, 12, 18, 1, 0, tzinfo=timezone.utc)),
        ]
    )

    service = UsageSummaryService(repository=repo)  # type: ignore[arg-type]
    now_utc = datetime(2026, 12, 18, 6, 20, tzinfo=timezone.utc)

    summary = await service.get_summary(db=_DummySession(), user_id=5, tz_name="Asia/Shanghai", now_utc=now_utc)  # type: ignore[arg-type]
    assert summary.timezone == "Asia/Shanghai"
    assert (summary.today.total_tokens, summary.today.request_count) == (850, 1)
    assert (summary.month.total_tokens, summary.month.request_count) == (850, 2)
    assert (summary.all_time.total_tokens, summary.all_time.request_count) == (2350, 3)

    utc_summary = await service.get_summary(db=_DummySession(), user_id=5, tz_name="UTC", now_utc=now_utc)  # type: ignore[arg-type]
    assert utc_summary.timezone == "UTC"
    assert (utc_summary.today.total_tokens, utc_summary.today.request_count) == (0, 0)
    assert (utc_summary.month.total_tokens, utc_summary.month.request_count) == (850, 2)

    fallback = await service.get_summary(db=_DummySession(), user_id=5, tz_name="Invalid/Timezone", now_utc=now_utc)  # type: ignore[arg-type]
    assert fallback.timezone == "Asia/Shanghai"
    assert fallback.today.total_tokens == 850


@pytest.mark.asyncio
async def test_route_hooks_attach_ssrf_safe_transport_and_block_dns_ssrf_at_runtime(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    repo = _InMemoryFullRepo()
    _seed_slot(
        repo,
        user_id=7,
        secret="sk-ssrf-runtime-key-7777",
        provider_preset="custom",
        base_url="http://rebind-meta.nip.io/v1",
        model="gpt-4o-mini",
        compat_json_object=False,
    )

    hooks = _make_hooks(repo)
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
    _seed_slot(repo, user_id=11, secret="sk-repair-fail-key-4455", base_url="https://user-repair.example.com/v1")

    attempt = 0

    def handler(_request: httpx.Request) -> httpx.Response:
        nonlocal attempt
        attempt += 1
        if attempt == 1:
            return _chat_response("bad-json-1", "not-json-at-all", usage=(100, 20, 120))
        return _chat_response("bad-schema-2", '{"wrong_field": 123}', usage=(60, 20, 80))

    async with _running_runtime(handler, _make_hooks(repo, monkeypatch)) as runtime:
        with pytest.raises((LLMJSONDecodeError, LLMSchemaValidationError)):
            await runtime.client.complete_structured(
                [LLMMessage(role="user", content="hi")],
                schema=_DummyStructured,
                context=LLMCallContext(purpose="character_runtime", user_id=11, trace_id="tr-fail-1"),
            )

    assert attempt == 2
    assert [(row.user_id, row.total_tokens) for row in repo.ledger] == [(11, 200)]


@pytest.mark.asyncio
async def test_user_slot_records_usage_when_incomplete_response_fails(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    repo = _InMemoryFullRepo()
    _seed_slot(
        repo,
        user_id=12,
        secret="sk-incomplete-key-8899",
        base_url="https://user-trunc.example.com/v1",
        compat_json_object=False,
    )

    def handler(_request: httpx.Request) -> httpx.Response:
        return _chat_response("trunc-1", "cut off...", finish_reason="length", usage=(300, 33, 333))

    async with _running_runtime(handler, _make_hooks(repo, monkeypatch)) as runtime:
        with pytest.raises(LLMIncompleteResponseError):
            await runtime.client.complete(
                [LLMMessage(role="user", content="write long text")],
                context=LLMCallContext(purpose="character_runtime", user_id=12, trace_id="tr-trunc-1"),
            )

    assert [(row.user_id, row.total_tokens) for row in repo.ledger] == [(12, 333)]


@pytest.mark.asyncio
async def test_user_slot_records_accumulated_usage_when_retryable_provider_response_then_succeeds(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    repo = _InMemoryFullRepo()
    _seed_slot(repo, user_id=13, secret="sk-retry-succeed-key-7788", base_url="https://user-retry-ok.example.com/v1")

    responses = [
        _chat_response("retryable-1", "", finish_reason="insufficient_system_resource", usage=(300, 100, 400)),
        _chat_response("bad-json-2", "not-json", usage=(200, 50, 250)),
        _chat_response("retryable-3", "", finish_reason="insufficient_system_resource", usage=(100, 50, 150)),
        _chat_response("ok-4", '{"answer": "done"}', usage=(400, 100, 500)),
    ]
    attempt = 0

    def handler(_request: httpx.Request) -> httpx.Response:
        nonlocal attempt
        res = responses[attempt]
        attempt += 1
        return res

    async def no_sleep(_delay: float) -> None:
        return None

    monkeypatch.setattr("app.llm_gateway.application.resilient_client.asyncio.sleep", no_sleep)

    async with _running_runtime(handler, _make_hooks(repo, monkeypatch)) as runtime:
        result = await runtime.client.complete_structured(
            [LLMMessage(role="user", content="hi")],
            schema=_DummyStructured,
            context=LLMCallContext(purpose="character_runtime", user_id=13, trace_id="tr-retry-ok"),
        )

    assert result.parsed.answer == "done"
    assert attempt == 4
    # 400 + 250 + 150 + 500 = 1300 total billed tokens across all retryable & repair attempts
    assert [(row.user_id, row.total_tokens) for row in repo.ledger] == [(13, 1300)]
