from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from io import BytesIO
import json
import os
from pathlib import Path
from time import perf_counter
from types import SimpleNamespace

import httpx
import pytest
from fastapi import FastAPI
from PIL import Image

from app.api.dependencies import get_current_user
from app.api.v1 import live2d_proactive
from app.character_config.public import default_reply_strategy_for_persist
from app.character_runtime.service import (
    CharacterRuntimeService,
    ScreenProactiveRuntimeInput,
)
from app.db.database import get_async_db
from app.llm_gateway.contracts import LLMImagePart, StructuredLLMResponse
from app.llm_output.schemas import ScreenProactiveReply
from app.message.public import MessageSender
from app.schemas.chat_model import Live2DProactiveFeedbackRequest
from app.services import screen_proactive_observe_service as observe_module
from app.services.screen_proactive_observe_service import ProactiveObserveExecutor


def _webp_bytes(color: tuple[int, int, int] = (30, 60, 90)) -> bytes:
    buf = BytesIO()
    Image.new("RGB", (320, 180), color).save(buf, format="WEBP")
    return buf.getvalue()


class _BytesUpload:
    def __init__(self, payload: bytes, *, content_type: str = "image/webp") -> None:
        self._payload = payload
        self._offset = 0
        self.content_type = content_type
        self.filename = "screen.webp"

    async def read(self, size: int = -1) -> bytes:
        if size < 0:
            chunk = self._payload[self._offset :]
            self._offset = len(self._payload)
            return chunk
        chunk = self._payload[self._offset : self._offset + size]
        self._offset += len(chunk)
        return chunk


class _FakePublisher:
    def __init__(self) -> None:
        self.events: list[tuple[int, str, dict[str, object]]] = []

    async def publish(self, user_id: int, *, event: str, data: dict[str, object]) -> None:
        self.events.append((user_id, event, data))


class _FakeDb:
    def __init__(self) -> None:
        self.commits = 0
        self.rollbacks = 0

    async def commit(self) -> None:
        self.commits += 1

    async def rollback(self) -> None:
        self.rollbacks += 1


class _FakeLLMClient:
    def __init__(
        self,
        reply: ScreenProactiveReply,
        *,
        delay_seconds: float = 0.0,
        release_event: asyncio.Event | None = None,
    ) -> None:
        self.reply = reply
        self.delay_seconds = delay_seconds
        self.release_event = release_event
        self.calls: list[dict[str, object]] = []

    async def complete(self, messages, *, context, options=None):  # type: ignore[no-untyped-def]
        raise NotImplementedError

    async def complete_structured(self, messages, *, schema, context, options=None):  # type: ignore[no-untyped-def]
        self.calls.append({"messages": list(messages), "schema": schema, "purpose": context.purpose})
        if self.release_event is not None:
            await self.release_event.wait()
        if self.delay_seconds > 0:
            await asyncio.sleep(self.delay_seconds)
        raw_content = self.reply.model_dump_json()
        return StructuredLLMResponse(
            parsed=self.reply,
            raw_content=raw_content,
            model="qwen3-vl-flash",
            finish_reason="stop",
            metadata={
                "response_type": "chat.completion",
                "response_metadata": {"model_name": "qwen3-vl-flash"},
                "additional_kwargs": {},
            },
        )


