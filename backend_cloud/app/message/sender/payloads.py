from __future__ import annotations

from datetime import datetime, timezone
from uuid import uuid4

from app.models.chat import Message
from app.models.enums import MessageSenderType

DEFAULT_EVENT_SOURCE = "user_message"
DEFAULT_DISPLAY_TARGET = "chat"
DEFAULT_TRIGGER_TYPE = "manual"


def _now_iso() -> str:
    """返回当前 UTC 时间的 ISO 字符串。"""
    return datetime.now(timezone.utc).isoformat()


def sender_type_to_int(sender_type: MessageSenderType) -> int:
    """把消息发送方枚举转换为前端历史兼容的数字编码。"""
    return 1 if sender_type == MessageSenderType.USER else 2


def serialize_message(message: Message) -> dict[str, object]:
    """序列化单条消息，保留分片、情绪和 merge history 关联字段。"""
    return {
        "id": message.id,
        "conversation_id": message.conversation_id,
        "sender_type": sender_type_to_int(message.sender_type),
        "content": message.content,
        "emotion": message.emotion,
        "merge_history_id": message.merge_history_id,
        "created_at": message.created_at.isoformat(),
    }


def build_delivery_metadata(
    *,
    source: str = DEFAULT_EVENT_SOURCE,
    display_target: str = DEFAULT_DISPLAY_TARGET,
    trigger_type: str = DEFAULT_TRIGGER_TYPE,
    observation_id: str | None = None,
    companion_mode: bool = False,
) -> dict[str, object]:
    """构造 SSE 投递元数据。

    主动消息依靠这些字段从通用聊天 SSE 中分流到 Live2D 桌宠，并把截图观察 ID
    和 companion_mode 一路带回前端。
    """
    return {
        "source": source,
        "display_target": display_target,
        "trigger_type": trigger_type,
        "observation_id": observation_id,
        "companion_mode": companion_mode,
    }


def build_processing_payload(
    *,
    request_id: str,
    request_ids: list[str],
    character_id: int,
    conversation_id: int,
    batch_count: int,
    trace_id: str | None,
    source: str = DEFAULT_EVENT_SOURCE,
    display_target: str = DEFAULT_DISPLAY_TARGET,
    trigger_type: str = DEFAULT_TRIGGER_TYPE,
    observation_id: str | None = None,
    companion_mode: bool = False,
) -> dict[str, object]:
    """构造模型回复开始处理时的 SSE payload。"""
    return {
        "event_id": f"evt_{uuid4().hex}",
        "request_id": request_id,
        "request_ids": request_ids,
        "character_id": character_id,
        "conversation_id": conversation_id,
        "batch_count": batch_count,
        "ts": _now_iso(),
        "trace_id": trace_id,
        **build_delivery_metadata(
            source=source,
            display_target=display_target,
            trigger_type=trigger_type,
            observation_id=observation_id,
            companion_mode=companion_mode,
        ),
    }


def build_reply_chunk_payload(
    *,
    request_id: str,
    request_ids: list[str],
    character_id: int,
    conversation_id: int,
    chunk_index: int,
    chunk_total: int,
    chunk_text: str,
    emotion: str | None = None,
    source: str = DEFAULT_EVENT_SOURCE,
    display_target: str = DEFAULT_DISPLAY_TARGET,
    trigger_type: str = DEFAULT_TRIGGER_TYPE,
    observation_id: str | None = None,
    companion_mode: bool = False,
    extra_fields: dict[str, object] | None = None,
) -> dict[str, object]:
    """构造单个回复分片的 SSE payload。"""
    payload: dict[str, object] = {
        "event_id": f"evt_{uuid4().hex}",
        "request_id": request_id,
        "request_ids": request_ids,
        "character_id": character_id,
        "conversation_id": conversation_id,
        "chunk_index": chunk_index,
        "chunk_total": chunk_total,
        "chunk_text": chunk_text,
        "emotion": emotion,
        "ts": _now_iso(),
        **build_delivery_metadata(
            source=source,
            display_target=display_target,
            trigger_type=trigger_type,
            observation_id=observation_id,
            companion_mode=companion_mode,
        ),
    }
    if extra_fields:
        payload.update(extra_fields)
    return payload


def build_reply_done_payload(
    *,
    request_id: str,
    request_ids: list[str],
    character_id: int,
    conversation_id: int,
    merge_history_id: int,
    assistant_messages: list[Message],
    source: str = DEFAULT_EVENT_SOURCE,
    display_target: str = DEFAULT_DISPLAY_TARGET,
    trigger_type: str = DEFAULT_TRIGGER_TYPE,
    observation_id: str | None = None,
    companion_mode: bool = False,
    extra_fields: dict[str, object] | None = None,
) -> dict[str, object]:
    """构造一轮回复全部分片发送完成后的 SSE payload。"""
    serialized_messages = [serialize_message(item) for item in assistant_messages]
    payload: dict[str, object] = {
        "event_id": f"evt_{uuid4().hex}",
        "request_id": request_id,
        "request_ids": request_ids,
        "character_id": character_id,
        "conversation_id": conversation_id,
        "ts": _now_iso(),
        "merge_history_id": merge_history_id,
        "assistant_message_ids": [item.id for item in assistant_messages],
        "assistant_messages": serialized_messages,
        **build_delivery_metadata(
            source=source,
            display_target=display_target,
            trigger_type=trigger_type,
            observation_id=observation_id,
            companion_mode=companion_mode,
        ),
    }
    if extra_fields:
        payload.update(extra_fields)
    return payload


def build_pet_reaction_payload(
    *,
    character_id: int,
    interaction_id: str,
    observation_id: str | None,
    emotion: str,
    micro_action: str,
    duration_ms: int = 2400,
    trace_id: str | None = None,
    source: str = "proactive_screen_observation",
    activity: str | None = None,
    app_category: str | None = None,
) -> dict[str, object]:
    """构造 react_only 无气泡微表情动作 SSE payload。"""
    payload: dict[str, object] = {
        "event_id": f"evt_{uuid4().hex}",
        "ts": _now_iso(),
        "character_id": character_id,
        "display_target": "live2d",
        "source": source,
        "trigger_type": "screen",
        "interaction_id": interaction_id,
        "observation_id": observation_id,
        "trace_id": trace_id,
        "emotion": emotion,
        "micro_action": micro_action,
        "duration_ms": duration_ms,
        "companion_mode": True,
    }
    if isinstance(activity, str) and activity.strip():
        payload["activity"] = activity.strip()[:48]
    if isinstance(app_category, str) and app_category.strip():
        payload["app_category"] = app_category.strip()[:48]
    return payload


def build_error_payload(
    *,
    request_id: str,
    request_ids: list[str],
    character_id: int,
    conversation_id: int,
    trace_id: str | None,
    message: str,
    source: str = DEFAULT_EVENT_SOURCE,
    display_target: str = DEFAULT_DISPLAY_TARGET,
    trigger_type: str = DEFAULT_TRIGGER_TYPE,
    observation_id: str | None = None,
    companion_mode: bool = False,
) -> dict[str, object]:
    """构造聊天或主动消息失败时推送给前端的 SSE error payload。"""
    return {
        "event_id": f"evt_{uuid4().hex}",
        "request_id": request_id,
        "request_ids": request_ids,
        "character_id": character_id,
        "conversation_id": conversation_id,
        "ts": _now_iso(),
        "trace_id": trace_id,
        "message": message,
        **build_delivery_metadata(
            source=source,
            display_target=display_target,
            trigger_type=trigger_type,
            observation_id=observation_id,
            companion_mode=companion_mode,
        ),
    }
