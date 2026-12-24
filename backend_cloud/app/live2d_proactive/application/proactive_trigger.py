"""Lightweight in-memory async proactive trigger executor for Live2D pet check-ins."""

from __future__ import annotations

import asyncio
from collections.abc import Callable
from contextlib import AbstractAsyncContextManager
from datetime import datetime, timezone
import logging
from uuid import uuid4

from sqlalchemy.ext.asyncio import AsyncSession

from app.character_config.public import resolve_live2d_model_id
from app.contracts.live2d import (
    Live2DProactiveSource,
    Live2DProactiveTriggerType,
)
from app.contracts.message import (
    InboundUserMessageCommand,
    PendingMessageBatch,
    ProactiveInteractionType,
    ProactiveRuntimeContext,
)
from app.contracts.species import get_species_ecosystem_spec
from app.core.errors import NotFoundError
from app.core.trace_ids import normalize_trace_id
from app.crud.character import assert_character_owned, get_profile_by_character_id
from app.crud.conversation import (
    LIVE2D_CONVERSATION_CHANNEL,
    get_conversation_by_id,
    get_or_create_conversation,
    lock_conversation_for_update,
)
from app.crud.merge_history import (
    build_live2d_proactive_idempotency_key,
    list_completed_merge_histories_by_conversation,
)
from app.db.database import AsyncSessionLocal
from app.live2d_proactive.application.execution_helpers import (
    ProactiveCandidateCache,
    ProactiveTaskPool,
    compress_live2d_history_if_configured,
    persist_reply_plan_in_tx,
    publish_reply_events_with_extra,
)
from app.live2d_proactive.application.results import ProactiveMessageAttemptResult
from app.live2d_proactive.application.runtime_config import resolve_live2d_proactive_frequency
from app.live2d_proactive.domain.policies import (
    Live2DProactiveDecider,
    normalize_candidate_id,
    resolve_next_check_after_seconds,
)
from app.live2d_proactive.domain.policy_state import (
    is_companion_sulking,
    normalize_policy_state,
    record_text_dispatch,
    resolve_latest_proactive_timestamp,
)
from app.live2d_proactive.domain.reply_guard import ProactiveReplyGuard
from app.memory.repository import MemoryRepository
from app.memory.screen_observation_capture import upsert_slime_stress_relief_memory
from app.message.public import (
    ConversationHistoryCompressor,
    MessageProcessor,
    MessageSender,
    ReplyChunker,
    resolve_chunk_timing,
)


logger = logging.getLogger(__name__)

_MAX_CANDIDATE_CACHE_SIZE = 512
_CANDIDATE_CACHE_TTL_SECONDS = 600.0
_DEFAULT_MAX_CONCURRENCY = 4
SessionFactory = Callable[[], AbstractAsyncContextManager[AsyncSession]]