def _wire_executor_harness(
    monkeypatch: pytest.MonkeyPatch,
    *,
    llm_client: _FakeLLMClient,
    profile_state: dict[str, object] | None = None,
    chat_active: bool = False,
    screen_observation_enabled: bool = True,
) -> tuple[ProactiveObserveExecutor, _FakePublisher, dict[str, object]]:
    publisher = _FakePublisher()
    sender = MessageSender(publisher)
    strategy = default_reply_strategy_for_persist()
    strategy["live2d"] = {
        **dict(strategy["live2d"]),  # type: ignore[arg-type]
        "proactive_frequency": {
            "mode": "custom",
            "interval_minutes": 10,
            "probability": 100,
        },
        "proactive_screen_observation": {
            "enabled": screen_observation_enabled,
        },
    }
    chat_active_box = [chat_active]
    state: dict[str, object] = {
        "chat_active": chat_active_box,
        "sent_plans": [],
        "profile": SimpleNamespace(
            personality_traits="温柔又毒舌",
            speaking_style="短句自然口语",
            system_prompt="你是星见",
            reply_strategy=strategy,
            proactive_policy_state=dict(profile_state or {}),
        ),
        "character": SimpleNamespace(id=3, user_id=2, name="星见", short_description="桌宠"),
        "conversation": SimpleNamespace(
            id=41,
            user_id=2,
            character_id=3,
            channel="live2d",
            last_message_content=None,
            last_message_at=None,
        ),
    }

    @asynccontextmanager
    async def session_factory():
        yield _FakeDb()

    async def fake_owned(**_kwargs: object) -> SimpleNamespace:
        return state["character"]  # type: ignore[return-value]

    async def fake_profile(**_kwargs: object) -> SimpleNamespace:
        return state["profile"]  # type: ignore[return-value]

    async def fake_get_or_create_conv(**_kwargs: object) -> tuple[SimpleNamespace, bool]:
        return state["conversation"], False  # type: ignore[return-value]

    async def fake_get_conv(**_kwargs: object) -> SimpleNamespace:
        return state["conversation"]  # type: ignore[return-value]

    async def fake_lock_conv(**_kwargs: object) -> SimpleNamespace:
        return state["conversation"]  # type: ignore[return-value]

    async def fake_recent_histories(**_kwargs: object) -> list[object]:
        return []

    async def fake_chat_active(**kwargs: object) -> bool:
        _ = kwargs
        return chat_active_box[0]

    async def fake_persist_reply_plan(**_kwargs: object) -> tuple[int, list[object]]:
        return 77, []

    async def fake_publish_reply_events(**kwargs: object) -> None:
        plan = kwargs["plan"]
        extra = kwargs.get("extra_event_fields") or {}
        state["sent_plans"].append({"plan": plan, "extra": extra})  # type: ignore[attr-defined]
        await publisher.publish(
            plan.user_id,  # type: ignore[attr-defined]
            event="reply_chunk",
            data={"chunk_text": plan.sanitized_reply_text, **extra},  # type: ignore[attr-defined]
        )
        await publisher.publish(
            plan.user_id,  # type: ignore[attr-defined]
            event="reply_done",
            data={"merge_history_id": 77, **extra},
        )

    monkeypatch.setattr(observe_module, "get_owned_character", fake_owned)
    monkeypatch.setattr(observe_module, "assert_character_owned", fake_owned)
    monkeypatch.setattr(observe_module, "get_profile_by_character_id", fake_profile)
    monkeypatch.setattr(observe_module, "get_or_create_conversation", fake_get_or_create_conv)
    monkeypatch.setattr(observe_module, "get_conversation_by_id", fake_get_conv)
    monkeypatch.setattr(observe_module, "lock_conversation_for_update", fake_lock_conv)
    monkeypatch.setattr(
        observe_module,
        "list_completed_merge_histories_by_conversation",
        fake_recent_histories,
    )
    monkeypatch.setattr(observe_module, "_is_main_chat_recently_active", fake_chat_active)
    monkeypatch.setattr(sender, "persist_reply_plan", fake_persist_reply_plan)
    monkeypatch.setattr(sender, "publish_reply_events", fake_publish_reply_events)

    executor = ProactiveObserveExecutor(
        session_factory=session_factory,
        runtime_service=CharacterRuntimeService(llm_client=llm_client),
        message_sender=sender,
    )
    return executor, publisher, state


@pytest.mark.asyncio
async def test_proactive_observe_http_returns_202_within_150ms_and_completes_detached(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    reply = ScreenProactiveReply(
        action="bubble_comment",
        change_level="major",
        activity="coding",
        topic_tag="pytest_fix",
        app_category="ide",
        confidence=94,
        salience_score=86,
        scene_summary="正在跑测试且全部通过",
        visual_evidence="pytest 713 passed",
        bubble_text="哇，测试全部飘绿了，辛苦啦！",
        compact_text="测试全绿了，辛苦啦！",
        emotion="happy",
        micro_action="cheer",
    )
    allow_vlm_finish = asyncio.Event()
    llm_client = _FakeLLMClient(reply, release_event=allow_vlm_finish)
    executor, publisher, state = _wire_executor_harness(monkeypatch, llm_client=llm_client)
    monkeypatch.setattr(live2d_proactive, "proactive_observe_executor", executor)

    app = FastAPI()

    @app.middleware("http")
    async def attach_trace(request, call_next):  # type: ignore[no-untyped-def]
        request.state.trace_id = "trace-fast-202"
        return await call_next(request)

    app.include_router(live2d_proactive.router, prefix="/api")
    app.dependency_overrides[get_async_db] = lambda: _FakeDb()
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id=2)
    image_bytes = _webp_bytes()

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        started = perf_counter()
        response = await client.post(
            "/api/aichat/conversations/by-character/3/live2d/proactive-observe",
            files={"current_image": ("current.webp", image_bytes, "image/webp")},
            data={
                "candidate_id": "cand-fast-202",
                "source_name": "VS Code - test.py",
                "app_name": "Code.exe",
                "width": "320",
                "height": "180",
                "local_diff_json": json.dumps(
                    {
                        "dhashFingerprint": "f" * 64,
                        "changedPixelRatio": 0.42,
                        "maxBlockChangedRatio": 0.68,
                        "localChangeLevel": "candidate_major",
                        "localSuppressedCount": 5,
                    }
                ),
            },
        )
        ack_ms = (perf_counter() - started) * 1000

    # 客户端立即关闭 HTTP 连接且 VLM 尚未返回时，202 快返已落袋
    assert response.status_code == 202
    assert ack_ms <= 150.0, f"expected <=150ms 202 ACK, got {ack_ms:.1f}ms"
    assert publisher.events == []
    body = response.json()
    assert body["data"]["status"] == "accepted"
    assert body["data"]["observation_id"]

    # 放行慢速 VLM，验证服务端脱离 HTTP 生命周期继续完成提交与 SSE 投递
    allow_vlm_finish.set()
    await executor.wait_for_idle(timeout_seconds=5.0)
    assert [name for _, name, _ in publisher.events] == ["reply_chunk", "reply_done"]
    assert publisher.events[0][2]["compact_text"] == "测试全绿了，辛苦啦！"
    assert "visual_evidence" not in publisher.events[0][2]
    assert state["profile"].proactive_policy_state["daily_bubble_used"] == 1  # type: ignore[attr-defined]


