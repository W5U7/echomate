"""VLM-First 异步屏幕观察执行器与反馈策略服务（202 快返、生产零落盘、短事务分离）。"""

from __future__ import annotations

import asyncio
import base64
import json
import logging
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from time import perf_counter
from typing import Any
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.character_runtime.service import (
    CharacterRuntimeService,
    ScreenProactiveRuntimeInput,
)
from app.contracts.message import (
    InboundUserMessageCommand,
    PendingMessageBatch,
    ProactiveRuntimeContext,
    ReplyChunkPlan,
)
from app.contracts.runtime import (
    CharacterReplyContext,
    CharacterRuntimeState,
    RuntimeIntent,
    RuntimeReplyResult,
)
from app.core.config import settings
from app.core.errors import ValidationError
from app.core.trace_ids import normalize_trace_id
from app.crud.character import assert_character_owned, get_owned_character, get_profile_by_character_id
from app.crud.conversation import (
    DEFAULT_CONVERSATION_CHANNEL,
    LIVE2D_CONVERSATION_CHANNEL,
    get_conversation_by_id,
    get_conversation_by_user_character,
    get_or_create_conversation,
    list_messages_by_conversation,
    lock_conversation_for_update,
)
from app.crud.merge_history import (
    build_live2d_proactive_idempotency_key,
    list_completed_merge_histories_by_conversation,
)
from app.db.database import AsyncSessionLocal
from app.contracts.live2d import ProactiveFeedbackSignal
from app.live2d_proactive.public import (
    CHAT_ACTIVE_SUPPRESS_SECONDS,
    Live2DProactiveDecider,
    ProactiveReplyGuard,
    apply_feedback_signal,
    as_aware_utc,
    get_latest_live2d_frequency_task,
    is_daily_bubble_budget_exhausted,
    normalize_policy_state,
    record_screen_dispatch,
    resolve_live2d_proactive_frequency,
)
from app.memory.repository import MemoryRepository
from app.memory.retriever import MemoryRetriever
from app.memory.review_service import MemoryReviewService
from app.memory.screen_observation_capture import (
    SCREEN_OBSERVATION_EVENT_TYPE,
    normalize_screen_observation_statement,
    promote_daily_screen_observation_on_feedback,
)
from app.message.public import (
    MessageSender,
    ReplySanitizer,
    SSEEventPublisher,
)
from app.models.chat import Message
from app.models.enums import MessageSenderType
from app.runtime_observability.public import (
    create_llm_raw_output,
    create_prompt_assembly_report,
)
from app.schemas.chat_model import (
    Live2DProactiveFeedbackRequest,
    Live2DProactiveFeedbackResponse,
    Live2DProactiveObserveAcceptedResponse,
)
from app.screen_observation.contracts import (
    ScreenObservationUploadSource,
    ScreenWorkingMemoryNode,
    ScreenWorkingMemoryStore,
    ValidatedScreenImageBytes,
)
from app.screen_observation.public import (
    complete_direct_screen_observation_analysis,
    create_direct_screen_observation_analysis,
    create_screen_working_memory_store,
    fail_direct_screen_observation_analysis,
    format_working_memory_lines,
    is_semantic_topic_duplicate,
    recent_bubble_topic_tags,
    run_screen_observation_image_task,
    validate_capture_session_id,
    validate_captured_at,
    validate_screen_observation_bytes,
    validate_source_name,
)


logger = logging.getLogger(__name__)

SCREEN_OBSERVE_CURRENT_MAX_BYTES = 4 * 1024 * 1024
SCREEN_OBSERVE_ANCHOR_MAX_BYTES = 2 * 1024 * 1024
SCREEN_OBSERVE_LOCK_TTL_MS = 45_000
SCREEN_OBSERVE_MAX_CONCURRENCY = 8

_RELEASE_LOCK_LUA = """
if redis.call("get", KEYS[1]) == ARGV[1] then
    return redis.call("del", KEYS[1])
else
    return 0
end
"""


@dataclass(slots=True)
class _ParsedLocalDiff:
    dhash_fingerprint: str | None = None
    hash_similarity: float | None = None
    changed_pixel_ratio: float | None = None
    max_block_changed_ratio: float | None = None
    local_change_level: str | None = None
    local_suppressed_count: int = 0
    context_switched: bool = False
    dwell_ms: int = 0


@dataclass(slots=True)
class _PendingObservationJob:
    user_id: int
    character_id: int
    conversation_id: int
    observation_id: str
    candidate_id: str
    trace_id: str
    source_name: str | None
    app_name: str | None
    local_diff: _ParsedLocalDiff
    current_image: ValidatedScreenImageBytes
    anchor_image: ValidatedScreenImageBytes | None
    base_interval_seconds: int
    daily_bubble_budget_exhausted: bool
    lock_key: str
    lock_token: str


class _ObserveLeaseLockManager:
    """Redis 原子租约锁（带无 Redis / 单机环境进程内字典回退）。"""

    def __init__(self, *, redis_client: Any | None = None) -> None:
        self._redis = redis_client
        self._local_locks: dict[str, tuple[str, float]] = {}

    async def acquire(self, key: str, token: str, ttl_ms: int = SCREEN_OBSERVE_LOCK_TTL_MS) -> bool:
        if self._redis is not None:
            try:
                acquired = await self._redis.set(key, token, nx=True, px=ttl_ms)
                return bool(acquired)
            except Exception:
                logger.debug("screen_observe_redis_lock_fallback key=%s", key)

        now = perf_counter()
        existing = self._local_locks.get(key)
        if existing is not None and existing[1] > now:
            return False
        self._local_locks[key] = (token, now + ttl_ms / 1000.0)
        return True

    async def release(self, key: str, token: str) -> None:
        if self._redis is not None:
            try:
                await self._redis.eval(_RELEASE_LOCK_LUA, 1, key, token)
                return
            except Exception:
                logger.debug("screen_observe_redis_unlock_fallback key=%s", key)

        existing = self._local_locks.get(key)
        if existing is not None and existing[0] == token:
            self._local_locks.pop(key, None)


