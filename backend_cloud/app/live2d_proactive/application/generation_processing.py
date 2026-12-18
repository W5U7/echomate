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
    """Generate or recover one reply using strict short transactions (never nesting lease_guard)."""
    idempotency_key = build_live2d_proactive_idempotency_key(task_id=task_id)
    supports_short_processor = callable(getattr(processor, "prepare_turn", None)) and callable(
        getattr(processor, "generate_turn", None)
    )
    supports_short_sender = callable(getattr(sender, "persist_reply_plan", None)) and callable(
        getattr(sender, "publish_reply_events", None)
    )

    # 1) 短事务 A：读取策略、检查幂等与准备 Prompt 后立即释放数据库连接
    existing_recovery: tuple[int, list[object]] | None = None
    prepared_prompt: object | None = None
    async with session_factory() as read_session:
        profile = await get_profile_by_character_id(
            db=read_session,
            character_id=batch.character_id,
        )
        reply_strategy = profile.reply_strategy if profile is not None else None
        timing = chunk_timing_resolver(reply_strategy)
        existing = await get_completed_merge_history_by_idempotency_key(
            db=read_session,
            conversation_id=batch.conversation_id,
            idempotency_key=idempotency_key,
        )
        if existing is not None:
            assistant_messages = await list_assistant_messages_by_merge_history_id(
                db=read_session,
                merge_history_id=existing.id,
            )
            existing_recovery = (existing.id, assistant_messages)
        elif supports_short_processor:
            prepared_prompt = await processor.prepare_turn(batch, db=read_session)  # type: ignore[attr-defined]

    if existing_recovery is not None:
        existing_id, existing_messages = existing_recovery
        await lease_guard()
        await sender.send_existing_reply(
            user_id=batch.user_id,
            character_id=batch.character_id,
            conversation_id=batch.conversation_id,
            request_ids=batch.request_ids,
            trace_id=batch.trace_id,
            merge_history_id=existing_id,
            assistant_messages=existing_messages,  # type: ignore[arg-type]
            timing=timing,
            source=batch.source,
            display_target=batch.display_target,
            trigger_type=batch.trigger_type,
            observation_id=batch.observation_id,
            companion_mode=batch.companion_mode,
        )
        return ProactiveProcessingResult(status="completed", merge_history_id=existing_id)

    # 2) 纯异步 LLM 生成（不持有任何 DB 连接）
    if supports_short_processor:
        processed = await processor.generate_turn(batch, prompt_assembly=prepared_prompt)  # type: ignore[attr-defined]
    else:
        async with session_factory() as proc_session:
            processed = await processor.process(batch, db=proc_session)

    # 3) 租约校验（不嵌套在任何活跃 DB session 内，根除连接池借锁死锁）
    await lease_guard()

    # 4) 短事务 B：防重校验、落库 prompt report 与回复分片后提交并释放连接
    plan = chunker.build_plan(processed, timing=timing)
    async with session_factory() as write_session:
        recent_histories = await list_completed_merge_histories_by_conversation(
            db=write_session,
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

        if supports_short_processor:
            save_report = getattr(processor, "save_prompt_report", None)
            if callable(save_report):
                await save_report(batch, processed=processed, db=write_session)

        conversation = await get_conversation_by_id(
            db=write_session,
            conversation_id=batch.conversation_id,
        )
        if conversation is None:
            raise NotFoundError(
                "Conversation not found",
                code="CONVERSATION_NOT_FOUND",
            )
        if supports_short_sender:
            merge_history_id, assistant_messages = await sender.persist_reply_plan(  # type: ignore[attr-defined]
                db=write_session,
                conversation=conversation,
                plan=plan,
                source_user_message_ids=[],
                idempotency_key=idempotency_key,
            )
        else:
            merge_history_id, assistant_messages = await sender.send_reply_plan(
                db=write_session,
                conversation=conversation,
                plan=plan,
                source_user_message_ids=[],
                idempotency_key=idempotency_key,
            )

    # 5) 纯异步 SSE 投递（0 DB 连接）
    if supports_short_sender:
        await sender.publish_reply_events(  # type: ignore[attr-defined]
            plan=plan,
            merge_history_id=merge_history_id,
            assistant_messages=assistant_messages,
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
