from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.crud.conversation import (
    create_message,
    get_conversation_by_id,
    list_assistant_messages_by_merge_history_id,
    lock_conversation_for_update,
    update_conversation_last_message,
)
from app.crud.merge_history import (
    build_merge_history_idempotency_key,
    create_merge_history,
    get_completed_merge_history_by_idempotency_key,
    get_next_turn_index,
)
from app.contracts.message import ChunkTimingConfig, ReplyChunkPlan
from app.message.sender.payloads import (
    build_pet_reaction_payload,
    build_processing_payload,
    build_reply_chunk_payload,
    build_reply_done_payload,
)
from app.message.sender.publisher import SSEEventPublisher
from app.models.chat import Conversation, Message
from app.models.enums import MessageSenderType


class MessageSender:
    """负责把回复计划落库，并按分片节奏发布 SSE 事件。"""

    def __init__(self, publisher: SSEEventPublisher) -> None:
        """保存 SSE publisher，发送层只负责通过它发布事件。"""
        self._publisher = publisher

    @property
    def publisher(self) -> SSEEventPublisher:
        """返回发送回复事件时使用的 publisher，供组合根校验资源 identity。"""
        return self._publisher

    async def persist_reply_plan(
        self,
        *,
        db: AsyncSession,
        conversation: Conversation,
        plan: ReplyChunkPlan,
        source_user_message_ids: list[int],
        idempotency_key: str | None = None,
        commit: bool = True,
    ) -> tuple[int, list[Message]]:
        """在短事务内落库 assistant 分片消息（支持由调用方统一提交），不执行 SSE 推送与 sleep。"""
        effective_idempotency_key = idempotency_key or build_merge_history_idempotency_key(
            conversation_id=plan.conversation_id,
            source_user_message_ids=source_user_message_ids,
        )
        existing_merge_history = await get_completed_merge_history_by_idempotency_key(
            db=db,
            conversation_id=plan.conversation_id,
            idempotency_key=effective_idempotency_key,
        )
        if existing_merge_history is not None:
            assistant_messages = await list_assistant_messages_by_merge_history_id(
                db=db,
                merge_history_id=existing_merge_history.id,
            )
            return existing_merge_history.id, assistant_messages

        max_turn_alloc_attempts = 3
        merge_history = None
        assistant_messages: list[Message] = []
        active_conversation = conversation
        for attempt in range(max_turn_alloc_attempts):
            try:
                if commit:
                    merge_history, assistant_messages = await self._write_reply_plan_rows(
                        db=db,
                        conversation=conversation,
                        active_conversation=active_conversation,
                        plan=plan,
                        source_user_message_ids=source_user_message_ids,
                        idempotency_key=effective_idempotency_key,
                    )
                    await db.commit()
                else:
                    async with _optional_nested_transaction(db):
                        merge_history, assistant_messages = await self._write_reply_plan_rows(
                            db=db,
                            conversation=conversation,
                            active_conversation=active_conversation,
                            plan=plan,
                            source_user_message_ids=source_user_message_ids,
                            idempotency_key=effective_idempotency_key,
                        )
                        await _flush_if_supported(db)
                break
            except IntegrityError:
                if commit:
                    await db.rollback()
                existing_merge_history = await get_completed_merge_history_by_idempotency_key(
                    db=db,
                    conversation_id=plan.conversation_id,
                    idempotency_key=effective_idempotency_key,
                )
                if existing_merge_history is not None:
                    assistant_messages = await list_assistant_messages_by_merge_history_id(
                        db=db,
                        merge_history_id=existing_merge_history.id,
                    )
                    return existing_merge_history.id, assistant_messages
                if attempt + 1 >= max_turn_alloc_attempts:
                    raise
                if commit:
                    active_conversation = await _reload_conversation_or_raise(
                        db=db,
                        conversation_id=plan.conversation_id,
                    )

        assert merge_history is not None
        return merge_history.id, assistant_messages

    @staticmethod
    async def _write_reply_plan_rows(
        *,
        db: AsyncSession,
        conversation: Conversation,
        active_conversation: Conversation,
        plan: ReplyChunkPlan,
        source_user_message_ids: list[int],
        idempotency_key: str | None,
    ) -> tuple[object, list[Message]]:
        locked_conversation = await lock_conversation_for_update(
            db=db,
            conversation_id=plan.conversation_id,
        )
        target_conversation = locked_conversation or active_conversation
        turn_index = await get_next_turn_index(db=db, conversation_id=plan.conversation_id)
        merge_history = await create_merge_history(
            db=db,
            conversation_id=plan.conversation_id,
            character_id=plan.character_id,
            turn_index=turn_index,
            idempotency_key=idempotency_key,
            source_user_message_ids=source_user_message_ids,
            merged_user_content=plan.merged_user_content,
            assistant_content=plan.sanitized_reply_text,
            turn_kind=plan.turn_kind,
        )

        assistant_messages: list[Message] = []
        for chunk in plan.chunk_list:
            message = await create_message(
                db=db,
                conversation_id=plan.conversation_id,
                sender_type=MessageSenderType.ASSISTANT,
                content=chunk,
                emotion=plan.emotion,
                merge_history_id=merge_history.id,
            )
            assistant_messages.append(message)

        merge_history.assistant_content = plan.sanitized_reply_text
        update_conversation_last_message(
            target_conversation,
            plan.chunk_list[-1] if plan.chunk_list else "",
        )
        if target_conversation is not conversation:
            update_conversation_last_message(
                conversation,
                plan.chunk_list[-1] if plan.chunk_list else "",
            )
        return merge_history, assistant_messages

    async def publish_reply_events(
        self,
        *,
        plan: ReplyChunkPlan,
        merge_history_id: int,
        assistant_messages: list[Message],
        extra_event_fields: dict[str, object] | None = None,
    ) -> None:
        """纯异步发布 processing/reply_chunk/reply_done，不持有任何 DB 连接。"""
        await self._publish_reply_events(
            user_id=plan.user_id,
            character_id=plan.character_id,
            conversation_id=plan.conversation_id,
            request_ids=plan.request_ids,
            trace_id=plan.trace_id,
            merge_history_id=merge_history_id,
            assistant_messages=assistant_messages,
            timing=plan.timing,
            source=plan.source,
            display_target=plan.display_target,
            trigger_type=plan.trigger_type,
            observation_id=plan.observation_id,
            companion_mode=plan.companion_mode,
            extra_event_fields=extra_event_fields,
        )

    async def send_pet_reaction(
        self,
        *,
        user_id: int,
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
    ) -> None:
        """发布无气泡微表情动作事件，不写 merge_history/messages。"""
        await self._publisher.publish(
            user_id,
            event="pet_reaction",
            data=build_pet_reaction_payload(
                character_id=character_id,
                interaction_id=interaction_id,
                observation_id=observation_id,
                emotion=emotion,
                micro_action=micro_action,
                duration_ms=duration_ms,
                trace_id=trace_id,
                source=source,
                activity=activity,
                app_category=app_category,
            ),
        )

    async def send_existing_reply(
        self,
        *,
        user_id: int,
        character_id: int,
        conversation_id: int,
        request_ids: list[str],
        trace_id: str | None,
        merge_history_id: int,
        assistant_messages: list[Message],
        timing: ChunkTimingConfig | None = None,
        source: str = "user_message",
        display_target: str = "chat",
        trigger_type: str = "manual",
        observation_id: str | None = None,
        companion_mode: bool = False,
        extra_event_fields: dict[str, object] | None = None,
    ) -> tuple[int, list[Message]]:
        """遇到已完成 merge_history 时复用既有回复，只重新发布 SSE 事件。"""
        await self._publish_reply_events(
            user_id=user_id,
            character_id=character_id,
            conversation_id=conversation_id,
            request_ids=request_ids,
            trace_id=trace_id,
            merge_history_id=merge_history_id,
            assistant_messages=assistant_messages,
            timing=timing,
            source=source,
            display_target=display_target,
            trigger_type=trigger_type,
            observation_id=observation_id,
            companion_mode=companion_mode,
            extra_event_fields=extra_event_fields,
        )
        return merge_history_id, assistant_messages

    async def _publish_reply_events(
        self,
        *,
        user_id: int,
        character_id: int,
        conversation_id: int,
        request_ids: list[str],
        trace_id: str | None,
        merge_history_id: int,
        assistant_messages: list[Message],
        timing: ChunkTimingConfig | None,
        source: str,
        display_target: str,
        trigger_type: str,
        observation_id: str | None,
        companion_mode: bool,
        extra_event_fields: dict[str, object] | None = None,
    ) -> None:
        """按前端约定的事件顺序发布 processing、reply_chunk 和 reply_done。

        每个事件都携带展示目标；桌宠据此过滤 display_target=live2d。
        """
        request_id = _first_request_id(request_ids)
        await self._publisher.publish(
            user_id,
            event="processing",
            data=build_processing_payload(
                request_id=request_id,
                request_ids=request_ids,
                character_id=character_id,
                conversation_id=conversation_id,
                batch_count=1,
                trace_id=trace_id,
                source=source,
                display_target=display_target,
                trigger_type=trigger_type,
                observation_id=observation_id,
                companion_mode=companion_mode,
            ),
        )

        for index, message in enumerate(assistant_messages, start=1):
            chunk = message.content
            if index > 1:
                delay_seconds = self._resolve_delay_seconds(timing, chunk)
                if delay_seconds > 0:
                    await asyncio.sleep(delay_seconds)
            await self._publisher.publish(
                user_id,
                event="reply_chunk",
                data=build_reply_chunk_payload(
                    request_id=request_id,
                    request_ids=request_ids,
                    character_id=character_id,
                    conversation_id=conversation_id,
                    chunk_index=index,
                    chunk_total=len(assistant_messages),
                    chunk_text=chunk,
                    emotion=message.emotion,
                    source=source,
                    display_target=display_target,
                    trigger_type=trigger_type,
                    observation_id=observation_id,
                    companion_mode=companion_mode,
                    extra_fields=extra_event_fields,
                ),
            )

        await self._publisher.publish(
            user_id,
            event="reply_done",
            data=build_reply_done_payload(
                request_id=request_id,
                request_ids=request_ids,
                character_id=character_id,
                conversation_id=conversation_id,
                merge_history_id=merge_history_id,
                assistant_messages=assistant_messages,
                source=source,
                display_target=display_target,
                trigger_type=trigger_type,
                observation_id=observation_id,
                companion_mode=companion_mode,
                extra_fields=extra_event_fields,
            ),
        )

    @staticmethod
    def _resolve_delay_seconds(timing: ChunkTimingConfig | None, chunk_text: str) -> float:
        """根据分片长度和角色回复策略计算发送延迟。"""
        if timing is None:
            return 0.0
        raw_delay = len(chunk_text) * timing.seconds_per_char
        return max(timing.min_delay_seconds, min(timing.max_delay_seconds, raw_delay))


def _first_request_id(request_ids: list[str]) -> str:
    """读取本轮合并窗口的主 request_id。"""
    if not request_ids:
        raise ValueError("MessageSender requires at least one request_id")
    return request_ids[0]


@asynccontextmanager
async def _optional_nested_transaction(db: AsyncSession) -> AsyncIterator[None]:
    """Use a SAVEPOINT when available so IntegrityError retries never roll back caller state."""
    begin_nested = getattr(db, "begin_nested", None)
    if callable(begin_nested):
        async with begin_nested():
            yield
        return
    yield


async def _flush_if_supported(db: AsyncSession) -> None:
    flush = getattr(db, "flush", None)
    if callable(flush):
        await flush()


async def _reload_conversation_or_raise(*, db: AsyncSession, conversation_id: int) -> Conversation:
    """提交后重新读取会话，读取失败表示落库状态异常。"""
    conversation = await get_conversation_by_id(db=db, conversation_id=conversation_id)
    if conversation is None:
        raise AppError(
            "Conversation missing after commit",
            code="CONVERSATION_RELOAD_FAILED",
            details={"conversation_id": conversation_id},
            status_code=500,
        )
    return conversation
