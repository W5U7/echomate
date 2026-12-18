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
    LLMQuotaError,
    build_llm_runtime,
)
from app.llm_settings.crypto import compute_key_fingerprint, encrypt_api_key, mask_api_key
from app.llm_settings.routing import DatabaseUserRouteHooks
from app.llm_settings.usage_ledger import UsageLedgerRecorder
from app.llm_settings.usage_service import UsageAnalyticsService
from app.models.llm_settings import LLMUsageLedger, UserLLMPreference, UserLLMSlotConfig


class _DummyStructured(BaseModel):
    answer: str


class _InMemoryFullRepo:
    def __init__(self) -> None:
        self.prefs: dict[int, UserLLMPreference] = {}
        self.slots: dict[tuple[int, str], UserLLMSlotConfig] = {}
        self.ledger: list[LLMUsageLedger] = []

    async def get_preference(self, db, *, user_id: int):  # type: ignore[no-untyped-def]
        return self.prefs.get(user_id)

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
        source: str | None = None,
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
            if source and row.credential_source != source:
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

    async def sum_platform_tokens_in_range(
        self,
        db,
        *,
        user_id: int,
        start_utc: datetime,
        end_utc: datetime,
    ) -> int:  # type: ignore[no-untyped-def]
        return sum(
            int(row.total_tokens)
            for row in self.ledger
            if row.user_id == user_id
            and row.credential_source == "platform"
            and start_utc <= row.created_at.astimezone(timezone.utc) < end_utc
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
async def test_partial_slot_byok_routing_compat_flags_and_ledger_attribution(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    repo = _InMemoryFullRepo()
    byok_secret = "sk-" + "custom-chat-key-9911"
    repo.slots[(1, "text_primary")] = UserLLMSlotConfig(
        user_id=1,
        slot="text_primary",
        enabled=True,
        provider_preset="openai_compat",
        base_url="https://byok.example.com/v1",
        model="gpt-4o-mini",
        encrypted_api_key=encrypt_api_key(byok_secret, user_id=1, slot="text_primary"),
        masked_key=mask_api_key(byok_secret),
        key_fingerprint=compute_key_fingerprint(byok_secret),
        compat_send_thinking=False,
        compat_json_object=False,
        verification_status="verified",
    )

    seen: list[tuple[str, str, dict[str, object]]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        seen.append((str(request.url), request.headers["authorization"], body))
        if "byok.example.com" in str(request.url):
            # Simulate a third-party OpenAI-compatible gateway that omits `usage`
            return httpx.Response(
                200,
                json={
                    "id": "byok-1",
                    "model": "gpt-4o-mini",
                    "choices": [
                        {
                            "index": 0,
                            "finish_reason": "stop",
                            "message": {"role": "assistant", "content": '{"answer":"from-byok"}'},
                        }
                    ],
                },
            )
        return httpx.Response(
            200,
            json={
                "id": "platform-v-1",
                "model": "qwen3-vl-flash",
                "choices": [
                    {
                        "index": 0,
                        "finish_reason": "stop",
                        "message": {"role": "assistant", "content": '{"answer":"from-platform-vl"}'},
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
            api_key="platform-text-key",
            base_url="https://platform-text.example.com/v1",
            model="deepseek-v4-flash",
            vision_api_key="platform-vision-key",
            vision_base_url="https://platform-vision.example.com/v1",
            vision_model="qwen3-vl-flash",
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
            vision_res = await runtime.client.complete_structured(
                [LLMMessage(role="user", content="observe")],
                schema=_DummyStructured,
                context=LLMCallContext(
                    purpose="screen_proactive_runtime",
                    user_id=1,
                    trace_id="tr-2",
                ),
            )
        finally:
            await runtime.shutdown()

    assert chat_res.parsed.answer == "from-byok"
    assert vision_res.parsed.answer == "from-platform-vl"
    # Verify compat_send_thinking=False and compat_json_object=False omitted both fields on BYOK
    assert seen[0][0] == "https://byok.example.com/v1/chat/completions"
    assert seen[0][1] == f"Bearer {byok_secret}"
    assert "thinking" not in seen[0][2]
    assert "response_format" not in seen[0][2]
    # Vision slot stayed on platform default (partial-slot BYOK)
    assert seen[1][0] == "https://platform-vision.example.com/v1/chat/completions"
    assert seen[1][1] == "Bearer platform-vision-key"

    # Verify persistent ledger recorded BOTH calls with exact source & usage_reported flag
    assert len(repo.ledger) == 2
    assert repo.ledger[0].credential_source == "byok"
    assert repo.ledger[0].purpose == "character_runtime"
    assert repo.ledger[0].usage_reported is False
    assert repo.ledger[0].total_tokens == 0

    assert repo.ledger[1].credential_source == "platform"
    assert repo.ledger[1].purpose == "screen_proactive_runtime"
    assert repo.ledger[1].usage_reported is True
    assert repo.ledger[1].total_tokens == 250


@pytest.mark.asyncio
async def test_byok_fallback_switch_and_platform_quota_blocking(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    repo = _InMemoryFullRepo()
    bad_secret = "sk-" + "expired-key-0001"
    repo.slots[(2, "text_primary")] = UserLLMSlotConfig(
        user_id=2,
        slot="text_primary",
        enabled=True,
        provider_preset="deepseek",
        base_url="https://bad-byok.example.com/v1",
        model="deepseek-v4-flash",
        encrypted_api_key=encrypt_api_key(bad_secret, user_id=2, slot="text_primary"),
        masked_key=mask_api_key(bad_secret),
        key_fingerprint=compute_key_fingerprint(bad_secret),
        compat_send_thinking=True,
        compat_json_object=True,
        verification_status="verified",
    )
    repo.prefs[2] = UserLLMPreference(
        user_id=2,
        fallback_to_platform_enabled=True,
        platform_monthly_token_limit=1000,
    )

    from app.llm_settings import presets as presets_module

    monkeypatch.setattr(presets_module.settings, "DEEPSEEK_API_KEY", "platform-fallback-key")

    def handler(request: httpx.Request) -> httpx.Response:
        if "bad-byok.example.com" in str(request.url):
            return httpx.Response(401, json={"error": {"message": "invalid key"}})
        return httpx.Response(
            200,
            json={
                "id": "fallback-1",
                "model": "deepseek-v4-flash",
                "choices": [
                    {
                        "index": 0,
                        "finish_reason": "stop",
                        "message": {"role": "assistant", "content": "platform reply"},
                    }
                ],
                "usage": {"prompt_tokens": 600, "completion_tokens": 500, "total_tokens": 1100},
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
            api_key="platform-fallback-key",
            base_url="https://platform.example.com/v1",
            model="deepseek-v4-flash",
            http_async_client=client,
            user_hooks=hooks,
        )
        await runtime.startup()
        try:
            # 1. BYOK 401 -> falls back to platform because fallback_to_platform_enabled=True
            res = await runtime.client.complete(
                [LLMMessage(role="user", content="hello")],
                context=LLMCallContext(purpose="character_runtime", user_id=2),
            )
            assert res.content == "platform reply"
            assert repo.slots[(2, "text_primary")].last_error_code == "AUTH_FAILED"
            assert repo.ledger[-1].credential_source == "platform"

            # 2. Now platform used 1100 >= 1000 monthly quota -> next fallback hits LLMQuotaError
            with pytest.raises(LLMQuotaError):
                await runtime.client.complete(
                    [LLMMessage(role="user", content="second")],
                    context=LLMCallContext(purpose="character_runtime", user_id=2),
                )

            # 3. With fallback disabled -> raises original LLMAuthenticationError directly
            repo.prefs[2].fallback_to_platform_enabled = False
            with pytest.raises(LLMAuthenticationError):
                await runtime.client.complete(
                    [LLMMessage(role="user", content="strict byok")],
                    context=LLMCallContext(purpose="character_runtime", user_id=2),
                )
        finally:
            await runtime.shutdown()


@pytest.mark.asyncio
async def test_usage_analytics_timezone_zero_fill_in_progress_quota_and_csv() -> None:
    repo = _InMemoryFullRepo()
    repo.prefs[5] = UserLLMPreference(
        user_id=5,
        fallback_to_platform_enabled=True,
        platform_monthly_token_limit=1000,
    )
    # 2026-12-17 16:30 UTC == 2026-12-18 00:30 Asia/Shanghai (UTC+8)!
    repo.ledger.append(
        LLMUsageLedger(
            id=1,
            user_id=5,
            purpose="character_runtime",
            slot="text_primary",
            credential_source="platform",
            provider_name="deepseek_http",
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
    # Unreported third-party BYOK request on 2026-12-15 (Asia/Shanghai)
    repo.ledger.append(
        LLMUsageLedger(
            id=2,
            user_id=5,
            purpose="screen_proactive_runtime",
            slot="vision_observation",
            credential_source="byok",
            provider_name="byok_custom",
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
    assert analytics.series[-1].platform_tokens == 850
    # 12-17 bucket must be 0 (not polluted by 16:30Z which is 12-18 in Shanghai)
    assert analytics.series[-2].bucket_label == "2026-12-17"
    assert analytics.series[-2].total_tokens == 0
    assert analytics.series[-2].is_in_progress is False
    # 12-15 bucket holds the unreported BYOK call
    dec15 = next(p for p in analytics.series if p.bucket_label == "2026-12-15")
    assert dec15.request_count == 1
    assert dec15.unreported_usage_requests == 1
    # Quota summary: 850 / 1000 = 0.85 (warning band!)
    assert analytics.quota.has_platform_quota is True
    assert analytics.quota.used_tokens == 850
    assert analytics.quota.usage_ratio == pytest.approx(0.85)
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

    # 6. CSV export produces UTF-8 BOM and valid rows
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
    assert weekly.quota.period_label == "本月 (UTC)"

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
