"""用例 C：气泡点击续聊单写注入（reply_to_proactive_message_id）、单通道隔离与清空边界。"""

from __future__ import annotations

from datetime import datetime, timezone
from types import SimpleNamespace

import pytest

from app.contracts.message import WindowEnqueueResult
from app.conversation.application import _transaction as transaction
from app.conversation.application import history as history_module
from app.conversation.application import message_enqueue
from app.core.errors import NotFoundError, ValidationError
from app.db.database import import_models
from app.message.factory.inbound_factory import InboundMessageFactory
from app.message.processor import history_resolver as resolver_module
from app.message.processor.history_resolver import ConversationHistoryResolver
from app.models.chat import Conversation, MergeHistory, Message
from app.models.enums import MergeHistoryStatus, MessageSenderType


import_models()


class _FakeExecuteResult:
    def __init__(self, row: object | None = None, scalar: object | None = None) -> None:
        self._row = row
        self._scalar = scalar

    def first(self) -> object | None:
        return self._row

    def scalars(self) -> "_FakeExecuteResult":
        return self

    def scalar_one_or_none(self) -> object | None:
        return self._scalar


class _FakeDb:
    def __init__(self, *, rows: list[object | None]) -> None:
        self._rows = list(rows)
        self.commit_count = 0
        self.rollback_count = 0

    async def execute(self, stmt: object) -> _FakeExecuteResult:
        row = self._rows.pop(0) if self._rows else None
        return _FakeExecuteResult(row=row)

    async def commit(self) -> None:
        self.commit_count += 1

    async def rollback(self) -> None:
        self.rollback_count += 1


class _RecordingWindowCache:
    def __init__(self) -> None:
        self.commands: list[object] = []

    async def enqueue(self, command: object, *, window_seconds: int) -> WindowEnqueueResult:
        self.commands.append(command)
        return WindowEnqueueResult(queued_count=1, window_seconds=window_seconds)