class Live2DProactiveTriggerExecutor:
    """In-memory async trigger for timed/manual pet proactive messages.

    Replaces the persistent PostgreSQL task queue + polling worker with a
    lightweight detached `asyncio.create_task` flow and unified cooldown state.
    """

    def __init__(
        self,
        *,
        session_factory: SessionFactory = AsyncSessionLocal,
        processor: MessageProcessor | None = None,
        message_sender: MessageSender | None = None,
        history_compressor: ConversationHistoryCompressor | None = None,
        decider: Live2DProactiveDecider | None = None,
        reply_guard: ProactiveReplyGuard | None = None,
        chunker: ReplyChunker | None = None,
        max_concurrency: int = _DEFAULT_MAX_CONCURRENCY,
    ) -> None:
        self._session_factory = session_factory
        self._processor = processor
        self._message_sender = message_sender
        self._history_compressor = history_compressor
        self._decider = decider or Live2DProactiveDecider()
        self._reply_guard = reply_guard or ProactiveReplyGuard()
        self._chunker = chunker or ReplyChunker()
        self._task_pool = ProactiveTaskPool(max_concurrency=max_concurrency)
        self._inflight_owners: set[tuple[int, int]] = set()
        self._candidate_tasks: ProactiveCandidateCache[tuple[int, int, str], str] = (
            ProactiveCandidateCache(
                max_size=_MAX_CANDIDATE_CACHE_SIZE,
                ttl_seconds=_CANDIDATE_CACHE_TTL_SECONDS,
            )
        )
        self._last_triggered_at: dict[tuple[int, int], datetime] = {}

    @property
    def _tasks(self) -> set[asyncio.Task[None]]:
        return self._task_pool.tasks

    def configure(
        self,
        *,
        processor: MessageProcessor | None = None,
        message_sender: MessageSender | None = None,
        history_compressor: ConversationHistoryCompressor | None = None,
        session_factory: SessionFactory | None = None,
    ) -> None:
        if processor is not None:
            self._processor = processor
        if message_sender is not None:
            self._message_sender = message_sender
        if history_compressor is not None:
            self._history_compressor = history_compressor
        if session_factory is not None:
            self._session_factory = session_factory

    async def shutdown(self) -> None:
        await self._task_pool.shutdown(cancel_immediately=True)
        self._inflight_owners.clear()
        self._candidate_tasks.clear()
        self._last_triggered_at.clear()

    async def wait_for_idle(self, *, timeout_seconds: float = 10.0) -> None:
        await self._task_pool.wait_for_idle(timeout_seconds=timeout_seconds)

    async def trigger(
        self,
        *,
        db: AsyncSession,
        user_id: int,
        character_id: int,
        candidate_id: str | None = None,
        topic: str | None = None,
        trace_id: str | None = None,
        trigger_type: Live2DProactiveTriggerType = "schedule",
        source: Live2DProactiveSource = "system_nudge",
    ) -> ProactiveMessageAttemptResult:
        """Validate ownership/cooldown and dispatch background proactive reply generation."""
        await assert_character_owned(db=db, user_id=user_id, character_id=character_id)

        effective_candidate_id = normalize_candidate_id(candidate_id)
        dedup_key = (user_id, character_id, effective_candidate_id)
        existing_task_id = self._candidate_tasks.get(dedup_key)
        if existing_task_id is not None:
            return ProactiveMessageAttemptResult(task_id=existing_task_id, status="queued")

        owner_key = (user_id, character_id)
        if owner_key in self._inflight_owners:
            return ProactiveMessageAttemptResult(
                status="skipped",
                skip_reason="inflight_busy",
                retry_after_seconds=30,
                next_check_after_seconds=30,
            )

        profile = await get_profile_by_character_id(db=db, character_id=character_id)
        frequency_config = resolve_live2d_proactive_frequency(
            profile.reply_strategy if profile is not None else None
        )
        species_spec = get_species_ecosystem_spec(frequency_config.model_id)
        now = datetime.now(timezone.utc)
        policy_state = normalize_policy_state(
            profile.proactive_policy_state if profile is not None else None,
            base_interval_seconds=frequency_config.interval_seconds,
            default_daily_bubble_budget=species_spec.default_daily_bubble_budget,
            now=now,
        )
        cat_sulking = (
            frequency_config.model_id == "pixel-cat"
            and is_companion_sulking(policy_state, now=now)
        )
        last_proactive_at = resolve_latest_proactive_timestamp(
            policy_state,
            memory_last_at=self._last_triggered_at.get(owner_key),
        )
        effective_interval_seconds = int(policy_state["effective_interval_seconds"])  # type: ignore[arg-type]

        decision = self._decider.decide(
            trigger_type=trigger_type,
            source=source,
            frequency_config=frequency_config,
            last_frequency_attempt_at=last_proactive_at,
            effective_interval_seconds=effective_interval_seconds,
            now=now,
        )
        next_check_after_seconds = resolve_next_check_after_seconds(
            decision=decision,
            frequency_config=frequency_config,
            trigger_type=trigger_type,
            source=source,
            effective_interval_seconds=effective_interval_seconds,
        )
        if not decision.should_enqueue:
            return ProactiveMessageAttemptResult(
                status="skipped",
                skip_reason=decision.reason,
                retry_after_seconds=decision.retry_after_seconds,
                next_check_after_seconds=next_check_after_seconds,
            )

        try:
            conversation, created = await get_or_create_conversation(
                db=db,
                user_id=user_id,
                character_id=character_id,
                channel=LIVE2D_CONVERSATION_CHANNEL,
            )
            if created:
                await db.commit()
        except Exception:
            await db.rollback()
            raise

        effective_trace_id = normalize_trace_id(trace_id)
        task_id = uuid4().hex
        batch = _build_proactive_batch(
            user_id=user_id,
            character_id=character_id,
            conversation_id=int(conversation.id),
            request_id=task_id,
            trace_id=effective_trace_id,
            trigger_type=trigger_type,
            source=source,
            requested_topic=topic,
            now=now,
            cat_sulking=cat_sulking,
        )

        self._candidate_tasks.set(dedup_key, task_id)
        if trigger_type == "schedule":
            self._last_triggered_at[owner_key] = now

        if self._processor is not None and self._message_sender is not None:
            self._inflight_owners.add(owner_key)
            self._task_pool.spawn(
                self._execute_detached(
                    owner_key=owner_key,
                    task_id=task_id,
                    batch=batch,
                    base_interval_seconds=frequency_config.interval_seconds,
                    cat_sulking=cat_sulking,
                ),
                on_done=lambda t: self._on_task_done(t, owner_key),
            )

        return ProactiveMessageAttemptResult(
            task_id=task_id,
            status="queued",
            next_check_after_seconds=next_check_after_seconds,
        )

    def _on_task_done(self, task: asyncio.Task[None], owner_key: tuple[int, int]) -> None:
        self._inflight_owners.discard(owner_key)
        if task.cancelled():
            return
        exc = task.exception()
        if exc is not None:
            logger.error(
                "live2d proactive background task failed owner=%s",
                owner_key,
                exc_info=(type(exc), exc, exc.__traceback__),
            )

    async def _execute_detached(
        self,
        *,
        owner_key: tuple[int, int],
        task_id: str,
        batch: PendingMessageBatch,
        base_interval_seconds: int,
        cat_sulking: bool = False,
    ) -> None:
        processor = self._processor
        sender = self._message_sender
        if processor is None or sender is None:
            return
        async with self._task_pool.semaphore():
            try:
                await self._run_generation(
                    task_id=task_id,
                    batch=batch,
                    processor=processor,
                    sender=sender,
                    base_interval_seconds=base_interval_seconds,
                    cat_sulking=cat_sulking,
                )
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception(
                    "live2d proactive generation failed owner=%s task_id=%s trace_id=%s",
                    owner_key,
                    task_id,
                    batch.trace_id,
                )

    async def _run_generation(
        self,
        *,
        task_id: str,
        batch: PendingMessageBatch,
        processor: MessageProcessor,
        sender: MessageSender,
        base_interval_seconds: int,
        cat_sulking: bool = False,
    ) -> None:
        # 1) Short read transaction: load strategy + assemble prompt
        async with self._session_factory() as read_session:
            profile = await get_profile_by_character_id(
                db=read_session,
                character_id=batch.character_id,
            )
            reply_strategy = profile.reply_strategy if profile is not None else None
            model_id = resolve_live2d_model_id(reply_strategy)
            timing = resolve_chunk_timing(reply_strategy)
            prepared_prompt = await processor.prepare_turn(batch, db=read_session)

        # 2) Async LLM generation (0 DB connections held)
        processed = await processor.generate_turn(batch, prompt_assembly=prepared_prompt)
        plan = self._chunker.build_plan(processed, timing=timing)
        idempotency_key = build_live2d_proactive_idempotency_key(task_id=task_id)

        # 3) Short write transaction: lock conversation -> duplicate guard -> persist reply ->
        #    lock character_profiles & update policy timestamp (single atomic commit, matching
        #    the conversation -> character_profiles lock order used by ProactiveObserveExecutor)
        async with self._session_factory() as write_session:
            try:
                locked_conversation = await lock_conversation_for_update(
                    db=write_session,
                    conversation_id=batch.conversation_id,
                )
                recent_histories = await list_completed_merge_histories_by_conversation(
                    db=write_session,
                    conversation_id=batch.conversation_id,
                    limit=10,
                )
                suppression = self._reply_guard.evaluate(
                    candidate_text=getattr(processed, "sanitized_reply_text", ""),
                    recent_replies=[
                        (int(item.id), item.assistant_content)
                        for item in recent_histories
                        if item.id is not None and item.assistant_content.strip()
                    ],
                )
                if suppression.suppressed:
                    logger.info(
                        "live2d proactive reply suppressed duplicate conversation_id=%s similarity=%.3f",
                        batch.conversation_id,
                        suppression.similarity,
                    )
                    return

                conversation = locked_conversation or await get_conversation_by_id(
                    db=write_session,
                    conversation_id=batch.conversation_id,
                )
                if conversation is None:
                    raise NotFoundError("Conversation not found", code="CONVERSATION_NOT_FOUND")

                merge_history_id, assistant_messages = await persist_reply_plan_in_tx(
                    sender=sender,
                    db=write_session,
                    conversation=conversation,
                    plan=plan,
                    source_user_message_ids=[],
                    idempotency_key=idempotency_key,
                )

                if batch.trigger_type == "schedule":
                    profile_write = await get_profile_by_character_id(
                        db=write_session,
                        character_id=batch.character_id,
                        for_update=True,
                    )
                    if profile_write is not None:
                        write_now = datetime.now(timezone.utc)
                        if model_id == "pixel-cat" and is_companion_sulking(
                            profile_write.proactive_policy_state,
                            now=write_now,
                        ):
                            cat_sulking = True
                        species_budget = get_species_ecosystem_spec(model_id).default_daily_bubble_budget
                        profile_write.proactive_policy_state = record_text_dispatch(
                            profile_write.proactive_policy_state,
                            base_interval_seconds=base_interval_seconds,
                            default_daily_bubble_budget=species_budget,
                            now=write_now,
                        )

                requested_topic = (
                    batch.proactive_context.suggested_topic.strip()
                    if batch.proactive_context is not None
                    and isinstance(batch.proactive_context.suggested_topic, str)
                    else ""
                )
                if requested_topic == "slime_stress_bounce":
                    await upsert_slime_stress_relief_memory(
                        db=write_session,
                        repository=MemoryRepository(),
                        user_id=batch.user_id,
                        character_id=batch.character_id,
                        now=datetime.now(timezone.utc),
                    )

                await write_session.commit()
            except Exception:
                await write_session.rollback()
                raise

        # 4) 纯异步后置阶段（0 DB 连接）：保存 Prompt 报告、投递 SSE 并触发历史压缩
        interaction_id = f"int_{task_id[:16]}"
        full_reply_text = (getattr(processed, "sanitized_reply_text", "") or "").strip()
        if not full_reply_text:
            full_reply_text = "\n".join(
                content.strip()
                for message in assistant_messages
                if isinstance((content := getattr(message, "content", None)), str) and content.strip()
            ).strip()
        compact_reply_text = " ".join(full_reply_text.split())[:28] if full_reply_text else None
        species_spec = get_species_ecosystem_spec(model_id)
        raw_suggested_topic = (
            batch.proactive_context.suggested_topic.strip()
            if batch.proactive_context is not None
            and isinstance(batch.proactive_context.suggested_topic, str)
            else ""
        )
        topic_tag = (
            raw_suggested_topic[:64]
            if raw_suggested_topic
            else ("manual_proactive" if batch.trigger_type == "manual" else "periodic_checkin")
        )
        extra_event_fields: dict[str, object] = {
            "interaction_id": interaction_id,
            "bubble_text": full_reply_text[:240] if full_reply_text else None,
            "compact_text": compact_reply_text,
            "topic_tag": topic_tag,
        }
        if cat_sulking:
            extra_event_fields["mood_stance"] = "sulking"
        elif species_spec.preferred_proactive_micro_action != "none":
            extra_event_fields["micro_action"] = species_spec.preferred_proactive_micro_action

        await processor.save_prompt_report(batch, processed=processed)
        await publish_reply_events_with_extra(
            sender=sender,
            plan=plan,
            merge_history_id=merge_history_id,
            assistant_messages=assistant_messages,
            extra_event_fields=extra_event_fields,
        )
        await compress_live2d_history_if_configured(
            history_compressor=self._history_compressor,
            session_factory=self._session_factory,
            conversation_id=batch.conversation_id,
            character_id=batch.character_id,
            user_id=batch.user_id,
            trace_id=batch.trace_id,
        )


