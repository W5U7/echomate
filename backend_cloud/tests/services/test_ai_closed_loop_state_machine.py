"""用例 A / B / D 与语义去重端到端状态机回归测试。"""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from io import BytesIO
from types import SimpleNamespace

from PIL import Image
import pytest

from app.character_config.public import default_reply_strategy_for_persist
from app.character_runtime.service import CharacterRuntimeService
from app.llm_gateway.contracts import StructuredLLMResponse
from app.llm_output.schemas import ScreenProactiveReply
from app.message.public import MessageSender
from app.schemas.chat_model import Live2DProactiveFeedbackRequest
from app.screen_observation.public import (
    ScreenWorkingMemoryNode,
    create_screen_working_memory_store,
)
from app.services import screen_proactive_observe_service as observe_module
from app.services.screen_proactive_observe_service import ProactiveObserveExecutor


def _webp_bytes(color: tuple[int, int, int] = (20, 40, 80)) -> bytes:
    buf = BytesIO()
    Image.new("RGB", (320, 180), color).save(buf, format="WEBP")
    return buf.getvalue()


class _BytesUpload:
    def __init__(self, payload: bytes) -> None:
        self._payload = payload
        self._offset = 0
        self.content_type = "image/webp"
        self.filename = "frame.webp"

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
    async def commit(self) -> None:
        return None

    async def rollback(self) -> None:
        return None


class _ControllableVLM:
    def __init__(
        self,
        reply: ScreenProactiveReply,
        *,
        entered_event: asyncio.Event | None = None,
        release_event: asyncio.Event | None = None,
    ) -> None:
        self.reply = reply
        self.entered_event = entered_event
        self.release_event = release_event
        self.calls = 0

    async def complete(self, messages, *, context, options=None):  # type: ignore[no-untyped-def]
        raise NotImplementedError

    async def complete_structured(self, messages, *, schema, context, options=None):  # type: ignore[no-untyped-def]
        self.calls += 1
        if self.entered_event is not None:
            self.entered_event.set()
        if self.release_event is not None:
            await self.release_event.wait()
        return StructuredLLMResponse(
            parsed=self.reply,
            raw_content=self.reply.model_dump_json(),
            model="qwen3-vl-flash",
            finish_reason="stop",
            metadata={
                "response_type": "chat.completion",
                "response_metadata": {"model_name": "qwen3-vl-flash"},
                "additional_kwargs": {},
            },
        )