class ProactiveObserveExecutor:
    """进程内受控异步屏幕观察执行器（FastAPI lifespan 托管，脱离 HTTP 生命周期）。"""

    def __init__(
        self,
        *,
        session_factory: Callable[[], Any] = AsyncSessionLocal,
        runtime_service: CharacterRuntimeService | None = None,
        message_sender: MessageSender | None = None,
        memory_capture_dispatcher: Any | None = None,
        reply_guard: ProactiveReplyGuard | None = None,
        reply_sanitizer: ReplySanitizer | None = None,
        working_memory_store: ScreenWorkingMemoryStore | None = None,
        memory_retriever: MemoryRetriever | None = None,
        memory_repository: MemoryRepository | None = None,
        memory_review_service: MemoryReviewService | None = None,
        redis_client: Any | None = None,
        max_concurrency: int = SCREEN_OBSERVE_MAX_CONCURRENCY,
    ) -> None:
        self._session_factory = session_factory
        self._runtime_service = runtime_service
        self._message_sender = message_sender
        self._memory_capture_dispatcher = memory_capture_dispatcher
        self._reply_guard = reply_guard or ProactiveReplyGuard()
        self._reply_sanitizer = reply_sanitizer or ReplySanitizer()
        self._working_memory_store = working_memory_store or create_screen_working_memory_store(
            redis_client=redis_client
        )
        self._memory_repository = memory_repository or MemoryRepository()
        self._memory_retriever = memory_retriever or MemoryRetriever(
            repository=self._memory_repository,
            top_k=4,
        )
        self._memory_review_service = memory_review_service or MemoryReviewService(
            repository=self._memory_repository
        )
        self._redis = redis_client
        self._lock_manager = _ObserveLeaseLockManager(redis_client=redis_client)
        self._semaphore = asyncio.Semaphore(max(1, max_concurrency))
        self._tasks: set[asyncio.Task[None]] = set()
        self._seen_candidates: dict[tuple[int, int, str], str] = {}

    def configure(
        self,
        *,
        runtime_service: CharacterRuntimeService | None = None,
        message_sender: MessageSender | None = None,
        memory_capture_dispatcher: Any | None = None,
        working_memory_store: ScreenWorkingMemoryStore | None = None,
        redis_client: Any | None = None,
        session_factory: Callable[[], Any] | None = None,
    ) -> None:
        if runtime_service is not None:
            self._runtime_service = runtime_service
        if message_sender is not None:
            self._message_sender = message_sender
        if memory_capture_dispatcher is not None:
            self._memory_capture_dispatcher = memory_capture_dispatcher
        if working_memory_store is not None:
            self._working_memory_store = working_memory_store
        if redis_client is not None:
            self._redis = redis_client
            self._lock_manager = _ObserveLeaseLockManager(redis_client=redis_client)
            if working_memory_store is None:
                self._working_memory_store = create_screen_working_memory_store(
                    redis_client=redis_client
                )
        if session_factory is not None:
            self._session_factory = session_factory

    @property
    def working_memory_store(self) -> ScreenWorkingMemoryStore:
        return self._working_memory_store

    async def startup(self) -> None:
        if self._message_sender is None:
            self._message_sender = MessageSender(SSEEventPublisher())

    async def shutdown(self, *, timeout_seconds: float = 10.0) -> None:
        if not self._tasks:
            return
        pending = list(self._tasks)
        done, still_pending = await asyncio.wait(pending, timeout=timeout_seconds)
        for task in still_pending:
            task.cancel()
        if still_pending:
            await asyncio.gather(*still_pending, return_exceptions=True)
        for task in done:
            _ = task.exception() if not task.cancelled() else None

    async def wait_for_idle(self, *, timeout_seconds: float = 10.0) -> None:
        """供测试等待全部后台异步观察任务执行完毕。"""
        if not self._tasks:
            return
        await asyncio.wait(list(self._tasks), timeout=timeout_seconds)

    async def accept_proactive_observe(
        self,
        *,
        db: AsyncSession,
        user_id: int,
        character_id: int,
        trace_id: str | None,
        current_image: ScreenObservationUploadSource,
        anchor_image: ScreenObservationUploadSource | None = None,
        candidate_id: str | None = None,
        capture_session_id: str | None = None,
        source_name: str | None = None,
        app_name: str | None = None,
        captured_at: datetime | None = None,
        width: int | None = None,
        height: int | None = None,
        anchor_observation_id: str | None = None,
        local_diff_json: str | None = None,
        last_chat_activity_at: datetime | None = None,
    ) -> Live2DProactiveObserveAcceptedResponse:
        """<150ms 快速受理：前置鉴权/幂等/冷却/抑制/拿锁 → 通过后再纯内存解码图像 → 派生后台任务 → 返回 202。"""
        effective_trace_id = normalize_trace_id(trace_id)
        effective_candidate_id = _normalize_candidate_id(candidate_id)
        normalized_session_id = validate_capture_session_id(capture_session_id)
        safe_captured_at = validate_captured_at(captured_at)
        safe_source_name = validate_source_name(source_name)
        safe_app_name = _normalize_optional_label(app_name, 120)
        parsed_diff = _parse_local_diff_json(local_diff_json)

        # 1. 短事务前置鉴权、幂等、静默/免打扰、统一冷却、聊天活跃抑制与租约锁
        #    被拒绝的请求无需读取或解码任何图片字节
        character = await get_owned_character(db=db, user_id=user_id, character_id=character_id)
        candidate_key = (user_id, character_id, effective_candidate_id)
        existing_obs_id = await self._lookup_seen_candidate(candidate_key)
        if existing_obs_id is not None:
            return Live2DProactiveObserveAcceptedResponse(
                status="accepted",
                candidate_id=effective_candidate_id,
                observation_id=existing_obs_id,
                trace_id=effective_trace_id,
            )

        profile = getattr(character, "profile", None)
        if profile is None:
            profile = await get_profile_by_character_id(db=db, character_id=character_id)
        frequency_config = resolve_live2d_proactive_frequency(
            profile.reply_strategy if profile is not None else None
        )
        now = datetime.now(timezone.utc)
        if not frequency_config.enabled:
            return Live2DProactiveObserveAcceptedResponse(
                status="skipped_cooldown",
                candidate_id=effective_candidate_id,
                trace_id=effective_trace_id,
                skip_reason="proactive_silent",
            )

        if frequency_config.quiet_hours_enabled:
            quiet_retry_after = Live2DProactiveDecider.remaining_quiet_hours_seconds(
                now=now,
                start_hour=frequency_config.quiet_hours_start_hour,
                end_hour=frequency_config.quiet_hours_end_hour,
                timezone_offset_minutes=frequency_config.quiet_hours_timezone_offset_minutes,
            )
            if quiet_retry_after is not None:
                return Live2DProactiveObserveAcceptedResponse(
                    status="skipped_cooldown",
                    candidate_id=effective_candidate_id,
                    trace_id=effective_trace_id,
                    skip_reason="quiet_hours",
                    retry_after_seconds=quiet_retry_after,
                    next_check_after_seconds=quiet_retry_after,
                )

        policy_state = normalize_policy_state(
            getattr(profile, "proactive_policy_state", None),
            base_interval_seconds=frequency_config.interval_seconds,
            now=now,
        )
        effective_interval = int(policy_state["effective_interval_seconds"])  # type: ignore[arg-type]

        # 统一冷却基准：同时检查 proactive_policy_state.last_screen_triggered_at 与最新任务时间戳
        last_trigger_at = await _resolve_latest_cooldown_timestamp(
            db=db,
            user_id=user_id,
            character_id=character_id,
            policy_state=policy_state,
        )
        if last_trigger_at is not None:
            elapsed = (now - last_trigger_at).total_seconds()
            if 0 <= elapsed < effective_interval:
                retry_after = max(1, int(effective_interval - elapsed))
                return Live2DProactiveObserveAcceptedResponse(
                    status="skipped_cooldown",
                    candidate_id=effective_candidate_id,
                    trace_id=effective_trace_id,
                    skip_reason="frequency_cooldown",
                    retry_after_seconds=retry_after,
                    next_check_after_seconds=retry_after,
                )

        # 180s 主聊天活跃抑制（客户端上报时间 + 服务端 channel='chat' 真实用户发言时间）
        if await _is_main_chat_recently_active(
            db=db,
            user_id=user_id,
            character_id=character_id,
            now=now,
            client_last_chat_at=last_chat_activity_at,
        ):
            return Live2DProactiveObserveAcceptedResponse(
                status="skipped_cooldown",
                candidate_id=effective_candidate_id,
                trace_id=effective_trace_id,
                skip_reason="chat_active_suppressed",
                retry_after_seconds=CHAT_ACTIVE_SUPPRESS_SECONDS,
                next_check_after_seconds=CHAT_ACTIVE_SUPPRESS_SECONDS,
            )

        lock_key = f"lock:screen_obs:{user_id}:{character_id}"
        lock_token = uuid4().hex
        if not await self._lock_manager.acquire(lock_key, lock_token):
            return Live2DProactiveObserveAcceptedResponse(
                status="skipped_busy",
                candidate_id=effective_candidate_id,
                trace_id=effective_trace_id,
                skip_reason="observation_in_progress",
                retry_after_seconds=10,
                next_check_after_seconds=10,
            )

        observation_id = uuid4().hex
        try:
            # 2. 通过全部门禁后，在专用 2 并发线程池内做纯内存图像安全解码，生产与测试默认 0 磁盘写入
            validated_current = await validate_screen_observation_bytes(
                file=current_image,
                width=width,
                height=height,
                max_bytes=SCREEN_OBSERVE_CURRENT_MAX_BYTES,
            )
            validated_anchor: ValidatedScreenImageBytes | None = None
            if anchor_image is not None:
                validated_anchor = await validate_screen_observation_bytes(
                    file=anchor_image,
                    max_bytes=SCREEN_OBSERVE_ANCHOR_MAX_BYTES,
                )

            conversation, _ = await get_or_create_conversation(
                db=db,
                user_id=user_id,
                character_id=character_id,
                channel=LIVE2D_CONVERSATION_CHANNEL,
            )
            analysis_mode = "dual" if validated_anchor is not None else "single"
            await create_direct_screen_observation_analysis(
                db,
                observation_id=observation_id,
                trace_id=effective_trace_id,
                user_id=user_id,
                character_id=character_id,
                conversation_id=conversation.id,
                capture_session_id=normalized_session_id,
                content_type=validated_current.content_type,
                size=validated_current.size,
                width=validated_current.width,
                height=validated_current.height,
                source_name=None if settings.ENV == "production" else safe_source_name,
                app_name=None if settings.ENV == "production" else safe_app_name,
                captured_at=safe_captured_at,
                model_name=settings.QWEN_VL_MODEL,
                base_url=settings.QWEN_VL_BASE_URL,
                analysis_mode=analysis_mode,
                hash_similarity=parsed_diff.hash_similarity,
                changed_pixel_ratio=parsed_diff.changed_pixel_ratio,
                max_block_changed_ratio=parsed_diff.max_block_changed_ratio,
                local_suppressed_count=parsed_diff.local_suppressed_count,
                reference_observation_id=_normalize_optional_label(anchor_observation_id, 64),
            )
            await db.commit()
        except Exception:
            await db.rollback()
            await self._lock_manager.release(lock_key, lock_token)
            raise

        await self._remember_candidate(candidate_key, observation_id)
        job = _PendingObservationJob(
            user_id=user_id,
            character_id=character_id,
            conversation_id=conversation.id,
            observation_id=observation_id,
            candidate_id=effective_candidate_id,
            trace_id=effective_trace_id,
            source_name=safe_source_name,
            app_name=safe_app_name,
            local_diff=parsed_diff,
            current_image=validated_current,
            anchor_image=validated_anchor,
            base_interval_seconds=frequency_config.interval_seconds,
            daily_bubble_budget_exhausted=is_daily_bubble_budget_exhausted(policy_state),
            lock_key=lock_key,
            lock_token=lock_token,
        )
        self._spawn_job(job)

        return Live2DProactiveObserveAcceptedResponse(
            status="accepted",
            candidate_id=effective_candidate_id,
            observation_id=observation_id,
            trace_id=effective_trace_id,
            next_check_after_seconds=effective_interval,
        )

    async def record_proactive_feedback(
        self,
        *,
        db: AsyncSession,
        user_id: int,
        character_id: int,
        payload: Live2DProactiveFeedbackRequest,
    ) -> Live2DProactiveFeedbackResponse:
        """原子记录用户对桌宠主动交互的显式/隐式反馈并更新 AIMD 策略状态。"""
        await assert_character_owned(
            db=db,
            user_id=user_id,
            character_id=character_id,
        )
        profile = await get_profile_by_character_id(
            db=db,
            character_id=character_id,
            for_update=True,
        )
        frequency_config = resolve_live2d_proactive_frequency(
            profile.reply_strategy if profile is not None else None
        )
        now = datetime.now(timezone.utc)
        signal: ProactiveFeedbackSignal = payload.signal_type
        updated_state = apply_feedback_signal(
            getattr(profile, "proactive_policy_state", None),
            signal_type=signal,
            base_interval_seconds=frequency_config.interval_seconds,
            topic_tag=payload.topic_tag,
            app_category=payload.app_category,
            now=now,
        )
        if profile is not None:
            profile.proactive_policy_state = updated_state
            if signal in {"bubble_reply", "bubble_positive"}:
                await self._promote_daily_screen_memory_on_positive_feedback(
                    db=db,
                    user_id=user_id,
                    character_id=character_id,
                    now=now,
                )
            await db.commit()
        return Live2DProactiveFeedbackResponse(
            interaction_id=payload.interaction_id,
            signal_type=payload.signal_type,
            effective_interval_seconds=int(updated_state["effective_interval_seconds"]),  # type: ignore[arg-type]
            consecutive_ignores=int(updated_state["consecutive_ignores"]),  # type: ignore[arg-type]
            daily_bubble_used=int(updated_state["daily_bubble_used"]),  # type: ignore[arg-type]
            daily_bubble_budget=int(updated_state["daily_bubble_budget"]),  # type: ignore[arg-type]
        )

    def _spawn_job(self, job: _PendingObservationJob) -> None:
        task = asyncio.create_task(self._run_job_guarded(job))
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    async def _run_job_guarded(self, job: _PendingObservationJob) -> None:
        started_at = perf_counter()
        try:
            async with self._semaphore:
                await self._execute_job(job, started_at=started_at)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.exception(
                "screen_proactive_observe_failed trace_id=%s observation_id=%s error=%s",
                job.trace_id,
                job.observation_id,
                type(exc).__name__,
            )
            await self._record_job_failure(
                job=job,
                error_code=getattr(exc, "code", "SCREEN_PROACTIVE_OBSERVE_FAILED"),
                error_message=(
                    "Screen proactive observation failed"
                    if settings.ENV == "production"
                    else str(exc)
                ),
                latency_ms=_elapsed_ms(started_at),
            )
        finally:
            await self._lock_manager.release(job.lock_key, job.lock_token)

    async def _execute_job(self, job: _PendingObservationJob, *, started_at: float) -> None:
        if self._runtime_service is None:
            raise ValidationError(
                "CharacterRuntimeService is not configured on ProactiveObserveExecutor",
                code="PROACTIVE_EXECUTOR_NOT_CONFIGURED",
            )

        # 读取 L1 短期屏幕工作记忆窗口（Redis 为主，无 Redis 自动降级有界 LRU）
        working_memory_nodes = await self._working_memory_store.list_nodes(
            user_id=job.user_id,
            character_id=job.character_id,
        )
        working_memory_lines = format_working_memory_lines(working_memory_nodes, max_tokens=250)
        recent_topic_tags = recent_bubble_topic_tags(working_memory_nodes, limit=5)

        # 短事务 A：读取人设、跨通道只读摘要、L2/L3 长期记忆与策略偏好后立即释放数据库连接
        async with self._session_factory() as read_db:
            character = await get_owned_character(
                db=read_db,
                user_id=job.user_id,
                character_id=job.character_id,
            )
            profile = getattr(character, "profile", None)
            if profile is None:
                profile = await get_profile_by_character_id(
                    db=read_db,
                    character_id=job.character_id,
                )
            recent_histories = await list_completed_merge_histories_by_conversation(
                db=read_db,
                conversation_id=job.conversation_id,
                limit=10,
            )
            character_context = CharacterReplyContext(
                system_prompt=profile.system_prompt if profile else None,
                personality_traits=profile.personality_traits if profile else None,
                speaking_style=profile.speaking_style if profile else None,
            )
            character_name = character.name
            recent_replies: list[tuple[int, str]] = [
                (int(item.id), item.assistant_content)
                for item in recent_histories
                if item.id is not None and item.assistant_content and item.assistant_content.strip()
            ]
            policy_snapshot = normalize_policy_state(
                getattr(profile, "proactive_policy_state", None),
                base_interval_seconds=job.base_interval_seconds,
            )
            topic_affinity_map: dict[str, float] = dict(policy_snapshot.get("topic_affinity") or {})  # type: ignore[arg-type]
            cross_channel_recent_lines = await _load_cross_channel_readonly_context(
                db=read_db,
                user_id=job.user_id,
                character_id=job.character_id,
            )
            retrieved_memory_lines = await self._load_recalled_memories(
                db=read_db,
                job=job,
                working_memory_lines=working_memory_lines,
            )

        # 纯异步阶段：线程池编码内存 DataURL + 外部 VLM-First 多模态调用（不持有任何 DB 连接）
        current_data_url = await run_screen_observation_image_task(
            _encode_bytes_data_url,
            job.current_image.content,
            job.current_image.content_type,
        )
        anchor_data_url: str | None = None
        if job.anchor_image is not None:
            anchor_data_url = await run_screen_observation_image_task(
                _encode_bytes_data_url,
                job.anchor_image.content,
                job.anchor_image.content_type,
            )

        runtime_input = ScreenProactiveRuntimeInput(
            user_id=job.user_id,
            character_id=job.character_id,
            conversation_id=job.conversation_id,
            trace_id=job.trace_id,
            observation_id=job.observation_id,
            current_image_data_url=current_data_url,
            anchor_image_data_url=anchor_data_url,
            source_name=job.source_name,
            app_name=job.app_name,
            local_diff_summary=_format_local_diff_summary(job.local_diff),
            recent_proactive_replies=tuple(text for _, text in recent_replies[:6]),
            working_memory_lines=working_memory_lines,
            retrieved_memory_lines=retrieved_memory_lines,
            cross_channel_recent_lines=cross_channel_recent_lines,
            recent_topic_tags=recent_topic_tags,
            topic_affinity_hint=_format_affinity_hint(topic_affinity_map),
            character_context=character_context,
            character_name=character_name,
            daily_bubble_budget_exhausted=job.daily_bubble_budget_exhausted,
        )
        runtime_result = await self._runtime_service.observe_screen(runtime_input)
        reply = runtime_result.reply

        # 二阶安全洗净、偏好门控与前置语义/字面防重
        action = reply.action
        sanitized_bubble = (
            self._reply_sanitizer.sanitize_screen_proactive_text(reply.bubble_text)[:45]
            if reply.bubble_text
            else None
        )
        sanitized_compact = (
            self._reply_sanitizer.sanitize_screen_proactive_text(reply.compact_text)[:28]
            if reply.compact_text
            else None
        )
        sanitized_summary = (
            self._reply_sanitizer.sanitize_screen_proactive_text(reply.scene_summary)[:240]
            if reply.scene_summary
            else ""
        )
        sanitized_evidence = (
            self._reply_sanitizer.sanitize_screen_proactive_text(reply.visual_evidence)[:240]
            if reply.visual_evidence
            else None
        )
        sanitized_memory_draft = (
            normalize_screen_observation_statement(
                self._reply_sanitizer.sanitize_screen_proactive_text(reply.memory_draft)
            )
            if reply.memory_draft
            else normalize_screen_observation_statement(sanitized_summary)
        )

        effective_skip_reason: str | None = reply.skip_reason
        if action == "bubble_comment":
            # 场景亲和度 <= -0.6 时自动降级为 react_only，减少负向场景打扰
            affinity_score = _resolve_topic_affinity_score(
                topic_affinity_map,
                topic_tag=reply.topic_tag,
                app_category=reply.app_category,
            )
            if affinity_score <= -0.6:
                action = "react_only"
                effective_skip_reason = "low_topic_affinity"
                sanitized_bubble = None
                sanitized_compact = None
            elif is_semantic_topic_duplicate(
                topic_tag=reply.topic_tag,
                scene_summary=sanitized_summary,
                visual_anchors=reply.visual_anchors,
                recent_nodes=working_memory_nodes,
            ):
                action = "react_only"
                effective_skip_reason = "semantic_topic_duplicate"
                sanitized_bubble = None
                sanitized_compact = None
            else:
                if not sanitized_bubble and sanitized_compact:
                    sanitized_bubble = sanitized_compact
                if not sanitized_compact and sanitized_bubble:
                    sanitized_compact = sanitized_bubble[:28]
                if not sanitized_bubble:
                    action = "silent"
                    effective_skip_reason = "sanitized_empty"
                else:
                    guard_decision = self._reply_guard.evaluate(
                        candidate_text=sanitized_bubble,
                        recent_replies=recent_replies,
                    )
                    if guard_decision.suppressed:
                        action = "silent"
                        effective_skip_reason = "duplicate_content"
                        sanitized_bubble = None
                        sanitized_compact = None

        interaction_id = f"int_{uuid4().hex[:16]}"
        sender = self._message_sender or MessageSender(SSEEventPublisher())
        bubble_plan: ReplyChunkPlan | None = None
        bubble_persisted: tuple[int, list[Message]] | None = None
        bubble_extra_fields: dict[str, object] | None = None

        # 短事务 B：统一锁 character_profiles FOR UPDATE（与反馈路径对齐防并发丢失更新）+ 落库后立即释放连接
        async with self._session_factory() as write_db:
            now = datetime.now(timezone.utc)
            await lock_conversation_for_update(
                db=write_db,
                conversation_id=job.conversation_id,
            )
            profile = await get_profile_by_character_id(
                db=write_db,
                character_id=job.character_id,
                for_update=True,
            )
            if action != "silent" and await _is_main_chat_recently_active(
                db=write_db,
                user_id=job.user_id,
                character_id=job.character_id,
                now=now,
                client_last_chat_at=None,
            ):
                action = "silent"
                effective_skip_reason = "chat_active_suppressed"
                sanitized_bubble = None
                sanitized_compact = None

            retain_diagnostics = settings.ENV != "production"
            debug_response_json = (
                dict(runtime_result.response_metadata) if retain_diagnostics else {}
            )
            if retain_diagnostics and effective_skip_reason:
                debug_response_json["skip_reason"] = effective_skip_reason
            await complete_direct_screen_observation_analysis(
                write_db,
                observation_id=job.observation_id,
                user_id=job.user_id,
                character_id=job.character_id,
                model_name=runtime_result.prompt_report.model_name or settings.QWEN_VL_MODEL,
                base_url=settings.QWEN_VL_BASE_URL,
                request_json=(
                    {"messages": runtime_result.prompt_report.prompt_messages}
                    if retain_diagnostics
                    else {}
                ),
                response_json=debug_response_json,
                raw_text=runtime_result.raw_output_text if retain_diagnostics else "",
                parsed_json=runtime_result.parsed_json if retain_diagnostics else None,
                summary=sanitized_summary or None,
                activity=reply.activity,
                confidence=reply.confidence,
                change_level=reply.change_level,
                action=action,
                visual_evidence=sanitized_evidence,
                compact_text=sanitized_compact,
                topic_tag=reply.topic_tag,
                app_category=reply.app_category,
                analysis_mode=runtime_result.analysis_mode,
                latency_ms=_elapsed_ms(started_at),
            )
            if profile is not None:
                profile.proactive_policy_state = record_screen_dispatch(
                    getattr(profile, "proactive_policy_state", None),
                    action=action,
                    base_interval_seconds=job.base_interval_seconds,
                    now=now,
                )
            if retain_diagnostics:
                usage_meta = runtime_result.response_metadata.get("usage_metadata")
                output_tokens = (
                    usage_meta.get("output_tokens")
                    if isinstance(usage_meta, dict)
                    and isinstance(usage_meta.get("output_tokens"), int)
                    and not isinstance(usage_meta.get("output_tokens"), bool)
                    else None
                )
                await create_prompt_assembly_report(
                    write_db,
                    report=runtime_result.prompt_report,
                    total_output_tokens=output_tokens,
                )
                await create_llm_raw_output(
                    write_db,
                    trace_id=job.trace_id,
                    user_id=job.user_id,
                    character_id=job.character_id,
                    conversation_id=job.conversation_id,
                    raw_text=runtime_result.raw_output_text,
                    parsed_json=runtime_result.parsed_json,
                    visible_text=sanitized_bubble or "",
                    response_type=runtime_result.response_type,
                    response_metadata=runtime_result.response_metadata,
                    additional_kwargs=runtime_result.additional_kwargs,
                )
            await write_db.commit()

            if action == "bubble_comment" and sanitized_bubble:
                conversation = await get_conversation_by_id(
                    db=write_db,
                    conversation_id=job.conversation_id,
                )
                if conversation is not None:
                    bubble_plan = ReplyChunkPlan(
                        user_id=job.user_id,
                        character_id=job.character_id,
                        conversation_id=job.conversation_id,
                        merged_user_content=sanitized_summary or "屏幕观察主动互动",
                        full_reply_text=sanitized_bubble,
                        sanitized_reply_text=sanitized_bubble,
                        emotion=reply.emotion,
                        chunk_list=[sanitized_bubble],
                        chunk_count=1,
                        chunk_strategy="single",
                        timing=None,
                        request_ids=[job.candidate_id],
                        trace_id=job.trace_id,
                        source="proactive_screen_observation",
                        display_target="live2d",
                        trigger_type="screen",
                        observation_id=job.observation_id,
                        companion_mode=True,
                        turn_kind="proactive",
                    )
                    bubble_extra_fields = {
                        "interaction_id": interaction_id,
                        "compact_text": sanitized_compact or sanitized_bubble[:28],
                        "bubble_text": sanitized_bubble,
                        "topic_tag": reply.topic_tag,
                        "app_category": reply.app_category,
                        "micro_action": reply.micro_action,
                        "visual_evidence": sanitized_evidence,
                    }
                    idempotency_key = build_live2d_proactive_idempotency_key(
                        task_id=f"obs_{job.observation_id}"
                    )
                    bubble_persisted = await sender.persist_reply_plan(
                        db=write_db,
                        conversation=conversation,
                        plan=bubble_plan,
                        source_user_message_ids=[],
                        idempotency_key=idempotency_key,
                    )

        # 纯异步后置阶段（已退出 write_db，0 DB 连接）：写入 L1 Redis 工作记忆并投递 SSE
        await self._working_memory_store.append_node(
            user_id=job.user_id,
            character_id=job.character_id,
            node=ScreenWorkingMemoryNode(
                ts=now.isoformat(),
                observation_id=job.observation_id,
                app_category=reply.app_category or "other",
                activity=reply.activity or "unknown",
                scene_summary=sanitized_summary or reply.activity or "屏幕观察",
                topic_tag=reply.topic_tag,
                action=action,
                workstream_pattern=reply.workstream_pattern or "unknown",
                visual_anchors=tuple(
                    self._reply_sanitizer.sanitize_screen_proactive_text(a)[:64]
                    for a in reply.visual_anchors
                    if a and self._reply_sanitizer.sanitize_screen_proactive_text(a)
                ),
            ),
        )

        if action == "react_only":
            await sender.send_pet_reaction(
                user_id=job.user_id,
                character_id=job.character_id,
                interaction_id=interaction_id,
                observation_id=job.observation_id,
                emotion=reply.emotion,
                micro_action=reply.micro_action,
                duration_ms=2400,
                trace_id=job.trace_id,
            )
        elif bubble_plan is not None and bubble_persisted is not None:
            merge_history_id, assistant_messages = bubble_persisted
            await sender.publish_reply_events(
                plan=bubble_plan,
                merge_history_id=merge_history_id,
                assistant_messages=assistant_messages,
                extra_event_fields=bubble_extra_fields,
            )

        # L2 屏幕记忆闭环：气泡互动必沉淀；非气泡仅在画面存在实质变化且高置信度时沉淀，
        # 避免 silent/unchanged 帧因默认 confidence=70 触发无意义的后台 DeepSeek 抽取
        should_capture_memory = action == "bubble_comment" or (
            reply.change_level != "unchanged"
            and reply.confidence >= 70
            and (
                action == "react_only"
                or (reply.change_level in {"initial", "major"} and bool(reply.memory_draft))
            )
        )
        if (
            self._memory_capture_dispatcher is not None
            and (sanitized_memory_draft or sanitized_summary)
            and should_capture_memory
        ):
            self._dispatch_memory(
                job=job,
                summary=sanitized_memory_draft or sanitized_summary,
                activity=reply.activity,
                change_summary=sanitized_evidence,
                visible_text=sanitized_bubble or "",
                emotion=reply.emotion,
                runtime_result=runtime_result,
            )

    def _dispatch_memory(
        self,
        *,
        job: _PendingObservationJob,
        summary: str,
        activity: str,
        change_summary: str | None,
        visible_text: str,
        emotion: str,
        runtime_result: Any,
    ) -> None:
        now = datetime.now(timezone.utc)
        command = InboundUserMessageCommand(
            user_id=job.user_id,
            character_id=job.character_id,
            conversation_id=job.conversation_id,
            user_message_id=None,
            raw_text=summary or "屏幕观察",
            normalized_text=summary or "屏幕观察",
            request_id=job.candidate_id,
            trace_id=job.trace_id,
            received_at=now,
        )
        batch = PendingMessageBatch(
            user_id=job.user_id,
            character_id=job.character_id,
            conversation_id=job.conversation_id,
            request_ids=[job.candidate_id],
            messages=[command],
            merged_text=summary or "屏幕观察",
            window_started_at=now,
            window_closed_at=now,
            trace_id=job.trace_id,
            source="proactive_screen_observation",
            display_target="live2d",
            trigger_type="screen",
            observation_id=job.observation_id,
            companion_mode=True,
            proactive_context=ProactiveRuntimeContext(
                source="proactive_screen_observation",
                trigger_type="screen",
                display_target="live2d",
                companion_mode=True,
                interaction_type="screen_comment",
                observation_id=job.observation_id,
                screen_summary=summary or None,
                screen_activity=activity,
                screen_change_summary=change_summary,
            ),
            turn_kind="proactive",
        )
        self._memory_capture_dispatcher.dispatch_turn(
            batch=batch,
            runtime_result=RuntimeReplyResult(
                raw_output_text=runtime_result.raw_output_text,
                visible_text=visible_text,
                emotion=emotion,
                parsed_json=runtime_result.parsed_json,
                prompt_report=runtime_result.prompt_report,
                response_type=runtime_result.response_type,
                response_metadata=runtime_result.response_metadata,
                additional_kwargs=runtime_result.additional_kwargs,
            ),
        )

    async def _record_job_failure(
        self,
        *,
        job: _PendingObservationJob,
        error_code: str,
        error_message: str,
        latency_ms: int,
    ) -> None:
        try:
            async with self._session_factory() as db:
                await fail_direct_screen_observation_analysis(
                    db,
                    observation_id=job.observation_id,
                    user_id=job.user_id,
                    character_id=job.character_id,
                    error_code=error_code,
                    error_message=error_message,
                    latency_ms=latency_ms,
                )
                await db.commit()
        except Exception:
            logger.exception("screen_proactive_observe_failure_persist_failed")

    async def _lookup_seen_candidate(self, key: tuple[int, int, str]) -> str | None:
        local = self._seen_candidates.get(key)
        if local is not None:
            return local
        if self._redis is None:
            return None
        try:
            cached = await self._redis.get(f"proactive_observe:candidate:{key[0]}:{key[1]}:{key[2]}")
            if isinstance(cached, bytes):
                return cached.decode("utf-8")
            return str(cached) if cached else None
        except Exception:
            return None

    async def _remember_candidate(self, key: tuple[int, int, str], observation_id: str) -> None:
        if len(self._seen_candidates) >= 512:
            oldest = next(iter(self._seen_candidates))
            self._seen_candidates.pop(oldest, None)
        self._seen_candidates[key] = observation_id
        if self._redis is not None:
            try:
                await self._redis.set(
                    f"proactive_observe:candidate:{key[0]}:{key[1]}:{key[2]}",
                    observation_id,
                    nx=True,
                    ex=600,
                )
            except Exception:
                logger.warning("screen_proactive_observe_candidate_redis_cache_failed", exc_info=True)

    async def _load_recalled_memories(
        self,
        *,
        db: AsyncSession,
        job: _PendingObservationJob,
        working_memory_lines: tuple[str, ...],
    ) -> tuple[str, ...]:
        """按屏幕上下文查询 ACTIVE 长期记忆（含已激活屏幕纪要），供 VLM 双路回流参考。"""
        if not hasattr(db, "execute"):
            return ()
        query_parts = [
            job.app_name or "",
            job.source_name or "",
            working_memory_lines[-1] if working_memory_lines else "",
        ]
        retrieval_query = " ".join(part.strip() for part in query_parts if part and part.strip())
        if not retrieval_query:
            return ()
        state = CharacterRuntimeState(
            user_id=job.user_id,
            character_id=job.character_id,
            conversation_id=job.conversation_id,
            current_user_message="",
            current_message_time=None,
            trace_id=job.trace_id,
            turn_kind="proactive",
            retrieval_query=retrieval_query,
        )
        result = await self._memory_retriever.retrieve(
            db,
            state=state,
            intent=RuntimeIntent(needs_memory=True, needs_lorebook=False),
            include_summary=False,
        )
        lines: list[str] = []
        for item in result.memories[:4]:
            content = " ".join(item.content.split()).strip()
            if not content:
                continue
            if (
                item.memory_type == "relationship_event"
                and getattr(item.source, "event_type", None) == SCREEN_OBSERVATION_EVENT_TYPE
            ):
                lines.append(f"[过往屏幕纪要（系统曾观察到，非用户口述）] {content}")
            elif item.memory_type == "user_profile_fact":
                lines.append(f"[用户画像] {content}")
            else:
                lines.append(f"[{item.memory_type}] {content}")
        return tuple(lines)

    async def _promote_daily_screen_memory_on_positive_feedback(
        self,
        *,
        db: AsyncSession,
        user_id: int,
        character_id: int,
        now: datetime,
    ) -> None:
        """用户点击气泡续聊/点赞时，为当日候选屏幕纪要加权 +20 并显式触发审核晋升。"""
        if not hasattr(db, "execute"):
            return
        await promote_daily_screen_observation_on_feedback(
            db=db,
            repository=self._memory_repository,
            review_service=self._memory_review_service,
            user_id=user_id,
            character_id=character_id,
            now=now,
        )