async def test_proactive_handoff_single_write_ownership_and_channel_isolation(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    chat_conv = Conversation(id=101, user_id=1, character_id=10, channel="chat")
    live2d_conv = Conversation(id=102, user_id=1, character_id=10, channel="live2d")
    proactive_msg = Message(
        id=9001,
        conversation_id=live2d_conv.id,
        sender_type=MessageSenderType.ASSISTANT,
        content="那个 TS2345 看起来是漏了空值判断，要不要顺手加上？",
        message_group_type="assistant_full",
        merge_history_id=701,
        created_at=datetime(2026, 5, 24, 15, 0, tzinfo=timezone.utc),
    )

    chat_messages: list[Message] = []
    merge_histories_by_conv: dict[int, list[MergeHistory]] = {
        live2d_conv.id: [
            MergeHistory(
                id=701,
                conversation_id=live2d_conv.id,
                character_id=10,
                turn_index=1,
                source_user_message_ids=[],
                source_assistant_message_ids=[9001],
                merged_user_content="正在 VS Code 中排查 TS2345",
                assistant_content="那个 TS2345 看起来是漏了空值判断，要不要顺手加上？",
                assistant_chunks=["那个 TS2345 看起来是漏了空值判断，要不要顺手加上？"],
                request_ids=["cand_1"],
                source="proactive_screen_observation",
                turn_kind="proactive",
                status=MergeHistoryStatus.COMPLETED,
                created_at=datetime(2026, 5, 24, 15, 0, tzinfo=timezone.utc),
            ),
            MergeHistory(
                id=702,
                conversation_id=live2d_conv.id,
                character_id=10,
                turn_index=2,
                source_user_message_ids=[],
                source_assistant_message_ids=[9002],
                merged_user_content="浏览技术博客",
                assistant_content="这篇文档写得还挺清晰的呀",
                assistant_chunks=["这篇文档写得还挺清晰的呀"],
                request_ids=["cand_2"],
                source="proactive_screen_observation",
                turn_kind="proactive",
                status=MergeHistoryStatus.COMPLETED,
                created_at=datetime(2026, 5, 24, 15, 5, tzinfo=timezone.utc),
            ),
        ],
        chat_conv.id: [],
    }

    async def fake_get_owned_character(*, db: object, user_id: int, character_id: int) -> object:
        return SimpleNamespace(id=character_id, user_id=user_id)

    async def fake_get_or_create_conversation(
        *,
        db: object,
        user_id: int,
        character_id: int,
        channel: str,
    ) -> tuple[Conversation, bool]:
        assert channel == "chat"
        return chat_conv, False

    async def fake_get_profile(*, db: object, character_id: int) -> object:
        return SimpleNamespace(reply_strategy={})

    async def fake_create_message(
        *,
        db: object,
        conversation_id: int,
        sender_type: MessageSenderType,
        content: str,
        message_group_type: str,
    ) -> Message:
        msg = Message(
            id=1000 + len(chat_messages) + 1,
            conversation_id=conversation_id,
            sender_type=sender_type,
            content=content,
            message_group_type=message_group_type,
            created_at=datetime(2026, 5, 24, 15, 1, tzinfo=timezone.utc),
        )
        chat_messages.append(msg)
        return msg

    async def fake_get_obs(_db: object, *, user_id: int, observation_id: str) -> object | None:
        if user_id == 1 and observation_id == "obs_handoff_ts2345":
            return SimpleNamespace(
                character_id=10,
                app_name="VS Code",
                summary="正在 VS Code 中排查 TypeScript 类型报错 TS2345",
                visual_evidence="Problems 面板显示 Argument of type string | null",
            )
        return None

    async def fake_reload_conv(*, db: object, conversation_id: int) -> Conversation | None:
        return chat_conv if conversation_id == chat_conv.id else live2d_conv

    async def fake_list_completed(*, db: object, conversation_id: int, limit: int = 50) -> list[MergeHistory]:
        return list(merge_histories_by_conv.get(conversation_id, []))[-limit:]

    async def fake_get_conv_by_user_char(
        *,
        db: object,
        user_id: int,
        character_id: int,
        channel: str,
    ) -> Conversation | None:
        if channel == "chat":
            return chat_conv
        return live2d_conv

    async def fake_clear_conv_messages(*, db: object, conversation_id: int) -> tuple[int, int]:
        assert conversation_id == chat_conv.id
        deleted_msgs = len(chat_messages)
        deleted_mhs = len(merge_histories_by_conv[chat_conv.id])
        chat_messages.clear()
        merge_histories_by_conv[chat_conv.id].clear()
        chat_conv.last_message_content = None
        chat_conv.last_message_at = None
        return deleted_msgs, deleted_mhs

    monkeypatch.setattr(message_enqueue, "get_owned_character", fake_get_owned_character)
    monkeypatch.setattr(message_enqueue, "get_or_create_conversation", fake_get_or_create_conversation)
    monkeypatch.setattr(message_enqueue, "get_profile_by_character_id", fake_get_profile)
    monkeypatch.setattr(message_enqueue, "create_message", fake_create_message)
    monkeypatch.setattr(message_enqueue, "get_screen_observation_analysis", fake_get_obs)
    monkeypatch.setattr(transaction, "get_conversation_by_id", fake_reload_conv)
    monkeypatch.setattr(resolver_module, "list_completed_merge_histories_by_conversation", fake_list_completed)
    monkeypatch.setattr(history_module, "get_owned_character", fake_get_owned_character)
    monkeypatch.setattr(history_module, "get_conversation_by_user_character", fake_get_conv_by_user_char)
    monkeypatch.setattr(
        history_module,
        "clear_messages_and_merge_history_by_conversation",
        fake_clear_conv_messages,
    )

    cache = _RecordingWindowCache()

    # 1. 跨用户/非法引用校验 -> PROACTIVE_MESSAGE_NOT_FOUND
    db_missing = _FakeDb(rows=[None])
    with pytest.raises(NotFoundError) as exc_info:
        await message_enqueue.enqueue_user_message(
            db=db_missing,  # type: ignore[arg-type]
            user_id=2,
            character_id=10,
            raw_text="帮我看看",
            trace_id="trace_cross",
            message_factory=InboundMessageFactory(),
            window_cache=cache,  # type: ignore[arg-type]
            trace_id_normalizer=lambda v: v or "t",
            merge_window_resolver=lambda _: 0,
            reply_to_proactive_message_id=9001,
            observation_id="obs_handoff_ts2345",
        )
    assert exc_info.value.code == "PROACTIVE_MESSAGE_NOT_FOUND"

    # 2. 空白消息即使携带 reply_to_proactive_message_id 仍应命中 EMPTY_MESSAGE 校验
    db_empty = _FakeDb(rows=[])
    with pytest.raises(ValidationError) as empty_exc:
        await message_enqueue.enqueue_user_message(
            db=db_empty,  # type: ignore[arg-type]
            user_id=1,
            character_id=10,
            raw_text="   ",
            trace_id="trace_empty",
            message_factory=InboundMessageFactory(),
            window_cache=cache,  # type: ignore[arg-type]
            trace_id_normalizer=lambda v: v or "t",
            merge_window_resolver=lambda _: 0,
            reply_to_proactive_message_id=9001,
            observation_id="obs_handoff_ts2345",
        )
    assert empty_exc.value.code == "EMPTY_MESSAGE"

    # 3. 合法点击气泡续聊 -> 单写注入 chat 轮次（带桌宠气泡 + 视觉证据）
    db_ok = _FakeDb(rows=[(proactive_msg, live2d_conv)])
    queued = await message_enqueue.enqueue_user_message(
        db=db_ok,  # type: ignore[arg-type]
        user_id=1,
        character_id=10,
        raw_text="怎么修这个？",
        trace_id="trace_handoff_ok",
        message_factory=InboundMessageFactory(),
        window_cache=cache,  # type: ignore[arg-type]
        trace_id_normalizer=lambda v: v or "t",
        merge_window_resolver=lambda _: 0,
        reply_to_proactive_message_id=9001,
        observation_id="obs_handoff_ts2345",
    )
    assert "[引用桌宠刚才的屏幕提示" in queued.user_message.content
    assert "VS Code" in queued.user_message.content
    assert "TS2345" in queued.user_message.content
    assert "怎么修这个？" in queued.user_message.content
    assert queued.conversation.channel == "chat"

    # 4. 完成本轮 chat 后，ConversationHistoryResolver 单通道隔离：气泡仅出现 1 次且不含未点击气泡
    merge_histories_by_conv[chat_conv.id].append(
        MergeHistory(
            id=801,
            conversation_id=chat_conv.id,
            character_id=10,
            turn_index=1,
            source_user_message_ids=[queued.user_message.id],
            source_assistant_message_ids=[2001],
            merged_user_content=queued.user_message.content,
            assistant_content="可以先做 if (value !== null) 守卫再传入哦。",
            assistant_chunks=["可以先做 if (value !== null) 守卫再传入哦。"],
            request_ids=[queued.request_id],
            source="user_message",
            turn_kind="user",
            status=MergeHistoryStatus.COMPLETED,
            created_at=datetime(2026, 5, 24, 15, 1, tzinfo=timezone.utc),
        )
    )
    resolver = ConversationHistoryResolver(max_messages=20)
    chat_history = await resolver.resolve(db=db_ok, conversation_id=chat_conv.id)  # type: ignore[arg-type]
    assert len(chat_history) == 2
    joined = "\n".join(item.content for item in chat_history)
    assert joined.count("那个 TS2345 看起来是漏了空值判断") == 1
    assert "这篇文档写得还挺清晰的呀" not in joined

    # 5. DELETE .../messages 清空 chat 后历史为空，不复活任何 live2d 历史，且 live2d 通道不受影响
    clear_db = _FakeDb(rows=[])
    cleared = await history_module.clear_conversation_messages(
        db=clear_db,  # type: ignore[arg-type]
        user_id=1,
        character_id=10,
        channel="chat",
    )
    assert cleared.deleted_message_count == 1
    assert cleared.deleted_merge_history_count == 1
    assert await resolver.resolve(db=clear_db, conversation_id=chat_conv.id) == []  # type: ignore[arg-type]
    live2d_history = await resolver.resolve(db=clear_db, conversation_id=live2d_conv.id)  # type: ignore[arg-type]
    assert len(live2d_history) == 2
