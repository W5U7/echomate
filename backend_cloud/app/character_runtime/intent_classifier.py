"""根据当前消息决定是否读取记忆和世界书。"""

from __future__ import annotations

import re

from app.contracts.runtime import CharacterRuntimeState, RuntimeIntent


FAREWELL_PATTERN = re.compile(r"^(晚安|拜拜|再见|先这样|回头聊|不聊了)[。.!！~～]*$")


class IntentClassifier:
    """返回后续上下文规划真正消费的检索开关。"""

    def classify(self, state: CharacterRuntimeState) -> RuntimeIntent:
        """空消息和告别不检索，主动轮次在具备有效召回查询时启用记忆与世界书。"""
        if state.turn_kind == "proactive":
            needs_memory = bool(state.retrieval_query.strip())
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
