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

from app.character_config.public import resolve_live2d_model_id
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
from app.contracts.live2d import DEFAULT_LIVE2D_MODEL_ID, Live2DModelId, ProactiveFeedbackSignal
from app.contracts.species import (
    get_species_ecosystem_spec,
    is_species_late_night_react_only_watch,
)
from app.live2d_proactive.public import (
    CHAT_ACTIVE_SUPPRESS_SECONDS,
    Live2DProactiveDecider,
    ProactiveCandidateCache,
    ProactiveReplyGuard,
    ProactiveTaskPool,
    apply_feedback_signal,
    as_aware_utc,
    compress_live2d_history_if_configured,
    is_companion_sulking,
    is_daily_bubble_budget_exhausted,
    normalize_candidate_id,
    normalize_companion_bond,
    normalize_policy_state,
    persist_reply_plan_in_tx,
    record_screen_dispatch,
    resolve_latest_proactive_timestamp,
    resolve_live2d_proactive_frequency,
    update_companion_bond,
)
from app.lorebook.matcher import LorebookMatcher
from app.memory.repository import MemoryRepository
from app.memory.retriever import MemoryRetriever
from app.memory.screen_observation_capture import (
    normalize_screen_observation_statement,
    promote_daily_screen_observation_on_feedback,
    upsert_slime_stress_relief_memory,
)
from app.message.public import (
    ConversationHistoryCompressor,
    MessageSender,
    ReplySanitizer,
    SSEEventPublisher,
)
from app.models.chat import Message
from app.models.enums import MessageSenderType
from app.schemas.chat_model import (
    Live2DCompanionActivityItem,
    Live2DCompanionActivityResponse,
    Live2DCompanionBondResponse,
    Live2DCompanionBondSyncRequest,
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
    create_screen_working_memory_store,
    format_working_memory_lines,
    is_semantic_topic_duplicate,
    recent_bubble_topic_tags,
    run_screen_observation_image_task,
    validate_screen_observation_bytes,
    validate_source_name,
)


