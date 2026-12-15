from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal, TypeAlias


PromptBlockPlacement: TypeAlias = Literal["system", "post_history"]


@dataclass(slots=True)
class PromptBlock:
    name: str
    content: str
    placement: PromptBlockPlacement = "system"


@dataclass(slots=True)
class IncludedPromptBlock:
    name: str
    tokens: int
    role: str = "system"


@dataclass(slots=True)
class MemoryReference:
    memory_type: str
    memory_id: int
    score: float | None = None
    salience: int | None = None
    content: str | None = None
    keyword_score: float | None = None
    salience_score: float | None = None
    recency_score: float | None = None
    matched_terms: list[str] | None = None
    reason: str | None = None


@dataclass(slots=True)
class LorebookReference:
    entry_id: int
    title: str
    trigger_type: str
    priority: int
    token_budget: int
    matched_keys: list[str]
    content_preview: str | None = None


PromptMessageJSON: TypeAlias = (
    str | int | float | bool | None | list["PromptMessageJSON"] | dict[str, "PromptMessageJSON"]
)


@dataclass(slots=True)
class PromptAssemblyReport:
    """记录一轮 prompt 组成，供调试 token、上下文和召回结果。"""

    trace_id: str | None
    user_id: int
    character_id: int
    conversation_id: int
    model_name: str | None
    total_input_tokens: int
    included_blocks: list[IncludedPromptBlock]
    prompt_messages: list[dict[str, PromptMessageJSON]] = field(default_factory=list)
    included_memory_refs: list[MemoryReference] = field(default_factory=list)
    included_lorebook_refs: list[LorebookReference] = field(default_factory=list)
    recent_history_count: int = 0
