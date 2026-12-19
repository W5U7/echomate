from __future__ import annotations

import json
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from decimal import Decimal

import httpx
import pytest
from pydantic import BaseModel

from app.llm_gateway.contracts import LLMCallContext, LLMMessage
from app.llm_gateway.public import (
    LLMAuthenticationError,
    LLMConfigurationError,
    build_llm_runtime,
)
from app.llm_settings.crypto import compute_key_fingerprint, encrypt_api_key, mask_api_key
from app.llm_settings.routing import DatabaseUserRouteHooks
from app.llm_settings.usage_ledger import UsageLedgerRecorder
from app.llm_settings.usage_service import UsageAnalyticsService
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

    async def list_usage_rows(
        self,
        db,
        *,
        user_id: int,
        start_utc: datetime,
        end_utc: datetime,
        purpose: str | None = None,
        model: str | None = None,
    ):  # type: ignore[no-untyped-def]
        result = []
        for row in self.ledger:
            if row.user_id != user_id:
                continue
            ts = row.created_at.astimezone(timezone.utc)
            if not (start_utc <= ts < end_utc):
                continue
            if purpose and row.purpose != purpose:
                continue
            if model and row.model != model:
                continue
            result.append(row)
        return result

    async def list_distinct_user_models(self, db, *, user_id: int):  # type: ignore[no-untyped-def]
        return sorted({row.model for row in self.ledger if row.user_id == user_id})

    async def has_any_usage_history(self, db, *, user_id: int) -> bool:  # type: ignore[no-untyped-def]
        return any(row.user_id == user_id for row in self.ledger)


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
    assert repo.ledger[0].purpose == "character_runtime"
    assert repo.ledger[0].usage_reported is False
    assert repo.ledger[0].total_tokens == 0

    assert repo.ledger[1].purpose == "screen_proactive_runtime"
    assert repo.ledger[1].usage_reported is True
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
async def test_usage_analytics_timezone_zero_fill_in_progress_and_csv() -> None:
    repo = _InMemoryFullRepo()
    # 2026-12-17 16:30 UTC == 2026-12-18 00:30 Asia/Shanghai (UTC+8)!
    repo.ledger.append(
        LLMUsageLedger(
            id=1,
            user_id=5,
            purpose="character_runtime",
            slot="text_primary",
            provider_name="user_deepseek",
            model="deepseek-v4-flash",
            input_tokens=600,
            output_tokens=250,
            reasoning_tokens=100,
            cache_hit_tokens=300,
            cache_miss_tokens=300,
            total_tokens=850,
            usage_reported=True,
            estimated_cost_usd=Decimal("0.00040000"),
            created_at=datetime(2026, 12, 17, 16, 30, tzinfo=timezone.utc),
        )
    )
    # Unreported third-party request on 2026-12-15 (Asia/Shanghai)
    repo.ledger.append(
        LLMUsageLedger(
            id=2,
            user_id=5,
            purpose="screen_proactive_runtime",
            slot="vision_observation",
            provider_name="user_custom",
            model="=CMD|custom-vlm",  # Also exercises CSV formula neutralization!
            input_tokens=0,
            output_tokens=0,
            reasoning_tokens=0,
            cache_hit_tokens=0,
            cache_miss_tokens=0,
            total_tokens=0,
            usage_reported=False,
            estimated_cost_usd=Decimal("0"),
            created_at=datetime(2026, 12, 15, 5, 0, tzinfo=timezone.utc),
        )
    )

    service = UsageAnalyticsService(repository=repo)  # type: ignore[arg-type]
    now_utc = datetime(2026, 12, 18, 6, 20, tzinfo=timezone.utc)  # 14:20 Asia/Shanghai

    # 1. 7d daily view in Asia/Shanghai -> contiguous 7 buckets, 12-18 is in_progress and holds 850 tokens!
    analytics = await service.get_analytics(
        db=_DummySession(),  # type: ignore[arg-type]
        user_id=5,
        preset="7d",
        granularity="1d",
        tz_name="Asia/Shanghai",
        now_utc=now_utc,
    )
    assert analytics.timezone == "Asia/Shanghai"
    assert analytics.granularity == "1d"
    assert len(analytics.series) == 7
    assert analytics.series[-1].bucket_label == "2026-12-18"
    assert analytics.series[-1].is_in_progress is True
    assert analytics.series[-1].total_tokens == 850
    # 12-17 bucket must be 0 (not polluted by 16:30Z which is 12-18 in Shanghai)
    assert analytics.series[-2].bucket_label == "2026-12-17"
    assert analytics.series[-2].total_tokens == 0
    assert analytics.series[-2].is_in_progress is False
    # 12-15 bucket holds the unreported vision call
    dec15 = next(p for p in analytics.series if p.bucket_label == "2026-12-15")
    assert dec15.request_count == 1
    assert dec15.unreported_usage_requests == 1
    assert analytics.kpis.cache_hit_ratio == pytest.approx(0.5)
    assert analytics.kpis.unreported_usage_requests == 1

    # 2. 30d with 1h auto-coerces to 1d
    coerced = await service.get_analytics(
        db=_DummySession(),  # type: ignore[arg-type]
        user_id=5,
        preset="30d",
        granularity="1h",
        tz_name="Asia/Shanghai",
        now_utc=now_utc,
    )
    assert coerced.granularity == "1d"
    assert len(coerced.series) == 30

    # 3. today with 1h stops at current local hour (14:00 -> 15 buckets: 00:00..14:00), rightmost is_in_progress
    today_hourly = await service.get_analytics(
        db=_DummySession(),  # type: ignore[arg-type]
        user_id=5,
        preset="today",
        granularity="1h",
        tz_name="Asia/Shanghai",
        now_utc=now_utc,
    )
    assert today_hourly.granularity == "1h"
    assert len(today_hourly.series) == 15
    assert today_hourly.series[0].bucket_label == "00:00"
    assert today_hourly.series[0].total_tokens == 850
    assert today_hourly.series[-1].bucket_label == "14:00"
    assert today_hourly.series[-1].is_in_progress is True

    # 4. Single-day custom query (N=1)
    single_day = await service.get_analytics(
        db=_DummySession(),  # type: ignore[arg-type]
        user_id=5,
        preset="custom",
        start="2026-12-18",
        end="2026-12-18",
        granularity="1d",
        tz_name="Asia/Shanghai",
        now_utc=now_utc,
    )
    assert len(single_day.series) == 1
    assert single_day.series[0].total_tokens == 850

    # 5. Filtered empty result preserves has_any_history=True
    filtered_empty = await service.get_analytics(
        db=_DummySession(),  # type: ignore[arg-type]
        user_id=5,
        preset="7d",
        purpose="memory_extraction",
        tz_name="Asia/Shanghai",
        now_utc=now_utc,
    )
    assert filtered_empty.kpis.total_requests == 0
    assert filtered_empty.kpis.has_any_history is True

    # 6. CSV export produces UTF-8 BOM and valid rows without platform/byok columns
    filename, csv_bytes = await service.export_csv(
        db=_DummySession(),  # type: ignore[arg-type]
        user_id=5,
        preset="7d",
        granularity="1d",
        tz_name="Asia/Shanghai",
        now_utc=now_utc,
    )
    assert filename == "echomate-usage-2026-12-12-to-2026-12-18.csv"
    assert csv_bytes.startswith(b"\xef\xbb\xbf")
    csv_text = csv_bytes.decode("utf-8-sig")
    assert "time_bucket,bucket_start,in_progress" in csv_text
    assert "platform_tokens" not in csv_text
    assert "2026-12-18" in csv_text

    # 7. Weekly granularity clamps bucket labels to queried [start, end] range
    weekly = await service.get_analytics(
        db=_DummySession(),  # type: ignore[arg-type]
        user_id=5,
        preset="7d",
        granularity="1w",
        tz_name="Asia/Shanghai",
        now_utc=now_utc,
    )
    assert weekly.granularity == "1w"
    assert weekly.series[0].bucket_label == "12-12~12-13"
    assert weekly.series[1].bucket_label == "12-14~12-18"

    # 8. Invalid date strings with trailing garbage are rejected strictly
    from app.core.errors import ValidationError

    with pytest.raises(ValidationError):
        await service.get_analytics(
            db=_DummySession(),  # type: ignore[arg-type]
            user_id=5,
            preset="custom",
            start="2026-12-01garbage",
            end="2026-12-18",
            tz_name="Asia/Shanghai",
            now_utc=now_utc,
        )