def _build_proactive_batch(
    *,
    user_id: int,
    character_id: int,
    conversation_id: int,
    request_id: str,
    trace_id: str,
    trigger_type: Live2DProactiveTriggerType,
    source: Live2DProactiveSource,
    requested_topic: str | None,
    now: datetime,
    cat_sulking: bool = False,
) -> PendingMessageBatch:
    interaction_type: ProactiveInteractionType = (
        "manual_topic" if trigger_type == "manual" else "periodic_checkin"
    )
    instruction = (
        "请围绕提供的可选话题，以当前角色身份发起一次简短互动。"
        if interaction_type == "manual_topic"
        else "请以当前角色身份发起一次自然、简短的桌宠陪伴互动。"
    )
    normalized_topic = requested_topic.strip()[:240] if isinstance(requested_topic, str) else ""
    constraints: list[str] = [
        "自然、轻量、不打扰。",
        "回复控制在 1 到 2 句。",
        "不要提到系统、后台任务或 prompt。",
    ]
    if cat_sulking:
        constraints.append(
            "当前正处于被连戳后的傲娇冷战期，请保持背身生闷气的简短嘴硬气话（例如“……别以为搭话我就原谅你了”），不要立刻热情软化。"
        )
    if normalized_topic == "dog_attention_beg":
        constraints.append(
            "用户刚刚回应了你在桌面的求关注跳跃，请用一句热情开心的元气迎宾问候回应。"
        )
    elif normalized_topic == "slime_stress_bounce":
        constraints.append(
            "用户刚刚连续揉捏、拍扁和抛掷你，把你弹得晕乎乎吐星星了；请用一句俏皮拟声（如啵唧/咕噜）的短句回应，顺便轻快关心对方压力消掉一点没。"
        )

    proactive_context = ProactiveRuntimeContext(
        source=source,
        trigger_type=trigger_type,
        display_target="live2d",
        companion_mode=True,
        interaction_type=interaction_type,
        observation_id=None,
        suggested_topic=normalized_topic or None,
        constraints=tuple(constraints),
    )
    command = InboundUserMessageCommand(
        user_id=user_id,
        character_id=character_id,
        conversation_id=conversation_id,
        user_message_id=None,
        raw_text=instruction,
        normalized_text=instruction,
        request_id=request_id,
        trace_id=trace_id,
        received_at=now,
    )
    return PendingMessageBatch(
        user_id=user_id,
        character_id=character_id,
        conversation_id=conversation_id,
        request_ids=[request_id],
        messages=[command],
        merged_text=instruction,
        window_started_at=now,
        window_closed_at=now,
        trace_id=trace_id,
        source=source,
        display_target="live2d",
        trigger_type=trigger_type,
        observation_id=None,
        companion_mode=True,
        proactive_context=proactive_context,
        turn_kind="proactive",
    )


live2d_proactive_executor = Live2DProactiveTriggerExecutor()


async def enqueue_live2d_proactive_message(
    *,
    db: AsyncSession,
    user_id: int,
    character_id: int,
    candidate_id: str | None = None,
    topic: str | None = None,
    trace_id: str | None = None,
    trigger_type: Live2DProactiveTriggerType = "schedule",
    source: Live2DProactiveSource = "system_nudge",
) -> ProactiveMessageAttemptResult:
    return await live2d_proactive_executor.trigger(
        db=db,
        user_id=user_id,
        character_id=character_id,
        candidate_id=candidate_id,
        topic=topic,
        trace_id=trace_id,
        trigger_type=trigger_type,
        source=source,
    )


__all__ = [
    "Live2DProactiveTriggerExecutor",
    "enqueue_live2d_proactive_message",
    "live2d_proactive_executor",
]