@pytest.mark.asyncio
async def test_production_env_zero_disk_writes_and_multiturn_dual_anchor_in_memory(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(observe_module.settings, "ENV", "production")

    def forbid_disk(*_args: object, **_kwargs: object) -> None:
        raise AssertionError("production screen observation must never write or unlink disk images")

    monkeypatch.setattr(Path, "write_bytes", forbid_disk)
    monkeypatch.setattr(Path, "unlink", forbid_disk)
    monkeypatch.setattr(os, "unlink", forbid_disk)

    react_reply = ScreenProactiveReply(
        action="react_only",
        change_level="minor",
        activity="coding",
        topic_tag="refactoring",
        app_category="ide",
        confidence=88,
        salience_score=55,
        scene_summary="专注修改代码",
        visual_evidence="编辑器左侧树切换文件",
        bubble_text=None,
        compact_text=None,
        emotion="calm",
        micro_action="peek",
    )
    llm_client = _FakeLLMClient(react_reply)
    executor, publisher, state = _wire_executor_harness(monkeypatch, llm_client=llm_client)

    # Turn 1: 单图观察
    first = await executor.accept_proactive_observe(
        db=_FakeDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        trace_id="trace-prod-1",
        current_image=_BytesUpload(_webp_bytes((10, 20, 30))),
        candidate_id="cand-prod-1",
        source_name="Secret Window Title",
        app_name="Code.exe",
        width=320,
        height=180,
    )
    assert first.status == "accepted"
    await executor.wait_for_idle(timeout_seconds=5.0)

    # react_only 不扣减每日气泡预算，且发 pet_reaction，不写任何调试表/磁盘文件
    assert state["profile"].proactive_policy_state["daily_bubble_used"] == 0  # type: ignore[attr-defined]
    assert [name for _, name, _ in publisher.events] == ["pet_reaction"]

    # 立刻发起 Turn 2 触发统一冷却保护
    throttled = await executor.accept_proactive_observe(
        db=_FakeDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        trace_id="trace-prod-cool",
        current_image=_BytesUpload(_webp_bytes((80, 90, 100))),
        candidate_id="cand-prod-cool",
        source_name="VS Code",
        width=320,
        height=180,
    )
    assert throttled.status == "skipped_cooldown"
    assert throttled.skip_reason == "frequency_cooldown"

    # 模拟冷却窗口过后，Turn 2 携带内存 anchor_image 实现真 dual 对比且仍为 0 落盘
    state["profile"].proactive_policy_state["last_screen_triggered_at"] = (  # type: ignore[attr-defined]
        datetime.now(timezone.utc) - timedelta(minutes=20)
    ).isoformat()
    second = await executor.accept_proactive_observe(
        db=_FakeDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        trace_id="trace-prod-2",
        current_image=_BytesUpload(_webp_bytes((120, 140, 160))),
        anchor_image=_BytesUpload(_webp_bytes((10, 20, 30))),
        candidate_id="cand-prod-2",
        source_name="VS Code",
        app_name="Code.exe",
        width=320,
        height=180,
    )
    assert second.status == "accepted"
    await executor.wait_for_idle(timeout_seconds=5.0)

    # 确认 VLM 实际收到了 2 张图（low anchor + high current）
    second_user_msg = llm_client.calls[1]["messages"][1]  # type: ignore[index]
    image_parts = [part for part in second_user_msg.content if isinstance(part, LLMImagePart)]
    assert len(image_parts) == 2
    assert [part.detail for part in image_parts] == ["low", "high"]


@pytest.mark.asyncio
async def test_proactive_observe_suppresses_when_main_chat_active_within_180s(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    llm_client = _FakeLLMClient(
        ScreenProactiveReply(
            action="silent",
            change_level="unchanged",
            activity="idle",
            confidence=70,
            scene_summary="无变化",
        )
    )
    executor, _, _ = _wire_executor_harness(monkeypatch, llm_client=llm_client, chat_active=True)

    result = await executor.accept_proactive_observe(
        db=_FakeDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        trace_id="trace-chat-active",
        current_image=_BytesUpload(_webp_bytes()),
        candidate_id="cand-chat-active",
        source_name="VS Code",
        width=320,
        height=180,
    )

    assert result.status == "skipped_cooldown"
    assert result.skip_reason == "chat_active_suppressed"
    assert llm_client.calls == []


@pytest.mark.asyncio
async def test_proactive_feedback_applies_aimd_backoff_and_positive_recovery(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    llm_client = _FakeLLMClient(
        ScreenProactiveReply(
            action="silent",
            change_level="unchanged",
            activity="idle",
            confidence=70,
            scene_summary="无变化",
        )
    )
    executor, _, state = _wire_executor_harness(monkeypatch, llm_client=llm_client)
    db = _FakeDb()

    # 1st ignore: 600s -> 1200s (2x)
    r1 = await executor.record_proactive_feedback(
        db=db,  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        payload=Live2DProactiveFeedbackRequest(
            interaction_id="int-1",
            signal_type="bubble_ignored",
            topic_tag="coding",
        ),
    )
    assert r1.consecutive_ignores == 1
    assert r1.effective_interval_seconds == 1200

    # 2nd dismiss: 600s -> 2400s (4x)
    r2 = await executor.record_proactive_feedback(
        db=db,  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        payload=Live2DProactiveFeedbackRequest(
            interaction_id="int-2",
            signal_type="bubble_dismiss",
            topic_tag="coding",
        ),
    )
    assert r2.consecutive_ignores == 2
    assert r2.effective_interval_seconds == 2400
    assert state["profile"].proactive_policy_state["topic_affinity"]["coding"] < 0  # type: ignore[attr-defined]

    # Positive bubble_reply resets consecutive_ignores and restores base interval
    r3 = await executor.record_proactive_feedback(
        db=db,  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        payload=Live2DProactiveFeedbackRequest(
            interaction_id="int-3",
            signal_type="bubble_reply",
            topic_tag="coding",
        ),
    )
    assert r3.consecutive_ignores == 0
    assert r3.effective_interval_seconds == 600


@pytest.mark.asyncio
async def test_character_runtime_observe_screen_downgrades_bubble_when_daily_budget_exhausted() -> None:
    llm_client = _FakeLLMClient(
        ScreenProactiveReply(
            action="bubble_comment",
            change_level="major",
            activity="coding",
            confidence=90,
            scene_summary="正在调试",
            bubble_text="这条气泡应该被预算降级",
            compact_text="应该被降级",
            emotion="calm",
            micro_action="nod",
        )
    )
    runtime_service = CharacterRuntimeService(llm_client=llm_client)

    result = await runtime_service.observe_screen(
        ScreenProactiveRuntimeInput(
            user_id=2,
            character_id=3,
            conversation_id=41,
            trace_id="trace-budget",
            observation_id="obs-budget",
            current_image_data_url="data:image/webp;base64," + ("A" * 120),
            character_name="星见",
            daily_bubble_budget_exhausted=True,
        )
    )

    assert result.reply.action == "react_only"
    assert result.reply.skip_reason == "daily_bubble_budget_exhausted"
    assert result.reply.bubble_text is None
    # 确保 PromptAssemblyReport 脱敏不含原始 Base64
    dumped_report = json.dumps(result.prompt_report.prompt_messages, ensure_ascii=False)
    assert "A" * 120 not in dumped_report
    assert "image_summary" in dumped_report


@pytest.mark.asyncio
async def test_accept_proactive_observe_enforces_quiet_hours_and_crud_preserves_omitted_quiet_hours(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.crud.character import _apply_profile_update
    from app.schemas.character_model import CharacterProfileUpsertRequest

    strategy = default_reply_strategy_for_persist()
    strategy["live2d"]["quiet_hours"] = {
        "enabled": True,
        "start_hour": 0,
        "end_hour": 23,
        "timezone_offset_minutes": 480,
    }
    profile = SimpleNamespace(reply_strategy=strategy, proactive_policy_state=None)

    # First verify CRUD preserves quiet_hours when an update omits the quiet_hours key
    patch_without_quiet = CharacterProfileUpsertRequest.model_validate(
        {
            "reply_strategy": {
                "merge": {"window_seconds": 8},
                "chunk_timing": {
                    "seconds_per_char": 0.2,
                    "min_delay_seconds": 0.2,
                    "max_delay_seconds": 3.0,
                },
                "live2d": {
                    "model_id": "default",
                    "proactive_frequency": {
                        "mode": "medium",
                        "interval_minutes": 30,
                        "probability": 80,
                    },
                    "proactive_screen_observation": {"enabled": True},
                },
            }
        }
    )
    _apply_profile_update(profile, patch_without_quiet)  # type: ignore[arg-type]
    assert profile.reply_strategy["live2d"]["quiet_hours"]["enabled"] is True
    assert profile.reply_strategy["live2d"]["quiet_hours"]["start_hour"] == 0
    assert profile.reply_strategy["live2d"]["quiet_hours"]["end_hour"] == 23

    # Now verify accept_proactive_observe blocks inside quiet hours
    async def fake_get_owned_character(*, db, user_id, character_id):  # type: ignore[no-untyped-def]
        return SimpleNamespace(id=character_id, user_id=user_id, name="星见")

    async def fake_get_profile(*, db, character_id):  # type: ignore[no-untyped-def]
        return profile

    monkeypatch.setattr(observe_module, "get_owned_character", fake_get_owned_character)
    monkeypatch.setattr(observe_module, "get_profile_by_character_id", fake_get_profile)
    monkeypatch.setattr(
        observe_module.Live2DProactiveDecider,
        "remaining_quiet_hours_seconds",
        staticmethod(lambda **_kwargs: 1800),
    )

    executor = ProactiveObserveExecutor()
    response = await executor.accept_proactive_observe(
        db=_FakeDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        trace_id="trace-quiet-v2",
        source_name="Display 1",
        current_image=_BytesUpload(_webp_bytes()),
    )

    assert response.status == "skipped_cooldown"
    assert response.skip_reason == "quiet_hours"
    assert response.retry_after_seconds == 1800
    assert response.next_check_after_seconds == 1800


@pytest.mark.asyncio
async def test_accept_proactive_observe_skips_image_decode_and_keeps_kv_cache_stable(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    class _SpyUpload(_BytesUpload):
        read_calls = 0

        async def read(self, size: int = -1) -> bytes:
            self.read_calls += 1
            return await super().read(size)

    mem_calls: list[object] = []
    silent = ScreenProactiveReply(
        action="silent", change_level="unchanged", activity="coding", confidence=70, scene_summary="画面静止"
    )
    llm_client = _FakeLLMClient(silent)
    executor, _, state = _wire_executor_harness(monkeypatch, llm_client=llm_client)
    executor.configure(
        memory_capture_dispatcher=SimpleNamespace(dispatch_turn=lambda **kw: mem_calls.append(kw))
    )

    # 1) 被门禁拦截时 0 字节读图 / 0 解码
    state["chat_active"][0] = True  # type: ignore[index]
    cur_spy, anc_spy = _SpyUpload(_webp_bytes()), _SpyUpload(_webp_bytes())
    gated = await executor.accept_proactive_observe(
        db=_FakeDb(), user_id=2, character_id=3, trace_id="trace-gated",  # type: ignore[arg-type]
        current_image=cur_spy, anchor_image=anc_spy, candidate_id="cand-gated",
        source_name="VS Code", width=320, height=180,
    )
    assert (gated.status, gated.skip_reason, cur_spy.read_calls, anc_spy.read_calls) == (
        "skipped_cooldown", "chat_active_suppressed", 0, 0
    )
    state["chat_active"][0] = False  # type: ignore[index]

    # 2) silent + unchanged（默认 confidence=70）不派发后台 DeepSeek 记忆抽取
    r1 = await executor.accept_proactive_observe(
        db=_FakeDb(), user_id=2, character_id=3, trace_id="trace-kv-1",  # type: ignore[arg-type]
        current_image=_BytesUpload(_webp_bytes((10, 20, 30))), candidate_id="cand-kv-1",
        source_name="VS Code - a.py", app_name="Code.exe",
        width=320, height=180,
    )
    assert r1.status == "accepted"
    await executor.wait_for_idle(timeout_seconds=5.0)
    assert mem_calls == []

    # 3) bubble_comment：system 前缀字节稳定、动态上下文位于 user、派发记忆且单气泡 timing=None
    state["profile"].proactive_policy_state["last_screen_triggered_at"] = (  # type: ignore[attr-defined]
        datetime.now(timezone.utc) - timedelta(minutes=20)
    ).isoformat()
    llm_client.reply = ScreenProactiveReply(
        action="bubble_comment", change_level="major", activity="coding", topic_tag="bug_fixed",
        app_category="ide", confidence=90, scene_summary="测试全部通过", visual_evidence="pytest passed",
        bubble_text="测试全绿了，真棒！", compact_text="测试全绿了！", emotion="happy", micro_action="cheer",
    )
    r2 = await executor.accept_proactive_observe(
        db=_FakeDb(), user_id=2, character_id=3, trace_id="trace-kv-2",  # type: ignore[arg-type]
        current_image=_BytesUpload(_webp_bytes((50, 60, 70))), candidate_id="cand-kv-2",
        source_name="VS Code - b.py", app_name="Code.exe",
        width=320, height=180,
    )
    assert r2.status == "accepted"
    await executor.wait_for_idle(timeout_seconds=5.0)

    sys1, sys2 = llm_client.calls[0]["messages"][0].content, llm_client.calls[1]["messages"][0].content  # type: ignore[index]
    user2 = "\n".join(getattr(p, "text", "") for p in llm_client.calls[1]["messages"][1].content)  # type: ignore[index]
    assert sys1 == sys2 and "工作记忆轨迹" not in sys2 and "工作记忆轨迹" in user2
    assert len(mem_calls) == 1
    assert state["sent_plans"][0]["plan"].timing is None  # type: ignore[index]


@pytest.mark.asyncio
async def test_accept_proactive_observe_rejects_when_screen_observation_disabled(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    class _SpyUpload(_BytesUpload):
        read_calls = 0

        async def read(self, size: int = -1) -> bytes:
            self.read_calls += 1
            return await super().read(size)

    llm_client = _FakeLLMClient(
        ScreenProactiveReply(
            action="bubble_comment",
            change_level="major",
            activity="coding",
            confidence=90,
            scene_summary="写代码",
            bubble_text="不应该被发送",
            compact_text="不应发送",
        )
    )
    executor, _, state = _wire_executor_harness(
        monkeypatch,
        llm_client=llm_client,
        screen_observation_enabled=False,
    )

    cur_spy = _SpyUpload(_webp_bytes())
    anc_spy = _SpyUpload(_webp_bytes())
    disabled_res = await executor.accept_proactive_observe(
        db=_FakeDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        trace_id="trace-screen-disabled",
        current_image=cur_spy,
        anchor_image=anc_spy,
        candidate_id="cand-screen-disabled",
        source_name="VS Code",
        width=320,
        height=180,
    )
    assert disabled_res.status == "skipped_cooldown"
    assert disabled_res.skip_reason == "screen_observation_disabled"
    assert cur_spy.read_calls == 0
    assert anc_spy.read_calls == 0
    assert llm_client.calls == []

    # Missing profile fails fast with ValidationError before any image decode or VLM invocation
    from app.core.errors import ValidationError

    state["profile"] = None
    cur_spy_no_profile = _SpyUpload(_webp_bytes())
    with pytest.raises(ValidationError) as exc_info:
        await executor.accept_proactive_observe(
            db=_FakeDb(),  # type: ignore[arg-type]
            user_id=2,
            character_id=3,
            trace_id="trace-no-profile",
            current_image=cur_spy_no_profile,
            candidate_id="cand-no-profile",
            source_name="VS Code",
            width=320,
            height=180,
        )
    assert exc_info.value.code == "INVALID_CHARACTER_RUNTIME_CONFIG"
    assert cur_spy_no_profile.read_calls == 0
    assert llm_client.calls == []


@pytest.mark.asyncio
async def test_execute_job_suppresses_output_if_screen_observation_disabled_inflight(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    release = asyncio.Event()
    llm_client = _FakeLLMClient(
        ScreenProactiveReply(
            action="bubble_comment",
            change_level="major",
            activity="coding",
            confidence=92,
            scene_summary="写代码",
            bubble_text="写得真认真！",
            compact_text="写得真认真！",
            emotion="happy",
            micro_action="cheer",
        ),
        release_event=release,
    )
    mem_calls: list[object] = []
    executor, publisher, state = _wire_executor_harness(
        monkeypatch,
        llm_client=llm_client,
        screen_observation_enabled=True,
    )
    executor.configure(
        memory_capture_dispatcher=SimpleNamespace(dispatch_turn=lambda **kw: mem_calls.append(kw))
    )

    accepted = await executor.accept_proactive_observe(
        db=_FakeDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        trace_id="trace-inflight-disable",
        current_image=_BytesUpload(_webp_bytes()),
        candidate_id="cand-inflight-disable",
        source_name="VS Code",
        width=320,
        height=180,
    )
    assert accepted.status == "accepted"

    # Toggle screen observation off while VLM call is still in flight
    state["profile"].reply_strategy["live2d"]["proactive_screen_observation"]["enabled"] = False  # type: ignore[index,attr-defined]
    release.set()
    await executor.wait_for_idle(timeout_seconds=5.0)

    assert publisher.events == []
    assert state["sent_plans"] == []
    assert mem_calls == []
    assert state["profile"].proactive_policy_state == {}  # type: ignore[attr-defined]
    wm_nodes = await executor.working_memory_store.list_nodes(user_id=2, character_id=3)
    assert wm_nodes == []


@pytest.mark.asyncio
async def test_execute_job_skips_l1_and_l2_memory_when_disabled_inflight_even_on_silent_vlm_reply(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    release = asyncio.Event()
    llm_client = _FakeLLMClient(
        ScreenProactiveReply(
            action="silent",
            change_level="major",
            activity="finance",
            confidence=95,
            scene_summary="打开网银页面",
            memory_draft="用户在查看网银余额",
            emotion="calm",
            micro_action="none",
        ),
        release_event=release,
    )
    mem_calls: list[object] = []
    executor, publisher, state = _wire_executor_harness(
        monkeypatch,
        llm_client=llm_client,
        screen_observation_enabled=True,
    )
    executor.configure(
        memory_capture_dispatcher=SimpleNamespace(dispatch_turn=lambda **kw: mem_calls.append(kw))
    )

    accepted = await executor.accept_proactive_observe(
        db=_FakeDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        trace_id="trace-inflight-disable-silent",
        current_image=_BytesUpload(_webp_bytes((15, 25, 35))),
        candidate_id="cand-inflight-disable-silent",
        source_name="Browser",
        width=320,
        height=180,
    )
    assert accepted.status == "accepted"

    # Toggle screen observation off while VLM call is still in flight
    state["profile"].reply_strategy["live2d"]["proactive_screen_observation"]["enabled"] = False  # type: ignore[index,attr-defined]
    release.set()
    await executor.wait_for_idle(timeout_seconds=5.0)

    assert publisher.events == []
    assert mem_calls == []
    assert state["profile"].proactive_policy_state == {}  # type: ignore[attr-defined]
    wm_nodes = await executor.working_memory_store.list_nodes(user_id=2, character_id=3)
    assert wm_nodes == []


@pytest.mark.asyncio
async def test_proactive_observe_commits_policy_and_reply_in_single_atomic_transaction(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.message.sender import message_sender as message_sender_module

    reply = ScreenProactiveReply(
        action="bubble_comment",
        change_level="major",
        activity="coding",
        topic_tag="atomic_tx",
        app_category="ide",
        confidence=95,
        scene_summary="原子提交测试",
        visual_evidence="pytest ok",
        bubble_text="测试一次过啦！",
        compact_text="测试一次过啦！",
        emotion="happy",
        micro_action="cheer",
    )
    llm_client = _FakeLLMClient(reply)
    publisher = _FakePublisher()
    sender = MessageSender(publisher)

    strategy = default_reply_strategy_for_persist()
    strategy["live2d"] = {
        **dict(strategy["live2d"]),  # type: ignore[arg-type]
        "proactive_frequency": {
            "mode": "custom",
            "interval_minutes": 10,
            "probability": 100,
        },
        "proactive_screen_observation": {"enabled": True},
    }
    profile = SimpleNamespace(
        personality_traits="细心",
        speaking_style="短句",
        system_prompt="你是星见",
        reply_strategy=strategy,
        proactive_policy_state={},
    )
    character = SimpleNamespace(id=3, user_id=2, name="星见", short_description="桌宠")
    conversation = SimpleNamespace(
        id=41,
        user_id=2,
        character_id=3,
        channel="live2d",
        last_message_content=None,
        last_message_at=None,
    )

    class _TrackingTxDb:
        def __init__(self, *, fail_on_create_message: bool = False) -> None:
            self.commits = 0
            self.rollbacks = 0
            self.flushes = 0
            self.nested_enters = 0
            self.fail_on_create_message = fail_on_create_message

        @asynccontextmanager
        async def begin_nested(self):
            self.nested_enters += 1
            yield self

        async def flush(self) -> None:
            self.flushes += 1

        async def commit(self) -> None:
            self.commits += 1

        async def rollback(self) -> None:
            self.rollbacks += 1

    created_dbs: list[_TrackingTxDb] = []
    fail_flag = [False]

    @asynccontextmanager
    async def session_factory():
        tx_db = _TrackingTxDb(fail_on_create_message=fail_flag[0])
        created_dbs.append(tx_db)
        yield tx_db

    async def fake_owned(**_kwargs: object) -> SimpleNamespace:
        return character

    async def fake_profile(**_kwargs: object) -> SimpleNamespace:
        return profile

    async def fake_get_or_create_conv(**_kwargs: object) -> tuple[SimpleNamespace, bool]:
        return conversation, False

    async def fake_get_conv(**_kwargs: object) -> SimpleNamespace:
        return conversation

    async def fake_lock_conv(**_kwargs: object) -> SimpleNamespace:
        return conversation

    async def fake_recent_histories(**_kwargs: object) -> list[object]:
        return []

    async def fake_chat_active(**_kwargs: object) -> bool:
        return False

    async def fake_cross_channel(**_kwargs: object) -> tuple[str, ...]:
        return ()

    async def fake_find_by_key(**_kwargs: object) -> None:
        return None

    async def fake_next_turn(**_kwargs: object) -> int:
        return 1

    async def fake_create_mh(**kwargs: object) -> SimpleNamespace:
        return SimpleNamespace(
            id=501,
            turn_index=kwargs["turn_index"],
            assistant_content=kwargs["assistant_content"],
        )

    async def fake_create_msg(*, db: object, **kwargs: object) -> SimpleNamespace:
        if getattr(db, "fail_on_create_message", False):
            raise RuntimeError("simulated message insert failure")
        return SimpleNamespace(
            id=601,
            conversation_id=kwargs["conversation_id"],
            sender_type=kwargs["sender_type"],
            content=kwargs["content"],
            emotion=kwargs["emotion"],
            merge_history_id=kwargs["merge_history_id"],
            created_at=datetime.now(timezone.utc),
        )

    monkeypatch.setattr(observe_module, "get_owned_character", fake_owned)
    monkeypatch.setattr(observe_module, "get_profile_by_character_id", fake_profile)
    monkeypatch.setattr(observe_module, "get_or_create_conversation", fake_get_or_create_conv)
    monkeypatch.setattr(observe_module, "get_conversation_by_id", fake_get_conv)
    monkeypatch.setattr(observe_module, "lock_conversation_for_update", fake_lock_conv)
    monkeypatch.setattr(observe_module, "list_completed_merge_histories_by_conversation", fake_recent_histories)
    monkeypatch.setattr(observe_module, "_is_main_chat_recently_active", fake_chat_active)
    monkeypatch.setattr(observe_module, "_load_cross_channel_readonly_context", fake_cross_channel)
    monkeypatch.setattr(message_sender_module, "get_completed_merge_history_by_idempotency_key", fake_find_by_key)
    monkeypatch.setattr(message_sender_module, "lock_conversation_for_update", fake_lock_conv)
    monkeypatch.setattr(message_sender_module, "get_next_turn_index", fake_next_turn)
    monkeypatch.setattr(message_sender_module, "create_merge_history", fake_create_mh)
    monkeypatch.setattr(message_sender_module, "create_message", fake_create_msg)

    executor = ProactiveObserveExecutor(
        session_factory=session_factory,
        runtime_service=CharacterRuntimeService(llm_client=llm_client),
        message_sender=sender,
    )

    # 1. Happy path: bubble reply + proactive_policy_state commit together in exactly 1 commit
    res1 = await executor.accept_proactive_observe(
        db=_FakeDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        trace_id="trace-atomic-ok",
        current_image=_BytesUpload(_webp_bytes()),
        candidate_id="cand-atomic-ok",
        source_name="VS Code",
        width=320,
        height=180,
    )
    assert res1.status == "accepted"
    await executor.wait_for_idle(timeout_seconds=5.0)

    write_db_ok = created_dbs[-1]
    assert write_db_ok.commits == 1
    assert write_db_ok.rollbacks == 0
    assert write_db_ok.nested_enters == 1
    assert profile.proactive_policy_state["daily_bubble_used"] == 1
    assert [ev for _, ev, _ in publisher.events] == ["processing", "reply_chunk", "reply_done"]

    # 2. Failure path: if message persistence fails, entire write tx rolls back (0 commits, budget unchanged, no SSE)
    publisher.events.clear()
    llm_client.reply = ScreenProactiveReply(
        action="bubble_comment",
        change_level="major",
        activity="debugging",
        topic_tag="atomic_tx_rollback",
        app_category="terminal",
        confidence=95,
        scene_summary="数据库事务回滚校验",
        visual_evidence="traceback shown",
        bubble_text="这次落库失败时应该整笔回滚！",
        compact_text="落库失败整笔回滚！",
        emotion="calm",
        micro_action="peek",
    )
    profile.proactive_policy_state = {
        "daily_bubble_used": 1,
        "last_screen_triggered_at": (datetime.now(timezone.utc) - timedelta(minutes=20)).isoformat(),
    }
    fail_flag[0] = True
    res2 = await executor.accept_proactive_observe(
        db=_FakeDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        trace_id="trace-atomic-fail",
        current_image=_BytesUpload(_webp_bytes((90, 80, 70))),
        candidate_id="cand-atomic-fail",
        source_name="VS Code",
        width=320,
        height=180,
    )
    assert res2.status == "accepted"
    await executor.wait_for_idle(timeout_seconds=5.0)

    write_db_fail = created_dbs[-1]
    assert write_db_fail.commits == 0
    assert write_db_fail.rollbacks == 1
    assert profile.proactive_policy_state["daily_bubble_used"] == 1
    assert publisher.events == []


@pytest.mark.asyncio
async def test_proactive_observe_compresses_live2d_history_and_skips_report_when_trace_disabled(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(observe_module.settings, "DEBUG_LLM_TRACE", False)
    reply = ScreenProactiveReply(
        action="bubble_comment",
        change_level="major",
        activity="coding",
        topic_tag="compress_check",
        app_category="ide",
        confidence=92,
        scene_summary="写测试",
        visual_evidence="pytest",
        bubble_text="写测试辛苦啦！",
        compact_text="写测试辛苦啦！",
        emotion="happy",
        micro_action="cheer",
    )
    llm_client = _FakeLLMClient(reply)
    executor, _, _ = _wire_executor_harness(monkeypatch, llm_client=llm_client)
    compressed_calls: list[dict[str, object]] = []
    observed_reports: list[object] = []

    class _FakeCompressor:
        async def compress_if_needed_with_short_transactions(self, **kwargs: object) -> None:
            compressed_calls.append(kwargs)

    original_observe = executor._runtime_service.observe_screen  # type: ignore[union-attr]

    async def spy_observe(runtime_input: ScreenProactiveRuntimeInput, *, build_report: bool = True):
        res = await original_observe(runtime_input, build_report=build_report)
        observed_reports.append(res.prompt_report)
        return res

    monkeypatch.setattr(executor._runtime_service, "observe_screen", spy_observe)
    executor.configure(history_compressor=_FakeCompressor())  # type: ignore[arg-type]

    accepted = await executor.accept_proactive_observe(
        db=_FakeDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        trace_id="trace-compress-obs",
        current_image=_BytesUpload(_webp_bytes()),
        candidate_id="cand-compress-obs",
        source_name="VS Code",
        width=320,
        height=180,
    )
    assert accepted.status == "accepted"
    await executor.wait_for_idle(timeout_seconds=5.0)

    assert observed_reports == [None]
    assert len(compressed_calls) == 1
    assert compressed_calls[0]["conversation_id"] == 41
    assert compressed_calls[0]["character_id"] == 3
    assert compressed_calls[0]["user_id"] == 2