async def _load_cross_channel_readonly_context(
    *,
    db: AsyncSession,
    user_id: int,
    character_id: int,
) -> tuple[str, ...]:
    """单向只读聚合主聊天最近 6 条消息（桌宠气泡由 recent_proactive_replies 单独注入，避免重复）。"""
    lines: list[str] = []
    if hasattr(db, "execute"):
        chat_conv = await get_conversation_by_user_character(
            db=db,
            user_id=user_id,
            character_id=character_id,
            channel=DEFAULT_CONVERSATION_CHANNEL,
        )
        if chat_conv is not None:
            chat_messages, _ = await list_messages_by_conversation(
                db=db,
                conversation_id=chat_conv.id,
                limit=6,
            )
            for msg in chat_messages[-6:]:
                content = " ".join((msg.content or "").split()).strip()[:80]
                if not content:
                    continue
                speaker = "用户" if msg.sender_type == MessageSenderType.USER else "你"
                lines.append(f"[主聊天-{speaker}] {content}")
    return tuple(lines)


def _resolve_topic_affinity_score(
    affinity_map: dict[str, float],
    *,
    topic_tag: str | None,
    app_category: str | None,
) -> float:
    scores: list[float] = []
    if topic_tag and topic_tag.strip() in affinity_map:
        scores.append(float(affinity_map[topic_tag.strip()]))
    if app_category and app_category.strip() in affinity_map:
        scores.append(float(affinity_map[app_category.strip()]))
    if not scores:
        return 0.0
    if min(scores) <= -0.6:
        return min(scores)
    return scores[0]


