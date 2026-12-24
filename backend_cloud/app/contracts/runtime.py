from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from typing import Literal, TypeAlias

from app.llm_output.schemas import ReplyEmotion
from app.contracts.live2d import DEFAULT_LIVE2D_MODEL_ID, Live2DModelId
from app.contracts.message import MessageTurnKind, ProactiveRuntimeContext
from app.contracts.prompting import (
    LorebookReference,
    MemoryReference,
    PromptAssemblyReport,
    PromptBlock,
)


RuntimeJSON: TypeAlias = str | int | float | bool | None | list["RuntimeJSON"] | dict[str, "RuntimeJSON"]
HistorySenderType: TypeAlias = Literal["user", "assistant"]
@dataclass(slots=True)
class CharacterReplyContext:
    system_prompt: str | None
    personality_traits: str | None
    speaking_style: str | None
    model_id: Live2DModelId = DEFAULT_LIVE2D_MODEL_ID


@dataclass(slots=True)
class ConversationHistoryItem:
    id: int
    sender_type: HistorySenderType
    content: str
    merge_history_id: int | None
    created_at: datetime


@dataclass(slots=True)
class RuntimeReplyResult:
    raw_output_text: str
    visible_text: str
    emotion: ReplyEmotion
    parsed_json: dict[str, RuntimeJSON] | None = None
    prompt_report: PromptAssemblyReport | None = None
    response_type: str | None = None
    response_metadata: dict[str, RuntimeJSON] | None = None
    additional_kwargs: dict[str, RuntimeJSON] | None = None


@dataclass(slots=True)
class CharacterRuntimeState:
    user_id: int
    character_id: int
    conversation_id: int
    current_user_message: str
    current_message_time: datetime | None
    trace_id: str | None
    system_prompt: str | None = None
    personality_traits: str | None = None
    speaking_style: str | None = None
    model_id: Live2DModelId = DEFAULT_LIVE2D_MODEL_ID
    history_messages: list[ConversationHistoryItem] | None = None
    retrieved_memories: list["RetrievedMemory"] | None = None
    triggered_lorebook_entries: list["TriggeredLorebookEntry"] | None = None
    conversation_summary: "RetrievedConversationSummary | None" = None
    proactive_context: ProactiveRuntimeContext | None = None
    turn_kind: MessageTurnKind = "user"
    runtime_instruction: str | None = None
    retrieval_query: str = ""


@dataclass(slots=True)
class RuntimeIntent:
    needs_memory: bool = True
    needs_lorebook: bool = True


@dataclass(slots=True)
class ContextPlan:
    state: CharacterRuntimeState
    blocks: list[PromptBlock]
    history_messages: list[ConversationHistoryItem]
    included_memory_refs: list[MemoryReference]
    included_lorebook_refs: list["LorebookReference"]


@dataclass(slots=True)
class RetrievedMemory:
    memory_type: str
    memory_id: int
    content: str
    score: float
    salience: int
    source: object
    keyword_score: float | None = None
    salience_score: float | None = None
    recency_score: float | None = None
    matched_terms: list[str] | None = None
    reason: str | None = None


@dataclass(slots=True)
class RetrievedConversationSummary:
    summary_id: int
    summary_text: str
    token_estimate: int
    source: object


@dataclass(slots=True)
class MemoryRetrievalResult:
    memories: list[RetrievedMemory]
    conversation_summary: RetrievedConversationSummary | None = None


@dataclass(slots=True)
class TriggeredLorebookEntry:
    entry_id: int
    title: str
    content: str
    priority: int
    token_budget: int
    trigger_type: str
    matched_keys: list[str] = field(default_factory=list)
    source: object | None = None
