"""根据当前消息决定是否读取记忆和世界书。"""

from __future__ import annotations

import re

from app.contracts.runtime import CharacterRuntimeState, RuntimeIntent


FAREWELL_PATTERN = re.compile(r"^(晚安|拜拜|再见|先这样|回头聊|不聊了)[。.!！~～]*$")


class IntentClassifier:
    """返回后续上下文规划真正消费的检索开关。"""

    def classify(self, state: CharacterRuntimeState) -> RuntimeIntent:
        """空消息和告别不检索，其他聊天按同一策略检索。"""
        if state.turn_kind == "proactive":
            interaction_type = (
                state.proactive_context.interaction_type
                if state.proactive_context is not None
                else "periodic_checkin"
            )
            needs_memory = interaction_type in {"manual_topic", "screen_comment"} and bool(
                state.retrieval_query.strip()
            )
            return RuntimeIntent(
                needs_memory=needs_memory,
                needs_lorebook=True,
            )

        text = state.current_user_message.strip()
        if not text:
            return RuntimeIntent(needs_memory=False, needs_lorebook=False)
        if FAREWELL_PATTERN.search(text):
            return RuntimeIntent(needs_memory=False, needs_lorebook=False)
        return RuntimeIntent()