def _format_affinity_hint(affinity_map: dict[str, float]) -> str | None:
    if not affinity_map:
        return None
    parts = [f"{k}={v:+.2f}" for k, v in list(affinity_map.items())[:8]]
    return ", ".join(parts)


async def _resolve_latest_cooldown_timestamp(
    *,
    db: AsyncSession,
    user_id: int,
    character_id: int,
    policy_state: dict[str, object],
) -> datetime | None:
    candidates: list[datetime] = []
    from_policy = as_aware_utc(policy_state.get("last_screen_triggered_at"))
    if from_policy is not None:
        candidates.append(from_policy)

    latest_task = await get_latest_live2d_frequency_task(
        db,
        user_id=user_id,
        character_id=character_id,
    )
    if latest_task is not None:
        task_ts = as_aware_utc(latest_task.created_at)
        if task_ts is not None:
            candidates.append(task_ts)

    return max(candidates) if candidates else None


async def _is_main_chat_recently_active(
    *,
    db: AsyncSession,
    user_id: int,
    character_id: int,
    now: datetime,
    client_last_chat_at: datetime | None,
) -> bool:
    cutoff = now - timedelta(seconds=CHAT_ACTIVE_SUPPRESS_SECONDS)
    normalized_client = as_aware_utc(client_last_chat_at)
    if normalized_client is not None and cutoff < normalized_client <= now + timedelta(seconds=5):
        return True

    chat_conv = await get_conversation_by_user_character(
        db=db,
        user_id=user_id,
        character_id=character_id,
        channel=DEFAULT_CONVERSATION_CHANNEL,
    )
    if chat_conv is None:
        return False
    stmt = (
        select(Message.created_at)
        .where(
            Message.conversation_id == chat_conv.id,
            Message.sender_type == MessageSenderType.USER,
        )
        .order_by(Message.created_at.desc(), Message.id.desc())
        .limit(1)
    )
    latest_user_at = as_aware_utc((await db.execute(stmt)).scalars().first())
    if latest_user_at is not None and latest_user_at > cutoff:
        return True
    return False


