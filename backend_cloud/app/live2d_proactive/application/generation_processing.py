"""Live2D 主动消息持久化任务的回复生成与重复拦截用例。"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from dataclasses import dataclass, replace

from app.core.errors import NotFoundError
from app.crud.character import get_profile_by_character_id
from app.crud.conversation import (
    get_conversation_by_id,
    list_assistant_messages_by_merge_history_id,
)
from app.crud.merge_history import (
    build_live2d_proactive_idempotency_key,
    get_completed_merge_history_by_idempotency_key,
    list_completed_merge_histories_by_conversation,
)
from app.live2d_proactive.application._processing_ports import (
    AsyncSessionFactory,
    ChunkTimingResolver,
    MemoryCaptureDispatcherPort,
    MessageProcessorPort,
    MessageSenderPort,
    ReplyChunkerPort,
    ReplyGuardEvaluator,
)
from app.contracts.message import PendingMessageBatch, ProcessedReplyResult
from app.contracts.runtime import RuntimeReplyResult
from app.memory.screen_observation_capture import build_screen_observation_capture_text


@dataclass(frozen=True, slots=True)
class ProactiveProcessingResult:
    status: str
    merge_history_id: int | None = None
    skip_reason: str | None = None
    similarity: float = 0.0
    matched_merge_history_id: int | None = None


async def generate_claimed_live2d_proactive_reply(
    *,
    task_id: str,
    batch: PendingMessageBatch,
    session_factory: AsyncSessionFactory,
    processor: MessageProcessorPort,
    reply_guard_evaluator: ReplyGuardEvaluator,
    chunker: ReplyChunkerPort,
    sender: MessageSenderPort,
    chunk_timing_resolver: ChunkTimingResolver,
    lease_guard: Callable[[], Awaitable[None]],
    memory_capture_dispatcher: MemoryCaptureDispatcherPort | None = None,
) -> ProactiveProcessingResult:
    """Generate or recover one reply while leaving task transitions to the worker."""
    idempotency_key = build_live2d_proactive_idempotency_key(task_id=task_id)
    async with session_factory() as session:
        profile = await get_profile_by_character_id(
            db=session,
            character_id=batch.character_id,
        )
        reply_strategy = profile.reply_strategy if profile is not None else None
        timing = chunk_timing_resolver(reply_strategy)
        existing = await get_completed_merge_history_by_idempotency_key(
            db=session,
            conversation_id=batch.conversation_id,
            idempotency_key=idempotency_key,
        )
        if existing is not None:
            assistant_messages = await list_assistant_messages_by_merge_history_id(
                db=session,
                merge_history_id=existing.id,
            )
            await lease_guard()
            await sender.send_existing_reply(
                user_id=batch.user_id,
                character_id=batch.character_id,
                conversation_id=batch.conversation_id,
                request_ids=batch.request_ids,
                trace_id=batch.trace_id,
                merge_history_id=existing.id,
                assistant_messages=assistant_messages,
                timing=timing,
                source=batch.source,
                display_target=batch.display_target,
                trigger_type=batch.trigger_type,
                observation_id=batch.observation_id,
                companion_mode=batch.companion_mode,
            )
            return ProactiveProcessingResult(
                status="completed",
                merge_history_id=existing.id,
            )

        processed = await processor.process(batch, db=session)
        recent_histories = await list_completed_merge_histories_by_conversation(
            db=session,
            conversation_id=batch.conversation_id,
            limit=10,
        )
        suppression = reply_guard_evaluator(
            candidate_text=getattr(processed, "sanitized_reply_text", ""),
            recent_replies=[
                (int(item.id), item.assistant_content)
                for item in recent_histories
                if item.id is not None and item.assistant_content.strip()
            ],
        )
        if suppression.suppressed:
            return ProactiveProcessingResult(
                status="skipped",
                skip_reason=suppression.reason or "duplicate_content",
                similarity=suppression.similarity,
                matched_merge_history_id=suppression.matched_merge_history_id,
            )

        plan = chunker.build_plan(processed, timing=timing)
        conversation = await get_conversation_by_id(
            db=session,
            conversation_id=batch.conversation_id,
        )
        if conversation is None:
            raise NotFoundError(
                "Conversation not found",
                code="CONVERSATION_NOT_FOUND",
            )
        await lease_guard()
        merge_history_id, assistant_messages = await sender.send_reply_plan(
            db=session,
            conversation=conversation,
            plan=plan,
            source_user_message_ids=[],
            idempotency_key=idempotency_key,
        )
        dispatch_proactive_memory_capture(
            batch=batch,
            processed=processed,
            dispatcher=memory_capture_dispatcher,
        )
        return ProactiveProcessingResult(
            status="completed",
            merge_history_id=merge_history_id,
        )


def dispatch_proactive_memory_capture(
    *,
    batch: PendingMessageBatch,
    processed: ProcessedReplyResult,
    dispatcher: MemoryCaptureDispatcherPort | None,
) -> None:
    """新主动回复发送成功后异步触发记忆捕获，仅对含屏幕观察上下文的轮次派发。"""
    if dispatcher is None:
        return
    runtime_result = processed.runtime_result
    if not isinstance(runtime_result, RuntimeReplyResult):
        return
    if build_screen_observation_capture_text(batch) is None:
        return
    dispatcher.dispatch_turn(
        batch=batch,
        runtime_result=replace(
            runtime_result,
            visible_text=processed.sanitized_reply_text,
        ),
    )