logger = logging.getLogger(__name__)
trace_logger = logging.getLogger("echomate.llm_trace")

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
    force_react_only_watch: bool = False
    timezone_offset_minutes: int = 480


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
        history_compressor: ConversationHistoryCompressor | None = None,
        memory_capture_dispatcher: Any | None = None,
        reply_guard: ProactiveReplyGuard | None = None,
        reply_sanitizer: ReplySanitizer | None = None,
        working_memory_store: ScreenWorkingMemoryStore | None = None,
        memory_retriever: MemoryRetriever | None = None,
        memory_repository: MemoryRepository | None = None,
        lorebook_matcher: LorebookMatcher | None = None,
        redis_client: Any | None = None,
        max_concurrency: int = SCREEN_OBSERVE_MAX_CONCURRENCY,
    ) -> None:
        self._session_factory = session_factory
        self._runtime_service = runtime_service
        self._message_sender = message_sender
        self._history_compressor = history_compressor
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
        self._has_custom_lorebook_matcher = lorebook_matcher is not None
        self._lorebook_matcher = lorebook_matcher or LorebookMatcher(
            max_entries=3,
            max_total_tokens=150,
        )
        self._redis = redis_client
        self._lock_manager = _ObserveLeaseLockManager(redis_client=redis_client)
        self._task_pool = ProactiveTaskPool(max_concurrency=max_concurrency)
        self._seen_candidates: ProactiveCandidateCache[tuple[int, int, str], str] = (
            ProactiveCandidateCache(max_size=512, ttl_seconds=600.0)
        )

    @property
    def _tasks(self) -> set[asyncio.Task[None]]:
        return self._task_pool.tasks

    def configure(
        self,
        *,
        runtime_service: CharacterRuntimeService | None = None,
        message_sender: MessageSender | None = None,
        history_compressor: ConversationHistoryCompressor | None = None,
        memory_capture_dispatcher: Any | None = None,
        working_memory_store: ScreenWorkingMemoryStore | None = None,
        redis_client: Any | None = None,
        session_factory: Callable[[], Any] | None = None,
    ) -> None:
        if runtime_service is not None:
            self._runtime_service = runtime_service
        if message_sender is not None:
            self._message_sender = message_sender
        if history_compressor is not None:
            self._history_compressor = history_compressor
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
        await self._task_pool.shutdown(
            timeout_seconds=timeout_seconds,
            cancel_immediately=False,
        )
        self._seen_candidates.clear()

    async def wait_for_idle(self, *, timeout_seconds: float = 10.0) -> None:
        """供测试等待全部后台异步观察任务执行完毕。"""
        await self._task_pool.wait_for_idle(timeout_seconds=timeout_seconds)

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
        source_name: str | None = None,
        app_name: str | None = None,
        width: int | None = None,
        height: int | None = None,
        local_diff_json: str | None = None,
    ) -> Live2DProactiveObserveAcceptedResponse:
        """<150ms 快速受理：前置鉴权/幂等/冷却/抑制/拿锁 → 通过后再纯内存解码图像 → 派生后台任务 → 返回 202。"""
        effective_trace_id = normalize_trace_id(trace_id)
        effective_candidate_id = normalize_candidate_id(candidate_id)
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
        species_spec = get_species_ecosystem_spec(frequency_config.model_id)
        now = datetime.now(timezone.utc)
        if not frequency_config.enabled:
            return Live2DProactiveObserveAcceptedResponse(
                status="skipped_cooldown",
                candidate_id=effective_candidate_id,
                trace_id=effective_trace_id,
                skip_reason="proactive_silent",
            )

        if not frequency_config.screen_observation_enabled:
            return Live2DProactiveObserveAcceptedResponse(
                status="skipped_cooldown",
                candidate_id=effective_candidate_id,
                trace_id=effective_trace_id,
                skip_reason="screen_observation_disabled",
            )

        force_react_only_watch = False
        if frequency_config.quiet_hours_enabled:
            quiet_retry_after = Live2DProactiveDecider.remaining_quiet_hours_seconds(
                now=now,
                start_hour=frequency_config.quiet_hours_start_hour,
                end_hour=frequency_config.quiet_hours_end_hour,
                timezone_offset_minutes=frequency_config.quiet_hours_timezone_offset_minutes,
            )
            if quiet_retry_after is not None:
                local_tz = timezone(timedelta(minutes=frequency_config.quiet_hours_timezone_offset_minutes))
                local_hour = now.astimezone(local_tz).hour
                if is_species_late_night_react_only_watch(frequency_config.model_id, local_hour):
                    force_react_only_watch = True
                else:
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
            default_daily_bubble_budget=species_spec.default_daily_bubble_budget,
            now=now,
        )
        effective_interval = int(policy_state["effective_interval_seconds"])  # type: ignore[arg-type]

        # 统一冷却基准：读取 proactive_policy_state 中的最近屏幕/定时主动时间戳
        last_trigger_at = resolve_latest_proactive_timestamp(policy_state)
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

        # 180s 主聊天活跃抑制（服务端 channel='chat' 真实用户发言时间）
        if await _is_main_chat_recently_active(
            db=db,
            user_id=user_id,
            character_id=character_id,
            now=now,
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
            force_react_only_watch=force_react_only_watch,
            timezone_offset_minutes=frequency_config.quiet_hours_timezone_offset_minutes,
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
        species_spec = get_species_ecosystem_spec(frequency_config.model_id)
        now = datetime.now(timezone.utc)
        signal: ProactiveFeedbackSignal = payload.signal_type
        updated_state = apply_feedback_signal(
            getattr(profile, "proactive_policy_state", None),
            signal_type=signal,
            base_interval_seconds=frequency_config.interval_seconds,
            default_daily_bubble_budget=species_spec.default_daily_bubble_budget,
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

    async def get_companion_bond(
        self,
        *,
        db: AsyncSession,
        user_id: int,
        character_id: int,
    ) -> Live2DCompanionBondResponse:
        """读取持久化于 proactive_policy_state.companion_bond 的轻量关系快照。"""
        await assert_character_owned(db=db, user_id=user_id, character_id=character_id)
        profile = await get_profile_by_character_id(db=db, character_id=character_id)
        frequency_config = resolve_live2d_proactive_frequency(
            profile.reply_strategy if profile is not None else None
        )
        species_spec = get_species_ecosystem_spec(frequency_config.model_id)
        now = datetime.now(timezone.utc)
        state = normalize_policy_state(
            getattr(profile, "proactive_policy_state", None),
            base_interval_seconds=frequency_config.interval_seconds,
            default_daily_bubble_budget=species_spec.default_daily_bubble_budget,
            now=now,
        )
        bond = normalize_companion_bond(state.get("companion_bond"), now=now)
        return Live2DCompanionBondResponse.model_validate(bond)

    async def sync_companion_bond(
        self,
        *,
        db: AsyncSession,
        user_id: int,
        character_id: int,
        payload: Live2DCompanionBondSyncRequest,
    ) -> Live2DCompanionBondResponse:
        """原子同步前端短时互动情绪/亲密/冷战/解压状态至 JSONB companion_bond。"""
        await assert_character_owned(db=db, user_id=user_id, character_id=character_id)
        profile = await get_profile_by_character_id(
            db=db,
            character_id=character_id,
            for_update=True,
        )
        frequency_config = resolve_live2d_proactive_frequency(
            profile.reply_strategy if profile is not None else None
        )
        species_spec = get_species_ecosystem_spec(frequency_config.model_id)
        now = datetime.now(timezone.utc)
        updated_state = update_companion_bond(
            getattr(profile, "proactive_policy_state", None),
            base_interval_seconds=frequency_config.interval_seconds,
            default_daily_bubble_budget=species_spec.default_daily_bubble_budget,
            pet_affinity=payload.pet_affinity,
            play_delta=payload.play_delta,
            bounce_delta=payload.bounce_delta,
            mood_stance=payload.mood_stance,
            cool_down_seconds=payload.cool_down_seconds,
            clear_cooldown=payload.clear_cooldown,
            interaction_kind=payload.interaction_kind,
            now=now,
        )
        if profile is not None:
            profile.proactive_policy_state = updated_state
            if payload.record_stress_relief_memory:
                await upsert_slime_stress_relief_memory(
                    db=db,
                    repository=self._memory_repository,
                    user_id=user_id,
                    character_id=character_id,
                    now=now,
                )
            await db.commit()
        bond = normalize_companion_bond(updated_state.get("companion_bond"), now=now)
        return Live2DCompanionBondResponse.model_validate(bond)

    async def get_companion_activity(
        self,
        *,
        db: AsyncSession,
        user_id: int,
        character_id: int,
    ) -> Live2DCompanionActivityResponse:
        """返回 SpotMe 透明静默陪伴摘要（严格脱敏，不含原始截图细节或敏感窗口标题）。"""
        await assert_character_owned(db=db, user_id=user_id, character_id=character_id)
        profile = await get_profile_by_character_id(db=db, character_id=character_id)
        frequency_config = resolve_live2d_proactive_frequency(
            profile.reply_strategy if profile is not None else None
        )
        species_spec = get_species_ecosystem_spec(frequency_config.model_id)
        now = datetime.now(timezone.utc)
        policy_state = normalize_policy_state(
            getattr(profile, "proactive_policy_state", None),
            base_interval_seconds=frequency_config.interval_seconds,
            default_daily_bubble_budget=species_spec.default_daily_bubble_budget,
            now=now,
        )
        nodes = await self._working_memory_store.list_nodes(
            user_id=user_id,
            character_id=character_id,
        )
        items: list[Live2DCompanionActivityItem] = []
        for node in reversed(nodes[-20:]):
            safe_action = (
                node.action
                if node.action in {"silent", "react_only", "bubble_comment"}
                else "silent"
            )
            items.append(
                Live2DCompanionActivityItem(
                    ts=node.ts,
                    observation_id=node.observation_id,
                    action=safe_action,  # type: ignore[arg-type]
                    app_category=node.app_category or "other",
                    activity=node.activity or "unknown",
                    workstream_pattern=node.workstream_pattern or "unknown",
                    summary_label=_format_desensitized_activity_label(
                        action=safe_action,
                        activity=node.activity or "unknown",
                        app_category=node.app_category or "other",
                        workstream_pattern=node.workstream_pattern or "unknown",
                    ),
                )
            )
        bond = normalize_companion_bond(policy_state.get("companion_bond"), now=now)
        return Live2DCompanionActivityResponse(
            items=items,
            companion_bond=Live2DCompanionBondResponse.model_validate(bond),
            daily_bubble_used=int(policy_state["daily_bubble_used"]),  # type: ignore[arg-type]
            daily_bubble_budget=int(policy_state["daily_bubble_budget"]),  # type: ignore[arg-type]
        )

    def _spawn_job(self, job: _PendingObservationJob) -> None:
        self._task_pool.spawn(self._run_job_guarded(job))

    async def _run_job_guarded(self, job: _PendingObservationJob) -> None:
        started_at = perf_counter()
        try:
            async with self._task_pool.semaphore():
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
            model_id = resolve_live2d_model_id(
                profile.reply_strategy if profile is not None else None
            )
            character_context = CharacterReplyContext(
                system_prompt=profile.system_prompt if profile else None,
                personality_traits=profile.personality_traits if profile else None,
                speaking_style=profile.speaking_style if profile else None,
                model_id=model_id,
            )
            character_name = character.name
            recent_replies: list[tuple[int, str]] = [
                (int(item.id), item.assistant_content)
                for item in recent_histories
                if item.id is not None and item.assistant_content and item.assistant_content.strip()
            ]
            read_now = datetime.now(timezone.utc)
            species_spec = get_species_ecosystem_spec(model_id)
            policy_snapshot = normalize_policy_state(
                getattr(profile, "proactive_policy_state", None),
                base_interval_seconds=job.base_interval_seconds,
                default_daily_bubble_budget=species_spec.default_daily_bubble_budget,
                now=read_now,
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
            triggered_lorebook_lines = await self._load_triggered_lorebook(
                db=read_db,
                job=job,
                model_id=model_id,
                working_memory_nodes=working_memory_nodes,
                now=read_now,
            )
            cat_sulking = model_id == "pixel-cat" and is_companion_sulking(
                policy_snapshot,
                now=read_now,
            )
            companion_bond_hint = _build_companion_bond_hint(
                model_id=model_id,
                policy_snapshot=policy_snapshot,
                working_memory_nodes=working_memory_nodes,
                now=read_now,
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
            triggered_lorebook_lines=triggered_lorebook_lines,
            cross_channel_recent_lines=cross_channel_recent_lines,
            recent_topic_tags=recent_topic_tags,
            topic_affinity_hint=_format_affinity_hint(topic_affinity_map),
            companion_bond_hint=companion_bond_hint,
            character_context=character_context,
            character_name=character_name,
            model_id=model_id,
            daily_bubble_budget_exhausted=job.daily_bubble_budget_exhausted,
            force_react_only_watch=job.force_react_only_watch,
        )
        if isinstance(self._runtime_service, CharacterRuntimeService):
            runtime_result = await self._runtime_service.observe_screen(
                runtime_input,
                build_report=bool(settings.DEBUG_LLM_TRACE),
            )
        else:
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

        # 短事务 B：统一锁 conversation -> character_profiles FOR UPDATE，
        # 将消息/合批历史落库与策略状态更新合并为单次原子提交，避免双提交事务撕裂
        disabled_in_flight = False
        async with self._session_factory() as write_db:
            try:
                now = datetime.now(timezone.utc)
                locked_conversation = await lock_conversation_for_update(
                    db=write_db,
                    conversation_id=job.conversation_id,
                )
                profile = await get_profile_by_character_id(
                    db=write_db,
                    character_id=job.character_id,
                    for_update=True,
                )
                current_frequency_config = resolve_live2d_proactive_frequency(
                    profile.reply_strategy if profile is not None else None
                )
                if not current_frequency_config.enabled:
                    action = "silent"
                    effective_skip_reason = "proactive_silent"
                    sanitized_bubble = None
                    sanitized_compact = None
                    disabled_in_flight = True
                elif not current_frequency_config.screen_observation_enabled:
                    action = "silent"
                    effective_skip_reason = "screen_observation_disabled"
                    sanitized_bubble = None
                    sanitized_compact = None
                    disabled_in_flight = True
                elif action != "silent" and await _is_main_chat_recently_active(
                    db=write_db,
                    user_id=job.user_id,
                    character_id=job.character_id,
                    now=now,
                ):
                    action = "silent"
                    effective_skip_reason = "chat_active_suppressed"
                    sanitized_bubble = None
                    sanitized_compact = None

                if not disabled_in_flight:
                    effective_cat_sulking = cat_sulking or (
                        model_id == "pixel-cat"
                        and is_companion_sulking(
                            getattr(profile, "proactive_policy_state", None),
                            now=now,
                        )
                    )
                    if effective_cat_sulking and action == "react_only":
                        action = "silent"
                        effective_skip_reason = "cat_sulking"
                    if action == "bubble_comment" and sanitized_bubble:
                        conversation = locked_conversation or await get_conversation_by_id(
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
                            }
                            if effective_cat_sulking:
                                bubble_extra_fields["mood_stance"] = "sulking"
                            else:
                                bubble_extra_fields["micro_action"] = reply.micro_action
                            idempotency_key = build_live2d_proactive_idempotency_key(
                                task_id=f"obs_{job.observation_id}"
                            )
                            bubble_persisted = await persist_reply_plan_in_tx(
                                sender=sender,
                                db=write_db,
                                conversation=conversation,
                                plan=bubble_plan,
                                source_user_message_ids=[],
                                idempotency_key=idempotency_key,
                            )
                        else:
                            action = "silent"
                            effective_skip_reason = "conversation_missing"
                            sanitized_bubble = None
                            sanitized_compact = None

                    if profile is not None:
                        profile.proactive_policy_state = record_screen_dispatch(
                            getattr(profile, "proactive_policy_state", None),
                            action=action,
                            base_interval_seconds=job.base_interval_seconds,
                            default_daily_bubble_budget=species_spec.default_daily_bubble_budget,
                            now=now,
                        )
                    await write_db.commit()
            except Exception:
                await write_db.rollback()
                raise

        if settings.DEBUG_LLM_TRACE:
            prompt_report = runtime_result.prompt_report
            trace_payload = {
                "event": "screen_observation_trace",
                "observation_id": job.observation_id,
                "trace_id": job.trace_id,
                "user_id": job.user_id,
                "character_id": job.character_id,
                "conversation_id": job.conversation_id,
                "model_name": (prompt_report.model_name if prompt_report is not None else None)
                or "user_configured",
                "analysis_mode": runtime_result.analysis_mode,
                "action": action,
                "skip_reason": effective_skip_reason,
                "change_level": reply.change_level,
                "activity": reply.activity,
                "topic_tag": reply.topic_tag,
                "app_category": reply.app_category,
                "confidence": reply.confidence,
                "latency_ms": _elapsed_ms(started_at),
                "prompt_messages": (
                    prompt_report.prompt_messages if prompt_report is not None else []
                ),
                "raw_output_text": runtime_result.raw_output_text,
                "parsed_json": runtime_result.parsed_json,
                "response_metadata": runtime_result.response_metadata,
            }
            trace_logger.info("%s", json.dumps(trace_payload, ensure_ascii=False, default=str))

        if disabled_in_flight:
            return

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
                activity=reply.activity,
                app_category=reply.app_category,
            )
        elif bubble_plan is not None and bubble_persisted is not None:
            merge_history_id, assistant_messages = bubble_persisted
            await sender.publish_reply_events(
                plan=bubble_plan,
                merge_history_id=merge_history_id,
                assistant_messages=assistant_messages,
                extra_event_fields=bubble_extra_fields,
            )
            await compress_live2d_history_if_configured(
                history_compressor=self._history_compressor,
                session_factory=self._session_factory,
                conversation_id=job.conversation_id,
                character_id=job.character_id,
                user_id=job.user_id,
                trace_id=job.trace_id,
            )

        # L2 屏幕记忆闭环：气泡互动必沉淀；非气泡仅在画面存在实质变化且高置信度时沉淀，
        # 避免 silent/unchanged 帧因默认 confidence=70 触发无意义的后台 DeepSeek 抽取；
        # 若飞行途中用户已关闭屏幕观察或切换为静默模式，则不再沉淀屏幕记忆。
        should_capture_memory = effective_skip_reason not in {
            "screen_observation_disabled",
            "proactive_silent",
        } and (
            action == "bubble_comment"
            or (
                reply.change_level != "unchanged"
                and reply.confidence >= 70
                and (
                    action == "react_only"
                    or (reply.change_level in {"initial", "major"} and bool(reply.memory_draft))
                )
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
        logger.warning(
            "screen_proactive_observe_failed observation_id=%s trace_id=%s user_id=%s character_id=%s error_code=%s latency_ms=%s error=%s",
            job.observation_id,
            job.trace_id,
            job.user_id,
            job.character_id,
            error_code,
            latency_ms,
            error_message,
        )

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
        self._seen_candidates.set(key, observation_id)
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
            if item.memory_type == "screen_digest":
                lines.append(f"[过往屏幕纪要（系统曾观察到，非用户口述）] {content}")
            elif item.memory_type == "profile":
                lines.append(f"[用户画像] {content}")
            else:
                lines.append(f"[{item.memory_type}] {content}")
        return tuple(lines)

    async def _load_triggered_lorebook(
        self,
        *,
        db: AsyncSession,
        job: _PendingObservationJob,
        model_id: Live2DModelId = DEFAULT_LIVE2D_MODEL_ID,
        working_memory_nodes: list[ScreenWorkingMemoryNode] | None = None,
        now: datetime | None = None,
    ) -> tuple[str, ...]:
        """按真实屏幕上下文（app_name + source_name + 近期场景摘要 + 时段/状态线索）做 <=150 token 轻量世界书匹配。"""
        if not self._has_custom_lorebook_matcher and not hasattr(db, "execute"):
            return ()
        recent_summary = ""
        recent_topic = ""
        recent_activity = ""
        recent_workstream = ""
        if working_memory_nodes:
            latest = working_memory_nodes[-1]
            recent_summary = latest.scene_summary or ""
            recent_topic = latest.topic_tag or ""
            recent_activity = latest.activity or ""
            recent_workstream = latest.workstream_pattern or ""
        contextual_cues: list[str] = []
        current = now or datetime.now(timezone.utc)
        local_tz = timezone(timedelta(minutes=job.timezone_offset_minutes))
        local_hour = current.astimezone(local_tz).hour
        if local_hour >= 23 or local_hour < 5:
            contextual_cues.append("深夜 熬夜")
        elif 6 <= local_hour < 11:
            contextual_cues.append("早安")
        if recent_workstream == "stuck":
            contextual_cues.append("卡壳")
        query_parts = [
            job.app_name or "",
            job.source_name or "",
            recent_summary,
            recent_topic,
            recent_activity,
            recent_workstream,
            *contextual_cues,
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
            model_id=model_id,
            turn_kind="proactive",
            retrieval_query=retrieval_query,
        )
        entries = await self._lorebook_matcher.match(db, state=state)
        lines: list[str] = []
        for entry in entries[:3]:
            content = " ".join((entry.content or "").split()).strip()
            if not content:
                continue
            title = (entry.title or "").strip() or f"entry:{entry.entry_id}"
            lines.append(f"[{title}] {content}")
        return tuple(lines)

    async def _promote_daily_screen_memory_on_positive_feedback(
        self,
        *,
        db: AsyncSession,
        user_id: int,
        character_id: int,
        now: datetime,
    ) -> None:
        """用户点击气泡续聊/点赞时，适度提升当日屏幕纪要的重要性权重。"""
        if not hasattr(db, "execute"):
            return
        await promote_daily_screen_observation_on_feedback(
            db=db,
            repository=self._memory_repository,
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


async def _is_main_chat_recently_active(
    *,
    db: AsyncSession,
    user_id: int,
    character_id: int,
    now: datetime,
) -> bool:
    cutoff = now - timedelta(seconds=CHAT_ACTIVE_SUPPRESS_SECONDS)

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


_ACTION_SUMMARY_LABELS: dict[str, str] = {
    "silent": "静默陪伴",
    "react_only": "微表情陪伴",
    "bubble_comment": "主动冒泡",
}
_ACTIVITY_SUMMARY_LABELS: dict[str, str] = {
    "coding": "写代码",
    "debugging": "调试排查",
    "reading": "阅读资料",
    "writing": "编辑文档",
    "browsing": "浏览网页",
    "video": "观看视频",
    "gaming": "游戏娱乐",
    "chatting": "聊天交流",
    "design": "设计创作",
    "meeting": "会议协作",
    "idle": "短暂休息",
}
_WORKSTREAM_SUMMARY_LABELS: dict[str, str] = {
    "deep_focus": "深度专注",
    "stuck": "遇到卡壳",
    "debugging": "排查定位",
    "switching": "任务切换",
    "break": "放松休息",
}


def _format_desensitized_activity_label(
    *,
    action: str,
    activity: str,
    app_category: str,
    workstream_pattern: str,
) -> str:
    """将 L1 屏幕工作记忆转为严格脱敏的通用场景标签（绝不暴露敏感窗口名与截图细节）。"""
    action_label = _ACTION_SUMMARY_LABELS.get(action, "静默陪伴")
    activity_key = activity.strip().lower()
    workstream_key = workstream_pattern.strip().lower()
    activity_label = _ACTIVITY_SUMMARY_LABELS.get(activity_key)
    workstream_label = _WORKSTREAM_SUMMARY_LABELS.get(workstream_key)
    if workstream_label and activity_label:
        return f"{action_label} · {workstream_label}{activity_label}"
    if activity_label:
        return f"{action_label} · {activity_label}"
    if workstream_label:
        return f"{action_label} · {workstream_label}"
    category_label = _ACTIVITY_SUMMARY_LABELS.get(app_category.strip().lower(), "桌面使用")
    return f"{action_label} · {category_label}"


def _build_companion_bond_hint(
    *,
    model_id: Live2DModelId,
    policy_snapshot: dict[str, object],
    working_memory_nodes: list[ScreenWorkingMemoryNode],
    now: datetime | None = None,
) -> str | None:
    """结合 companion_bond 与连续专注轨迹，为 VLM 补充物种差异化交互状态提示。"""
    current_now = now or datetime.now(timezone.utc)
    hints: list[str] = []
    bond = normalize_companion_bond(policy_snapshot.get("companion_bond"), now=current_now)
    if model_id == "pixel-cat" and is_companion_sulking(policy_snapshot, now=current_now):
        hints.append(
            "当前正处于被连戳后的傲娇冷战期：不要立刻热情软化，保持背身闷气或简短嘴硬气话。"
        )
    if model_id == "pixel-dog" and _is_prolonged_focus_session(
        working_memory_nodes,
        now=current_now,
    ):
        hints.append(
            "用户已连续专注工作较长时间（>=60 分钟节奏），适合用元气热情语气与 cheer 微动作提醒喝水或起来拉伸。"
        )
    if model_id == "pixel-slime" and int(bond.get("bounce_count") or 0) > 0:  # type: ignore[arg-type]
        hints.append(
            "用户近期喜欢通过揉捏和弹跳与你解压互动，保持轻松俏皮的凝胶解压感。"
        )
    return " ".join(hints) if hints else None


_PROLONGED_FOCUS_MAX_GAP_MINUTES = 30.0
_FOCUS_ACTIVITIES = frozenset({"coding", "debugging", "reading", "writing", "design"})
_FOCUS_WORKSTREAMS = frozenset({"deep_focus", "stuck", "debugging"})


def _is_focus_node(node: ScreenWorkingMemoryNode) -> bool:
    return node.activity in _FOCUS_ACTIVITIES or node.workstream_pattern in _FOCUS_WORKSTREAMS


def _is_prolonged_focus_session(
    nodes: list[ScreenWorkingMemoryNode],
    *,
    now: datetime | None = None,
) -> bool:
    """检查尾部连续专注序列是否无中断且跨越 >=55 分钟（中间休息、节点间隔 >30 分钟或距今超过 30 分钟则重置）。"""
    if len(nodes) < 3:
        return False
    contiguous_timestamps: list[datetime] = []
    newer_ts: datetime | None = None
    for node in reversed(nodes):
        if not _is_focus_node(node):
            break
        parsed = as_aware_utc(node.ts)
        if parsed is None:
            continue
        if newer_ts is not None:
            gap_minutes = (newer_ts - parsed).total_seconds() / 60.0
            if gap_minutes < 0 or gap_minutes > _PROLONGED_FOCUS_MAX_GAP_MINUTES:
                break
        contiguous_timestamps.append(parsed)
        newer_ts = parsed
    if len(contiguous_timestamps) < 3:
        return False
    if now is not None:
        current = as_aware_utc(now)
        if current is not None:
            idle_since_latest_minutes = (
                current - contiguous_timestamps[0]
            ).total_seconds() / 60.0
            if idle_since_latest_minutes > _PROLONGED_FOCUS_MAX_GAP_MINUTES:
                return False
    span_minutes = (contiguous_timestamps[0] - contiguous_timestamps[-1]).total_seconds() / 60.0
    return span_minutes >= 55.0


def _elapsed_ms(started_at: float) -> int:
    return max(0, round((perf_counter() - started_at) * 1000))


proactive_observe_executor = ProactiveObserveExecutor()

__all__ = [
    "ProactiveObserveExecutor",
    "proactive_observe_executor",
]