def _encode_bytes_data_url(content: bytes, content_type: str) -> str:
    encoded = base64.b64encode(content).decode("ascii")
    return f"data:{content_type};base64,{encoded}"


def _parse_local_diff_json(raw: str | None) -> _ParsedLocalDiff:
    if not raw or not raw.strip():
        return _ParsedLocalDiff()
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        raise ValidationError(
            "local_diff_json must be valid JSON",
            code="INVALID_LOCAL_DIFF_JSON",
        ) from None
    if not isinstance(parsed, dict):
        raise ValidationError(
            "local_diff_json must be a JSON object",
            code="INVALID_LOCAL_DIFF_JSON",
        )
    return _ParsedLocalDiff(
        dhash_fingerprint=_opt_str(parsed.get("dhashFingerprint") or parsed.get("dhash_fingerprint"), 96),
        hash_similarity=_opt_unit_float(parsed.get("hashSimilarity") if "hashSimilarity" in parsed else parsed.get("hash_similarity")),
        changed_pixel_ratio=_opt_unit_float(parsed.get("changedPixelRatio") if "changedPixelRatio" in parsed else parsed.get("changed_pixel_ratio")),
        max_block_changed_ratio=_opt_unit_float(parsed.get("maxBlockChangedRatio") if "maxBlockChangedRatio" in parsed else parsed.get("max_block_changed_ratio")),
        local_change_level=_opt_str(parsed.get("localChangeLevel") or parsed.get("local_change_level"), 32),
        local_suppressed_count=_opt_non_neg_int(parsed.get("localSuppressedCount") if "localSuppressedCount" in parsed else parsed.get("local_suppressed_count")),
        context_switched=bool(parsed.get("contextSwitched") or parsed.get("context_switched")),
        dwell_ms=_opt_non_neg_int(parsed.get("dwellMs") if "dwellMs" in parsed else parsed.get("dwell_ms")),
    )