def _wire_state_machine_harness(
    monkeypatch: pytest.MonkeyPatch,
    *,
    llm_client: _ControllableVLM,
    initial_policy_state: dict[str, object] | None = None,
    working_memory_store: object | None = None,
    chat_active_flag: list[bool] | None = None,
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
    }
    is_chat_active_box = chat_active_flag if chat_active_flag is not None else [False]
    wm_store = working_memory_store or create_screen_working_memory_store(redis_client=None)

    state: dict[str, object] = {
        "completed": [],
        "sent_plans": [],
        "promoted_feedback_calls": [],
        "working_memory": wm_store,
        "profile": SimpleNamespace(
            personality_traits="温柔又细心",
            speaking_style="短句自然口语",
            system_prompt="你是星见",
            reply_strategy=strategy,
            proactive_policy_state=dict(initial_policy_state or {}),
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

    async def fake_latest_task(*_args: object, **_kwargs: object) -> None:
        return None

    async def fake_recent_histories(**_kwargs: object) -> list[object]:
        return []

    async def fake_chat_active(**kwargs: object) -> bool:
        if kwargs.get("client_last_chat_at") is not None:
            cutoff = kwargs["now"] - timedelta(seconds=180)  # type: ignore[operator]
            if kwargs["client_last_chat_at"] > cutoff:  # type: ignore[operator]
                return True
        return is_chat_active_box[0]

    async def fake_create_obs(_db: object, **kwargs: object) -> SimpleNamespace:
        return SimpleNamespace(**kwargs)

    async def fake_complete_obs(_db: object, **kwargs: object) -> SimpleNamespace:
        state["completed"].append(kwargs)  # type: ignore[attr-defined]
        return SimpleNamespace(**kwargs)

    async def fake_fail_obs(_db: object, **kwargs: object) -> SimpleNamespace:
        return SimpleNamespace(**kwargs)

    async def fake_persist_reply_plan(**_kwargs: object) -> tuple[int, list[object]]:
        return 77, []

    async def fake_publish_reply_events(
        *,
        plan: object,
        merge_history_id: int,
        assistant_messages: list[object],
        extra_event_fields: dict[str, object] | None = None,
    ) -> None:
        _ = merge_history_id, assistant_messages
        state["sent_plans"].append({"plan": plan, "extra": extra_event_fields})  # type: ignore[attr-defined]

    async def fake_cross_channel(**_kwargs: object) -> tuple[str, ...]:
        return ()

    async def fake_recall(**_kwargs: object) -> tuple[str, ...]:
        return ()

    async def fake_promote(
        self: object,
        *,
        db: object,
        user_id: int,
        character_id: int,
        now: datetime,
    ) -> None:
        state["promoted_feedback_calls"].append((user_id, character_id))  # type: ignore[attr-defined]

    monkeypatch.setattr(observe_module, "get_owned_character", fake_owned)
    monkeypatch.setattr(observe_module, "assert_character_owned", fake_owned)
    monkeypatch.setattr(observe_module, "get_profile_by_character_id", fake_profile)
    monkeypatch.setattr(observe_module, "get_or_create_conversation", fake_get_or_create_conv)
    monkeypatch.setattr(observe_module, "get_conversation_by_id", fake_get_conv)
    monkeypatch.setattr(observe_module, "lock_conversation_for_update", fake_lock_conv)
    monkeypatch.setattr(observe_module, "get_latest_live2d_frequency_task", fake_latest_task)
    monkeypatch.setattr(observe_module, "list_completed_merge_histories_by_conversation", fake_recent_histories)
    monkeypatch.setattr(observe_module, "_is_main_chat_recently_active", fake_chat_active)
    monkeypatch.setattr(observe_module, "_load_cross_channel_readonly_context", fake_cross_channel)
    monkeypatch.setattr(observe_module, "create_direct_screen_observation_analysis", fake_create_obs)
    monkeypatch.setattr(observe_module, "complete_direct_screen_observation_analysis", fake_complete_obs)
    monkeypatch.setattr(observe_module, "fail_direct_screen_observation_analysis", fake_fail_obs)
    monkeypatch.setattr(observe_module, "create_prompt_assembly_report", fake_create_obs)
    monkeypatch.setattr(observe_module, "create_llm_raw_output", fake_create_obs)
    monkeypatch.setattr(sender, "persist_reply_plan", fake_persist_reply_plan)
    monkeypatch.setattr(sender, "publish_reply_events", fake_publish_reply_events)
    monkeypatch.setattr(
        ProactiveObserveExecutor,
        "_promote_daily_screen_memory_on_positive_feedback",
        fake_promote,
    )

    executor = ProactiveObserveExecutor(
        session_factory=session_factory,
        runtime_service=CharacterRuntimeService(llm_client=llm_client),
        message_sender=sender,
        memory_capture_dispatcher=None,
        working_memory_store=wm_store,  # type: ignore[arg-type]
    )
    return executor, publisher, state


async def test_use_case_a_unified_cooldown_chat_suppression_and_inflight_secondary_recheck(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    entered = asyncio.Event()
    release = asyncio.Event()
    chat_active_box = [False]
    llm = _ControllableVLM(
        ScreenProactiveReply(
            action="bubble_comment",
            change_level="major",
            activity="coding",
            app_category="ide_coding",
            topic_tag="debug_ts2345",
            workstream_pattern="stuck_loop",
            confidence=88,
            salience_score=84,
            scene_summary="正在 VS Code 排查 TS2345",
            visual_evidence="Problems 面板显示 TS2345",
            visual_anchors=["TS2345"],
            emotion="calm",
            micro_action="peek",
            bubble_text="那个 TS2345 像漏了空值判断哦",
            compact_text="TS2345 像漏了空值判断哦",
            memory_draft="CONTACT_USER 在 VS Code 中排查 TS2345",
        ),
        entered_event=entered,
        release_event=release,
    )
    executor, publisher, state = _wire_state_machine_harness(
        monkeypatch,
        llm_client=llm,
        chat_active_flag=chat_active_box,
    )

    # 步骤 2：180s 内客户端主聊天活跃 -> 立即跳过，不触发 VLM
    res_suppressed = await executor.accept_proactive_observe(
        db=_FakeDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="cand_chat_active",
        capture_session_id="11111111-1111-4111-8111-111111111111",
        source_name="VS Code",
        app_name="VS Code",
        captured_at=datetime.now(timezone.utc),
        width=320,
        height=180,
        current_image=_BytesUpload(_webp_bytes()),
        anchor_image=None,
        anchor_observation_id=None,
        local_diff_json=None,
        last_chat_activity_at=datetime.now(timezone.utc) - timedelta(seconds=100),
        trace_id="trace_a_suppress",
    )
    assert res_suppressed.status == "skipped_cooldown"
    assert res_suppressed.skip_reason == "chat_active_suppressed"
    assert llm.calls == 0

    # 步骤 3：VLM 在途并发主聊天竞态复核
    res_inflight = await executor.accept_proactive_observe(
        db=_FakeDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="cand_inflight",
        capture_session_id="11111111-1111-4111-8111-111111111111",
        source_name="VS Code",
        app_name="VS Code",
        captured_at=datetime.now(timezone.utc),
        width=320,
        height=180,
        current_image=_BytesUpload(_webp_bytes()),
        anchor_image=None,
        anchor_observation_id=None,
        local_diff_json=None,
        last_chat_activity_at=None,
        trace_id="trace_a_inflight",
    )
    assert res_inflight.status == "accepted"
    await asyncio.wait_for(entered.wait(), timeout=2.0)

    # 模拟 VLM 推理期间用户在主聊天发了新消息
    chat_active_box[0] = True
    release.set()
    await executor.wait_for_idle()

    assert state["sent_plans"] == []
    assert publisher.events == []
    assert state["completed"][-1]["action"] == "silent"  # type: ignore[index]

    # 步骤 1：屏幕触发写入 last_screen_triggered_at 后，第 5 分钟再次请求命中 frequency_cooldown
    chat_active_box[0] = False
    five_min_ago = (datetime.now(timezone.utc) - timedelta(minutes=5)).isoformat()
    state["profile"].proactive_policy_state = {  # type: ignore[attr-defined]
        "last_screen_triggered_at": five_min_ago,
        "effective_interval_seconds": 600,
    }
    res_cooldown = await executor.accept_proactive_observe(
        db=_FakeDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="cand_cooldown",
        capture_session_id="11111111-1111-4111-8111-111111111111",
        source_name="VS Code",
        app_name="VS Code",
        captured_at=datetime.now(timezone.utc),
        width=320,
        height=180,
        current_image=_BytesUpload(_webp_bytes()),
        anchor_image=None,
        anchor_observation_id=None,
        local_diff_json=None,
        last_chat_activity_at=None,
        trace_id="trace_a_cooldown",
    )
    assert res_cooldown.status == "skipped_cooldown"
    assert res_cooldown.skip_reason == "frequency_cooldown"
    assert res_cooldown.retry_after_seconds is not None
    assert 240 <= res_cooldown.retry_after_seconds <= 360


async def test_use_case_b_react_only_zero_bubble_zero_budget_and_emits_pet_reaction(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    llm = _ControllableVLM(
        ScreenProactiveReply(
            action="react_only",
            change_level="minor",
            activity="coding",
            app_category="ide_coding",
            topic_tag="steady_flow",
            workstream_pattern="deep_focus",
            confidence=82,
            salience_score=45,
            scene_summary="正在平稳编码心流中",
            visual_evidence="编辑器连续切换函数定义",
            visual_anchors=["handleSubmit"],
            emotion="happy",
            micro_action="nod",
            bubble_text=None,
            compact_text=None,
            memory_draft="CONTACT_USER 处于平稳编码心流状态",
        )
    )
    executor, publisher, state = _wire_state_machine_harness(monkeypatch, llm_client=llm)

    accepted = await executor.accept_proactive_observe(
        db=_FakeDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="cand_react",
        capture_session_id="11111111-1111-4111-8111-111111111111",
        source_name="VS Code",
        app_name="VS Code",
        captured_at=datetime.now(timezone.utc),
        width=320,
        height=180,
        current_image=_BytesUpload(_webp_bytes()),
        anchor_image=None,
        anchor_observation_id=None,
        local_diff_json=None,
        last_chat_activity_at=None,
        trace_id="trace_b_react",
    )
    assert accepted.status == "accepted"
    await executor.wait_for_idle()

    # 零气泡、零预算消耗、推送 pet_reaction、且 L1 工作记忆已追加
    assert state["sent_plans"] == []
    assert state["profile"].proactive_policy_state["daily_bubble_used"] == 0  # type: ignore[index]
    assert len(publisher.events) == 1
    user_id, event_name, payload = publisher.events[0]
    assert user_id == 2
    assert event_name == "pet_reaction"
    assert payload["display_target"] == "live2d"
    assert payload["emotion"] == "happy"
    assert payload["micro_action"] == "nod"
    assert payload["duration_ms"] == 2400

    nodes = await state["working_memory"].list_nodes(user_id=2, character_id=3)  # type: ignore[attr-defined]
    assert len(nodes) == 1
    assert nodes[0].action == "react_only"


async def test_use_case_d_feedback_aimd_backoff_affinity_downgrade_and_recovery(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    llm = _ControllableVLM(
        ScreenProactiveReply(
            action="bubble_comment",
            change_level="major",
            activity="coding",
            app_category="ide_coding",
            topic_tag="debug_lint",
            workstream_pattern="stuck_loop",
            confidence=86,
            salience_score=80,
            scene_summary="正在修 ESLint 报错",
            visual_evidence="终端出现 no-unused-vars",
            visual_anchors=["no-unused-vars"],
            emotion="calm",
            micro_action="peek",
            bubble_text="ESLint 的未用变量提醒可以顺手清一下哦",
            compact_text="ESLint 未用变量可以顺手清下",
            memory_draft="CONTACT_USER 在修复 ESLint 未用变量报错",
        )
    )
    executor, publisher, state = _wire_state_machine_harness(monkeypatch, llm_client=llm)

    # 连续 2 次 dismiss -> AIMD 1x(600s) -> 2x(1200s) -> 4x(2400s)，且 ide_coding affinity <= -0.6
    r1 = await executor.record_proactive_feedback(
        db=_FakeDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        payload=Live2DProactiveFeedbackRequest(
            interaction_id="int_1",
            signal_type="bubble_dismiss",
            topic_tag="debug_lint",
            app_category="ide_coding",
        ),
    )
    assert r1.consecutive_ignores == 1
    assert r1.effective_interval_seconds == 1200

    r2 = await executor.record_proactive_feedback(
        db=_FakeDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        payload=Live2DProactiveFeedbackRequest(
            interaction_id="int_2",
            signal_type="bubble_dismiss",
            topic_tag="debug_lint",
            app_category="ide_coding",
        ),
    )
    assert r2.consecutive_ignores == 2
    assert r2.effective_interval_seconds == 2400
    assert state["profile"].proactive_policy_state["topic_affinity"]["ide_coding"] <= -0.6  # type: ignore[index]

    # 重建新 executor 实例（模拟重启后状态持久化仍在），亲和度 <= -0.6 自动把 bubble_comment 降级为 react_only
    persisted_state = dict(state["profile"].proactive_policy_state)  # type: ignore[attr-defined]
    persisted_state["last_screen_triggered_at"] = None
    executor2, publisher2, state2 = _wire_state_machine_harness(
        monkeypatch,
        llm_client=llm,
        initial_policy_state=persisted_state,
    )
    accepted = await executor2.accept_proactive_observe(
        db=_FakeDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="cand_low_affinity",
        capture_session_id="11111111-1111-4111-8111-111111111111",
        source_name="VS Code",
        app_name="VS Code",
        captured_at=datetime.now(timezone.utc),
        width=320,
        height=180,
        current_image=_BytesUpload(_webp_bytes()),
        anchor_image=None,
        anchor_observation_id=None,
        local_diff_json=None,
        last_chat_activity_at=None,
        trace_id="trace_d_low_affinity",
    )
    assert accepted.status == "accepted"
    await executor2.wait_for_idle()

    assert state2["sent_plans"] == []
    assert state2["completed"][-1]["action"] == "react_only"  # type: ignore[index]
    assert publisher2.events[0][1] == "pet_reaction"

    # 正向 bubble_reply -> 清零连续忽略、恢复基准冷却 600s、触发 L2 记忆晋升
    recovered = await executor2.record_proactive_feedback(
        db=_FakeDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        payload=Live2DProactiveFeedbackRequest(
            interaction_id="int_3",
            signal_type="bubble_reply",
            topic_tag="debug_lint",
            app_category="ide_coding",
        ),
    )
    assert recovered.consecutive_ignores == 0
    assert recovered.effective_interval_seconds == 600
    assert state2["promoted_feedback_calls"] == [(2, 3)]


async def test_semantic_topic_duplicate_downgrades_bubble_comment_to_react_only(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    wm_store = create_screen_working_memory_store(redis_client=None)
    await wm_store.append_node(
        user_id=2,
        character_id=3,
        node=ScreenWorkingMemoryNode(
            ts=datetime.now(timezone.utc).isoformat(),
            observation_id="obs_prev",
            app_category="ide_coding",
            activity="coding",
            scene_summary="正在排查 TS2345 空值报错",
            topic_tag="debug_ts2345",
            action="bubble_comment",
            workstream_pattern="stuck_loop",
            visual_anchors=("TS2345",),
        ),
    )
    llm = _ControllableVLM(
        ScreenProactiveReply(
            action="bubble_comment",
            change_level="minor",
            activity="coding",
            app_category="ide_coding",
            topic_tag="debug_ts2345",
            workstream_pattern="stuck_loop",
            confidence=85,
            salience_score=76,
            scene_summary="还是在看 TS2345 空值报错",
            visual_evidence="依然是 TS2345",
            visual_anchors=["TS2345"],
            emotion="calm",
            micro_action="nod",
            bubble_text="TS2345 还没修完呀，加油哦",
            compact_text="TS2345 还在修呀",
            memory_draft="CONTACT_USER 继续排查 TS2345",
        )
    )
    executor, publisher, state = _wire_state_machine_harness(
        monkeypatch,
        llm_client=llm,
        working_memory_store=wm_store,
    )
    accepted = await executor.accept_proactive_observe(
        db=_FakeDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="cand_dup",
        capture_session_id="11111111-1111-4111-8111-111111111111",
        source_name="VS Code",
        app_name="VS Code",
        captured_at=datetime.now(timezone.utc),
        width=320,
        height=180,
        current_image=_BytesUpload(_webp_bytes()),
        anchor_image=None,
        anchor_observation_id=None,
        local_diff_json=None,
        last_chat_activity_at=None,
        trace_id="trace_sem_dup",
    )
    assert accepted.status == "accepted"
    await executor.wait_for_idle()

    assert state["sent_plans"] == []
    assert state["completed"][-1]["action"] == "react_only"  # type: ignore[index]
    assert publisher.events[0][1] == "pet_reaction"
