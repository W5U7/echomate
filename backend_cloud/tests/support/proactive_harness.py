"""Shared test harness helpers for screen proactive observe and proactive trigger unit tests."""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from io import BytesIO
from types import SimpleNamespace

import pytest
from PIL import Image

from app.character_config.public import default_reply_strategy_for_persist
from app.character_runtime.service import CharacterRuntimeService
from app.llm_gateway.contracts import StructuredLLMResponse
from app.llm_output.schemas import ScreenProactiveReply
from app.message.public import MessageSender
from app.message.sender import message_sender as message_sender_module
from app.screen_observation.public import create_screen_working_memory_store
from app.services import screen_proactive_observe_service as observe_module
from app.services.screen_proactive_observe_service import ProactiveObserveExecutor


def make_webp_bytes(color: tuple[int, int, int] = (30, 60, 90)) -> bytes:
    buf = BytesIO()
    Image.new("RGB", (320, 180), color).save(buf, format="WEBP")
    return buf.getvalue()


class BytesUpload:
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


class SpyBytesUpload(BytesUpload):
    def __init__(self, payload: bytes, *, content_type: str = "image/webp") -> None:
        super().__init__(payload, content_type=content_type)
        self.read_calls = 0

    async def read(self, size: int = -1) -> bytes:
        self.read_calls += 1
        return await super().read(size)


class FakePublisher:
    def __init__(self) -> None:
        self.events: list[tuple[int, str, dict[str, object]]] = []

    async def publish(self, user_id: int, *, event: str, data: dict[str, object]) -> None:
        self.events.append((user_id, event, data))


class TrackingTxDb:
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


class FakeVLMClient:
    def __init__(
        self,
        reply: ScreenProactiveReply,
        *,
        delay_seconds: float = 0.0,
        entered_event: asyncio.Event | None = None,
        release_event: asyncio.Event | None = None,
    ) -> None:
        self.reply = reply
        self.delay_seconds = delay_seconds
        self.entered_event = entered_event
        self.release_event = release_event
        self.calls: list[dict[str, object]] = []

    async def complete(self, messages, *, context, options=None):  # type: ignore[no-untyped-def]
        raise NotImplementedError

    async def complete_structured(self, messages, *, schema, context, options=None):  # type: ignore[no-untyped-def]
        self.calls.append({"messages": list(messages), "schema": schema, "purpose": context.purpose})
        if self.entered_event is not None:
            self.entered_event.set()
        if self.release_event is not None:
            await self.release_event.wait()
        if self.delay_seconds > 0:
            await asyncio.sleep(self.delay_seconds)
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


def make_live2d_strategy(
    *,
    interval_minutes: int = 10,
    probability: int = 100,
    screen_observation_enabled: bool = True,
) -> dict[str, object]:
    strategy = default_reply_strategy_for_persist()
    strategy["live2d"] = {
        **dict(strategy["live2d"]),  # type: ignore[arg-type]
        "proactive_frequency": {
            "mode": "custom",
            "interval_minutes": interval_minutes,
            "probability": probability,
        },
        "proactive_screen_observation": {
            "enabled": screen_observation_enabled,
        },
    }
    return strategy


def wire_real_message_sender_crud(
    monkeypatch: pytest.MonkeyPatch,
    *,
    conversation: SimpleNamespace,
) -> None:
    async def fake_find_by_key(**_kwargs: object) -> None:
        return None

    async def fake_lock_conv(**_kwargs: object) -> SimpleNamespace:
        return conversation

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

    monkeypatch.setattr(
        message_sender_module,
        "get_completed_merge_history_by_idempotency_key",
        fake_find_by_key,
    )
    monkeypatch.setattr(message_sender_module, "lock_conversation_for_update", fake_lock_conv)
    monkeypatch.setattr(message_sender_module, "get_next_turn_index", fake_next_turn)
    monkeypatch.setattr(message_sender_module, "create_merge_history", fake_create_mh)
    monkeypatch.setattr(message_sender_module, "create_message", fake_create_msg)


def wire_proactive_observe_harness(
    monkeypatch: pytest.MonkeyPatch,
    *,
    llm_client: FakeVLMClient,
    profile_state: dict[str, object] | None = None,
    chat_active: bool = False,
    chat_active_flag: list[bool] | None = None,
    screen_observation_enabled: bool = True,
    working_memory_store: object | None = None,
    publish_reply_sse: bool = True,
    stub_sender: bool = True,
    fail_on_create_message_flag: list[bool] | None = None,
) -> tuple[ProactiveObserveExecutor, FakePublisher, dict[str, object]]:
    publisher = FakePublisher()
    sender = MessageSender(publisher)
    strategy = make_live2d_strategy(screen_observation_enabled=screen_observation_enabled)
    chat_active_box = chat_active_flag if chat_active_flag is not None else [chat_active]
    fail_flag = fail_on_create_message_flag if fail_on_create_message_flag is not None else [False]
    created_dbs: list[TrackingTxDb] = []
    wm_store = working_memory_store or create_screen_working_memory_store(redis_client=None)
    state: dict[str, object] = {
        "chat_active": chat_active_box,
        "created_dbs": created_dbs,
        "sent_plans": [],
        "working_memory": wm_store,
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
        tx_db = TrackingTxDb(fail_on_create_message=fail_flag[0])
        created_dbs.append(tx_db)
        yield tx_db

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

    async def fake_chat_active(**_kwargs: object) -> bool:
        return chat_active_box[0]

    async def fake_cross_channel(**_kwargs: object) -> tuple[str, ...]:
        return ()

    async def fake_persist_reply_plan(**_kwargs: object) -> tuple[int, list[object]]:
        return 77, []

    async def fake_publish_reply_events(**kwargs: object) -> None:
        plan = kwargs["plan"]
        extra = kwargs.get("extra_event_fields") or {}
        state["sent_plans"].append({"plan": plan, "extra": extra})  # type: ignore[attr-defined]
        if publish_reply_sse:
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
    monkeypatch.setattr(observe_module, "_load_cross_channel_readonly_context", fake_cross_channel)
    if stub_sender:
        monkeypatch.setattr(sender, "persist_reply_plan", fake_persist_reply_plan)
        monkeypatch.setattr(sender, "publish_reply_events", fake_publish_reply_events)
    else:
        wire_real_message_sender_crud(monkeypatch, conversation=state["conversation"])  # type: ignore[arg-type]

    executor = ProactiveObserveExecutor(
        session_factory=session_factory,
        runtime_service=CharacterRuntimeService(llm_client=llm_client),
        message_sender=sender,
        memory_capture_dispatcher=None,
        working_memory_store=wm_store,  # type: ignore[arg-type]
    )
    return executor, publisher, state