def _format_local_diff_summary(diff: _ParsedLocalDiff) -> str | None:
    parts: list[str] = []
    if diff.local_change_level:
        parts.append(f"level={diff.local_change_level}")
    if diff.changed_pixel_ratio is not None:
        parts.append(f"pixel_changed={diff.changed_pixel_ratio:.2%}")
    if diff.max_block_changed_ratio is not None:
        parts.append(f"max_block={diff.max_block_changed_ratio:.2%}")
    if diff.context_switched:
        parts.append("window_switched=true")
    if diff.dwell_ms > 0:
        parts.append(f"dwell_s={diff.dwell_ms / 1000:.1f}")
    return ", ".join(parts) if parts else None


def _normalize_candidate_id(value: str | None) -> str:
    if isinstance(value, str) and value.strip():
        return value.strip()[:64]
    return uuid4().hex


def _normalize_optional_label(value: str | None, max_len: int) -> str | None:
    if not isinstance(value, str):
        return None
    cleaned = " ".join(value.strip().split())
    return cleaned[:max_len] if cleaned else None


def _opt_str(value: object, max_len: int) -> str | None:
    if not isinstance(value, str) or not value.strip():
        return None
    return value.strip()[:max_len]


def _opt_unit_float(value: object) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    val = float(value)
    if 0.0 <= val <= 1.0:
        return val
    return None


def _opt_non_neg_int(value: object) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        return 0
    return max(0, value)


def _elapsed_ms(started_at: float) -> int:
    return max(0, round((perf_counter() - started_at) * 1000))


proactive_observe_executor = ProactiveObserveExecutor()

__all__ = [
    "ProactiveObserveExecutor",
    "proactive_observe_executor",
]
