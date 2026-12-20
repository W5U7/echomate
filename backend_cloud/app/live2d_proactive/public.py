"""Live2D 主动消息模块的稳定跨模块入口。"""

from app.live2d_proactive.application.proactive_trigger import (
    Live2DProactiveTriggerExecutor,
    enqueue_live2d_proactive_message,
    live2d_proactive_executor,
)
from app.live2d_proactive.application.results import ProactiveMessageAttemptResult
from app.live2d_proactive.application.runtime_config import (
    resolve_live2d_proactive_frequency,
    resolve_live2d_proactive_screen_observation_enabled,
)
from app.live2d_proactive.domain.policies import (
    Live2DProactiveDecider,
    as_aware_utc,
    normalize_candidate_id,
)
from app.live2d_proactive.domain.policy_state import (
    CHAT_ACTIVE_SUPPRESS_SECONDS,
    apply_feedback_signal,
    is_daily_bubble_budget_exhausted,
    normalize_policy_state,
    record_screen_dispatch,
    record_text_dispatch,
    resolve_latest_proactive_timestamp,
)
from app.live2d_proactive.domain.reply_guard import ProactiveReplyGuard

__all__ = [
    "CHAT_ACTIVE_SUPPRESS_SECONDS",
    "Live2DProactiveDecider",
    "Live2DProactiveTriggerExecutor",
    "ProactiveMessageAttemptResult",
    "ProactiveReplyGuard",
    "apply_feedback_signal",
    "as_aware_utc",
    "enqueue_live2d_proactive_message",
    "is_daily_bubble_budget_exhausted",
    "live2d_proactive_executor",
    "normalize_candidate_id",
    "normalize_policy_state",
    "record_screen_dispatch",
    "record_text_dispatch",
    "resolve_latest_proactive_timestamp",
    "resolve_live2d_proactive_frequency",
    "resolve_live2d_proactive_screen_observation_enabled",
]
